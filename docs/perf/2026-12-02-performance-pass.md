# Grip performance pass, 2026-12-02

Goal: find where time actually goes between an agent call and Figma, and fix the cheap, safe parts.
All numbers were measured on Nikita's Mac against the live daemon (0.12.0) and the `Plugin Dev` file
(page "Gaffer", 22,358 nodes) with `scripts/bench/live-bench.mjs`. Raw baseline: `baseline-2026-12-02.json`.

## Where the time goes

| Layer | Measured cost | Verdict |
|---|---|---|
| Agent to daemon to plugin and back (no Figma work) | 2.8 ms p50, 8 ms p95 per call; 64 parallel calls in 111 ms | Not a bottleneck. |
| Moving a result out of Figma | about 130 ms per MB as a string, 180 ms per MB as a nested object (1 MB string 134 ms, 4 MB string 610 ms) | Real cost on big reads. Mostly inside Figma's main-thread to iframe channel. |
| Reading a Figma property | 10 to 30 us for scalars, `boundVariables` 55 us, `exportSettings` 58 us, `fills` 100 us | The dominant cost of every read. Per node: lean read (name,type) 125 us, full read about 3.6 ms. |
| Native searches | `findAllWithCriteria({types})` 22k nodes in about 1 s, 377 nodes in 4 ms. Callback `findAll` costs 25 us per node | Use criteria-based search, never per-node JS predicates. |
| Writes | `create_node` 9.2 ms, `set_node_property` 4.7 ms, `run_script` no-op 3.7 ms (undo bracket about 1 ms). 40 property sets: 188 ms one by one vs 16 ms with `map_nodes` | Batch. 12x. |
| Export | PNG 0.5x 74 ms, 1x 162 ms, 2x 587 ms, SVG 421 ms (for a 380-node frame) | Figma-bound. Nothing to gain in Grip. |
| Rate limit | 100-call burst, then 30 calls/s per MCP session | Not hit by agents, but any bulk script that loops tool calls hits it. |

From the daemon log (7 MB, real agent traffic): `run_script` is 1.45M ms of the total (1,905 calls, p50 69 ms, p95 2.1 s, 116 errors),
then `export_node` 0.54M ms (p50 157 ms, p95 1.3 s), then `search_nodes` (p50 1.2 s, p95 13.7 s). The long tail is Figma-side work, not transport.

## Platform limits that shape the design

- The plugin has one main thread. A synchronous loop freezes Figma's UI; the bridge cannot preempt it. Every long walk must yield.
- Each property read crosses the sandbox boundary at 10 to 100 us. Cost is proportional to the number of reads, so whitelists (`properties`) and native filtered searches are the only real levers.
- `getNodeByIdAsync` on an unloaded page loads that page first (seconds on a heavy page). Nothing to fix from our side.
- Main thread to UI iframe messages are structured clones. A big nested object costs about as much to clone as it does to stringify.
- Results above 8 MB are refused (OOM guard); reads above 120 KB are refused (`read_too_large`).

## Findings

1. **`get_audit` froze the plugin.** One recursive synchronous walk, no yield, default 50,000 nodes, 10 s budget. Measured 0.88 ms per node (500 nodes 516 ms, 5,000 nodes 5.1 s, 10,000 nodes timed out and kept Figma's thread busy for 25 s+). It also read `boundVariables` and each style id twice per node.
2. **Pretty-printed results.** Every tool result was `JSON.stringify(x, null, 2)`. Compact is 30 to 65 % smaller (lean node read 79.8 KB to 27.7 KB, `get_styles` 15.7 to 9.4 KB, `get_variables` 33.7 to 20.4 KB). That is bytes on the wire and tokens in the agent's context, on every read. The read cap compared the compact wire size, so pretty output also overshot what the cap meant.
3. **Big results pay twice for the object graph.** The plugin structured-cloned the whole nested result to the iframe, which then stringified it again.
4. **A default `get_node` on a 380-node subtree fails after 1.4 s** with `read_too_large` (680 KB pretty). A full read is 3.6 ms per node and the default node budget (3,000) can never fit under the 120 KB cap, so the agent pays the walk and then retries with `properties`. The 17k-node lean read walked for 2.4 s and was then rejected at 1.6 MB.

## Changes in this branch

1. `get_audit`: iterative walk, every property read once, yields to Figma (the existing per-run yield clock), and it now has the 60 s scan budget instead of 10 s.
2. Tool results are compact JSON. `GRIP_PRETTY_JSON=1` restores the indented form.
3. The plugin sends each result as one JSON string (`resultJson`) and the UI splices it into the WebSocket frame without re-stringifying. Only used when the UI page says it can (`rawResponse` in the welcome reply), so a half-updated plugin falls back to the old object path. Errors and every other frame are unchanged. Old bridge and new plugin, and the reverse, both work (the wire frame is identical).
4. Tests: `plugin-ui.mjs` (splice, id escaping, fallback), `plugin-mutex.mjs` (flag on/off, error path, audit counts and the read-once rule, truncation). Plugin pin re-recorded. Full `npm test` is green (117 script tests plus the bridge suite).
5. `scripts/bench/live-bench.mjs`: the repeatable live benchmark behind these numbers. It opens a fresh MCP session per section to stay under the rate limit and cleans up its one scratch frame.

## Expected effect (to be confirmed live, see status below)

- Object result transfer, measured with the same payload built two ways inside Figma: 8,000 objects (3.2 MB) 586 ms as an object vs 316 ms as a string (which also paid the in-script stringify), 2,000 objects 159 vs 82 ms. Expect about 40 to 45 % off large reads.
- Compact JSON: 30 to 65 % fewer result bytes and tokens.
- `get_audit`: about 35 % less work per node from single reads, no UI freeze, no 10 s timeout up to the 60 s budget.

## Done in the follow-up PR

- Byte-aware read budget: the bridge sends its read cap with each read request, the walk spends it, and one call returns a truncated tree (stubs, `truncated:true`, `truncatedReason:'size'`) instead of `read_too_large` after the full walk.
- A read still over the cap (for example `maxNodes:0`) is refused inside the plugin: only its size goes back, the bridge builds the same `read_too_large` error.

## Not done, recommended next

- Per-session rate limit (30/s) as an env knob for bulk tooling.
- `search_nodes` across all pages (p95 13.7 s in real traffic): page batching already exists, the cost is `loadAsync` per page.

## Live before and after (Plugin Dev, same machine, same file)

Deployed 2026-12-02 22:35 CET to `~/.grip` (bridge plus plugin, previous bridge kept as `grip-bridge.prev.mjs`), daemon restarted, both plugin windows reconnected. Version string is still 0.12.0 because this is a branch build, not a release. Raw runs: `baseline-2026-12-02.json`, `after-2026-12-02.json` (first run, noisy: another file was busy) and the repeat runs quoted here.

| Case | Before | After |
|---|---|---|
| Result as nested objects, 8,000 items | 586 ms, 3.2 MB on the wire | 384 to 406 ms, 1.5 MB (about 30 % faster) |
| Result as nested objects, 2,000 items | 159 ms, 0.8 MB | 86 to 111 ms, 0.4 MB |
| `get_node` lean read (380 nodes) | 79.8 KB | 27.7 KB (65 % smaller); time unchanged, 48 to 57 ms |
| `get_node` depth 2 | 135 KB | 81 KB |
| `search_nodes` TEXT | 7.0 KB | 4.9 KB |
| `get_audit` on 377 nodes | 250 to 332 ms | 209 to 233 ms, and it no longer blocks Figma for the whole walk |
| Flat 1 MB string result | 134 ms | 128 to 139 ms (unchanged, as expected: it never used the object path) |
| Round trip, exports, writes | 2.8 ms, PNG 160 ms, map_nodes x40 16 ms | same within noise |

Reading it honestly: the object-transfer gain is real (about 30 % end to end on realistic results, with the size cut included) but smaller than the 40 to 45 % the isolated test promised, because the bridge and MCP legs are unchanged. The biggest win for an agent is the byte and token cut, not latency. Variance between runs is 10 to 20 %, so differences under that are not claimed. Not fixed yet: a default `get_node` on 380 nodes still spends 1.4 to 1.5 s and then fails with `read_too_large` (the first item under "Not done").

Note: `~/.grip-dev-sync` tracks `main`, so its next run replaces this branch build until PR 2 is merged.

## Live check of the read budget (PR 3 build, deployed 23:05 CET)

| Case | Before | After |
|---|---|---|
| Default `get_node` on a 380-node frame | 1.4 to 1.5 s, then `read_too_large` (no data) | 162 ms p50, 101 KB truncated tree with stubs |
| `get_audit` on 377 nodes | 250 to 332 ms | 149 ms p50 (this run) |
| Lean `get_node`, depth 2, `search_nodes`, round trip | unchanged | unchanged |

The 17k-node lean read with `maxNodes:0` (explicit opt-out of the budget) still walks for 2.5 to 3.8 s and is then refused, as designed; the plugin now keeps the 1.6 MB instead of shipping it. Raw run: `after-readcap-2026-12-02.json`.

## Live check of detail levels and all-pages search (PR 4 and 5 build, deployed 23:15 CET)

Whole 380-node frame, `maxNodes:0`, `depth:-1` (so nothing is cut by the budget), median of 5:

| `detail` | Time | Size |
|---|---|---|
| lean | 85 ms | 39 KB |
| standard | 692 ms | 351 KB |
| full | 1,050 ms | 680 KB |

Lean is the real lever (about 12x faster, 17x smaller). Standard is only about 1.5x faster and half the size: the fields it keeps (fills, strokes, layout, text) are the expensive ones, so it buys context more than speed. Without `maxNodes:0` the budget cuts standard and full to fit the cap in one call instead of failing. `search_nodes` with `allPages` over Plugin Dev's 15 already-loaded pages: 455 ms, `complete:true` (a cold heavy file is not measurable here). Raw: `after-detail-search-2026-12-02.json`.
