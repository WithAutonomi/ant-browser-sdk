import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const github = "https://github.com/WithAutonomi/ant-client";
const gitlab = "https://gitlab.com/autonomi/ant-client";
export const releaseRepository = gitlab;
export const releaseBranch = "main";

// Never write an arbitrary origin to the package. It can contain credentials,
// an unrelated fork, a private hostname or an absolute path.
export function checkoutRepository(cwd) {
  const { status, stdout } = spawnSync("git", ["remote", "get-url", "origin"], { cwd, encoding: "utf8" });
  if (status !== 0) return "local";
  const origin = stdout.trim().replace(/\/$/u, "").replace(/\.git$/u, "");
  for (const repository of [github, gitlab]) {
    const { host, pathname } = new URL(repository);
    if ([repository, `git@${host}:${pathname.slice(1)}`, `ssh://git@${host}${pathname}`].includes(origin)) {
      return repository;
    }
  }
  return "local";
}

// Fetch only the trusted branch's history. A revision from the package is
// compared as data and never used as a fetch ref or passed to the Git CLI.
export function isOnMain(remote, revision) {
  const cwd = mkdtempSync(join(tmpdir(), "ant-client-verify-"));
  const git = (...args) => execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 16 * 1024 * 1024,
  });
  try {
    git("init", "--quiet", "--bare");
    git("remote", "add", "origin", remote);
    git("fetch", "--quiet", "--filter=tree:0", "--no-tags", "origin", `refs/heads/${releaseBranch}`);
    return git("rev-list", "FETCH_HEAD").split("\n").includes(revision);
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}
