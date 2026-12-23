import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";

export const MODEL_STEP = "Run independent review";
export const DEFAULT_LIMIT = 3;

export function parseLimit(value) {
  if (value === undefined || value === "") return DEFAULT_LIMIT;
  if (!/^\d+$/.test(value))
    throw new Error(`REVIEW_RUN_LIMIT must be a non-negative integer, got "${value}"`);
  return Number(value);
}

export function belongsToPullRequest(run, { number, headRef }) {
  const linked = run.pull_requests ?? [];
  if (linked.length > 0) return linked.some((pr) => pr.number === number);
  return run.head_branch === headRef;
}

export function usedModel(job) {
  return (job.steps ?? []).some(
    (step) =>
      step.name === MODEL_STEP &&
      (step.status === "in_progress" ||
        (step.status === "completed" && step.conclusion !== "skipped")),
  );
}

export function decide({ used, limit }) {
  return { allowed: used < limit, used, limit };
}

export function exhaustedMessage({ used, limit, sha, runUrl }) {
  return [
    `Лимит авторевью исчерпан: для этого PR уже выполнено ${used} из ${limit} запусков модели.`,
    "Модель не вызывалась, новых замечаний нет.",
    "",
    `- SHA: \`${sha}\``,
    `- Журнал отказа: ${runUrl}`,
    "",
    "Чтобы продолжить, мейнтейнер увеличивает переменную репозитория `REVIEW_RUN_LIMIT` и перезапускает проверку.",
  ].join("\n");
}

function gh(args) {
  return execFileSync("gh", ["api", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function paginate(path) {
  return JSON.parse(gh(["--paginate", "--slurp", path]));
}

function listJobs(repo, runId, attempt) {
  const pages = JSON.parse(
    gh([
      "--paginate",
      "--slurp",
      `repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`,
    ]),
  );
  return pages.flatMap((page) => page.jobs);
}

export function countModelRuns({ runs, jobsFor, current, pullRequest }) {
  let used = 0;
  for (const run of runs) {
    if (!belongsToPullRequest(run, pullRequest)) continue;
    for (let attempt = 1; attempt <= run.run_attempt; attempt += 1) {
      if (run.id === current.runId && attempt >= current.attempt) continue;
      if (jobsFor(run.id, attempt).some(usedModel)) used += 1;
    }
  }
  return used;
}

function main(env) {
  const repo = env.GITHUB_REPOSITORY;
  const number = Number(env.PR_NUMBER);
  const sha = env.HEAD_SHA;
  const runUrl = `${env.GITHUB_SERVER_URL}/${repo}/actions/runs/${env.GITHUB_RUN_ID}/attempts/${env.GITHUB_RUN_ATTEMPT}`;
  const limit = parseLimit(env.REVIEW_RUN_LIMIT);

  const workflowFile = basename(env.GITHUB_WORKFLOW_REF.split("@")[0]);
  const runs = paginate(
    `repos/${repo}/actions/workflows/${workflowFile}/runs?event=pull_request&per_page=100`,
  ).flatMap((page) => page.workflow_runs);
  const used = countModelRuns({
    runs,
    jobsFor: (runId, attempt) => listJobs(repo, runId, attempt),
    current: { runId: Number(env.GITHUB_RUN_ID), attempt: Number(env.GITHUB_RUN_ATTEMPT) },
    pullRequest: { number, headRef: env.HEAD_REF },
  });
  const verdict = decide({ used, limit });

  appendFileSync(env.GITHUB_OUTPUT, `allowed=${verdict.allowed}\nused=${used}\nlimit=${limit}\n`);
  console.log(`Review model runs for PR #${number}: ${used} of ${limit} used`);
  if (verdict.allowed) return 0;

  const message = exhaustedMessage({ used, limit, sha, runUrl });
  appendFileSync(env.GITHUB_STEP_SUMMARY, `${message}\n`);
  console.log(
    `::error title=Review budget exhausted::${used}/${limit} runs used for ${sha}. Model was not called. ${runUrl}`,
  );
  execFileSync(
    "gh",
    [
      "api",
      `repos/${repo}/issues/${number}/comments`,
      "--method",
      "POST",
      "--raw-field",
      `body=${message}`,
    ],
    { stdio: "ignore" },
  );
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.env);
}
