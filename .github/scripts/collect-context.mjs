import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const MAX_ISSUES = 8;
export const MAX_ISSUE_BODY = 20000;

export function linkedIssueNumbers(texts, pullRequestNumber, max = MAX_ISSUES) {
  const numbers = new Set();
  for (const text of texts) {
    for (const match of text.matchAll(/#(\d+)\b/g)) numbers.add(Number(match[1]));
  }
  numbers.delete(pullRequestNumber);
  return [...numbers].sort((a, b) => a - b).slice(0, max);
}

export function issueRecord(issue) {
  if (issue.pull_request) return null;
  return {
    number: issue.number,
    title: issue.title,
    state: issue.state,
    body: (issue.body ?? "").slice(0, MAX_ISSUE_BODY),
  };
}

function gh(args, options = {}) {
  return execFileSync("gh", ["api", ...args], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
}

function main(env) {
  const repo = env.GITHUB_REPOSITORY;
  const number = Number(env.PR_NUMBER);
  const pr = JSON.parse(gh([`repos/${repo}/pulls/${number}`]));
  if (pr.head.sha !== env.HEAD_SHA)
    throw new Error(`Head moved from ${env.HEAD_SHA} to ${pr.head.sha}`);
  const commits = JSON.parse(
    gh(["--paginate", "--slurp", `repos/${repo}/pulls/${number}/commits?per_page=100`]),
  ).flat();

  const numbers = linkedIssueNumbers(
    [pr.title, pr.body ?? "", ...commits.map((c) => c.commit.message)],
    number,
  );
  const issues = [];
  for (const issueNumber of numbers) {
    try {
      const record = issueRecord(JSON.parse(gh([`repos/${repo}/issues/${issueNumber}`])));
      if (record) issues.push(record);
    } catch {
      console.log(
        `::warning::Issue #${issueNumber} could not be read and was left out of the review context.`,
      );
    }
  }

  const temp = env.RUNNER_TEMP;
  const summary = {
    number,
    title: pr.title,
    body: pr.body ?? "",
    base: pr.base.ref,
    head_sha: pr.head.sha,
  };
  writeFileSync(join(temp, "pr.json"), `${JSON.stringify(summary)}\n`);
  writeFileSync(
    join(temp, "pr.diff"),
    gh(["-H", "Accept: application/vnd.github.diff", `repos/${repo}/pulls/${number}`]),
  );
  writeFileSync(
    join(temp, "issues.jsonl"),
    issues.map((issue) => `${JSON.stringify(issue)}\n`).join(""),
  );
  console.log(
    `Collected the diff and ${issues.length} linked issue(s): ${numbers.join(", ") || "none"}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env);
}
