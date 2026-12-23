import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import {
  scenariosOf,
  summarize,
  verifyArtifact,
} from "../.github/scripts/browser-check-report.mjs";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const workflow = parse(await read(".github/workflows/browser-check.yml"));
const job = workflow.jobs["browser-check"];

const report = {
  suites: [
    {
      file: "booking.spec.mjs",
      specs: [{ title: "main flow", ok: true, tests: [{ results: [{ status: "passed" }] }] }],
      suites: [
        {
          title: "adjacent",
          specs: [
            {
              title: "conflict keeps the filter",
              ok: true,
              tests: [{ results: [{ status: "passed" }] }],
            },
          ],
        },
      ],
    },
  ],
};
const context = {
  headSha: "abc",
  checkedOutSha: "abc",
  playwrightOutcome: "success",
  runUrl: "https://example.test/run",
  generatedAt: "now",
};

test("every nested scenario is listed with its status and file", () => {
  assert.deepEqual(scenariosOf(report), [
    { file: "booking.spec.mjs", title: "main flow", status: "passed" },
    { file: "booking.spec.mjs", title: "conflict keeps the filter", status: "passed" },
  ]);
});

test("the artifact records the head SHA, the checkout SHA and the run link", () => {
  const artifact = summarize(report, context);
  assert.equal(artifact.result, "passed");
  assert.equal(artifact.headSha, "abc");
  assert.equal(artifact.checkedOutSha, "abc");
  assert.equal(artifact.runUrl, "https://example.test/run");
  assert.equal(artifact.scenarios.length, 2);
});

test("a failed scenario, no scenarios or a checkout of another SHA fail the check", () => {
  const failed = structuredClone(report);
  failed.suites[0].specs[0] = {
    title: "main flow",
    ok: false,
    tests: [{ results: [{ status: "failed" }] }],
  };
  assert.equal(summarize(failed, context).result, "failed");
  assert.equal(summarize({ suites: [] }, context).result, "failed");
  assert.equal(summarize(report, { ...context, checkedOutSha: "other" }).result, "failed");
});

test("skipped and fixme scenarios are not counted as passed, a retried scenario is judged by its final result", () => {
  const withStatus = (status, ok) => ({
    suites: [{ file: "a.spec.mjs", specs: [{ title: "s", ok, tests: [{ status, results: [] }] }] }],
  });
  const skipped = {
    suites: [
      {
        file: "a.spec.mjs",
        specs: [
          {
            title: "skipped",
            ok: true,
            tests: [{ status: "skipped", results: [{ status: "skipped" }] }],
          },
        ],
      },
    ],
  };
  assert.deepEqual(
    scenariosOf(skipped).map((s) => s.status),
    ["skipped"],
  );
  assert.equal(summarize(skipped, context).result, "failed");
  assert.equal(summarize(withStatus("skipped", true), context).result, "failed");
  const retried = {
    suites: [
      {
        file: "a.spec.mjs",
        specs: [
          {
            title: "flaky",
            ok: true,
            tests: [{ status: "flaky", results: [{ status: "failed" }, { status: "passed" }] }],
          },
        ],
      },
    ],
  };
  assert.equal(summarize(retried, context).result, "passed");
});

test("a Playwright failure or a top-level error fails the check even when listed scenarios passed", () => {
  assert.equal(summarize(report, { ...context, playwrightOutcome: "failure" }).result, "failed");
  assert.equal(summarize(report, { ...context, playwrightOutcome: undefined }).result, "failed");
  assert.equal(
    summarize({ ...report, errors: [{ message: "worker crashed" }] }, context).result,
    "failed",
  );
});

test("verification accepts only a passed artifact for the current head", () => {
  const artifact = summarize(report, context);
  assert.equal(verifyArtifact(artifact, "abc").ok, true);
  assert.match(verifyArtifact(artifact, "def").reason, /not the current head def/);
  assert.equal(verifyArtifact({ ...artifact, checkedOutSha: "x" }, "abc").ok, false);
  assert.equal(verifyArtifact({ ...artifact, result: "failed" }, "abc").ok, false);
});

test("the workflow tests the exact head SHA and publishes a SHA-named artifact even after failures", () => {
  assert.deepEqual(Object.keys(workflow.on), ["pull_request"]);
  assert.equal(job["timeout-minutes"], 15);
  assert.equal(workflow.concurrency["cancel-in-progress"], true);
  assert.deepEqual(workflow.permissions, { contents: "read" });
  const checkout = job.steps.find((step) => step.uses?.startsWith("actions/checkout"));
  assert.match(checkout.with.ref, /pull_request\.head\.sha/);
  const upload = job.steps.find((step) => step.uses?.startsWith("actions/upload-artifact"));
  assert.match(
    upload.with.name,
    /browser-check-\$\{\{ github\.event\.pull_request\.head\.sha \}\}/,
  );
  assert.equal(upload.if, "always()");
  const scenarios = job.steps.find((step) => step.id === "scenarios");
  assert.equal(scenarios["continue-on-error"], true);
  const reporting = job.steps.find((step) => step.name === "Write the browser check artifact");
  assert.match(reporting.run, /"\$REPORT_SCRIPT"/);
  assert.equal(reporting.env.PLAYWRIGHT_OUTCOME, "${{ steps.scenarios.outcome }}");
});

test("the reporting script comes from the base branch with a warned fallback", () => {
  const base = job.steps.find((step) => step.with?.path === "trusted");
  assert.match(base.with.ref, /pull_request\.base\.sha/);
  const select = job.steps.find((step) => step.run?.includes("REPORT_SCRIPT="));
  assert.match(select.run, /trusted\/\.github\/scripts\/browser-check-report\.mjs/);
  assert.match(select.run, /::warning::/);
});

const script = (path) => new URL(`../.github/scripts/${path}`, import.meta.url).pathname;

test("the report CLI writes the artifact and exits with the verdict", async () => {
  const dir = await mkdtemp(join(tmpdir(), "browser-report-"));
  await writeFile(join(dir, "playwright.json"), JSON.stringify(report));
  const env = {
    HEAD_SHA: "abc",
    CHECKED_OUT_SHA: "abc",
    PLAYWRIGHT_OUTCOME: "success",
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_REPOSITORY: "o/r",
    GITHUB_RUN_ID: "5",
  };
  const run = (extra) =>
    spawnSync(
      process.execPath,
      [script("browser-check-report.mjs"), join(dir, "playwright.json"), join(dir, "out.json")],
      {
        encoding: "utf8",
        env: { ...env, ...extra },
      },
    );
  assert.equal(run({}).status, 0);
  const artifact = JSON.parse(await readFile(join(dir, "out.json"), "utf8"));
  assert.equal(artifact.result, "passed");
  assert.equal(artifact.runUrl, "https://github.com/o/r/actions/runs/5");
  assert.equal(run({ PLAYWRIGHT_OUTCOME: "failure" }).status, 1);
  assert.equal(JSON.parse(await readFile(join(dir, "out.json"), "utf8")).result, "failed");
});

const fakeGh = `#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
if (args[0] === "pr") console.log(process.env.FAKE_HEAD);
else if (args[0] === "run" && args[1] === "list") {
  console.log(JSON.stringify(process.env.FAKE_NO_RUN ? [] : [{ databaseId: 5, conclusion: process.env.FAKE_CONCLUSION, event: "pull_request" }]));
  if (!args.includes(process.env.FAKE_HEAD)) process.exit(3);
} else if (args[0] === "run" && args[1] === "download") {
  if (args[args.indexOf("--name") + 1] !== "browser-check-" + process.env.FAKE_HEAD) process.exit(4);
  const dir = args[args.indexOf("--dir") + 1];
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "browser-check.json"), process.env.FAKE_ARTIFACT);
}
`;

async function runVerify({ head, artifact, noRun = false, conclusion = "success" }) {
  const dir = await mkdtemp(join(tmpdir(), "browser-verify-"));
  await writeFile(join(dir, "gh"), fakeGh);
  await chmod(join(dir, "gh"), 0o755);
  return spawnSync(process.execPath, [script("verify-browser-artifact.mjs"), "21"], {
    encoding: "utf8",
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      FAKE_HEAD: head,
      FAKE_ARTIFACT: JSON.stringify(artifact),
      FAKE_CONCLUSION: conclusion,
      ...(noRun && { FAKE_NO_RUN: "1" }),
    },
  });
}

test("the verify CLI accepts an artifact for the current head and refuses a stale or missing one", async () => {
  const artifact = summarize(report, context);
  const ok = await runVerify({ head: "abc", artifact });
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /OK: Browser check passed 2 scenario\(s\) on abc/);
  assert.match(ok.stdout, /https:\/\/example\.test\/run/);

  const stale = await runVerify({ head: "def", artifact });
  assert.equal(stale.status, 1);
  assert.match(stale.stdout, /FAIL: Artifact SHA abc is not the current head def/);

  const missing = await runVerify({ head: "abc", artifact, noRun: true });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /No browser check run found for head abc/);

  const failed = await runVerify({ head: "abc", artifact: { ...artifact, result: "failed" } });
  assert.equal(failed.status, 1);

  const cancelled = await runVerify({ head: "abc", artifact, conclusion: "cancelled" });
  assert.equal(cancelled.status, 1);
  assert.match(cancelled.stderr, /concluded cancelled/);

  const empty = await runVerify({ head: "abc", artifact: { ...artifact, scenarios: [] } });
  assert.equal(empty.status, 1);
  assert.match(empty.stdout, /lists no scenarios/);
});
