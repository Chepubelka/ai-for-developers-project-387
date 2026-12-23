import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function scenariosOf(report) {
  const found = [];
  const visit = (suite, file) => {
    for (const spec of suite.specs ?? []) {
      const finals = (spec.tests ?? []).map((test) => test.results?.at(-1)?.status ?? test.status);
      const status =
        finals.length > 0 && finals.every((value) => value === "passed")
          ? "passed"
          : (finals.find((value) => value !== "passed") ?? "failed");
      found.push({ file: spec.file ?? file, title: spec.title, status });
    }
    for (const child of suite.suites ?? []) visit(child, child.file ?? file);
  };
  for (const suite of report.suites ?? []) visit(suite, suite.file);
  return found;
}

export function summarize(
  report,
  { headSha, checkedOutSha, playwrightOutcome, runUrl, generatedAt },
) {
  const scenarios = scenariosOf(report);
  const passed =
    scenarios.length > 0 &&
    scenarios.every((scenario) => scenario.status === "passed") &&
    (report.errors ?? []).length === 0 &&
    playwrightOutcome === "success";
  return {
    result: passed && headSha === checkedOutSha ? "passed" : "failed",
    headSha,
    checkedOutSha,
    playwrightOutcome,
    runUrl,
    generatedAt,
    scenarios,
  };
}

export function verifyArtifact(artifact, currentHeadSha) {
  if (artifact.headSha !== currentHeadSha) {
    return {
      ok: false,
      reason: `Artifact SHA ${artifact.headSha} is not the current head ${currentHeadSha}`,
    };
  }
  if (artifact.checkedOutSha !== artifact.headSha) {
    return {
      ok: false,
      reason: `Checked out ${artifact.checkedOutSha}, not the head ${artifact.headSha}`,
    };
  }
  if (!Array.isArray(artifact.scenarios) || artifact.scenarios.length === 0) {
    return { ok: false, reason: "Browser check artifact lists no scenarios" };
  }
  if (artifact.result !== "passed")
    return { ok: false, reason: `Browser check result is ${artifact.result}` };
  return {
    ok: true,
    reason: `Browser check passed ${artifact.scenarios.length} scenario(s) on ${currentHeadSha}`,
  };
}

function main(env, [reportPath, outputPath]) {
  const artifact = summarize(JSON.parse(readFileSync(reportPath, "utf8")), {
    headSha: env.HEAD_SHA,
    checkedOutSha: env.CHECKED_OUT_SHA,
    playwrightOutcome: env.PLAYWRIGHT_OUTCOME,
    runUrl: `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`,
    generatedAt: new Date().toISOString(),
  });
  writeFileSync(outputPath, `${JSON.stringify(artifact, null, 2)}\n`);
  console.log(
    `Browser check ${artifact.result} for ${artifact.headSha}: ${artifact.scenarios.length} scenario(s)`,
  );
  return artifact.result === "passed" ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.env, process.argv.slice(2));
}
