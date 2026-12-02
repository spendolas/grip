# Design note: bridge-side snapshot cache, queries and delta reads

Status: proposal, nothing built. Written 2026-12-02 after the 0.13.0 performance pass.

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

## Decisions needed

1. OK with the conservative first version (any write invalidates the file's snapshots)?
2. A memory budget of 64 MB for snapshots acceptable on the dev Mac?
3. Query language scope: start with the predicates and aggregates listed above, or smaller?
4. Should the plugin forward changed node ids to the bridge (more data leaves Figma, always to the same local bridge)? I think yes, but it is a change in what the event carries.
