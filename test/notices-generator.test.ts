import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The licence-notices generator is Python (3.11 or newer, as `npm run sync:wasm` requires).
const python = process.env.PYTHON ?? "python3";
const supported = spawnSync(python, ["-c", "import sys; sys.exit(sys.version_info < (3, 11))"]).status === 0;
const generator = fileURLToPath(new URL("../scripts/third_party_notices/generate.py", import.meta.url));

// Match one cargo tree node (name, version, annotation) against cargo metadata packages.
function resolve(annotation: string, metadataSource: string): { source?: string; error?: string } {
  const script = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("generate", sys.argv[1])
generate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(generate)
package = {"name": "ant-protocol", "version": "6.0.0", "source": sys.argv[3], "manifest_path": "/checkout/Cargo.toml"}
try:
    found = generate.resolve_package("ant-protocol", "6.0.0", sys.argv[2], {("ant-protocol", "6.0.0"): [package]})
    print(json.dumps({"source": found["source"]}))
except generate.Gap as gap:
    print(json.dumps({"error": str(gap)}))
`;
  // -B: import the generator without leaving bytecode beside it.
  const result = spawnSync(python, ["-B", "-c", script, generator, annotation, metadataSource], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
  return JSON.parse(result.stdout) as { source?: string; error?: string };
}

describe.skipIf(!supported)("licence notices generator", () => {
  it("matches a git dependency on a branch whose name has a slash", () => {
    // cargo tree percent-encodes the branch's slash and abbreviates the commit; cargo metadata does neither.
    const metadata = "git+https://github.com/grumbach/ant-protocol?branch=feat/peer-swarm#f79e2b271ab2a0ae2231d5d4ee5c127210c6c150";
    expect(resolve("https://github.com/grumbach/ant-protocol?branch=feat%2Fpeer-swarm#f79e2b27", metadata)).toEqual({ source: metadata });
  });

  it("still matches a branch without a slash and refuses another repository", () => {
    const metadata = "git+https://github.com/grumbach/ant-protocol?branch=swarm#f79e2b271ab2a0ae2231d5d4ee5c127210c6c150";
    expect(resolve("https://github.com/grumbach/ant-protocol?branch=swarm#f79e2b27", metadata)).toEqual({ source: metadata });
    expect(resolve("https://github.com/someone/ant-protocol?branch=swarm#f79e2b27", metadata).error).toMatch(/matches 0 packages/);
  });
});
