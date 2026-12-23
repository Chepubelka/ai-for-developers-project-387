import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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
  const report = job.steps.find((step) => step.name === "Write the browser check artifact");
  assert.match(report.run, /browser-check-report\.mjs/);
});
