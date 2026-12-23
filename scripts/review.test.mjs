import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parse } from "yaml";
import {
  MODEL_STEP,
  belongsToPullRequest,
  countModelRuns,
  decide,
  exhaustedMessage,
  parseLimit,
  usedModel,
} from "../.github/scripts/review-budget.mjs";
import { buildReview, parseAnswer, reviewableLines } from "../.github/scripts/post-review.mjs";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const workflow = parse(await read(".github/workflows/opencode-review.yml"));
const job = workflow.jobs.review;

const modelJob = (conclusion, status = "completed") => ({
  steps: [{ name: MODEL_STEP, status, conclusion }],
});
const run = (id, extra = {}) => ({ id, run_attempt: 1, pull_requests: [{ number: 7 }], ...extra });
const pullRequest = { number: 7, headRef: "feat/x" };
const count = (runs, jobs, current = { runId: 99, attempt: 1 }) =>
  countModelRuns({
    runs,
    jobsFor: (runId, attempt) => jobs[`${runId}/${attempt}`] ?? [],
    current,
    pullRequest,
  });

test("the review limit defaults to three and rejects malformed values", () => {
  assert.equal(parseLimit(undefined), 3);
  assert.equal(parseLimit(""), 3);
  assert.equal(parseLimit("0"), 0);
  assert.equal(parseLimit("5"), 5);
  assert.throws(() => parseLimit("-1"));
  assert.throws(() => parseLimit("many"));
});

test("only runs that started the model step consume the budget", () => {
  assert.equal(usedModel(modelJob("success")), true);
  assert.equal(usedModel(modelJob("failure")), true);
  assert.equal(usedModel(modelJob("cancelled")), true);
  assert.equal(usedModel(modelJob(null, "in_progress")), true);
  assert.equal(usedModel(modelJob("skipped")), false);
  assert.equal(usedModel(modelJob(null, "pending")), false);
  assert.equal(
    usedModel({
      steps: [{ name: "Check the review run limit", status: "completed", conclusion: "failure" }],
    }),
    false,
  );
});

test("runs are matched to the pull request, not to a reused branch name", () => {
  assert.equal(belongsToPullRequest(run(1), pullRequest), true);
  assert.equal(
    belongsToPullRequest(
      run(1, { pull_requests: [{ number: 6 }], head_branch: "feat/x" }),
      pullRequest,
    ),
    false,
  );
  assert.equal(
    belongsToPullRequest(run(1, { pull_requests: [], head_branch: "feat/x" }), pullRequest),
    true,
  );
  assert.equal(
    belongsToPullRequest(run(1, { pull_requests: [], head_branch: "other" }), pullRequest),
    false,
  );
});

test("the budget counts earlier attempts and ignores the current one and refused runs", () => {
  const runs = [
    run(1, { run_attempt: 2 }),
    run(2),
    run(3),
    run(4, { pull_requests: [{ number: 8 }] }),
    run(99, { run_attempt: 3 }),
  ];
  const jobs = {
    "1/1": [modelJob("failure")],
    "1/2": [modelJob("success")],
    "2/1": [modelJob("skipped")],
    "3/1": [modelJob("cancelled")],
    "4/1": [modelJob("success")],
    "99/1": [modelJob("success")],
    "99/2": [modelJob("success")],
    "99/3": [modelJob("success")],
  };
  assert.equal(count(runs, jobs, { runId: 99, attempt: 3 }), 5);
  assert.equal(count(runs.slice(0, 3), jobs), 3);
});

test("the decision refuses once the limit is reached", () => {
  assert.deepEqual(decide({ used: 2, limit: 3 }), { allowed: true, used: 2, limit: 3 });
  assert.equal(decide({ used: 3, limit: 3 }).allowed, false);
  assert.equal(decide({ used: 0, limit: 0 }).allowed, false);
});

test("the refusal names the reason, the SHA and the log link", () => {
  const message = exhaustedMessage({
    used: 3,
    limit: 3,
    sha: "abc123",
    runUrl: "https://github.com/o/r/actions/runs/1",
  });
  assert.match(message, /Лимит авторевью исчерпан/);
  assert.match(message, /3 из 3/);
  assert.match(message, /abc123/);
  assert.match(message, /https:\/\/github\.com\/o\/r\/actions\/runs\/1/);
  assert.match(message, /Модель не вызывалась/);
});

const diff = [
  "diff --git a/web/src/a.tsx b/web/src/a.tsx",
  "--- a/web/src/a.tsx",
  "+++ b/web/src/a.tsx",
  "@@ -10,3 +10,4 @@ function a() {",
  " keep",
  "-old",
  "+new",
  "+added",
  " tail",
  "diff --git a/gone.txt b/gone.txt",
  "--- a/gone.txt",
  "+++ /dev/null",
  "@@ -1 +0,0 @@",
  "-bye",
].join("\n");

test("review comments are limited to lines present on the new side of the diff", () => {
  const files = reviewableLines(diff);
  assert.deepEqual([...files.get("web/src/a.tsx")], [10, 11, 12, 13]);
  assert.equal(files.has("gone.txt"), false);
});

const finding = (overrides) => ({
  severity: "major",
  path: "web/src/a.tsx",
  line: 11,
  title: "Нет теста",
  body: "Добавьте тест.",
  ...overrides,
});

test("model answers may be fenced and must have valid findings", () => {
  const answer = parseAnswer(
    `\`\`\`json\n${JSON.stringify({ summary: "ok", findings: [finding()] })}\n\`\`\``,
  );
  assert.equal(answer.findings.length, 1);
  assert.throws(() => parseAnswer("no json"));
  assert.throws(() => parseAnswer(JSON.stringify({ findings: [finding({ severity: "fatal" })] })));
  assert.throws(() => parseAnswer(JSON.stringify({ findings: [finding({ body: " " })] })));
  assert.equal(
    parseAnswer(JSON.stringify({ findings: [finding({ path: null, line: null })] })).findings[0]
      .path,
    null,
  );
});

test("findings become line comments or body notes and block on major severity", () => {
  const answer = parseAnswer(
    JSON.stringify({
      summary: "Итог",
      spec: "Основной сценарий покрыт",
      findings: [
        finding(),
        finding({ severity: "nit", line: 99, title: "Вне diff" }),
        finding({ severity: "minor", path: null, line: null, title: "Общее" }),
      ],
    }),
  );
  const review = buildReview({
    answer,
    files: reviewableLines(diff),
    sha: "abc123",
    runUrl: "https://example.test/run",
  });
  assert.deepEqual(
    review.comments.map((c) => [c.path, c.line, c.side]),
    [["web/src/a.tsx", 11, "RIGHT"]],
  );
  assert.equal(review.blocking, 1);
  assert.match(review.body, /Вне diff/);
  assert.match(review.body, /Общее/);
  assert.match(review.body, /Head SHA: `abc123`/);
  assert.match(review.body, /opencode-review:abc123/);

  const clean = buildReview({
    answer: { summary: "ok", spec: "", findings: [] },
    files: new Map(),
    sha: "abc",
    runUrl: "u",
  });
  assert.equal(clean.blocking, 0);
  assert.match(clean.body, /Блокирующих замечаний нет/);
});

test("the review workflow runs on pull_request with limits, cancellation and least privilege", () => {
  assert.deepEqual(Object.keys(workflow.on), ["pull_request"]);
  assert.equal(job["timeout-minutes"], 15);
  assert.equal(workflow.concurrency["cancel-in-progress"], true);
  assert.match(workflow.concurrency.group, /pull_request\.number/);
  assert.deepEqual(workflow.permissions, {});
  assert.deepEqual(job.permissions, {
    actions: "read",
    contents: "read",
    issues: "read",
    "pull-requests": "write",
  });
  assert.match(job.if, /head\.repo\.full_name == github\.repository/);
});

test("the run limit is checked before the model is called and the model gets no GitHub token", () => {
  const names = job.steps.map((step) => step.name);
  const budget = names.indexOf("Check the review run limit");
  const model = names.indexOf(MODEL_STEP);
  assert.ok(budget >= 0 && model > budget, "the budget step must precede the model step");
  assert.equal(job.steps[model].if, undefined, "a failed budget step must be the only gate");
  assert.equal(job.steps[model]["timeout-minutes"], 10);
  assert.equal(job.steps[model].env.GH_TOKEN, undefined);
  assert.match(job.steps[model].run, /cat REVIEW\.md/);
  assert.match(job.steps[model].run, /--agent pr-review/);
});

test("the reviewer profile is read-only", async () => {
  const profile = JSON.parse(await read("opencode.json")).agents["pr-review"];
  const allowed = profile.permissions
    .filter((rule) => rule.effect === "allow")
    .map((rule) => rule.action);
  assert.deepEqual(allowed.toSorted(), ["glob", "grep", "read"]);
  assert.deepEqual(profile.permissions[0], { action: "*", resource: "*", effect: "deny" });
});

test("the pull request template asks for checks, risk and rollback", async () => {
  const template = await read(".github/pull_request_template.md");
  for (const heading of ["## Проверки", "## Риск", "## Откат"])
    assert.ok(template.includes(heading), heading);
});

test("REVIEW.md defines calendar criteria and the response format the poster expects", async () => {
  const criteria = await read("REVIEW.md");
  for (const phrase of [
    "14 календарных дней",
    "Europe/Moscow",
    "slot_unavailable",
    "blocker",
    "major",
    "findings",
  ]) {
    assert.ok(criteria.includes(phrase), phrase);
  }
});
