import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const script = new URL("../scripts/ant-client-source.mjs", import.meta.url);

it("distinguishes official development checkouts without copying arbitrary origin URLs", () => {
  const cwd = mkdtempSync(join(tmpdir(), "ant-source-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd });
  const repository = () => execFileSync(process.execPath, ["--input-type=module", "-e",
    `import { checkoutRepository } from ${JSON.stringify(script.href)}; console.log(checkoutRepository(process.cwd()));`,
  ], { cwd, encoding: "utf8" }).trim();
  try {
    git("init", "--quiet");
    expect(repository()).toBe("local");
    git("remote", "add", "origin", "git@gitlab.com:autonomi/ant-client.git");
    expect(repository()).toBe("https://gitlab.com/autonomi/ant-client");
    git("remote", "set-url", "origin", "https://github.com/WithAutonomi/ant-client.git");
    expect(repository()).toBe("https://github.com/WithAutonomi/ant-client");
    for (const url of ["https://user:example@gitlab.com/autonomi/ant-client.git", "git@gitlab.com:fork/ant-client.git", cwd]) {
      git("remote", "set-url", "origin", url);
      expect(repository()).toBe("local");
    }
  } finally { rmSync(cwd, { force: true, recursive: true }); }
});
