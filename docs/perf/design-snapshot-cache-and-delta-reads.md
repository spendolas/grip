# Design note: bridge-side snapshot cache, queries and delta reads

Status: rollout steps 1 and 2 built in 0.14.0 (2026-12-03); step 3 (delta reads) and 4 (analysis tools) not built. Written 2026-12-02 after the 0.13.0 performance pass.

## Why

Figma's single plugin thread is the scarce resource. Every property read costs 10 to 100 us, and agents pay again in tokens each time they re-read or re-walk the same layers. In the bridge log (2,071 `run_script` calls, about 2 MB of agent-written code): 65 % fetch a node by id, 52 % loop over children, 52 % filter or compare rows, 41 % use a callback `findAll` (25 us per node, the slow path). Most of that is "read this subtree, then ask questions about it", repeated after every small edit.

The idea: read a subtree from Figma once, keep it in the bridge, let agents ask many questions of the copy, and refresh only what changed. The questions then cost nothing on the Figma thread and few tokens, because the agent sends a short query instead of writing and sending a script.

## What it is not

- Not a mirror of the whole file. Only subtrees an agent explicitly reads are cached, at the detail level it read (`lean` or `standard`, see 0.13.0).
- Not a source of truth for writes. Writes always go to Figma.
- Not a way around the read cap. Snapshots live in the bridge's memory, so the 120 KB cap does not apply to them; only query results are capped.

## Pieces

### 1. Snapshot store (bridge)

Keyed by file identity (the same `fileIdentity` routing already uses) plus root node id plus detail level. Holds the serialized tree, the time it was read, and a `rev` counter. Bounded: a byte budget per file and in total (suggest 64 MB total, least recently used out), and dropped when the plugin window for that file goes away or reconnects as a different session.

Fill path: the existing `get_node` read with a new `cache: true` (or `snapshot` as its own tool). The plugin does the read exactly as today; the bridge stores the result and returns it, subject to the usual cap. A snapshot can be larger than the cap if the plugin read is done with the byte budget lifted for snapshot fills only (new plugin parameter, same `maxNodes` machinery).

### 2. Change feed (plugin to bridge)

Today `documentchange` forwards only counts (`{changes, origins}`), debounced 500 ms. For invalidation it must also carry what changed. Figma's change objects give the node id, a type (CREATE, DELETE, PROPERTY_CHANGE) and the changed property names, so the plugin can send `{nodeId, type, props[]}` for up to N changes per batch (suggest 500; above that send `overflow: true`, which drops every snapshot of the file).

Known cost to flag: `documentchange` needs `figma.loadAllPagesAsync()` at plugin start, which is slow on a heavy file and already happens today. This design does not add to it but depends on it. If that cost turns out to matter, the alternative is to cache only with a TTL and a per-read freshness check, which gives up most of the savings.

Writes by the agent itself: `set_node_property` and friends know their node ids, so the bridge marks those dirty immediately instead of waiting 500 ms. `run_script` cannot say what it touched, so it marks every snapshot of that file stale.

### 3. Query tool (bridge)

`query_snapshot {root, detail?, where?, select?, groupBy?, count?, sort?, limit?}`:

- `where`: simple predicates on serialized fields (type, name regex, text contains, fill colour, font size less than 12, has style, layout mode, size range). No arbitrary code.
- `select`: which fields to return; `groupBy` + `count`/`min`/`max` for aggregates (for example "text nodes under 12 px, grouped by font family").
- Always answers from the snapshot; returns `asOf` and `stale: [ids]` if any matching node is marked dirty.
- If the snapshot is missing or stale beyond a tolerance, it refreshes first by re-reading only the dirty nodes (below), not the whole tree.

Because the query language is data, not JavaScript, it is safe to run in the bridge and cheap to describe to the agent. Anything it cannot express still goes to `run_script`.

### 4. Delta reads (bridge)

`get_node {nodeId, since: <rev>}` returns only nodes whose properties changed since that `rev`, as `{rev, changed:[...], deleted:[ids], created:[...]}` plus the unchanged subtree as ids only. The agent keeps the rev it was given. The refresh itself re-reads just the dirty node ids (`get_nodes` with the snapshot's detail level), so the Figma-side cost is proportional to the edit, not the frame.

## Correctness rules (the hard part)

- Staleness is always visible: every answer carries `rev`, `asOf` and a `stale` flag. An agent never gets silently old data.
- Any doubt drops the snapshot rather than guesses: overflowed change batch, plugin reconnect, a new window for the file, a change the bridge could not attribute, or file renamed or replaced.
- Another collaborator's edits arrive as REMOTE changes through the same feed, so they invalidate too. Changes made while no plugin was connected are caught by the reconnect rule.
- The 500 ms debounce means a very recent edit by the user may not be in the feed yet. The query tool can ask the plugin for a "flush" (send the pending batch now) before answering; cheap, and it closes that gap.
- Detail level is part of the key, so a `lean` snapshot never answers a question that needs `standard` fields; it refreshes at the higher level instead.

## Risks

- Memory: a 17k-node frame at `standard` detail is roughly 10 MB. Hence the byte budget and LRU.
- Complexity of invalidation. Mitigation: ship with the conservative rule (any write by anyone to the file marks the file's snapshots stale, refresh re-reads the whole subtree) and only add per-node dirty tracking once measurements justify it.
- A query language agents do not use. Mitigation: measure adoption in the call log before extending it, and keep `run_script` as the escape hatch.
- Public plugin protocol: the richer change feed is an additive field on an existing event, so old plugins keep working (no snapshot, no delta, normal reads).

## Rollout

1. Richer change feed (plugin) plus bridge-side per-file dirty tracking. Observable on its own through `grip_health`.
2. Snapshot store and `query_snapshot`, conservative invalidation only. Measure: tokens per task and Figma-thread time per task on a few real agent sessions, before and after.
3. Delta reads and per-node dirty tracking, if step 2 shows agents re-reading the same frames.
4. Optional later: bridge-side analysis tools (layout checks, node diff, contrast, export image diff) that run on snapshots.

## How we will know it worked

Same live-bench approach as 0.13.0 plus two new cases: "ask 10 questions of one frame" (today: 10 scripts or reads; target: 1 read plus 10 cached queries) and "edit one node, re-read the frame" (today: full re-read; target: one node). Report Figma-thread milliseconds, bytes returned to the agent and wall time.

## Decisions (Nikita, 2026-12-02) and what shipped

1. **Invalidation: conservative first.** Any change to a file marks all its copies stale; a stale copy is re-read in full. Shipped as is. Per-node dirty tracking waits for measurements.
2. **Memory: 256 MB of RAM, disk deferred.** `GRIP_SNAPSHOT_MB`, default 256, estimated heap (measured 0.9 x JSON size on a synthetic 17k-node frame; the estimator uses 1.5 x), LRU eviction, 30 minute idle drop. The note's earlier 64 MB suggestion is superseded. No disk store.
3. **Query language: the small one first.** Shipped: where (type, name, text, fill, fontSize, fontFamily, fontWeight, width, height, layoutMode, hasStyle, visible, component, depth, within, eq), select (plus path, parentId, depth, childCount, fill), groupBy, stat, count, sort, limit. Glob (`*`) instead of regular expressions, so nothing the agent sends can stall the daemon. The larger language stays in the back pocket.
4. **The plugin forwards changed layer ids and change types.** Shipped as the `docdelta` event (capability `docDelta`).

Deviations from the proposal, and why:
- One tool (`snapshot`) with optional question fields instead of `get_node cache:true` plus a separate `query_snapshot`: one entry in the always-loaded tool list, and a bare call just saves the copy.
- A `{ready:true}` marker when the plugin's change listener goes live, because the listener is registered only after `loadAllPagesAsync` and edits in that gap would otherwise be invisible.
- A window closing stales the copies only when no other window of the file was listening. Figma restarts the plugin window every few minutes, so staling on every close would have emptied the cache all the time.
- No `flush` call: the change feed has its own 50 ms debounce (the 500 ms event is unchanged), which narrows the gap to 50 ms plus transit instead of adding a round trip. The residual gap is documented.
- Windows without the change feed get `snapshot_unsupported` rather than a degraded mode.

Measured (scripts/bench/snapshot-bench.mjs, synthetic frame, 17,000 nodes, 13.7 MB of JSON): building the index takes about 80 ms and holds about 12 MB; typical questions take 1 to 6 ms and return a few KB. The Figma-side cost of a fill is the existing `get_node` read cost (see the 0.13.0 report); live numbers for the full path need the 0.14.0 plugin running in Figma.

## Still open

- Delta reads (`get_node since:`), per-node dirty tracking, and the analysis tools (rollout steps 3 and 4). Step 2 needs real agent usage first: watch `grip_health.snapshotCache` hits against refills.
