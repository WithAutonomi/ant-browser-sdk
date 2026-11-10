"""python3 summarize.py results-1.jsonl results-2.jsonl: paired timings and swarm counters."""
import json
import statistics as st
import sys

rows = []
for batch, path in enumerate(sys.argv[1:], start=1):
    for line in open(path):
        row = json.loads(line)
        row["batch"] = batch
        rows.append(row)
names = [d["name"] for d in rows[0]["downloads"]]
pairs = sorted({(r["batch"], r["round"]) for r in rows})


def took(row, index):
    return (sum(d["ms"] for d in row["downloads"]) if index is None else row["downloads"][index]["ms"]) / 1000


print(f"{len(pairs)} pairs, Chromium {rows[0]['browser']}")
for index, name in [(i, n) for i, n in enumerate(names)] + [(None, "all three")]:
    diffs = []
    for pair in pairs:
        arms = {r["arm"]: r for r in rows if (r["batch"], r["round"]) == pair}
        diffs.append(took(arms["new"], index) - took(arms["old"], index))
    new = st.median(took(r, index) for r in rows if r["arm"] == "new")
    old = st.median(took(r, index) for r in rows if r["arm"] == "old")
    mean = st.mean(diffs)
    half = 2.262 * st.stdev(diffs) / len(diffs) ** 0.5  # t(0.975, 9)
    slower = sum(d > 0 for d in diffs)
    print(f"{name}: median {new:.1f} s (this branch) vs {old:.1f} s (0.1.5); "
          f"paired {mean:+.1f} s, 95% {mean - half:+.1f} to {mean + half:+.1f}; slower in {slower} of {len(diffs)}")
for arm in ("new", "old"):
    ok = sum(d["ok"] for r in rows if r["arm"] == arm for d in r["downloads"])
    total = sum(len(r["downloads"]) for r in rows if r["arm"] == arm)
    print(f"{arm}: {ok} of {total} downloads matched their SHA-256")
new = [r for r in rows if r["arm"] == "new"]
print("this branch, per session: announces", [r["swarm"]["stats"]["discovery"]["announces"] for r in new],
      "failed", [r["swarm"]["stats"]["discovery"]["announcesFailed"] for r in new])
print("bytes received from rendezvous nodes:", sum(r["swarm"]["stats"]["discovery"]["bytesReceived"] for r in new),
      "| records from peers:", sum(r["swarm"]["stats"]["recordsFromPeers"] for r in new),
      "| rooms per session:", sorted({r["swarm"]["stats"]["rooms"] for r in new}))
print("chunk lines per session (from a node / cache / a reader / bare):",
      sorted({(r["fromNode"], r["fromCache"], r["fromReader"], r["bareChunk"]) for r in new}), "this branch;",
      sorted({(r["fromNode"], r["fromCache"], r["fromReader"], r["bareChunk"]) for r in rows if r["arm"] == "old"}), "0.1.5")
