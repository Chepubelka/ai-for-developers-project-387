import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import { issueRecord, linkedIssueNumbers } from "../.github/scripts/collect-context.mjs";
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
  assert.equal(job["timeout-minutes"], 30);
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

const step = (name) => job.steps.find((candidate) => candidate.name === name);

test("the run limit step runs the budget script and cannot be bypassed", () => {
  const names = job.steps.map((candidate) => candidate.name);
  const budget = names.indexOf("Check the review run limit");
  const model = names.indexOf(MODEL_STEP);
  assert.ok(budget >= 0 && model > budget, "the budget step must precede the model step");
  assert.match(job.steps[budget].run, /review-budget\.mjs/);
  assert.notEqual(job.steps[budget]["continue-on-error"], true);
  assert.equal(job.steps[budget].if, undefined);
  assert.equal(job.steps[model].if, undefined, "a failed budget step must be the only gate");
  assert.equal(job.steps[model]["timeout-minutes"], 25);
});

test("the model gets REVIEW.md, linked issues and no GitHub token", () => {
  const model = step(MODEL_STEP);
  assert.equal(model.env.GH_TOKEN, undefined);
  assert.equal(model["working-directory"], undefined);
  assert.match(
    model.run,
    /^cd "\$TOOLS"$/m,
    "OpenCode must start in the trusted checkout, not in the PR head",
  );
  assert.match(model.run, /cat "\$TOOLS\/REVIEW\.md"/);
  assert.match(model.run, /issues\.jsonl/);
  assert.match(model.run, /pr\.diff/);
  assert.match(model.run, /--agent pr-review/);
  assert.match(step("Collect the diff and linked issues").run, /collect-context\.mjs/);
  assert.match(step("Publish the review").run, /post-review\.mjs/);
});

test("criteria, config and scripts come from the base branch, not the pull request", () => {
  const [head, base] = job.steps.filter((candidate) =>
    candidate.uses?.startsWith("actions/checkout"),
  );
  assert.match(head.with.ref, /pull_request\.head\.sha/);
  assert.match(base.with.ref, /pull_request\.base\.sha/);
  assert.equal(base.with.path, "trusted");
  assert.match(step("Select trusted review tooling").run, /REVIEW\.md opencode\.json/);
  for (const name of [
    "Check the review run limit",
    "Collect the diff and linked issues",
    "Publish the review",
  ]) {
    assert.match(step(name).run, /"\$TOOLS\/\.github\/scripts\//, name);
  }
});

test("linked issues are found in the title, body and commits without the PR itself", () => {
  const texts = [
    "feat: hide days (#11)",
    "Refs #6\nCloses #14\nCloses #15, #11",
    "test: more (#15) #18 #1a",
  ];
  assert.deepEqual(linkedIssueNumbers(texts, 18), [6, 11, 14, 15]);
  assert.deepEqual(linkedIssueNumbers(texts, 18, 2), [6, 11]);
  assert.deepEqual(linkedIssueNumbers(["no references"], 18), []);
});

test("pull requests are not treated as issues and long bodies are cut", () => {
  assert.equal(issueRecord({ number: 3, title: "PR", pull_request: {} }), null);
  const record = issueRecord({ number: 11, title: "Spec", state: "open", body: "x".repeat(30000) });
  assert.equal(record.body.length, 20000);
  assert.equal(issueRecord({ number: 12, title: "Empty", state: "open", body: null }).body, "");
});

const fakeGh = `#!/usr/bin/env node
import { appendFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(process.env.FAKE_GH_LOG, JSON.stringify(args) + "\\n");
const path = args.find((arg) => arg.startsWith("repos/"));
const model = { name: "Run independent review", status: "completed", conclusion: "success" };
if (path.includes("/runs?")) {
  const runs = [1, 2].map((id) => ({ id, run_attempt: 1, pull_requests: [{ number: 7 }] }));
  console.log(JSON.stringify([{ workflow_runs: runs }]));
} else if (path.includes("/jobs")) {
  console.log(JSON.stringify([{ jobs: [{ steps: [model] }] }]));
}
`;

async function runBudget(limit) {
  const dir = await mkdtemp(join(tmpdir(), "review-budget-"));
  await writeFile(join(dir, "gh"), fakeGh);
  await chmod(join(dir, "gh"), 0o755);
  const files = {
    out: join(dir, "output"),
    summary: join(dir, "summary"),
    log: join(dir, "gh.log"),
  };
  await Promise.all(Object.values(files).map((file) => writeFile(file, "")));
  const result = spawnSync(
    process.execPath,
    [new URL("../.github/scripts/review-budget.mjs", import.meta.url).pathname],
    {
      encoding: "utf8",
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        FAKE_GH_LOG: files.log,
        GITHUB_REPOSITORY: "o/r",
        GITHUB_SERVER_URL: "https://github.com",
        GITHUB_RUN_ID: "99",
        GITHUB_RUN_ATTEMPT: "1",
        GITHUB_WORKFLOW_REF: "o/r/.github/workflows/opencode-review.yml@refs/pull/7/merge",
        GITHUB_OUTPUT: files.out,
        GITHUB_STEP_SUMMARY: files.summary,
        PR_NUMBER: "7",
        HEAD_SHA: "abc123",
        HEAD_REF: "feat/x",
        REVIEW_RUN_LIMIT: limit,
      },
    },
  );
  const read = (file) => readFile(file, "utf8");
  return {
    result,
    output: await read(files.out),
    summary: await read(files.summary),
    calls: await read(files.log),
  };
}

test("the budget script refuses with a comment, a summary and a failing exit code once the limit is used", async () => {
  const { result, output, summary, calls } = await runBudget("2");
  assert.equal(result.status, 1);
  assert.match(output, /allowed=false/);
  assert.match(output, /used=2/);
  assert.match(summary, /Лимит авторевью исчерпан/);
  assert.match(summary, /abc123/);
  assert.match(summary, /actions\/runs\/99\/attempts\/1/);
  assert.match(result.stdout, /::error title=Review budget exhausted::2\/2 runs used for abc123/);
  assert.match(calls, /repos\/o\/r\/issues\/7\/comments/);
});

const fakePostGh = `#!/usr/bin/env node
import { appendFileSync, readFileSync } from "node:fs";
const args = process.argv.slice(2);
const stdin = readFileSync(0, "utf8");
appendFileSync(process.env.FAKE_GH_LOG, JSON.stringify({ args, payload: JSON.parse(stdin) }) + "\\n");
if (process.env.FAKE_GH_REJECT_INLINE && JSON.parse(stdin).comments.length > 0) process.exit(1);
`;

const reviewDiff = [
  "diff --git a/web/src/a.tsx b/web/src/a.tsx",
  "--- a/web/src/a.tsx",
  "+++ b/web/src/a.tsx",
  "@@ -1,2 +1,3 @@",
  " keep",
  "+new",
  " tail",
].join("\n");

async function runPost(findings, { rejectInline = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "post-review-"));
  await writeFile(join(dir, "gh"), fakePostGh);
  await chmod(join(dir, "gh"), 0o755);
  await writeFile(
    join(dir, "opencode-answer.md"),
    JSON.stringify({ summary: "Итог", spec: "", findings }),
  );
  await writeFile(join(dir, "pr.diff"), reviewDiff);
  const log = join(dir, "gh.log");
  await writeFile(log, "");
  const result = spawnSync(
    process.execPath,
    [new URL("../.github/scripts/post-review.mjs", import.meta.url).pathname],
    {
      encoding: "utf8",
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        FAKE_GH_LOG: log,
        ...(rejectInline && { FAKE_GH_REJECT_INLINE: "1" }),
        RUNNER_TEMP: dir,
        GITHUB_REPOSITORY: "o/r",
        GITHUB_SERVER_URL: "https://github.com",
        GITHUB_RUN_ID: "99",
        PR_NUMBER: "7",
        HEAD_SHA: "abc123",
      },
    },
  );
  const calls = (await readFile(log, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  return { result, calls };
}

test("a blocking finding is posted as a line comment on the head SHA and fails the check", async () => {
  const { result, calls } = await runPost([finding({ path: "web/src/a.tsx", line: 2 })]);
  assert.equal(result.status, 1);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args.slice(0, 2), ["api", "repos/o/r/pulls/7/reviews"]);
  assert.equal(calls[0].payload.commit_id, "abc123");
  assert.equal(calls[0].payload.event, "COMMENT");
  assert.deepEqual(
    calls[0].payload.comments.map((c) => [c.path, c.line, c.side]),
    [["web/src/a.tsx", 2, "RIGHT"]],
  );
  assert.match(result.stdout, /::error title=Independent review::1 blocking/);
});

test("minor findings and an empty review are posted without failing the check", async () => {
  const minor = await runPost([finding({ severity: "minor", path: "web/src/a.tsx", line: 2 })]);
  assert.equal(minor.result.status, 0);
  assert.equal(minor.calls[0].payload.comments.length, 1);
  const clean = await runPost([]);
  assert.equal(clean.result.status, 0);
  assert.match(clean.calls[0].payload.body, /Блокирующих замечаний нет/);
});

test("when GitHub rejects line comments the review is reposted with them inside the body", async () => {
  const { result, calls } = await runPost([finding({ path: "web/src/a.tsx", line: 2 })], {
    rejectInline: true,
  });
  assert.equal(result.status, 1);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].payload.comments.length, 0);
  assert.match(calls[1].payload.body, /web\/src\/a\.tsx:2/);
  assert.match(calls[1].payload.body, /Нет теста/);
});

test("the budget script allows a run below the limit without commenting", async () => {
  const { result, output, calls } = await runBudget("3");
  assert.equal(result.status, 0);
  assert.match(output, /allowed=true/);
  assert.doesNotMatch(calls, /comments/);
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

test("release-please requires the agent token and never falls back to GITHUB_TOKEN", async () => {
  const release = parse(await read(".github/workflows/release-please.yml"));
  const steps = release.jobs.release.steps;
  const guard = steps.find((step) => step.name === "Require the agent token");
  const action = steps.find((step) => step.uses?.startsWith("googleapis/release-please-action"));
  assert.ok(
    steps.indexOf(guard) < steps.indexOf(action),
    "the guard must run before release-please",
  );
  assert.match(guard.run, /-z "\$AGENT_GITHUB_TOKEN"[\s\S]*exit 1/);
  assert.equal(action.with.token, "${{ secrets.AGENT_GITHUB_TOKEN }}");
});
