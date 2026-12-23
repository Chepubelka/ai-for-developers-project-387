import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { verifyArtifact } from "./browser-check-report.mjs";

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8" });
}

function main([pullRequest]) {
  if (!/^\d+$/.test(pullRequest ?? ""))
    throw new Error("Usage: verify-browser-artifact.mjs <pull request number>");
  const headSha = gh([
    "pr",
    "view",
    pullRequest,
    "--json",
    "headRefOid",
    "--jq",
    ".headRefOid",
  ]).trim();
  const runs = JSON.parse(
    gh([
      "run",
      "list",
      "--workflow",
      "browser-check.yml",
      "--commit",
      headSha,
      "--json",
      "databaseId,conclusion,event",
      "--limit",
      "5",
    ]),
  ).filter((run) => run.event === "pull_request");
  if (runs.length === 0) {
    console.error(`No browser check run found for head ${headSha}`);
    return 1;
  }
  if (runs[0].conclusion !== "success") {
    console.error(
      `Browser check run ${runs[0].databaseId} for head ${headSha} concluded ${runs[0].conclusion || "unfinished"}`,
    );
    return 1;
  }
  const directory = mkdtempSync(join(tmpdir(), "browser-check-"));
  gh([
    "run",
    "download",
    String(runs[0].databaseId),
    "--name",
    `browser-check-${headSha}`,
    "--dir",
    directory,
  ]);
  const artifact = JSON.parse(readFileSync(join(directory, "browser-check.json"), "utf8"));
  const verdict = verifyArtifact(artifact, headSha);
  console.log(`${verdict.ok ? "OK" : "FAIL"}: ${verdict.reason}\nRun: ${artifact.runUrl}`);
  return verdict.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
