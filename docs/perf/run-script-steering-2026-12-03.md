# Steering agents from run_script to the dedicated tools

2026-12-03. Nikita asked for agents to prefer Grip's dedicated tools over `run_script` without removing or gating it. Shipped in 0.15.0: hints on matching `run_script` results, the "you want X, call Y" table in the description, detail and session instructions, a Grip skill, and a `grip_measure` tool.

## Baseline (before any hint)

All 2,071 `run_script` calls in the daemon log (about 7.5 MB of real agent traffic, `grip_measure {source:'log'}`):

| Pattern | Calls | Share | Better call |
|---|---|---|---|
| loops over `.children` | 1,034 | 49.9 % | `get_node {depth, detail}`, `find_with_criteria`, `snapshot` |
| fetches nodes by id | 926 | 44.7 % | `get_node` / `get_nodes` with `detail` or `properties` |
| `findAll` / `findOne` callback | 850 | 41.0 % | `find_with_criteria` / `search_nodes` (native; callback costs 25 us per layer) |
| filters or aggregates node data in JS | 713 | 34.4 % | `snapshot {where, groupBy, stat}` |
| sets properties in a loop | 297 | 14.3 % | `map_nodes` (40 changes: 16 ms against 188 ms) |
| reads styles or variables | 265 | 12.8 % | `get_styles` / `get_variables` |
| edits text | 182 | 8.8 % | `replace_text` |
| creates layers in a loop | 159 | 7.7 % | `create_tree` |
| reads plugin data | 17 | 0.8 % | `get_plugin_data` |
| exports | 3 | 0.1 % | `export_node` |
| reads the selection | 0 | 0 % | `get_selection` |

73.3 % of all calls match at least one pattern. A call can match several, so the shares do not add up. The patterns are regular expressions over the script text: a nudge and a measurement, not a proof that the dedicated tool would have been enough (a script that reads, computes and writes in one undo step is legitimately `run_script`).

## What changed

- **Hints.** One line, appended as an extra text block (the JSON result in `content[0]` is untouched), naming the better call and its measured cost. First 3 times per pattern per MCP session, then quiet; still counted. A callback `findAll` that ran 500 ms or more also gets the time and an estimated layer count (the bridge cannot see inside the script, so it divides by 25 us per layer and says "estimate"). Rejected scripts get nothing.
- **Table.** `PREFER_TABLE` in `script-hints.ts` is the single source: a short line in the `run_script` description (core descriptions are byte-budgeted, so only tool names), the full table in its detail and in the session instructions, and in `skills/grip/SKILL.md` (a test keeps them in step).
- **Skill.** Ships in `grip-install.zip` and as release asset `grip-skill.md`; the installer and the updater copy it to `~/.claude/skills/grip/` if that folder exists, never over a skill it does not manage.
- **Measure.** Every `run_script` call appends `{time, bridge version, patterns, ms, ok, hinted}` to `script-calls.jsonl` in the Grip folder. `grip_measure` reports shares from those records (`records.byVersion` for before and after) and from the old log (`callLog`).

## How to read the result later

Run `grip_measure {source:'both'}` after a few days of use. The comparison that matters is `records.patterns[].sharePct` against the baseline table above, and `records.hinted` against `records.matchedAny` to see how much of the traffic the one-line hints could reach. Caveats: the baseline covers many agents and sessions with different habits, the records only start at 0.15.0, and hints cannot change a script that was already written, only the next one. If a share does not move, the first suspects are that the agent never sees the hint (it is a second content block) or that its client does not load the skill.

## Not done

- No removal or gating of `run_script` (ruled out).
- The updater refreshes the skill from the signed `grip-skill.md` release asset, under the same overwrite rule as the installer.
- The pattern list is regex-based; a script built from strings or helper functions will not match.
