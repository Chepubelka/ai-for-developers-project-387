import { readFileSync } from "node:fs";
import { extractJson, ghApi } from "../.github/scripts/agent-lib.mjs";

const checks = [
  { id: "health", path: "/health", title: "Проверка здоровья приложения завершилась ошибкой" },
  { id: "booking", path: "/booking", title: "Недоступна страница бронирования" },
];
const trainingCheck = { ...checks[0], id: "training-health" };
const trainingPrefix = "[Учебный аудит]";
const marker = (id) => `<!-- app-audit:${id} -->`;
const { APP_URL, AUDIT_MODE, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_SERVER_URL } = process.env;

async function checkEndpoint(origin, check) {
  try {
    const response = await fetch(new URL(check.path, origin), {
      redirect: "manual",
      signal: AbortSignal.timeout(12_000),
    });
    if (response.status !== 200) {
      return { ...check, ok: false, evidence: `HTTP ${response.status} вместо HTTP 200.` };
    }
    const expectedBody =
      check.id === "health"
        ? (await response.json().catch(() => null))?.status === "ok"
        : response.headers.get("content-type")?.includes("text/html");
    return {
      ...check,
      ok: Boolean(expectedBody),
      evidence: expectedBody
        ? "HTTP 200, формат ответа соответствует ожиданию."
        : "HTTP 200, формат ответа отличается от ожидаемого.",
    };
  } catch {
    return {
      ...check,
      ok: false,
      evidence: "Ответ не получен за 12 секунд или возникла сетевая ошибка.",
    };
  }
}

async function collect() {
  if (AUDIT_MODE === "training") {
    const check = {
      ...trainingCheck,
      ok: false,
      evidence: "Симулированный HTTP 503 вместо HTTP 200. Учебный пример.",
    };
    return { mode: "training", checks: [check], findings: [check] };
  }
  if (AUDIT_MODE !== "live") throw new Error("AUDIT_MODE must be live or training");

  const url = new URL(APP_URL);
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("APP_URL must be a public HTTPS URL without credentials");
  }
  const results = await Promise.all(checks.map((check) => checkEndpoint(url.origin, check)));
  return {
    mode: "live",
    origin: url.origin,
    checks: results,
    findings: results.filter((check) => !check.ok),
  };
}

function listIssues() {
  return JSON.parse(
    ghApi(["--paginate", "--slurp", `repos/${GITHUB_REPOSITORY}/issues?state=all&per_page=100`]),
  )
    .flat()
    .filter((issue) => !issue.pull_request);
}

function hasMarker(issue, id) {
  return (issue.body ?? "").split(/\r?\n/).includes(marker(id));
}

function isTrainingIssue(issue) {
  return issue.title.startsWith(trainingPrefix) || hasMarker(issue, trainingCheck.id);
}

function auditTitle(check) {
  const prefix = check.id === trainingCheck.id ? trainingPrefix : "[Аудит]";
  return `${prefix} ${check.title}`;
}

function isPublishedFinding(issue, finding) {
  return (
    issue.user?.login === "github-actions[bot]" &&
    issue.user.type === "Bot" &&
    issue.title === auditTitle(finding) &&
    hasMarker(issue, finding.id)
  );
}

function issueContext() {
  return listIssues().map((issue) => ({
    number: issue.number,
    title: issue.title,
    state: issue.state,
    auditFindings: [...checks, trainingCheck]
      .filter((check) => isPublishedFinding(issue, check))
      .map((check) => check.id),
  }));
}

function publish(report, answer) {
  const ids = new Set(report.findings.map((finding) => finding.id));
  if (
    typeof answer.summary !== "string" ||
    !answer.summary.trim() ||
    !Array.isArray(answer.findings) ||
    answer.findings.length !== ids.size
  ) {
    throw new Error("OpenCode must return a summary and one decision per finding in the report");
  }
  for (const decision of answer.findings) {
    if (
      !ids.delete(decision?.id) ||
      !(
        decision.existingIssue === null ||
        (Number.isInteger(decision.existingIssue) && decision.existingIssue > 0)
      )
    ) {
      throw new Error("OpenCode returned an unknown finding or invalid issue reference");
    }
  }

  if (!answer.findings.length) return [];

  const issues = listIssues();
  const training = report.mode === "training";
  return answer.findings.map(({ id, existingIssue }) => {
    const finding = report.findings.find((entry) => entry.id === id);
    const title = auditTitle(finding);
    const issueByMarker = issues.find((issue) => isPublishedFinding(issue, finding));
    const issueByTitle =
      !training &&
      issues.find(
        (issue) =>
          issue.number === existingIssue &&
          !isTrainingIssue(issue) &&
          ["OWNER", "MEMBER", "COLLABORATOR"].includes(issue.author_association) &&
          (issue.title === title || issue.title === finding.title),
      );
    const previous = issueByMarker || issueByTitle;
    if (previous) return { id, action: "existing", url: previous.html_url };

    const endpoint = training ? finding.path : new URL(finding.path, report.origin).href;
    const runUrl = `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`;
    const body = [
      marker(finding.id),
      training
        ? "**Учебная задача.** Симулированная находка для проверки сценария публикации."
        : "Автоматическая находка аудита доступности приложения.",
      `Проверка: \`${endpoint}\`. ${finding.evidence}`,
      `[Прогон и артефакт отчёта](${runUrl})`,
    ].join("\n\n");
    const issue = JSON.parse(
      ghApi(["--method", "POST", `repos/${GITHUB_REPOSITORY}/issues`, "--input", "-"], {
        input: JSON.stringify({ title, body }),
      }),
    );
    return { id: finding.id, action: "created", url: issue.html_url };
  });
}

const [command, reportPath, answerPath] = process.argv.slice(2);
let output;
switch (command) {
  case "collect":
    output = await collect();
    break;
  case "issues":
    output = issueContext();
    break;
  case "publish":
    output = publish(
      JSON.parse(readFileSync(reportPath, "utf8")),
      extractJson(readFileSync(answerPath, "utf8")),
    );
    break;
  default:
    throw new Error("Usage: app-audit.mjs collect | issues | publish <report.json> <agent-answer>");
}
console.log(JSON.stringify(output, null, 2));
