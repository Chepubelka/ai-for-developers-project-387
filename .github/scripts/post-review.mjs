import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const SEVERITIES = ["blocker", "major", "minor", "nit"];
export const BLOCKING = ["blocker", "major"];

export function parseAnswer(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end < start) throw new Error("The review answer contains no JSON object");
  const answer = JSON.parse(text.slice(start, end + 1));
  if (!Array.isArray(answer.findings)) throw new Error("The review answer needs a findings array");
  const findings = answer.findings.map((finding, index) => {
    if (!SEVERITIES.includes(finding?.severity))
      throw new Error(`Finding ${index + 1} has an invalid severity`);
    for (const field of ["title", "body"]) {
      if (typeof finding[field] !== "string" || !finding[field].trim()) {
        throw new Error(`Finding ${index + 1} needs a ${field}`);
      }
    }
    const placed =
      typeof finding.path === "string" && Number.isInteger(finding.line) && finding.line > 0;
    return { ...finding, path: placed ? finding.path : null, line: placed ? finding.line : null };
  });
  return {
    summary: String(answer.summary ?? "").trim(),
    spec: String(answer.spec ?? "").trim(),
    findings,
  };
}

export function reviewableLines(diff) {
  const files = new Map();
  let lines = null;
  let next = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      const path = line.startsWith("+++ b/") ? line.slice(6) : null;
      lines = path ? new Set() : null;
      if (path) files.set(path, lines);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      next = Number(hunk[1]);
      continue;
    }
    if (!lines || line.startsWith("\\")) continue;
    if (line.startsWith("+") || line.startsWith(" ")) {
      lines.add(next);
      next += 1;
    }
  }
  return files;
}

const format = (finding) => `**[${finding.severity}] ${finding.title}**\n\n${finding.body}`;

export function buildReview({ answer, files, sha, runUrl }) {
  const comments = [];
  const loose = [];
  for (const finding of answer.findings) {
    if (finding.path && files.get(finding.path)?.has(finding.line)) {
      comments.push({
        path: finding.path,
        line: finding.line,
        side: "RIGHT",
        body: format(finding),
      });
    } else {
      const where = finding.path ? ` (\`${finding.path}:${finding.line}\`, строки нет в diff)` : "";
      loose.push(`${format(finding)}${where}`);
    }
  }
  const blocking = answer.findings.filter((finding) => BLOCKING.includes(finding.severity)).length;
  const counts = SEVERITIES.map(
    (name) => `${name}: ${answer.findings.filter((f) => f.severity === name).length}`,
  ).join(", ");
  const body = [
    "## Независимое авторевью",
    answer.summary,
    answer.spec && `### Соответствие спецификации\n\n${answer.spec}`,
    loose.length > 0 && `### Замечания к PR\n\n${loose.join("\n\n")}`,
    `Замечаний: ${answer.findings.length} (${counts}). ${blocking > 0 ? "Есть замечания `blocker` или `major`, проверка неуспешна." : "Блокирующих замечаний нет."}`,
    `Head SHA: \`${sha}\` · [Запуск](${runUrl})`,
    `<!-- opencode-review:${sha} -->`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return { body, comments, blocking };
}

function post(repo, number, payload) {
  execFileSync(
    "gh",
    ["api", `repos/${repo}/pulls/${number}/reviews`, "--method", "POST", "--input", "-"],
    {
      input: JSON.stringify(payload),
      stdio: ["pipe", "ignore", "inherit"],
    },
  );
}

function main(env) {
  const temp = env.RUNNER_TEMP;
  const answer = parseAnswer(readFileSync(join(temp, "opencode-answer.md"), "utf8"));
  const files = reviewableLines(readFileSync(join(temp, "pr.diff"), "utf8"));
  const runUrl = `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`;
  const review = buildReview({ answer, files, sha: env.HEAD_SHA, runUrl });
  const payload = {
    commit_id: env.HEAD_SHA,
    event: "COMMENT",
    body: review.body,
    comments: review.comments,
  };
  try {
    post(env.GITHUB_REPOSITORY, env.PR_NUMBER, payload);
  } catch {
    const inline = review.comments.map((c) => `**${c.path}:${c.line}**\n\n${c.body}`).join("\n\n");
    post(env.GITHUB_REPOSITORY, env.PR_NUMBER, {
      ...payload,
      body: `${review.body}\n\n${inline}`,
      comments: [],
    });
  }
  if (review.blocking > 0) {
    console.log(
      `::error title=Independent review::${review.blocking} blocking finding(s) for ${env.HEAD_SHA}`,
    );
    return 1;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.env);
}
