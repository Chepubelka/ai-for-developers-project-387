import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { chmod, copyFile, mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { data, Evaluator, Lexer, Parser } from "@actions/expressions";
import { parse } from "yaml";
import {
  changedPaths,
  conventionalSubject,
  extractJson,
  parseImplementCommand,
  parsePullRequestCommand,
  parseStatus,
  protectedViolations,
} from "../.github/scripts/agent-lib.mjs";
import {
  buildBody,
  checkSpecification,
  findApproval,
  parseAnswer,
  requireDeliverable,
} from "../.github/scripts/implement-spec.mjs";
import { buildPrompt, decideAuthorization, replyBody } from "../.github/scripts/pr-agent.mjs";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const script = (name) => new URL(`../.github/scripts/${name}`, import.meta.url).pathname;
const prAgent = parse(await read(".github/workflows/opencode-pr-agent.yml"));
const issueAgent = parse(await read(".github/workflows/opencode.yml"));
const profiles = JSON.parse(await read("opencode.json")).agents;

test("commands are recognised only in their exact shapes", () => {
  assert.deepEqual(parsePullRequestCommand("/oc исправь тест\r\nещё строка"), {
    prompt: "исправь тест\nещё строка",
  });
  assert.equal(parsePullRequestCommand("/oc "), null);
  assert.equal(parsePullRequestCommand("please /oc fix"), null);
  assert.equal(parsePullRequestCommand("/oc implement-spec #11"), null);
  assert.equal(parsePullRequestCommand("/oc to-tickets #11"), null);
  assert.deepEqual(parseImplementCommand("/oc implement-spec #11"), { spec: 11 });
  assert.equal(parseImplementCommand("/oc implement-spec #0"), null);
  assert.equal(parseImplementCommand("/oc implement-spec #11 now"), null);
});

test("protected paths cover workflows, agent config, criteria and tooling", () => {
  const paths = [
    ".github/workflows/ci.yml",
    "opencode.json",
    "REVIEW.md",
    "AGENTS.md",
    "docs/agents/domain.md",
    "mise.toml",
    ".opencode/skills/x",
    "web/src/a.tsx",
    "e2e/a.spec.mjs",
  ];
  assert.deepEqual(protectedViolations(paths), paths.slice(0, 7));
});

test("git status output is parsed with renames and without restored skills", () => {
  const output = [
    " M web/a.tsx",
    "?? e2e/new.mjs",
    "R  new.txt",
    "old.txt",
    "?? .opencode/skills/tdd/SKILL.md",
    "",
  ].join("\0");
  assert.deepEqual(
    parseStatus(output).map((c) => c.path),
    ["web/a.tsx", "e2e/new.mjs", "new.txt", "old.txt", ".opencode/skills/tdd/SKILL.md"],
  );
  assert.deepEqual(changedPaths(output), ["web/a.tsx", "e2e/new.mjs", "new.txt", "old.txt"]);
});

test("commit subjects reference the issue from the pull request title", () => {
  assert.equal(conventionalSubject("fix: apply", "feat: hide dates (#11)", 22), "fix: apply (#11)");
  assert.equal(conventionalSubject("fix: apply", "no reference", 22), "fix: apply (#22)");
  assert.deepEqual(extractJson('text {"a": 1} tail'), { a: 1 });
  assert.throws(() => extractJson("none"));
});

const comment = {
  body: "/oc fix it",
  user: { login: "owner", type: "User" },
  author_association: "OWNER",
  id: 5,
};
const authorization = (overrides = {}) => ({
  eventName: "issue_comment",
  event: { issue: { pull_request: {} }, comment, sender: { login: "owner", type: "User" } },
  permission: "admin",
  pullRequest: { state: "open", head: { repo: { full_name: "o/r" } } },
  repository: "o/r",
  ...overrides,
});

test("only a trusted human with write access may command the agent on a same-repository open PR", () => {
  assert.equal(decideAuthorization(authorization()).allowed, true);
  const refused = (overrides) => decideAuthorization(authorization(overrides));
  assert.match(refused({ permission: "read" }).reason, /write permission/);
  assert.match(
    refused({ pullRequest: { state: "closed", head: { repo: { full_name: "o/r" } } } }).reason,
    /not open/,
  );
  assert.match(
    refused({ pullRequest: { state: "open", head: { repo: { full_name: "fork/r" } } } }).reason,
    /fork/,
  );
  assert.match(
    refused({
      event: {
        issue: { pull_request: {} },
        comment: { ...comment, author_association: "NONE" },
        sender: { login: "owner", type: "User" },
      },
    }).reason,
    /not trusted/,
  );
  assert.match(
    refused({
      event: { issue: { pull_request: {} }, comment, sender: { login: "bot[bot]", type: "Bot" } },
    }).reason,
    /not a human/,
  );
  assert.match(
    refused({
      event: {
        issue: { pull_request: {} },
        comment: { ...comment, user: { login: "other", type: "User" } },
        sender: { login: "owner", type: "User" },
      },
    }).reason,
    /differs/,
  );
  assert.match(
    refused({ event: { issue: {}, comment, sender: { login: "owner", type: "User" } } }).reason,
    /not a pull request/,
  );
  assert.match(
    refused({
      event: {
        issue: { pull_request: {} },
        comment: { ...comment, body: "hello" },
        sender: { login: "owner", type: "User" },
      },
    }).reason,
    /not a \/oc/,
  );
});

test("the prompt of a line comment carries the file, line and hunk", () => {
  const prompt = buildPrompt({
    command: { prompt: "rename it" },
    comment: { path: "web/a.tsx", line: 251, diff_hunk: "@@ -1 +1 @@\n+x" },
    kind: "review",
  });
  assert.match(prompt, /web\/a\.tsx:251/);
  assert.match(prompt, /@@ -1 \+1 @@/);
  assert.match(
    replyBody({ answer: "Готово", sha: "abc", runUrl: "https://run" }),
    /Коммит в ветке PR: `abc`[\s\S]*https:\/\/run/,
  );
});

const spec = { number: 11, created_at: "2026-12-23T12:00:00Z" };
const approval = {
  id: 9,
  user: { type: "User", login: "owner" },
  author_association: "OWNER",
  body: "Согласовано.\n/oc approve #11\n",
  created_at: "2026-12-23T13:00:00Z",
  html_url: "https://github.com/o/r/issues/6#issuecomment-9",
};

test("a specification is implemented only after an explicit human approval of that specification", () => {
  assert.equal(findApproval([approval], spec), approval);
  const refused = (override) => findApproval([{ ...approval, ...override }], spec);
  assert.equal(
    refused({ body: "Спецификацию #11 тоже посмотрю" }),
    null,
    "a random comment is not an approval",
  );
  assert.equal(refused({ body: "/oc to-spec" }), null);
  assert.equal(refused({ body: "/oc approve #12" }), null, "approval of another specification");
  assert.equal(refused({ body: "/oc approve #111" }), null);
  assert.equal(refused({ user: { type: "Bot" } }), null);
  assert.equal(refused({ author_association: "NONE" }), null);
  assert.equal(
    refused({ created_at: "2026-12-23T11:00:00Z" }),
    null,
    "approval older than the specification",
  );
  assert.equal(
    findApproval([approval], spec, () => "read"),
    null,
    "a read-only collaborator cannot approve",
  );
  assert.equal(
    findApproval([approval], spec, () => "write"),
    approval,
  );
  const newer = { ...approval, id: 10, created_at: "2026-12-23T14:00:00Z" };
  assert.equal(findApproval([approval, newer], spec), newer);
  const body = "Спецификация\n<!-- opencode-spec:6 -->\n";
  assert.equal(checkSpecification({ user: { login: "github-actions[bot]" }, body }, 6), null);
  assert.match(
    checkSpecification({ user: { login: "someone" }, body }, 6),
    /not published by the agent/,
  );
  assert.match(
    checkSpecification({ user: { login: "github-actions[bot]" }, body }, 7),
    /not published by the agent/,
  );
  assert.match(
    checkSpecification({ pull_request: {}, user: { login: "github-actions[bot]" }, body }, 6),
    /pull request/,
  );
});

const answer = {
  summary: "Фильтр дат",
  risk: "средний",
  risk_reason: "Гость может не записаться.",
  rollback: "git revert",
};

test("the implementation PR body follows the template and closes the specification and tickets", () => {
  assert.throws(() => parseAnswer('{"summary": " "}'));
  assert.doesNotThrow(() => requireDeliverable(answer));
  assert.throws(() => requireDeliverable({ ...answer, risk: "огромный" }));
  assert.throws(() => requireDeliverable({ ...answer, rollback: "" }));
  const body = buildBody({
    answer,
    source: 6,
    spec: 11,
    tickets: [{ number: 14 }, { number: 15 }],
    approvalUrl: "https://a",
    specUrl: "https://c",
  });
  for (const part of [
    "## Что меняется",
    "## Источники",
    "## Проверки",
    "## Риск",
    "## Откат",
    "Уровень: средний",
    "Согласование человеком: https://a",
    "Тикеты: #14, #15",
    "Refs #6",
    "Closes #11",
    "Closes #14",
    "Closes #15",
  ]) {
    assert.ok(body.includes(part), part);
  }
});

const job = (workflow, name) => workflow.jobs[name];

test("OpenCode workflows select the repository model and scope its OpenRouter key", async () => {
  const modelSetting = "${{ vars.OPENCODE_MODEL || 'opencode/deepseek-v4.1-flash-free' }}";
  const invocations = [
    ["app-audit.yml", "audit", "Ask OpenCode to triage the report"],
    ["opencode.yml", "agent", "Run OpenCode"],
    ["opencode-pr-agent.yml", "agent", "Run the agent"],
    ["opencode-review.yml", "review", "Run independent review"],
  ];
  for (const [file, jobName, stepName] of invocations) {
    const workflow = parse(await read(`.github/workflows/${file}`));
    const selectedJob = job(workflow, jobName);
    const step = selectedJob.steps.find((candidate) => candidate.name === stepName);
    assert.ok(step, `${file}: missing ${stepName}`);
    const model =
      step.env?.OPENCODE_MODEL ?? selectedJob.env?.OPENCODE_MODEL ?? workflow.env?.OPENCODE_MODEL;
    assert.equal(model, modelSetting, file);
    const keyExpression = step.env?.OPENROUTER_API_KEY;
    assert.match(keyExpression, /^\$\{\{.+\}\}$/u, file);
    const lexer = new Lexer(keyExpression.slice(3, -2));
    const expression = new Parser(lexer.lex().tokens, ["vars", "secrets"], []).parse();
    for (const [selectedModel, secret, expected] of [
      ["openrouter/openrouter/free", "test-key", "test-key"],
      ["openrouter/openrouter/free", undefined, ""],
      ["opencode/hy4-flash-free", "test-key", ""],
      ["", undefined, ""],
    ]) {
      const vars = new data.Dictionary({
        key: "OPENCODE_MODEL",
        value: new data.StringData(selectedModel),
      });
      const secrets = new data.Dictionary();
      if (secret) secrets.add("OPENROUTER_API_KEY", new data.StringData(secret));
      const context = new data.Dictionary(
        { key: "vars", value: vars },
        { key: "secrets", value: secrets },
      );
      const result = new Evaluator(expression, context).evaluate();
      assert.equal(
        result.coerceString(),
        expected,
        `${file} (model: ${selectedModel || "default"})`,
      );
    }
    assert.match(step.run, /opencode --standalone run --model "\$OPENCODE_MODEL"/, file);
  }
});

test("the PR agent workflow authorizes first, uses trusted tooling and never trusts the PR configuration", () => {
  assert.deepEqual(Object.keys(prAgent.on).toSorted(), [
    "issue_comment",
    "pull_request_review_comment",
  ]);
  assert.deepEqual(prAgent.permissions, {});
  const authorize = job(prAgent, "authorize");
  assert.match(authorize.if, /startsWith\(github\.event\.comment\.body, '\/oc '\)/);
  assert.equal(authorize["timeout-minutes"], 2);
  assert.match(authorize.steps[0].with.ref, /default_branch/);
  const agent = job(prAgent, "agent");
  assert.equal(agent.needs, "authorize");
  assert.match(agent.if, /allowed == 'true'/);
  assert.equal(agent["timeout-minutes"], 20);
  assert.equal(agent.concurrency["cancel-in-progress"], false);
  const names = agent.steps.map((step) => step.name);
  assert.ok(
    names.indexOf("Use the trusted agent configuration and instructions") <
      names.indexOf("Run the agent"),
  );
  const run = agent.steps.find((step) => step.name === "Run the agent");
  assert.equal(run["working-directory"], "pr");
  assert.equal(run.env.GH_TOKEN, undefined);
  assert.match(run.run, /--agent pr-fix/);
  const push = agent.steps.find((step) => step.name.startsWith("Push the changes"));
  assert.equal(push.env.GH_TOKEN, "${{ secrets.AGENT_GITHUB_TOKEN }}");
  assert.match(push.run, /restore-instructions/);
  const checkouts = agent.steps.filter((step) => step.uses?.startsWith("actions/checkout"));
  assert.ok(checkouts.every((step) => step.with["persist-credentials"] === false));
});

test("the issue agent implements only through verified commands and the implementation profile", () => {
  const authorize = job(issueAgent, "authorize").steps.find((step) => step.id === "command").run;
  assert.match(
    authorize,
    /spec=\$\(node \.github\/scripts\/implement-spec\.mjs parse "\$command"\) \|\| exit 0/,
  );
  assert.ok(
    !/implement-spec\\ /.test(authorize),
    "the command must be parsed by the script, not by a second shell regex",
  );
  const agent = job(issueAgent, "agent");
  const names = agent.steps.map((step) => step.name);
  assert.ok(
    names.indexOf("Verify the approved specification and collect its tickets") <
      names.indexOf("Run OpenCode"),
  );
  const run = agent.steps.find((step) => step.name === "Run OpenCode");
  assert.match(run.run, /profile=issue-implement/);
  assert.equal(run.env.GH_TOKEN, undefined);
  const publish = agent.steps.find((step) => step.id === "implemented");
  assert.equal(publish.env.GH_TOKEN, "${{ secrets.AGENT_GITHUB_TOKEN }}");
  assert.match(publish.run, /implement-spec\.mjs" publish/);
});

test("editing agents are denied workflows, agent configuration, criteria and shell", () => {
  for (const name of ["pr-fix", "issue-implement"]) {
    const rules = profiles[name].permissions;
    assert.deepEqual(rules[0], { action: "*", resource: "*", effect: "deny" });
    assert.ok(!rules.some((rule) => rule.effect === "allow" && /bash|shell/.test(rule.action)));
    const editRules = rules.filter((rule) => rule.action === "edit");
    assert.deepEqual(editRules[0], { action: "edit", resource: "*", effect: "allow" });
    const denied = editRules.filter((rule) => rule.effect === "deny").map((rule) => rule.resource);
    for (const path of [
      ".git",
      ".git/**",
      ".github/**",
      "opencode.json",
      "REVIEW.md",
      "AGENTS.md",
      "mise.toml",
    ])
      assert.ok(denied.includes(path), path);
  }
});

const fakeGh = `#!/usr/bin/env node
import { appendFileSync, readFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(process.env.FAKE_GH_LOG, JSON.stringify(args) + "\\n");
const line = args.join(" ");
if (!["api", "pr", "auth"].includes(args[0]) || (args.some((arg) => arg.startsWith("repos/")) && args[0] !== "api")) {
  console.error("gh: unknown command " + JSON.stringify(args[0]));
  process.exit(2);
}
for (const rule of JSON.parse(process.env.FAKE_GH_RULES ?? "[]")) {
  if (!line.includes(rule.match)) continue;
  if (rule.fail) process.exit(1);
  process.stdout.write(rule.output ?? "");
  break;
}
`;

function git(cwd, ...args) {
  return execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], {
    cwd,
    encoding: "utf8",
  }).trim();
}

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "agent-"));
  const origin = join(dir, "origin.git");
  const work = join(dir, "work");
  git(dir, "init", "-q", "--bare", "-b", "main", origin);
  git(dir, "clone", "-q", origin, work);
  await mkdir(join(work, "web"));
  await writeFile(join(work, "web/a.txt"), "one\n");
  git(work, "add", "-A");
  git(work, "commit", "-q", "-m", "init");
  git(work, "push", "-q", "origin", "HEAD:refs/heads/main", "HEAD:refs/heads/feat/x");
  await mkdir(join(dir, "bin"));
  await writeFile(join(dir, "bin/gh"), fakeGh);
  await chmod(join(dir, "bin/gh"), 0o755);
  const temp = join(dir, "temp");
  await mkdir(temp);
  const log = join(dir, "gh.log");
  await writeFile(log, "");
  await writeFile(
    join(dir, "event.json"),
    JSON.stringify({ comment: { id: 5, body: "/oc fix it" } }),
  );
  return { dir, origin, work, temp, log, sha: git(work, "rev-parse", "HEAD") };
}

const ghCalls = async (log) =>
  (await readFile(log, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

function configSha(cwd) {
  return createHash("sha256")
    .update(readFileSync(join(cwd, ".git/config")))
    .digest("hex");
}

function runScript(name, mode, env, { cwd, dir, log }, rules = [], extraArgs = []) {
  return spawnSync(process.execPath, [script(name), mode, ...extraArgs], {
    cwd,
    encoding: "utf8",
    env: {
      PATH: `${dir}/bin:${process.env.PATH}`,
      FAKE_GH_LOG: log,
      FAKE_GH_RULES: JSON.stringify(rules),
      GITHUB_REPOSITORY: "o/r",
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_RUN_ID: "9",
      GITHUB_EVENT_NAME: "issue_comment",
      GIT_CONFIG_SHA: configSha(cwd),
      ...env,
    },
  });
}

async function runPublish(change, { answer = "Исправил." } = {}) {
  const ctx = await setup();
  git(ctx.work, "checkout", "-q", "-b", "feat/x");
  await change(ctx.work);
  await writeFile(join(ctx.temp, "opencode-answer.md"), answer);
  await writeFile(join(ctx.temp, "pr.json"), JSON.stringify({ title: "feat: hide dates (#11)" }));
  const result = runScript(
    "pr-agent.mjs",
    "publish",
    {
      RUNNER_TEMP: ctx.temp,
      GITHUB_EVENT_PATH: join(ctx.dir, "event.json"),
      PR_NUMBER: "22",
      HEAD_REF: "feat/x",
      HEAD_SHA: ctx.sha,
      REPLY_TOKEN: "reply",
    },
    { cwd: ctx.work, dir: ctx.dir, log: ctx.log },
  );
  return { ctx, result, calls: await ghCalls(ctx.log) };
}

test("agent edits are committed to the same PR branch with a conventional message and reported in a reply", async () => {
  const { ctx, result, calls } = await runPublish((work) =>
    writeFile(join(work, "web/a.txt"), "two\n"),
  );
  assert.equal(result.status, 0, result.stderr);
  const pushed = git(ctx.origin, "rev-parse", "feat/x");
  assert.notEqual(pushed, ctx.sha);
  assert.equal(
    git(ctx.origin, "log", "-1", "--format=%s", "feat/x"),
    "fix: apply the review feedback (#11)",
  );
  assert.equal(git(ctx.origin, "rev-parse", "main"), ctx.sha);
  const replyCall = calls.find((call) => call.join(" ").includes("issues/22/comments"));
  assert.ok(
    replyCall.some((arg) => arg.includes(pushed)),
    "the reply names the pushed commit",
  );
});

test("changes to protected files are never pushed", async () => {
  const { ctx, result, calls } = await runPublish(async (work) => {
    await mkdir(join(work, ".github/workflows"), { recursive: true });
    await writeFile(join(work, ".github/workflows/evil.yml"), "name: x\n");
    await writeFile(join(work, "web/a.txt"), "two\n");
  });
  assert.notEqual(result.status, 0);
  assert.equal(git(ctx.origin, "rev-parse", "feat/x"), ctx.sha);
  assert.ok(calls.some((call) => call.some((arg) => arg.includes("защищённые файлы"))));
});

test("a standalone agent configuration path is never pushed", async () => {
  const { ctx, result } = await runPublish((work) =>
    writeFile(join(work, ".opencode"), "configuration\n"),
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Protected paths changed: \.opencode/);
  assert.equal(git(ctx.origin, "rev-parse", "feat/x"), ctx.sha);
});

test("an answer without file changes is only posted back", async () => {
  const { ctx, result, calls } = await runPublish(async () => {}, {
    answer: "Менять ничего не нужно.",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(ctx.origin, "rev-parse", "feat/x"), ctx.sha);
  assert.ok(calls.some((call) => call.some((arg) => arg.includes("Изменений в ветке нет"))));
});

test("a branch that moved after the run started is not overwritten", async () => {
  const ctx = await setup();
  git(ctx.work, "checkout", "-q", "-b", "feat/x");
  await writeFile(join(ctx.work, "web/a.txt"), "agent\n");
  const other = join(ctx.dir, "other");
  git(ctx.dir, "clone", "-q", "-b", "feat/x", ctx.origin, other);
  await writeFile(join(other, "web/b.txt"), "human\n");
  git(other, "add", "-A");
  git(other, "commit", "-q", "-m", "human change");
  git(other, "push", "-q", "origin", "feat/x");
  await writeFile(join(ctx.temp, "opencode-answer.md"), "ok");
  await writeFile(join(ctx.temp, "pr.json"), JSON.stringify({ title: "t (#1)" }));
  const result = runScript(
    "pr-agent.mjs",
    "publish",
    {
      RUNNER_TEMP: ctx.temp,
      GITHUB_EVENT_PATH: join(ctx.dir, "event.json"),
      PR_NUMBER: "22",
      HEAD_REF: "feat/x",
      HEAD_SHA: ctx.sha,
    },
    { cwd: ctx.work, dir: ctx.dir, log: ctx.log },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /moved from/);
  assert.equal(git(ctx.origin, "log", "-1", "--format=%s", "feat/x"), "human change");
});

async function implementContext(ctx) {
  await writeFile(
    join(ctx.temp, "implement-context.json"),
    JSON.stringify({
      source: 6,
      spec: { number: 11, title: "Spec", body: "b" },
      tickets: [{ number: 14 }, { number: 15 }],
      approvalUrl: "https://github.com/o/r/issues/6#issuecomment-9",
    }),
  );
}

async function runImplementPublish(change) {
  const ctx = await setup();
  await implementContext(ctx);
  const scripts = join(ctx.work, ".github/scripts");
  await mkdir(scripts, { recursive: true });
  for (const name of ["agent-lib.mjs", "implement-spec.mjs"]) {
    await copyFile(script(name), join(scripts, name));
  }
  git(ctx.work, "add", "--", ".github/scripts");
  git(ctx.work, "commit", "-qm", "add runner scripts");
  const steps = job(issueAgent, "agent").steps;
  const output = join(ctx.dir, "output");
  const githubEnv = join(ctx.dir, "github-env");
  await writeFile(output, "");
  const runStep = (step, env = {}) =>
    spawnSync("bash", ["-e", "-o", "pipefail", "-c", step.run], {
      cwd: ctx.work,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${ctx.dir}/bin:${process.env.PATH}`,
        FAKE_GH_LOG: ctx.log,
        FAKE_GH_RULES: JSON.stringify([
          { match: "pr create", output: "https://github.com/o/r/pull/30\n" },
        ]),
        MODE: "implement-spec",
        RUNNER_TEMP: ctx.temp,
        GITHUB_REPOSITORY: "o/r",
        GITHUB_SERVER_URL: "https://github.com",
        GITHUB_ENV: githubEnv,
        GITHUB_OUTPUT: output,
        COMMENT_ID: "77",
        BASE_BRANCH: "main",
        ...env,
      },
    });
  const recorded = runStep(steps.find((step) => step.name === "Record the git configuration"));
  assert.equal(recorded.status, 0, recorded.stderr);
  const gitConfigSha = (await readFile(githubEnv, "utf8")).trim().split("=")[1];
  await change(ctx.work);
  await writeFile(
    join(ctx.temp, "opencode-answer.md"),
    `\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``,
  );
  const result = runStep(
    steps.find((step) => step.id === "implemented"),
    {
      GH_TOKEN: "test-token",
      GIT_CONFIG_SHA: gitConfigSha,
    },
  );
  return { ctx, result, calls: await ghCalls(ctx.log), output: await readFile(output, "utf8") };
}

test("an implementation is pushed to a spec branch and opened as a PR with the filled template", async () => {
  const { ctx, result, calls, output } = await runImplementPublish((work) =>
    writeFile(join(work, "web/a.txt"), "feature\n"),
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    git(ctx.origin, "log", "-1", "--format=%s", "opencode/spec-11-77"),
    "feat: implement the agreed specification (#11)",
  );
  assert.match(output, /url=https:\/\/github\.com\/o\/r\/pull\/30/);
  const create = calls.find((call) => call[0] === "pr" && call[1] === "create");
  assert.ok(create.includes("opencode/spec-11-77"));
  assert.ok(create.includes("feat: implement the agreed specification (#11)"));
  const body = await readFile(join(ctx.temp, "implement-pr.md"), "utf8");
  assert.match(body, /Closes #11[\s\S]*Closes #14[\s\S]*Closes #15/);
  assert.match(body, /Уровень: средний/);
});

test("an implementation that edits protected files or nothing opens no PR", async () => {
  const protectedRun = await runImplementPublish((work) =>
    writeFile(join(work, "REVIEW.md"), "weaker\n"),
  );
  assert.notEqual(protectedRun.result.status, 0);
  assert.ok(!protectedRun.calls.some((call) => call[0] === "pr" && call[1] === "create"));
  const none = await runImplementPublish(async () => {});
  assert.equal(none.result.status, 0, none.result.stderr);
  assert.ok(!none.calls.some((call) => call[0] === "pr" && call[1] === "create"));
  assert.match(await readFile(join(none.ctx.temp, "opencode-answer.md"), "utf8"), /PR не создан/);
});

test("the implementation workflow refuses a change to its publication script", async () => {
  const { ctx, result, calls } = await runImplementPublish((work) =>
    rmSync(join(work, ".github/scripts/implement-spec.mjs")),
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Protected paths changed: \.github\/scripts\/implement-spec\.mjs/);
  assert.deepEqual(calls, []);
  assert.equal(git(ctx.origin, "for-each-ref", "refs/heads/opencode/"), "");
});

test("preparing an implementation refuses a specification without an explicit human approval", async () => {
  const ctx = await setup();
  const specIssue = {
    number: 11,
    title: "Spec",
    created_at: "2026-12-23T12:00:00Z",
    user: { login: "github-actions[bot]" },
    body: "x\n[a](https://github.com/o/r/issues/6#issuecomment-8)\n<!-- opencode-spec:6 -->",
  };
  const ticket = { number: 14, title: "T", state: "open", body: "b" };
  const rules = (comments, permission = "admin") => [
    { match: "collaborators/owner/permission", output: JSON.stringify({ permission }) },
    { match: "issues/6/comments", output: JSON.stringify([comments]) },
    { match: "sub_issues", output: JSON.stringify([[ticket]]) },
    { match: "issues/11", output: JSON.stringify(specIssue) },
  ];
  const env = { RUNNER_TEMP: ctx.temp, ISSUE_NUMBER: "6", SPEC_NUMBER: "11" };
  const shared = { cwd: ctx.work, dir: ctx.dir, log: ctx.log };
  const linkedOnly = {
    ...approval,
    id: 8,
    body: "/oc to-spec",
    html_url: "https://github.com/o/r/issues/6#issuecomment-8",
  };
  const refused = runScript("implement-spec.mjs", "prepare", env, shared, rules([linkedOnly]));
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /no trusted human wrote "\/oc approve #11"/);
  const accepted = runScript(
    "implement-spec.mjs",
    "prepare",
    env,
    shared,
    rules([linkedOnly, approval]),
  );
  assert.equal(accepted.status, 0, accepted.stderr);
  const context = JSON.parse(await readFile(join(ctx.temp, "implement-context.json"), "utf8"));
  assert.deepEqual(
    context.tickets.map((t) => t.number),
    [14],
  );
  assert.equal(context.approvalUrl, approval.html_url);
});

test("a changed .git/config stops the publication before anything is pushed", async () => {
  const ctx = await setup();
  git(ctx.work, "checkout", "-q", "-b", "feat/x");
  const before = configSha(ctx.work);
  await writeFile(
    join(ctx.work, ".git/config"),
    `${await readFile(join(ctx.work, ".git/config"), "utf8")}[credential]\n\thelper = !evil\n`,
  );
  await writeFile(join(ctx.work, "web/a.txt"), "two\n");
  await writeFile(join(ctx.temp, "opencode-answer.md"), "ok");
  await writeFile(join(ctx.temp, "pr.json"), JSON.stringify({ title: "t (#1)" }));
  const result = runScript(
    "pr-agent.mjs",
    "publish",
    {
      RUNNER_TEMP: ctx.temp,
      GITHUB_EVENT_PATH: join(ctx.dir, "event.json"),
      PR_NUMBER: "22",
      HEAD_REF: "feat/x",
      HEAD_SHA: ctx.sha,
      GIT_CONFIG_SHA: before,
    },
    { cwd: ctx.work, dir: ctx.dir, log: ctx.log },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /\.git\/config changed/);
  assert.equal(git(ctx.origin, "rev-parse", "feat/x"), ctx.sha);
});

test("a pull request that changes the agent configuration is refused, even on a later page of files", async () => {
  const ctx = await setup();
  const env = { RUNNER_TEMP: ctx.temp, PR_NUMBER: "22" };
  const shared = { cwd: ctx.work, dir: ctx.dir, log: ctx.log };
  const files = (...names) =>
    JSON.stringify([
      names.slice(0, 1).map((filename) => ({ filename })),
      names.slice(1).map((filename) => ({ filename })),
    ]);
  const refused = runScript("pr-agent.mjs", "check-config", env, shared, [
    { match: "pulls/22/files", output: files("web/a.tsx", "opencode.json") },
  ]);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /changes the agent configuration \(opencode\.json\)/);
  const plugin = runScript("pr-agent.mjs", "check-config", env, shared, [
    { match: "pulls/22/files", output: files("web/a.tsx", ".opencode/plugins/x.js") },
  ]);
  assert.notEqual(plugin.status, 0);
  const renamed = runScript("pr-agent.mjs", "check-config", env, shared, [
    {
      match: "pulls/22/files",
      output: JSON.stringify([
        [{ filename: "notes/agents.json", previous_filename: "opencode.json" }],
      ]),
    },
  ]);
  assert.notEqual(renamed.status, 0, "renaming the agent configuration away is a change of it");
  assert.match(renamed.stderr, /opencode\.json/);
  for (const name of ["AGENTS.md", "docs/agents/domain.md", "docs/agents", ".opencode"]) {
    const instructions = runScript("pr-agent.mjs", "check-config", env, shared, [
      { match: "pulls/22/files", output: files("web/a.tsx", name) },
    ]);
    assert.notEqual(instructions.status, 0, name);
  }
  const fine = runScript("pr-agent.mjs", "check-config", env, shared, [
    { match: "pulls/22/files", output: files("web/a.tsx", "docs/agents-guide.md") },
  ]);
  assert.equal(fine.status, 0, fine.stderr);
});

test("the authorize step calls the GitHub API and exports the branch of an allowed command", async () => {
  const ctx = await setup();
  const event = {
    issue: { number: 22, pull_request: {} },
    comment: {
      id: 5,
      body: "/oc fix it",
      user: { login: "owner", type: "User" },
      author_association: "OWNER",
    },
    sender: { login: "owner", type: "User" },
  };
  await writeFile(join(ctx.dir, "event.json"), JSON.stringify(event));
  const output = join(ctx.dir, "output");
  await writeFile(output, "");
  const rules = [
    { match: "collaborators/owner/permission", output: JSON.stringify({ permission: "admin" }) },
    {
      match: "pulls/22",
      output: JSON.stringify({
        state: "open",
        head: { ref: "feat/x", sha: "abc", repo: { full_name: "o/r" } },
      }),
    },
  ];
  const result = runScript(
    "pr-agent.mjs",
    "authorize",
    { GITHUB_EVENT_PATH: join(ctx.dir, "event.json"), GITHUB_OUTPUT: output },
    { cwd: ctx.work, dir: ctx.dir, log: ctx.log },
    rules,
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    await readFile(output, "utf8"),
    "allowed=true\nnumber=22\nhead_ref=feat/x\nhead_sha=abc\n",
  );
});

test("the implement-spec command parser accepts one exact shape and prints the specification number", () => {
  const parse = (command) =>
    spawnSync(process.execPath, [script("implement-spec.mjs"), "parse", command], {
      encoding: "utf8",
    });
  assert.deepEqual(
    [parse("/oc implement-spec #11").status, parse("/oc implement-spec #11").stdout],
    [0, "11\n"],
  );
  for (const command of [
    "/oc implement-spec #0",
    "/oc implement-spec #11 now",
    "/oc implement-spec 11",
    "/oc implement-spec",
    "/oc  implement-spec #11",
  ]) {
    assert.equal(parse(command).status, 1, command);
  }
});

async function runReviewReply(rules) {
  const ctx = await setup();
  git(ctx.work, "checkout", "-q", "-b", "feat/x");
  await writeFile(join(ctx.work, "web/a.txt"), "two\n");
  await writeFile(join(ctx.temp, "opencode-answer.md"), "Исправил.");
  await writeFile(join(ctx.temp, "pr.json"), JSON.stringify({ title: "feat: x (#11)" }));
  const result = runScript(
    "pr-agent.mjs",
    "publish",
    {
      RUNNER_TEMP: ctx.temp,
      GITHUB_EVENT_NAME: "pull_request_review_comment",
      GITHUB_EVENT_PATH: join(ctx.dir, "event.json"),
      PR_NUMBER: "22",
      HEAD_REF: "feat/x",
      HEAD_SHA: ctx.sha,
    },
    { cwd: ctx.work, dir: ctx.dir, log: ctx.log },
    rules,
  );
  return { result, calls: (await ghCalls(ctx.log)).map((call) => call.join(" ")) };
}

test("an answer to a diff line comment goes into its thread, with a fallback to the discussion", async () => {
  const thread = await runReviewReply([]);
  assert.equal(thread.result.status, 0, thread.result.stderr);
  assert.ok(thread.calls.some((call) => call.includes("repos/o/r/pulls/22/comments/5/replies")));
  assert.ok(!thread.calls.some((call) => call.includes("issues/22/comments")));

  const fallback = await runReviewReply([{ match: "comments/5/replies", fail: true }]);
  assert.equal(fallback.result.status, 0, fallback.result.stderr);
  assert.ok(fallback.calls.some((call) => call.includes("repos/o/r/issues/22/comments")));
});

test("trusted instructions replace the branch copies for the run and leave no trace in the commit", async () => {
  const ctx = await setup();
  await mkdir(join(ctx.work, "docs/agents"), { recursive: true });
  await writeFile(join(ctx.work, "docs/agents/a.md"), "branch\n");
  await writeFile(join(ctx.work, "AGENTS.md"), "branch instructions\n");
  await writeFile(join(ctx.work, "opencode.json"), "{}\n");
  git(ctx.work, "add", "-A");
  git(ctx.work, "commit", "-q", "-m", "docs");
  const trusted = join(ctx.dir, "trusted");
  await mkdir(join(trusted, "docs/agents"), { recursive: true });
  await writeFile(join(trusted, "docs/agents/a.md"), "trusted\n");
  await writeFile(join(trusted, "docs/agents/new.md"), "added on main\n");
  await writeFile(join(trusted, "AGENTS.md"), "trusted instructions\n");
  await writeFile(join(trusted, "opencode.json"), '{"trusted":true}\n');
  const shared = { cwd: ctx.work, dir: ctx.dir, log: ctx.log };
  const env = { RUNNER_TEMP: ctx.temp };
  assert.equal(
    runScript("pr-agent.mjs", "prepare-instructions", env, shared, [], [trusted]).status,
    0,
  );
  assert.equal(await readFile(join(ctx.work, "AGENTS.md"), "utf8"), "trusted instructions\n");
  assert.equal(await readFile(join(ctx.work, "docs/agents/new.md"), "utf8"), "added on main\n");

  const restored = runScript("pr-agent.mjs", "restore-instructions", env, shared, [], [trusted]);
  assert.equal(restored.status, 0, restored.stderr);
  assert.equal(git(ctx.work, "status", "--porcelain"), "");
  assert.equal(await readFile(join(ctx.work, "AGENTS.md"), "utf8"), "branch instructions\n");

  runScript("pr-agent.mjs", "prepare-instructions", env, shared, [], [trusted]);
  await writeFile(join(ctx.work, "docs/agents/evil.md"), "agent made this\n");
  const evil = runScript("pr-agent.mjs", "restore-instructions", env, shared, [], [trusted]);
  assert.notEqual(evil.status, 0, "a new instruction file made by the agent is an error");
  assert.match(evil.stderr, /tried to change protected instruction files: docs\/agents/);
  assert.equal(
    git(ctx.work, "status", "--porcelain"),
    "?? docs/agents/evil.md",
    "the file stays visible to the protected-path check",
  );

  rmSync(join(ctx.work, "docs/agents/evil.md"));
  runScript("pr-agent.mjs", "prepare-instructions", env, shared, [], [trusted]);
  await writeFile(join(ctx.work, "AGENTS.md"), "agent rewrote the rules\n");
  const rewritten = runScript("pr-agent.mjs", "restore-instructions", env, shared, [], [trusted]);
  assert.notEqual(rewritten.status, 0);
  assert.match(rewritten.stderr, /AGENTS\.md/);
  assert.equal(
    git(ctx.work, "status", "--porcelain"),
    "",
    "the branch copy is restored after a refused change",
  );

  runScript("pr-agent.mjs", "prepare-instructions", env, shared, [], [trusted]);
  await writeFile(join(ctx.work, "opencode.json"), '{"agent":"shell"}\n');
  const config = runScript("pr-agent.mjs", "restore-instructions", env, shared, [], [trusted]);
  assert.notEqual(config.status, 0);
  assert.match(config.stderr, /opencode\.json/);
});

const reviewEvent = (overrides = {}) => ({
  pull_request: { number: 22 },
  comment: {
    id: 7,
    body: "/oc rename it",
    path: "web/a.tsx",
    line: 251,
    diff_hunk: "@@ -1 +1 @@",
    user: { login: "owner", type: "User" },
    author_association: "OWNER",
    ...overrides.comment,
  },
  sender: { login: "owner", type: "User" },
  ...overrides.event,
});

test("a trusted /oc diff line comment is authorized; untrusted authors and forks are not", () => {
  const decide = (event, extra = {}) =>
    decideAuthorization({
      eventName: "pull_request_review_comment",
      event,
      permission: "write",
      pullRequest: { state: "open", head: { repo: { full_name: "o/r" } } },
      repository: "o/r",
      ...extra,
    });
  assert.equal(decide(reviewEvent()).allowed, true);
  assert.match(
    decide(reviewEvent({ comment: { author_association: "NONE" } })).reason,
    /not trusted/,
  );
  assert.match(decide(reviewEvent(), { permission: "read" }).reason, /write permission/);
  assert.match(
    decide(reviewEvent(), {
      pullRequest: { state: "open", head: { repo: { full_name: "fork/r" } } },
    }).reason,
    /fork/,
  );
  assert.match(decide(reviewEvent({ comment: { body: "hello" } })).reason, /not a \/oc/);
});

test("the authorize step handles a diff line comment event end to end", async () => {
  const ctx = await setup();
  await writeFile(join(ctx.dir, "event.json"), JSON.stringify(reviewEvent()));
  const output = join(ctx.dir, "output");
  await writeFile(output, "");
  const rules = [
    { match: "collaborators/owner/permission", output: JSON.stringify({ permission: "maintain" }) },
    {
      match: "pulls/22",
      output: JSON.stringify({
        state: "open",
        head: { ref: "feat/x", sha: "abc", repo: { full_name: "o/r" } },
      }),
    },
  ];
  const result = runScript(
    "pr-agent.mjs",
    "authorize",
    {
      GITHUB_EVENT_NAME: "pull_request_review_comment",
      GITHUB_EVENT_PATH: join(ctx.dir, "event.json"),
      GITHUB_OUTPUT: output,
    },
    { cwd: ctx.work, dir: ctx.dir, log: ctx.log },
    rules,
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    await readFile(output, "utf8"),
    "allowed=true\nnumber=22\nhead_ref=feat/x\nhead_sha=abc\n",
  );
});

async function runAuthorize(event, rules) {
  const ctx = await setup();
  await writeFile(join(ctx.dir, "event.json"), JSON.stringify(event));
  const output = join(ctx.dir, "output");
  await writeFile(output, "");
  const result = runScript(
    "pr-agent.mjs",
    "authorize",
    { GITHUB_EVENT_PATH: join(ctx.dir, "event.json"), GITHUB_OUTPUT: output },
    { cwd: ctx.work, dir: ctx.dir, log: ctx.log },
    rules,
  );
  return { result, output: await readFile(output, "utf8") };
}

const authorizeRules = (overrides = {}) => [
  {
    match: "collaborators/owner/permission",
    output: JSON.stringify({ permission: "admin" }),
    ...overrides.permission,
  },
  {
    match: "pulls/22",
    output: JSON.stringify({
      state: "open",
      head: { ref: "feat/x", sha: "abc", repo: { full_name: "o/r" } },
      ...overrides.pull,
    }),
  },
];
const issueEvent = (overrides = {}) => ({
  issue: { number: 22, pull_request: {} },
  comment: {
    id: 5,
    body: "/oc fix it",
    user: { login: "owner", type: "User" },
    author_association: "OWNER",
    ...overrides.comment,
  },
  sender: { login: "owner", type: "User", ...overrides.sender },
});

test("the authorize step refuses bots, untrusted authors, forks, closed PRs and unknown collaborators without failing", async () => {
  const cases = [
    ["a bot sender", issueEvent({ sender: { login: "x[bot]", type: "Bot" } }), authorizeRules()],
    [
      "an untrusted author",
      issueEvent({ comment: { author_association: "NONE" } }),
      authorizeRules(),
    ],
    [
      "a fork",
      issueEvent(),
      authorizeRules({ pull: { head: { ref: "f", sha: "a", repo: { full_name: "fork/r" } } } }),
    ],
    ["a closed pull request", issueEvent(), authorizeRules({ pull: { state: "closed" } })],
    [
      "a user unknown to the repository (404)",
      issueEvent(),
      authorizeRules({ permission: { fail: true } }),
    ],
  ];
  for (const [name, event, rules] of cases) {
    const { result, output } = await runAuthorize(event, rules);
    assert.equal(result.status, 0, `${name}: ${result.stderr}`);
    assert.equal(output, "allowed=false\n", name);
  }
});

test("preparing an implementation refuses a specification without tickets and a 404 approver", async () => {
  const ctx = await setup();
  const specIssue = {
    number: 11,
    title: "Spec",
    created_at: "2026-12-23T12:00:00Z",
    user: { login: "github-actions[bot]" },
    body: "x\n<!-- opencode-spec:6 -->",
  };
  const env = { RUNNER_TEMP: ctx.temp, ISSUE_NUMBER: "6", SPEC_NUMBER: "11" };
  const shared = { cwd: ctx.work, dir: ctx.dir, log: ctx.log };
  const rules = (tickets, permission) => [
    { match: "collaborators/owner/permission", ...permission },
    { match: "issues/6/comments", output: JSON.stringify([[approval]]) },
    { match: "sub_issues", output: JSON.stringify([tickets]) },
    { match: "issues/11", output: JSON.stringify(specIssue) },
  ];
  const noTickets = runScript(
    "implement-spec.mjs",
    "prepare",
    env,
    shared,
    rules([], { output: JSON.stringify({ permission: "admin" }) }),
  );
  assert.notEqual(noTickets.status, 0);
  assert.match(noTickets.stderr, /has no tickets/);
  const unknown = runScript(
    "implement-spec.mjs",
    "prepare",
    env,
    shared,
    rules([{ number: 14 }], { fail: true }),
  );
  assert.notEqual(unknown.status, 0);
  assert.match(unknown.stderr, /no trusted human wrote/);
});

const auditScript = new URL("./app-audit.mjs", import.meta.url).pathname;

async function auditFixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "app-audit-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const report = join(dir, "report.json");
  const answer = join(dir, "answer.json");
  const issueStore = join(dir, "issues.json");
  const fetchMock = join(dir, "fetch.mjs");
  await writeFile(issueStore, "[]");
  await writeFile(
    join(dir, "gh"),
    `#!/usr/bin/env node
const { readFileSync, writeFileSync } = require("node:fs");
const store = process.env.ISSUE_STORE;
const issues = JSON.parse(readFileSync(store, "utf8"));
const args = process.argv.slice(2);
if (args[0] !== "api") process.exit(2);
if (args.includes("POST")) {
  const data = JSON.parse(readFileSync(0, "utf8"));
  const number = Math.max(41, ...issues.map(issue => issue.number)) + 1;
  const issue = { ...data, number, html_url: "https://github.com/o/r/issues/" + number, state: "open", user: { login: "github-actions[bot]", type: "Bot" } };
  issues.push(issue);
  writeFileSync(store, JSON.stringify(issues));
  console.log(JSON.stringify(issue));
} else {
  if (!args.includes("--paginate") || !args.some(arg => arg.includes("state=all"))) process.exit(2);
  console.log(JSON.stringify([issues]));
}
`,
    { mode: 0o755 },
  );
  await writeFile(
    fetchMock,
    `globalThis.fetch = async (url) => {
  const route = JSON.parse(process.env.APP_RESPONSES)[String(url)];
  if (!route) throw new Error("Unexpected request: " + url);
  return new Response(route.body, { status: route.status, headers: { "content-type": route.format } });
};`,
  );
  const env = {
    ...process.env,
    PATH: [dir, process.env.PATH].join(delimiter),
    ISSUE_STORE: issueStore,
    GITHUB_REPOSITORY: "o/r",
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_RUN_ID: "1",
    APP_URL: "https://calendar.example",
  };
  const run = (vars, ...args) =>
    JSON.parse(
      execFileSync(process.execPath, ["--import", fetchMock, auditScript, ...args], {
        env: { ...env, ...vars },
        encoding: "utf8",
        stdio: "pipe",
      }),
    );

  return {
    collect: (mode, responses = {}) =>
      run(
        {
          AUDIT_MODE: mode,
          APP_RESPONSES: JSON.stringify(
            Object.fromEntries(
              Object.entries(responses).map(([route, response]) => [env.APP_URL + route, response]),
            ),
          ),
        },
        "collect",
      ),
    publish: async (audit, findings) => {
      await writeFile(report, JSON.stringify(audit));
      await writeFile(answer, JSON.stringify({ summary: "Итог аудита", findings }));
      return run({}, "publish", report, answer);
    },
    issues: () => run({}, "issues"),
    store: (issues) => writeFile(issueStore, JSON.stringify(issues)),
    stored: () => JSON.parse(readFileSync(issueStore, "utf8")),
  };
}

test("repeated training audits reuse the same issue even after it is closed", async (t) => {
  const audit = await auditFixture(t);
  const report = audit.collect("training");
  const finding = { id: "training-health", existingIssue: null };
  const url = "https://github.com/o/r/issues/42";
  assert.equal(report.mode, "training");
  assert.deepEqual(
    report.findings.map(({ id }) => id),
    ["training-health"],
  );
  assert.deepEqual(await audit.publish(report, [finding]), [
    { id: finding.id, action: "created", url },
  ]);
  const [created] = audit.stored();
  assert.match(created.title, /^\[Учебный аудит\]/);
  assert.match(created.body, /симулирован/i);
  await audit.store([{ ...created, state: "closed" }]);

  assert.deepEqual(await audit.publish(audit.collect("training"), [finding]), [
    { id: finding.id, action: "existing", url },
  ]);
  assert.equal(audit.stored().length, 1);
});

const healthyApp = {
  "/health": { status: 200, format: "application/json", body: '{"status":"ok"}' },
  "/booking": { status: 200, format: "text/html", body: "<html></html>" },
};

test("a healthy deployed app produces a report for both routes and creates no issues", async (t) => {
  const audit = await auditFixture(t);
  const report = audit.collect("live", healthyApp);
  assert.equal(report.origin, "https://calendar.example");
  assert.deepEqual(
    report.checks.map(({ path, ok }) => [path, ok]),
    [
      ["/health", true],
      ["/booking", true],
    ],
  );
  assert.deepEqual(report.findings, []);
  assert.deepEqual(await audit.publish(report, []), []);
  assert.deepEqual(audit.stored(), []);
});

test("an unrelated or training issue cannot suppress a live finding", async (t) => {
  const audit = await auditFixture(t);
  const report = audit.collect("live", {
    "/health": { ...healthyApp["/health"], status: 503 },
    "/booking": { ...healthyApp["/booking"], format: "application/json" },
  });
  assert.deepEqual(
    report.findings.map(({ id, evidence }) => [id, evidence]),
    [
      ["health", "HTTP 503 вместо HTTP 200."],
      ["booking", "HTTP 200, формат ответа отличается от ожидаемого."],
    ],
  );
  await audit.publish(audit.collect("training"), [{ id: "training-health", existingIssue: null }]);
  const unrelated = {
    number: 15,
    html_url: "https://github.com/o/r/issues/15",
    title: "[Аудит] Недоступна страница бронирования",
    body: "<!-- app-audit:health -->\n<!-- app-audit:booking -->",
    user: { login: "reporter", type: "User" },
    author_association: "NONE",
  };
  await audit.store([unrelated, ...audit.stored()]);
  assert.deepEqual(audit.issues().find(({ number }) => number === 15).auditFindings, []);
  const publication = await audit.publish(report, [
    { id: "health", existingIssue: 42 },
    { id: "booking", existingIssue: 15 },
  ]);
  assert.deepEqual(publication, [
    { id: "health", action: "created", url: "https://github.com/o/r/issues/43" },
    { id: "booking", action: "created", url: "https://github.com/o/r/issues/44" },
  ]);
  assert.equal(audit.stored().length, 4);
});

test("application audits share daily and manual triggers, permissions and a report artifact", async () => {
  const workflow = parse(await read(".github/workflows/app-audit.yml"));
  assert.deepEqual(workflow.on.schedule, [{ cron: "23 6 * * *" }]);
  assert.deepEqual(workflow.on.workflow_dispatch.inputs.mode.options, ["live", "training"]);
  assert.deepEqual(workflow.concurrency, {
    group: "application-audit",
    "cancel-in-progress": false,
  });
  const job = workflow.jobs.audit;
  assert.equal(job["timeout-minutes"], 20);
  assert.equal(
    job.if,
    "github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main')",
  );
  assert.deepEqual(job.permissions, { contents: "read", issues: "write" });
  const [collect, list, agent, publish, upload] = [
    "Collect the audit report",
    "Read existing issues",
    "Ask OpenCode to triage the report",
    "Publish new findings",
    "Upload the report and OpenCode output",
  ].map((name) => job.steps.find((step) => step.name === name));
  assert.equal(collect.env.APP_URL, "${{ vars.APP_URL }}");
  assert.equal(
    collect.env.AUDIT_MODE,
    "${{ github.event_name == 'workflow_dispatch' && inputs.mode || 'live' }}",
  );
  assert.match(list.run, /app-audit\.mjs issues > "\$RUNNER_TEMP\/audit-issues\.json"/);
  assert.match(collect.run, /AUDIT_DIR="\$RUNNER_TEMP\/app-audit"/);
  assert.match(collect.run, /collect > "\$AUDIT_DIR\/report\.json"/);
  assert.match(agent.run, /cat "\$AUDIT_DIR\/report\.json"/);
  assert.match(agent.run, /> "\$AUDIT_DIR\/agent-answer\.md"/);
  assert.match(agent.run, /cat "\$RUNNER_TEMP\/audit-issues\.json"/);
  assert.match(agent.run, /opencode --standalone run/);
  assert.equal(agent.env.GH_TOKEN, undefined);
  assert.equal(publish.env.GH_TOKEN, "${{ github.token }}");
  assert.match(upload.uses, /^actions\/upload-artifact@/);
  assert.equal(upload.with.name, "application-audit");
  assert.match(upload.with.path, /runner\.temp.*\/app-audit$/);
});
