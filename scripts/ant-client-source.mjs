import { spawnSync } from "node:child_process";

const github = "https://github.com/WithAutonomi/ant-client";
const gitlab = "https://gitlab.com/autonomi/ant-client";
export const releaseRepository = github;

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
