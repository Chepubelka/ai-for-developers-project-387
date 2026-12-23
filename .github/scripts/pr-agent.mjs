import { appendFileSync, cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  TRUSTED_ASSOCIATIONS,
  WRITE_PERMISSIONS,
  commandRun,
  commitAndPush,
  conventionalSubject,
  CONFIG_FILES,
  assertGitConfigUnchanged,
  filesChangedByPullRequest,
  gh,
  ghApi,
  parsePullRequestCommand,
  protectedViolations,
  workingTreePaths,
} from "./agent-lib.mjs";

export function decideAuthorization({ eventName, event, permission, pullRequest, repository }) {
  const comment = event.comment;
  const sender = event.sender;
  const reject = (reason) => ({ allowed: false, reason });
  if (eventName === "issue_comment" && !event.issue?.pull_request)
    return reject("not a pull request comment");
  if (!parsePullRequestCommand(comment?.body)) return reject("not a /oc pull request command");
  if (sender?.type !== "User" || sender.login.endsWith("[bot]"))
    return reject("sender is not a human");
  if (comment.user?.type !== "User" || comment.user.login !== sender.login)
    return reject("comment author differs from sender");
  if (!TRUSTED_ASSOCIATIONS.includes(comment.author_association))
    return reject("author is not trusted");
  if (!WRITE_PERMISSIONS.includes(permission)) return reject("author has no write permission");
  if (pullRequest.state !== "open") return reject("pull request is not open");
  if (pullRequest.head.repo?.full_name !== repository)
    return reject("pull request comes from a fork");
  return { allowed: true, reason: "ok" };
}

export function commentKind(eventName) {
  return eventName === "pull_request_review_comment" ? "review" : "issue";
}

export function buildPrompt({ command, comment, kind }) {
  const lines = [`Authorized request from a maintainer (${kind} comment):`, command.prompt];
  if (kind === "review") {
    lines.push(
      `The comment is attached to ${comment.path}:${comment.line ?? comment.original_line} in this diff hunk:`,
      comment.diff_hunk,
    );
  }
  return lines.join("\n");
}

export function replyBody({ answer, sha, runUrl }) {
  const parts = [answer.trim().slice(0, 60000)];
  if (sha) parts.push(`Коммит в ветке PR: \`${sha}\``);
  parts.push(`[Запуск агента](${runUrl})`);
  return parts.join("\n\n");
}

function permissionOf(repository, login) {
  try {
    return JSON.parse(ghApi([`repos/${repository}/collaborators/${login}/permission`])).permission;
  } catch {
    return "none";
  }
}

function authorize(env) {
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  const number = event.pull_request?.number ?? event.issue?.number;
  const repository = env.GITHUB_REPOSITORY;
  const permission = event.sender ? permissionOf(repository, event.sender.login) : "none";
  const pullRequest = JSON.parse(ghApi([`repos/${repository}/pulls/${number}`]));
  const verdict = decideAuthorization({
    eventName: env.GITHUB_EVENT_NAME,
    event,
    permission,
    pullRequest,
    repository,
  });
  console.log(`Authorization: ${verdict.allowed ? "allowed" : "skipped"} (${verdict.reason})`);
  const lines = verdict.allowed
    ? [
        `allowed=true`,
        `number=${number}`,
        `head_ref=${pullRequest.head.ref}`,
        `head_sha=${pullRequest.head.sha}`,
      ]
    : ["allowed=false"];
  appendFileSync(env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
}

function prompt(env) {
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  const command = parsePullRequestCommand(event.comment.body);
  const text = buildPrompt({
    command,
    comment: event.comment,
    kind: commentKind(env.GITHUB_EVENT_NAME),
  });
  writeFileSync(join(env.RUNNER_TEMP, "agent-request.md"), `${text}\n`);
}

function reply(env, event, body) {
  const repository = env.GITHUB_REPOSITORY;
  const options = { stdio: "ignore", env: { ...env, GH_TOKEN: env.REPLY_TOKEN || env.GH_TOKEN } };
  const issueComment = [`repos/${repository}/issues/${env.PR_NUMBER}/comments`];
  const inThread = [
    `repos/${repository}/pulls/${env.PR_NUMBER}/comments/${event.comment.id}/replies`,
  ];
  const post = (args) =>
    ghApi([...args, "--method", "POST", "--raw-field", `body=${body}`], options);
  if (commentKind(env.GITHUB_EVENT_NAME) !== "review") return post(issueComment);
  try {
    post(inThread);
  } catch {
    post(issueComment);
  }
}

const INSTRUCTION_FILES = ["opencode.json", "AGENTS.md"];
const INSTRUCTION_DIR = "docs/agents";

function prepareInstructions(env, [trusted]) {
  for (const file of INSTRUCTION_FILES) cpSync(join(trusted, file), file);
  rmSync(INSTRUCTION_DIR, { recursive: true, force: true });
  cpSync(join(trusted, INSTRUCTION_DIR), INSTRUCTION_DIR, { recursive: true });
  const extras = commandRun("git", [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    INSTRUCTION_DIR,
  ])
    .split("\0")
    .filter(Boolean);
  writeFileSync(join(env.RUNNER_TEMP, "trusted-extra.json"), JSON.stringify(extras));
}

function differs(a, b) {
  try {
    commandRun("diff", ["-rq", a, b], { stdio: "ignore" });
    return false;
  } catch {
    return true;
  }
}

function restoreInstructions(env, [trusted]) {
  const touched = [...INSTRUCTION_FILES, INSTRUCTION_DIR].filter((path) =>
    differs(path, join(trusted, path)),
  );
  for (const path of [...INSTRUCTION_FILES, INSTRUCTION_DIR]) {
    try {
      commandRun("git", ["checkout", "HEAD", "--", path], { stdio: "ignore" });
    } catch {
      rmSync(path, { recursive: true, force: true });
    }
  }
  for (const extra of JSON.parse(
    readFileSync(join(env.RUNNER_TEMP, "trusted-extra.json"), "utf8"),
  )) {
    rmSync(extra, { force: true });
  }
  if (touched.length > 0) {
    throw new Error(`The agent tried to change protected instruction files: ${touched.join(", ")}`);
  }
}

function checkConfig(env) {
  const changed = filesChangedByPullRequest(env.GITHUB_REPOSITORY, env.PR_NUMBER).filter((file) =>
    CONFIG_FILES.test(file),
  );
  if (changed.length > 0) {
    throw new Error(
      `The pull request changes the agent configuration (${changed.join(", ")}); a human must handle it.`,
    );
  }
}

function publish(env) {
  assertGitConfigUnchanged(env);
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  const runUrl = `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`;
  const answer = readFileSync(join(env.RUNNER_TEMP, "opencode-answer.md"), "utf8");
  const paths = workingTreePaths();
  const violations = protectedViolations(paths);
  if (violations.length > 0) {
    reply(
      env,
      event,
      `Агент попытался изменить защищённые файлы, правки не отправлены: ${violations.map((p) => `\`${p}\``).join(", ")}.\n\n[Запуск агента](${runUrl})`,
    );
    throw new Error(`Protected paths changed: ${violations.join(", ")}`);
  }
  let sha = "";
  if (paths.length > 0) {
    const title = JSON.parse(readFileSync(join(env.RUNNER_TEMP, "pr.json"), "utf8")).title;
    gh(["auth", "setup-git", "--hostname", "github.com"], { stdio: "ignore" });
    sha = commitAndPush({
      message: conventionalSubject("fix: apply the review feedback", title, env.PR_NUMBER),
      remoteRef: env.HEAD_REF,
      expectedRemoteSha: env.HEAD_SHA,
    });
  }
  reply(
    env,
    event,
    replyBody({
      answer: paths.length > 0 ? answer : `${answer}\n\nИзменений в ветке нет.`,
      sha,
      runUrl,
    }),
  );
  console.log(sha ? `Pushed ${sha} to ${env.HEAD_REF}` : "No file changes to push");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const modes = {
    authorize,
    prompt,
    publish,
    "check-config": checkConfig,
    "prepare-instructions": prepareInstructions,
    "restore-instructions": restoreInstructions,
  };
  const mode = modes[process.argv[2]];
  if (!mode)
    throw new Error(
      "Usage: pr-agent.mjs authorize|prompt|check-config|prepare-instructions|restore-instructions|publish",
    );
  mode(process.env, process.argv.slice(3));
}
