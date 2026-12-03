# Snapshot cache: live measurements (0.14.0)

Measured 2026-12-03 on the Mac against the live daemon and the Plugin Dev file, with `scripts/bench/live-bench.mjs --only snapshot` (raw numbers: `after-snapshot-2026-12-03.json`). Bridge-only numbers on a synthetic frame: `scripts/bench/snapshot-bench.mjs`.

| Case | Result |
|---|---|
| Fill, 378-layer frame, `standard` | 793 ms (about 2.1 ms per layer, all of it Figma's property reads) |
| Fill, 6,000-layer prefix of the 17k frame, `standard` | 14.3 s; cut at the 7 MB cap (5 subtrees collapsed) |
| Fill, 16,741-layer frame, `lean` | 3.6 s, 3 MB held in the bridge |
| Question on a saved copy (type, font size, group, stats, style, path) | 3.3 ms median, 5.1 ms p95 on 378 layers; 4.8 ms median on the 6,000-layer copy; 8 to 12 ms on the 16.7k lean copy |
| Answer size | about 3 KB (378 layers), 8 KB (6,000 layers) |
| Change the file, ask again | stale reported, then one full re-read (0.9 s / 12.9 s), then 3 to 6 ms again |
| Baseline: `get_node standard` | 174 ms, but cut by the 120 KB agent cap to about a third of the frame |
| Baseline: `search_nodes type:TEXT` | 11 ms on 378 layers, 182 ms on the 17k frame (native `findAllWithCriteria`, only type and name) |

What it means:
- The saved copy wins when you ask several questions, or questions `search_nodes` cannot answer (font size ranges, groups, stats, path, style use): after a 0.8 s fill, each question is 3 ms and returns only the rows asked for. Re-reading the whole frame per question would cost 0.8 s each.
- For one plain filter by type or name, `search_nodes` is cheaper than a fill.
- `standard` is expensive on big frames. The right tool for a 17k-layer frame is a `lean` snapshot (3.6 s) or a smaller `nodeId`. The tool description now says so.
- Any edit costs one full re-read before the next answer. Delta reads (design note, step 3) would turn that into a read proportional to the edit.
- Memory: the 16.7k lean copy holds 3 MB, the 6,000-layer standard copy about 5 MB, so 256 MB is far from tight.
