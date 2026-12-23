import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const TRUSTED_ASSOCIATIONS = ["OWNER", "MEMBER", "COLLABORATOR"];
export const WRITE_PERMISSIONS = ["admin", "maintain", "write"];

const PROTECTED = [
  /^\.git\//,
  /^\.github\//,
  /^\.opencode\//,
  /^\.release-please/,
  /^opencode\.json$/,
  /^REVIEW\.md$/,
  /^AGENTS\.md$/,
  /^docs\/agents\//,
  /^mise\.(toml|lock)$/,
  /^hk\.pkl$/,
];
export const CONFIG_FILES = /^(opencode\.json|AGENTS\.md|\.opencode\/.*|docs\/agents\/.*)$/;
const SPEC_COMMANDS = /^(implement-spec|to-spec|to-tickets|docs)\b/;

export function protectedViolations(paths) {
  return paths.filter((path) => PROTECTED.some((pattern) => pattern.test(path)));
}

export function parsePullRequestCommand(body) {
  const text = (body ?? "").replace(/\r/g, "");
  if (!text.startsWith("/oc ")) return null;
  const prompt = text.slice(4).trim();
  if (!prompt || SPEC_COMMANDS.test(prompt)) return null;
  return { prompt };
}

export function parseImplementCommand(body) {
  const match = /^\/oc implement-spec #([1-9][0-9]*)$/.exec((body ?? "").replace(/\r/g, "").trim());
  return match ? { spec: Number(match[1]) } : null;
}

export function parseStatus(output) {
  const entries = output.split("\0").filter(Boolean);
  const changes = [];
  for (let index = 0; index < entries.length; index += 1) {
    const status = entries[index].slice(0, 2);
    const path = entries[index].slice(3);
    if (status[0] === "R" || status[0] === "C") {
      changes.push({ status, path }, { status, path: entries[(index += 1)] });
    } else {
      changes.push({ status, path });
    }
  }
  return changes;
}

export function changedPaths(output) {
  return parseStatus(output)
    .filter((change) => !(change.status === "??" && change.path.startsWith(".opencode/")))
    .map((change) => change.path);
}

export function extractJson(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end < start) throw new Error("The agent answer contains no JSON object");
  return JSON.parse(text.slice(start, end + 1));
}

export function commandRun(command, args, options = {}) {
  return execFileSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options });
}

export function gh(args, options = {}) {
  return commandRun("gh", args, options);
}

export function ghApi(args, options = {}) {
  return gh(["api", ...args], options);
}

export function filesChangedByPullRequest(repository, number) {
  return JSON.parse(
    ghApi(["--paginate", "--slurp", `repos/${repository}/pulls/${number}/files?per_page=100`]),
  )
    .flat()
    .flatMap((file) => [file.filename, file.previous_filename].filter(Boolean));
}

export function assertGitConfigUnchanged(env) {
  const expected = env.GIT_CONFIG_SHA;
  if (!expected) throw new Error("GIT_CONFIG_SHA is required to detect changes of .git/config");
  const actual = createHash("sha256")
    .update(
      readFileSync(join(commandRun("git", ["rev-parse", "--absolute-git-dir"]).trim(), "config")),
    )
    .digest("hex");
  if (actual !== expected) throw new Error(".git/config changed during the agent run");
}

export function workingTreePaths() {
  return changedPaths(
    commandRun("git", ["status", "--porcelain=v1", "-z", "--untracked-files=all"]),
  );
}

export function commitAndPush({ message, remoteRef, expectedRemoteSha }) {
  if (expectedRemoteSha) {
    const remote = commandRun("git", ["ls-remote", "origin", `refs/heads/${remoteRef}`]).split(
      "\t",
    )[0];
    if (remote && remote !== expectedRemoteSha) {
      throw new Error(`Branch ${remoteRef} moved from ${expectedRemoteSha} to ${remote}`);
    }
  }
  commandRun("git", ["add", "-A", "--", ".", ":(exclude).opencode"]);
  commandRun("git", [
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "user.name=OpenCode",
    "-c",
    "user.email=opencode@users.noreply.github.com",
    "commit",
    "-m",
    message,
  ]);
  commandRun("git", [
    "-c",
    "core.hooksPath=/dev/null",
    "push",
    "origin",
    `HEAD:refs/heads/${remoteRef}`,
  ]);
  return commandRun("git", ["rev-parse", "HEAD"]).trim();
}

export function conventionalSubject(prefix, title, fallbackNumber) {
  const match = /\(#(\d+)\)\s*$/.exec(title ?? "");
  return `${prefix} (#${match ? match[1] : fallbackNumber})`;
}
