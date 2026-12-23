import { appendFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  TRUSTED_ASSOCIATIONS,
  WRITE_PERMISSIONS,
  commitAndPush,
  extractJson,
  assertGitConfigUnchanged,
  parseImplementCommand,
  gh,
  ghApi,
  protectedViolations,
  workingTreePaths,
} from "./agent-lib.mjs";

export const RISKS = ["низкий", "средний", "высокий"];
const BOT = "github-actions[bot]";

export function approvalCandidates(comments, spec) {
  const line = new RegExp(`^/oc approve #${spec.number}\\s*$`, "m");
  return comments
    .filter(
      (comment) =>
        comment.user?.type === "User" &&
        TRUSTED_ASSOCIATIONS.includes(comment.author_association) &&
        line.test((comment.body ?? "").replace(/\r/g, "")) &&
        comment.created_at >= spec.created_at,
    )
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function findApproval(comments, spec, permissionOf = () => "write") {
  return (
    approvalCandidates(comments, spec).find((comment) =>
      WRITE_PERMISSIONS.includes(permissionOf(comment.user.login)),
    ) ?? null
  );
}

export function checkSpecification(spec, source) {
  if (spec.pull_request) return "the specification number is a pull request";
  if (
    spec.user?.login !== BOT ||
    !(spec.body ?? "").trimEnd().endsWith(`<!-- opencode-spec:${source} -->`)
  ) {
    return "the specification was not published by the agent for this issue";
  }
  return null;
}

export function parseAnswer(text) {
  const answer = extractJson(text);
  if (typeof answer.summary !== "string" || !answer.summary.trim())
    throw new Error("The answer needs a summary");
  return answer;
}

export function requireDeliverable(answer) {
  for (const field of ["risk_reason", "rollback"]) {
    if (typeof answer[field] !== "string" || !answer[field].trim())
      throw new Error(`The answer needs ${field}`);
  }
  if (!RISKS.includes(answer.risk)) throw new Error(`The risk must be one of: ${RISKS.join(", ")}`);
}

export function buildBody({ answer, source, spec, tickets, approvalUrl, specUrl }) {
  const ticketNumbers = tickets.map((ticket) => `#${ticket.number}`).join(", ");
  return [
    "## Что меняется",
    answer.summary.trim(),
    "## Источники",
    [
      `- Исходное обращение: #${source}`,
      `- Спецификация: #${spec}`,
      `- Тикеты: ${ticketNumbers}`,
      `- Согласование человеком: ${approvalUrl}`,
      `- Поручение: ${specUrl}`,
    ].join("\n"),
    "## Проверки",
    [
      "- [ ] `mise run check` проходит в CI (у агента нет shell, проверки он не запускал)",
      "- [ ] Основной, негативный и соседний сценарии спецификации покрыты тестами",
      "- [ ] Новый тест падает при нарушенном поведении и проходит после исправления",
      "- [ ] Независимая браузерная проверка выполнена, SHA артефакта совпадает с head (`node .github/scripts/verify-browser-artifact.mjs <PR>`)",
      "- [ ] Автоматическое авторевью завершено, каждое замечание исправлено или разобрано",
    ].join("\n"),
    "## Риск",
    `Уровень: ${answer.risk}.\n\n${answer.risk_reason.trim()}`,
    "## Откат",
    answer.rollback.trim(),
    [
      `Refs #${source}`,
      `Closes #${spec}`,
      ...tickets.map((ticket) => `Closes #${ticket.number}`),
    ].join("\n"),
  ].join("\n\n");
}

function prepare(env) {
  const repository = env.GITHUB_REPOSITORY;
  const source = Number(env.ISSUE_NUMBER);
  const specNumber = Number(env.SPEC_NUMBER);
  const spec = JSON.parse(ghApi([`repos/${repository}/issues/${specNumber}`]));
  const specProblem = checkSpecification(spec, source);
  if (specProblem) throw new Error(`Refused: ${specProblem}`);
  const comments = JSON.parse(
    ghApi(["--paginate", "--slurp", `repos/${repository}/issues/${source}/comments?per_page=100`]),
  ).flat();
  const approval = findApproval(comments, spec, (login) => {
    try {
      return JSON.parse(ghApi([`repos/${repository}/collaborators/${login}/permission`]))
        .permission;
    } catch {
      return "none";
    }
  });
  if (!approval) {
    throw new Error(
      `Refused: no trusted human wrote "/oc approve #${specNumber}" in the source issue after the specification was published`,
    );
  }
  const tickets = JSON.parse(
    ghApi([
      "--paginate",
      "--slurp",
      `repos/${repository}/issues/${specNumber}/sub_issues?per_page=100`,
    ]),
  )
    .flat()
    .map((ticket) => ({
      number: ticket.number,
      title: ticket.title,
      state: ticket.state,
      body: (ticket.body ?? "").slice(0, 20000),
    }))
    .sort((a, b) => a.number - b.number);
  if (tickets.length === 0) throw new Error("Refused: the specification has no tickets");
  const context = {
    source,
    spec: { number: spec.number, title: spec.title, body: spec.body },
    tickets,
    approvalUrl: approval.html_url,
  };
  writeFileSync(join(env.RUNNER_TEMP, "implement-context.json"), `${JSON.stringify(context)}\n`);
  console.log(
    `Specification #${specNumber}, ${tickets.length} ticket(s), approval ${approval.html_url}`,
  );
}

function publish(env) {
  assertGitConfigUnchanged(env);
  const repository = env.GITHUB_REPOSITORY;
  const context = JSON.parse(readFileSync(join(env.RUNNER_TEMP, "implement-context.json"), "utf8"));
  const answerFile = join(env.RUNNER_TEMP, "opencode-answer.md");
  const answer = parseAnswer(readFileSync(answerFile, "utf8"));
  const paths = workingTreePaths();
  const violations = protectedViolations(paths);
  if (violations.length > 0) throw new Error(`Protected paths changed: ${violations.join(", ")}`);
  if (paths.length === 0) {
    writeFileSync(
      answerFile,
      `${answer.summary.trim()}\n\nИзменений в репозитории не потребовалось, PR не создан.\n`,
    );
    return;
  }
  requireDeliverable(answer);
  const specNumber = context.spec.number;
  const branch = `opencode/spec-${specNumber}-${env.COMMENT_ID}`;
  let pr = gh([
    "pr",
    "list",
    "--repo",
    repository,
    "--head",
    branch,
    "--state",
    "all",
    "--limit",
    "1",
    "--json",
    "url",
    "--jq",
    ".[0].url // empty",
  ]).trim();
  if (!pr) {
    gh(["auth", "setup-git", "--hostname", "github.com"], { stdio: "ignore" });
    commitAndPush({
      message: `feat: implement the agreed specification (#${specNumber})`,
      remoteRef: branch,
    });
    const bodyFile = join(env.RUNNER_TEMP, "implement-pr.md");
    const specUrl = `${env.GITHUB_SERVER_URL}/${repository}/issues/${context.source}#issuecomment-${env.COMMENT_ID}`;
    writeFileSync(
      bodyFile,
      `${buildBody({ answer, source: context.source, spec: specNumber, tickets: context.tickets, approvalUrl: context.approvalUrl, specUrl })}\n`,
    );
    pr = gh([
      "pr",
      "create",
      "--repo",
      repository,
      "--base",
      env.BASE_BRANCH,
      "--head",
      branch,
      "--title",
      `feat: implement the agreed specification (#${specNumber})`,
      "--body-file",
      bodyFile,
    ]).trim();
  }
  writeFileSync(answerFile, `${answer.summary.trim()}\n`);
  appendFileSync(env.GITHUB_OUTPUT, `url=${pr}\n`);
}

function parse(env, [command]) {
  const parsed = parseImplementCommand(command);
  if (!parsed) process.exit(1);
  console.log(parsed.spec);
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  const modes = { prepare, publish, parse };
  const mode = modes[process.argv[2]];
  if (!mode) throw new Error("Usage: implement-spec.mjs prepare|publish|parse");
  mode(process.env, process.argv.slice(3));
}
