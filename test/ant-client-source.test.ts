import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const script = new URL("../scripts/ant-client-source.mjs", import.meta.url);
const { checkoutRepository, isOnMain, releaseRepository, releaseBranch } = await import(script.href);

function testRepository() {
  const cwd = mkdtempSync(join(tmpdir(), "ant-source-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "--quiet", "--initial-branch=main");
  return { cwd, git, cleanup: () => rmSync(cwd, { force: true, recursive: true }) };
}

it("distinguishes official development checkouts without copying arbitrary origin URLs", ({ onTestFinished }) => {
  const { cwd, git, cleanup } = testRepository();
  onTestFinished(cleanup);
  expect(checkoutRepository(cwd)).toBe("local");
  git("remote", "add", "origin", "git@gitlab.com:autonomi/ant-client.git");
  expect(checkoutRepository(cwd)).toBe("https://gitlab.com/autonomi/ant-client");
  git("remote", "set-url", "origin", "https://github.com/WithAutonomi/ant-client.git");
  expect(checkoutRepository(cwd)).toBe("https://github.com/WithAutonomi/ant-client");
  for (const url of ["https://user:example@gitlab.com/autonomi/ant-client.git", "git@gitlab.com:fork/ant-client.git", cwd]) {
    git("remote", "set-url", "origin", url);
    expect(checkoutRepository(cwd)).toBe("local");
  }
});

it("uses the GitLab ant-client main branch for sync and verification", () => {
  expect(releaseRepository).toBe("https://gitlab.com/autonomi/ant-client");
  expect(releaseBranch).toBe("main");
});

it("accepts the main tip and ancestors but rejects other branches, tags and unknown revisions", ({ onTestFinished }) => {
  const { cwd, git, cleanup } = testRepository();
  onTestFinished(cleanup);
  git("config", "uploadpack.allowFilter", "true");
  const commit = (name: string) => {
    git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--quiet", "--allow-empty", "--no-gpg-sign", "-m", name);
    return git("rev-parse", "HEAD");
  };
  const base = commit("base");
  const tip = commit("tip");
  git("checkout", "--quiet", "-b", "draft", base);
  const draft = commit("unmerged");
  git("tag", "--no-sign", "main", draft);

  expect(isOnMain(cwd, base)).toBe(true);
  expect(isOnMain(cwd, tip)).toBe(true);
  expect(isOnMain(cwd, draft)).toBe(false);
  expect(isOnMain(cwd, "0".repeat(40))).toBe(false);
});

it("fails verification when the main branch cannot be fetched", ({ onTestFinished }) => {
  const { cwd, cleanup } = testRepository();
  onTestFinished(cleanup);
  expect(() => isOnMain(cwd, "0".repeat(40))).toThrow(/git fetch/);
});
