# Changelog

Newest first. Each `## <version>` heading is the exact version number; the GitHub Release for that version uses its section as the release notes. The history starts at 0.6.0.

## 0.19.0

**Your agent does the routine work in fewer steps.** Exporting twelve icons, looking at a finished frame or adding a folder of images used to take a call for every file.

- **Many exports in one call.** `export_node` takes up to 20 layers and writes one file for each into a folder, named after the layers. If one fails, the others still arrive.
- **The original images inside a design.** `originals:true` saves the pictures used in a frame as they were uploaded, not a rendering of them.
- **Your agent sees its work.** `preview:true` returns a small picture with the export, about 500 px and larger on request. The full image is still saved. If nothing has changed since the last look, Grip says so and sends no picture.
- **Many images and SVG files into Figma in one call**, up to 50, with a report for each file. All SVGs of one call are one undo step. Every file is checked first: a file that is not a complete image, or an SVG with scripts, outside links or entities, is refused.

**Grip runs in Figma Slides.** Your agent can create, fill, reorder and export slides. Figma gives plugins no components and no pages there, and Grip now says so plainly.

**Exports go where you want them, and you can see what Grip wrote.**

- Any normal folder works: your project, Dropbox and other cloud folders, another drive, `/tmp`. Hidden and system folders stay closed.
- Grip keeps a list of the files it writes for your agent, and moves them to the Trash when you ask. Files changed since, and files that were there before Grip, are left alone. Exports without a chosen place are deleted after 5 days.

**Optional: your own Figma token.** Grip still needs none, and without one it never contacts Figma's servers itself. With one:

- Your agent can read the comments on the open file.
- It can find published components and styles in the libraries that file uses, and put them into it.
- On a Mac you can paste the token into a system password box, which your agent can open for you.
- Replying to comments is a separate step with a separate token. You see the exact text each time, and it is posted only on your yes.

**Also**

- A call no longer hangs when the bridge is gone for good. Your agent gets an answer that says whether the change may already have been made.
- Brush strokes work: your agent can load Figma's stretch and scatter brushes. Before, loading them always failed.
- The Grip skill has new advice on exports, uploads, slides and the list of written files.

This release changes the plugin and the bridge. An older plugin keeps working with the new bridge, but SVG files through `upload_image_from_path` and Figma Slides need the plugin of 0.19.0.

## 0.18.0

**Building a frame in one call works, and your agent can tell what is really visible.** Agents stopped halfway through a design, read hidden layers as if they were on screen, and had to load two everyday tools first.

- `create_tree` puts each layer in its parent before it sets sizes, so "fill container" and "hug contents" work at any depth.
- **New auto-layout frames get the size you would expect** (`create_node`, `create_tree`). A width or height that was given is kept: a 48 × 28 toggle no longer shrinks to its knob. A direction without a size hugs its content: a button no longer comes out 100 px tall. What your agent asks for (hug, fill or fixed) always wins. Frames that used a given height only as a starting size, and grew from there, now keep that height.
- A `create_tree` that fails cleans up after itself: the layers it had made are removed, and the error says so. A layer that you or another agent put inside in the meantime is never deleted.
- Texts no longer stall a build when the Figma tab is in the background. Each font is loaded once, not three or four times for every text.
- `create_tree` and `replace_text` are there from the start. Nothing to load first.
- **Hidden layers are marked, never left out.** Every read says when a layer is hidden or fully transparent, by itself or because of a layer above it. It also says when a component property, a variable or a variant decides that, so the layer is part of the component's states. Fills and strokes that draw nothing are marked too.
- `snapshot` reports all visible fills of a layer, gradients and images included, and no longer counts a 0% fill. `where:{shown:true}` keeps only the layers that can be seen.
- FigJam connectors say which layers they start and end on.
- Measurements work: your agent can read, add, change and delete them. Before, every one of these calls failed.
- `search_nodes` and `find_with_criteria` find sections. `set_active_file` also understands `file` and `fileKey`.
- `grip_capabilities {need}` knows more everyday requests: design a screen, check my work, rename layers, add icons, read annotations.
- Every tool says whether it only reads, and whether it can delete or overwrite something, so your agent's app can decide when to ask you.

**One skill for all your agents, with better advice.**

- The Grip skill says how to start, which tools to load, why scripts fail, and to look at a picture once, at the end of a task. Its building advice is a default: what you ask for comes first.
- It now lives once, in `~/.agents/skills/grip`, where several agents look. The Claude skills folder gets a link to it. An unchanged copy moves there by itself when the updated bridge starts. A skill you have changed is never moved or overwritten.
- `--no-skill` at install time is remembered by later updates.

**Quieter in the background.**

- Checking that the bridge is alive no longer opens an agent session each time.
- The front process starts one bridge at a time. On a slow machine a second one could come up after the first was stopped on purpose.
- The Grip Daemon app has a new icon, and its small sizes no longer come out as noise.

This release changes the plugin and the bridge.

## 0.17.0

**No call scans the whole file in one go, and a slow call is no longer a lost one.** An agent searched every page of a big file, froze the plugin, and could not tell whether to retry.

- Every growing search stops after 8 s and returns what it found with a cursor to continue. `search_nodes` `timeBudgetMs` is capped at 8 s (was 55 s); untyped searches now yield.
- `get_components` covers the current page unless you pass `pages`, `scope`, `pageIds` or `allPages:true`. Property definitions come by default only when you name a scope or pages.
- `get_components` and `search_nodes` accept `pages` by name, several at once. Figma is released between pages.
- `get_instances` and `get_style_consumers` need `wholeFile:true`. The document id is refused as a scope.
- `run_script` rejects `loadAllPagesAsync`, `figma.root.find*` and `findAll` over every page.
- A timeout error says the call is probably still running and gives a `callId`. New tools `wait_idle` and `get_result` wait for it and fetch its result.
- The `plugin_busy` message no longer tells you to reload a healthy tab.

**Updating no longer drops your agents.**

- Clicking update in Figma announces the update, waits until no agent call is running (timed-out calls that may still run count), installs and restarts. Closing the message cancels. "Update now" asks before cutting running calls. Once the update is installed, Figma says "Grip updated to x".
- Agents connected over HTTP go through a small separate front process, so a restart is a slow call, not a lost session. The front now runs on Windows too. Node updates there swap the runtime file by file (the running node.exe is renamed aside), so a running front never blocks them. After an update the front moves itself to the new version without dropping an agent, and the old Node (94 MB on Windows) is deleted as soon as nothing runs on it, normally within seconds. On Windows the front also starts the bridge again if it crashes (with growing pauses, never after a stop on purpose).
- The macOS launcher waits 1 second, not 5, before restarting the daemon; older launchers are shortened on the next start.
- The Grip Daemon app on macOS has an icon. Existing installs get it when the updated daemon starts.
- The log line "said hello without pairing" is written once per origin per 5 minutes.

This release changes the plugin and the bridge.

## 0.16.1

**The daemon now moves onto the private Node after an update.** Updating from 0.15.x to 0.16.0 left the daemon on the system Node: the restart only happened for a supervised daemon (Login Item, systemd), and the runtime finished downloading after the new daemon had already started.

- After the runtime is installed or refreshed, the daemon restarts onto it even when nothing supervises it: an unsupervised daemon spawns a detached replacement, which hands over to the runtime. A supervised one still exits and lets its supervisor start the new file.
- Old Login Item launchers (written before 0.16.0, without the `GRIP_SUPERVISED=1` prefix) are rewritten on the next start, so the supervised restart path works for them too.
- A daemon whose parent is the Login Item launcher (`Grip Daemon.app/Contents/MacOS/grip-daemon`) now counts as supervised.

## 0.16.0

**Grip brings its own Node.js, and the first install is smoother.** Feedback from a second machine: the pairing window ran out while the plugin was still being found, the manifest was hard to locate, the install left downloads behind, and the plugin showed a clickable grey bar after updating. And nothing should have to be installed first.

- **Private Node.js runtime.** The installer puts the official, unmodified Node.js (v24.22.3, pinned) in `~/.grip/runtime`: downloaded from nodejs.org (a byte-identical mirror release on GitHub as fallback), the archive checked against a pinned SHA-256, the binary against a pinned size and SHA-256, on macOS against the Node.js release team's signature, and `--version` against the pin, then swapped in atomically. The login item, the start launchers and the agent entry run on it, so Grip needs no Node on the machine. The pins are built into the (signed) bridge file, so a release that pins a newer Node brings it: a daemon on a stale runtime fetches the new one in the background and restarts onto it, and any bridge process started by another Node (an older install, an agent entry pointing at the system node) hands over to the runtime. `grip-install.zip` carries `bootstrap-runtime.sh` / `bootstrap-runtime.ps1` that fetch the runtime with only OS tools, so an install on a machine without Node works. Linux has no pin and keeps using the system Node. New flags: `--system-node`; env `GRIP_NO_RUNTIME=1` switches the runtime off. The bundle is built for Node 20 and later; `minNode` in the signed `compat.json` lets a release refuse a Node that is too old.
- The installer no longer opens the pairing window by itself. It prints the manifest path, selects the file in Finder/Explorer, copies the path to the clipboard and spells out the Figma steps. In a terminal it waits for Enter (you have the plugin on screen), then opens a five minute window and waits until the plugin has paired. An agent runs `pair --wait` after you say the plugin is running. New flags: `--no-open`, `--no-wait`.
- The install removes what it downloaded (the extracted package, `grip-install.zip` and the checksum files, and their temp folder when left empty), only when the folder is exactly the release layout and sits in the temp folder; `--keep-download` keeps it. A "Footprint" section lists what is kept (bridge, runtime, plugin files, skill, service) and what was removed.
- The Grip skill is installed whenever Claude is installed here (before: only when `~/.claude` already existed); a hand-edited skill is still never overwritten and updates still refresh it.
- Plugin strip: after an update, a restart or a dropped bridge its grey bar is not clickable for up to 8 seconds (no new label or animation). Only a grey that outlasts it offers "Bridge not running. Click for setup".
- Install page and README describe the manifest import, pairing, cleanup and the bundled Node, and now say that Figma in the browser cannot run development plugins (Figma Desktop on macOS or Windows is required).

## 0.15.4

**Agents can now find the image tools.** A real agent spent six attempts putting a local PNG into Figma because `upload_image_from_path` sits in the `assets` category, which the default scope does not load, and nothing said so.

- The Grip skill, the session instructions and the `run_script` guidance now say that only core categories are loaded by default, that `grip_capabilities` with no arguments lists every category, and that `grip_load_tools` loads one. "Plugin API features no tool covers" now says to check for an unloaded category first.
- New table row: put a local image into Figma = load `assets`, `upload_image_from_path` (returns `imageHash`), then an IMAGE fill via `create_node` props or `run_script`. It also says `fetch` and `createImageAsync(url)` are blocked in the plugin sandbox, and that the path tool reads only home and temp folders, not `~/Library`.
- `run_script` adds a hint after a failed `fetch` / `createImageAsync`, and when `figma.createImage` is called with a very large base64 literal, pointing to `upload_image_from_path`.
- `create_node` and `upload_image_from_path` descriptions mention image fills and the hash.
- **The bridge now helps proactively.** The session instructions end with a one-line index of the categories not loaded, each with a few keywords (for example "assets (images, files from disk, upload)"). `grip_capabilities {need:"upload a local image, fix auto-layout"}` takes the task in plain words, splits it into parts, returns the matching tools with a short usage hint each, and loads the categories they live in. It is offline keyword matching over curated recipes and category keywords (`intent.ts`); a test fails if a category has no keywords or a recipe names a missing tool. The skill tells agents to state their need first.
- **`importImage('/abs/path.png')` inside `run_script`.** The bridge reads the literal path (same rules as `upload_image_from_path`), uploads it and replaces the call with the image hash before the script runs. A variable path gets a clear error.
- **File binding drops.** Cause: an HTTP session idle for 5 minutes was reaped, taking its in-memory `set_active_file` binding with it; the agent's next call re-initialised a fresh session and, with two files open, failed with `ambiguous_active_file`. A session that holds a binding is now kept 4 hours (`GRIP_HTTP_BOUND_IDLE_MS`). `set_active_file` results also carry a `note` saying the binding is lost if the session drops and how to make it self-restoring (`?file=` / `GRIP_FILE`).
- **False "other agent is already bound" warning.** A leftover session of the same agent's earlier connection was counted as another agent. Only sessions that made a call in the last 10 minutes (`GRIP_AGENT_ACTIVE_MS`) now count.

## 0.15.3

**The Grip skill tells agents to link every Figma layer they mention.** A new short section says to give a clickable `https://www.figma.com/design/<fileKey>/...?node-id=12-34` link instead of a bare node id, how the id converts (colon to hyphen), and where to get the file key. Skill text only; no code change.

## 0.15.2

**`get_audit` is now in the default tool list.** The Grip skill tells agents to use `get_audit` for audits, but it lived in the `read` category, which the default `core` scope leaves out, so agents found no such tool and quietly fell back to `snapshot`. The skill and the tool list now agree. Core description budget raised 8100 to 8200 bytes for it. Nothing else changes.

## 0.15.1

**Agents are pointed at the Grip skill from every place they meet `run_script`.** A real agent session never read the skill: its own rules said to invoke another skill first, and the skill only showed up in its list mid-session. It also ran a page-wide `findAll` that passed the 10 s budget and wedged the plugin. `run_script` itself is unchanged: nothing is removed or gated.

- **Session instructions name the skill** and say to invoke it before the first Grip action and before any `run_script`.
- **The `run_script` description now carries the "you want X, call Y" table** (short form) and the skill pointer, so it is in front of the agent at the moment of writing a script. Core description budget raised 7700 to 8100 bytes for it.
- **Every hint ends with the skill pointer.**
- **Heavy page-wide walk warning, never a block.** A `findAll`/`findOne` callback over a page, the root or every page (the spellings the existing guard does not reject, such as `page.findAll`, a pages loop, `loadAllPagesAsync`) gets a warning before it runs (an MCP log notification) and again in its result, whether it finished, failed or timed out, naming `find_with_criteria` / `snapshot` and the cost per layer. Shown every time, not limited like the hints.

## 0.15.0

**Agents are steered from `run_script` to the dedicated tools, and you can measure whether it works. The in-place updater refreshes the agent skill too.**

- **Hints on `run_script`.** When a script fetches nodes by id, loops over children, walks with a `findAll` callback, filters node data in JS, sets properties or creates layers in a loop, edits text, or reads styles, variables, plugin data or the selection, the result gets one extra line naming the better call and why (measured costs included). Each hint shows the first 3 times per session, then stays quiet. A `findAll` callback that ran 500 ms or more also gets a slow-walk warning with the time and an estimated layer count. `run_script` itself is unchanged: nothing is removed or gated, and a script that was rejected gets no hint.
- **One table everywhere.** The same "you want X, call Y" table, with the measured costs, is in the `run_script` description (short), its detail (`grip_capabilities {tool:'run_script'}`) and the session instructions, with a short list of when `run_script` is the right choice.
- **`grip_measure` tool.** Reports the share of `run_script` calls matching each pattern, from per-call records the bridge now keeps (`script-calls.jsonl` in the Grip folder: time, bridge version, matched patterns, duration, whether a hint was shown) and from the existing call log (the history before the hints). `records.byVersion` makes a before and after comparison one call. Not in the default tool set: `grip_load_tools {categories:['misc']}`.
- **Grip skill.** `skills/grip/SKILL.md` ships in `grip-install.zip`. The installer copies it to `~/.claude/skills/grip/` (or `$CLAUDE_CONFIG_DIR/skills/grip/`) when that folder exists, and never overwrites a skill it does not manage. `--no-skill` skips it. It is also a release asset (`grip-skill.md`, listed in the signed `SHA256SUMS.txt`), and the in-place updater installs it after the bridge with the same rules, so a plain update keeps it current. Releases from before 0.15.0 carry no skill asset; the updater then leaves the skill alone.
- **`snapshot` guidance.** The tool now states what a read costs (measured live): `lean` about 0.2 ms per layer, `standard` about 2 ms per layer, cut at about 6,000 layers; questions 3 to 10 ms.
- **Benchmark.** `scripts/bench/live-bench.mjs --only snapshot` measures the snapshot cache against a live file.

## 0.14.0

**Agents can read a frame once and ask it many questions without touching Figma again. Update the plugin too.**

- **`snapshot` tool.** Reads a subtree once and keeps it in the bridge. After that, questions about it (`where` type, name, text, fill colour, font size, font family, size, auto-layout, bound style, component; `select`, `groupBy`, `stat`, `count`, `sort`) are answered from the saved copy: no Figma-thread time, no script to write, and only the requested rows come back. A typical question takes 2 to 6 ms on a 17,000-layer frame.
- **Always fresh or labelled.** Any change to the file (yours, the user's, a collaborator's) marks the copy stale, and the next question re-reads it in full first. `allowStale: true` answers from the old copy and says how old it is and which layers changed. Nothing ever answers from an out-of-date copy without saying so.
- **Layer-level change feed.** The plugin now reports which layers changed and how (ids, change type, property names) about 50 ms after an edit, as a new `docdelta` event. The existing 500 ms `documentchange` event is unchanged. This is what keeps the copies honest, and it is the groundwork for reading only what changed.
- **Memory.** Copies use up to 256 MB (`GRIP_SNAPSHOT_MB`, `0` turns the cache off), least recently used out. `grip_health.snapshotCache` shows use.
- **Needs the new plugin.** An older plugin keeps working with this bridge for everything else; `snapshot` tells the agent to read normally instead.
- **Benchmark.** `scripts/bench/snapshot-bench.mjs` measures the bridge-side cost without Figma.

## 0.13.0

**Reads are faster and smaller, and big reads no longer fail. Update the plugin too.**

- **Smaller results.** Tool results are compact JSON, 30 to 65 % fewer bytes and tokens per read. Set `GRIP_PRETTY_JSON=1` to get the indented form back.
- **Faster big results.** The plugin sends each result as one string, about 30 % faster end to end on large results. This needs the new plugin; an older plugin keeps working with this bridge.
- **Big reads return a truncated tree instead of an error.** A default `get_node` on a large frame used to spend a second or more and then fail with `read_too_large`. The walk now spends the read cap as it goes and returns what fits: cut nodes list their children as stubs with `truncated:true` and `truncatedReason:'size'`, and the first node carries a `sizeNote` saying what to do next. `maxNodes:0` still lifts the limits. A read still over the cap is refused inside the plugin, so megabytes are no longer sent just to be thrown away.
- **Detail levels.** `get_node`, `get_nodes`, `get_page`, `get_selection` and `export_node` JSON take `detail: 'lean' | 'standard' | 'full'`. `full` is the default and unchanged. `lean` (id, name, type and structure) measured about 12 times faster and 17 times smaller on a 380-node frame; `standard` about halves the size. An explicit `properties` list overrides it. Agents are told in the session instructions, the parameter description and the `read_too_large` message.
- **`get_audit` no longer freezes Figma.** It walks in yielding slices, reads each property once and has the 60 s scan budget, where it used to run past 10 s on large pages with the UI stuck.
- **All-pages search returns early and says what it covered.** `search_nodes` with `allPages` now defaults to a 10 s budget (was 45 s) and yields between pages. The result carries `pages` (total, searched, remaining, slow pages) and a `hint` with the cursor to resume, so a partial answer is never mistaken for a full one.
- **Call limiter settings.** `GRIP_RATE_REFILL` and `GRIP_RATE_BURST` tune the per-session limit (defaults unchanged, 30 per second and 100).
- **Benchmark.** `scripts/bench/live-bench.mjs` is a repeatable live benchmark; measurements and Figma's platform limits are in `docs/perf/`.

## 0.12.0

**Agents can now rotate layers in 3D and clear a single variable binding. Update the plugin too.**

- **3D transforms (Figma beta).** `set_node_property` takes `transform3d` (Z translation and X/Y/Z rotation), `transformOrigin` and `scene3d` (perspective and shared 3D space on frames, components and instances), and reads return them when they are set. `manual_keyframe_track` documents the new 3D Motion fields, and `copy_between_files` copies 3D settings along. Figma marks these APIs beta, so they may change.
- **Unbind a variable.** `bind_to_variable` takes `unbind: true` (or `variableId: null`) for every target. On effects and layout grids only the named field is cleared; other bindings on the same effect or grid stay.
- **Plugin.** Both need the new plugin. Older plugins keep working with this bridge for everything else.

## 0.11.0

**Agents can now work with several open Figma files at once: aim a single call at any file, and copy layers from one file to another. Update the plugin too.**

- **Aim one call at a file.** The new `on_file` tool runs any plugin tool against a named file (file key, exact name, figma.com URL or window) for that one call, without changing which file the agent is bound to. `run_script` and the main read tools also take an optional `file` argument that does the same. The result says which file actually served the call. An ambiguous name, or a file that is not open, fails clearly and nothing is sent to another file.
- **Copy between files.** The new `copy_between_files` tool copies layers from one open file to another. The bridge moves everything itself, so the layers never pass through the agent: layers, images, styles, variables and components. Styles, variables and components can each be created in the target (the default; library ones are imported by key, local ones are recreated or copied along so instances stay instances), matched to what the target already has, or detached to plain values. `dryRun: true` reports what would be copied without writing anything. Missing fonts are replaced and listed, and anything that cannot be copied is listed with the reason.
- **Plugin.** Copying needs the new plugin in both files (an older one is reported as too old). Older plugins keep working with this bridge for everything else.

## 0.10.0

**Grip can now be built as separate flavours that never mix, and updates are checked more strictly. Nothing changes in how you use Grip.**

- **Flavours.** One flavour file now decides a build's ports, home folder, names, plugin id and where it looks for releases. This build is the public flavour and behaves as before. A bridge and a plugin of different flavours refuse each other at the first message, pairing proofs cannot cross between flavours, and a flavour cannot install an update meant for another one.
- **Stricter updates.** Each flavour pins its own release signing key, and the signature covers which flavour a release is for, so a release for another flavour is refused even if it is correctly signed. Downloads are only accepted from the release repository itself, including after redirects, and file names with path tricks are rejected. Where a flavour locks its settings, the environment variables that point updates at another server or key are ignored.
- **Warning about an old, insecure Grip.** A flavour can be told which other Grip builds to watch for. If it finds a bridge older than a version it names, it warns with a tooltip, a toast and a note to your agent about once a minute, and offers `remove-foreign` to list and remove it. It never blocks anything. The public flavour watches for nothing.
- **Plugin.** The plugin strip understands the new warning (only used by flavours that turn it on). Older plugins keep working with this bridge.
- **Under the hood.** A build option for a small "shell" plugin that runs a signed plugin payload from the bridge (used only by flavours that turn it on), release scripts that name the target repository from the flavour file, and an export script for flavour repositories.

## 0.9.6

**Only your Figma plugin can talk to the bridge, and files an agent reads or writes are kept to safe places. Update the plugin too.**

- **Pairing.** The plugin and the bridge pair once and share a secret. A fresh install sets pairing to required and opens a 5 minute window, so you open the Grip plugin in Figma straight after installing and it pairs itself; nobody else can pair, not even a web page that connects first. An install that predates this keeps working as before: the first updated plugin that connects pairs itself, until you run `node ~/.grip/grip-bridge.mjs pair --require`. From then on the bridge refuses any connection that cannot prove it has the secret, and the plugin refuses a bridge that cannot prove it. Another plugin install (another Figma profile) is paired with `node ~/.grip/grip-bridge.mjs pair`, which opens a two minute window. `pair --status`, `--reset`, `--close`, `--require` and `--auto` are there too. If the plugin is refused right after another client paired, its tooltip says so and how to start over, and `grip_health` shows when and from where the last pairing happened. `GRIP_PAIRING=off` keeps the old open behaviour. On a fresh install, a plugin that has not paired (or is too old to pair) is turned away until it does; on an older install nothing changes until the first plugin pairs, and after that windows still running an older plugin are turned away and told to update it.
- **Signed releases.** Updates are now checked against a signature that is made when a release is built, not only against the checksums that sit next to the files. A release without a valid signature is not offered and cannot be installed, not even with `--force`. The setting that swaps in another signing key exists for tests only and is ignored unless `GRIP_TEST=1` is set.
- **More robust against bad input.** Unexpected data sent to the bridge is now ignored instead of being able to stop it, and the bridge carries on after unexpected errors.
- **Limits.** The plugin port and the local MCP address cap how many connections and sessions they hold, drop a connection that never says hello, cut over-long or odd file and page names (which also stops forged log lines), and the log is now owner-only and rotates at 10 MB. The plugin connection is also harder to crowd out or overload, and refused connections are logged briefly and at most once a second.
- **Safer file and web tools.** `upload_image_from_path` only reads real image files inside your home or temp folder, never through hidden folders such as `~/.ssh` or `~/Library`. `export_node` with a `path` writes only inside those folders, only with the format's own extension, and replaces an existing file only with `overwrite: true`. `open_external_url`, `create_image_from_url` and `create_link_preview` take only public http(s) URLs (local, private and IPv6-mapped addresses are refused). `GRIP_ALLOWED_DIRS` and `GRIP_ALLOW_LOCAL_URLS` widen these if you need to. The agent is also told that text inside a Figma file is data, not instructions.
- The plugin changes in this version (pairing), so re-import or update it too.

## 0.9.5

**Security fix: Grip's plugin socket is no longer reachable from the network. Update now.**

- Until now the bridge listened for the Figma plugin on every network interface, with no sign-in. Anyone on the same Wi-Fi or office network could connect to it as if they were your plugin, read what your agent sent to Figma, and answer with made-up results. It now listens on this computer only (`127.0.0.1`).
- A web page open in your browser could also reach `localhost` and do the same. The bridge now refuses any connection that comes from a web page (only Figma's plugin and local programs get in), and the local MCP address (`http://127.0.0.1:7778/mcp`) refuses requests whose host or origin is not this computer, which also blocks DNS rebinding.
- Nothing changes for you: the plugin and your agents connect exactly as before. If you ran Grip on a shared or public network before this version, treat that session as exposed. The plugin has no changes besides its version number, so there is nothing to re-import.

## 0.9.4

**Build a whole variant set in one call, and drop a pile of FigJam stickies at once.**

- New `create_component_set`: give it your axes (for example Size: S, M, L and State: default, hover) and it makes one component per combination, named the way Figma expects, lays them out in a grid and combines them into a variant set. Pass a `template` node and every variant starts as a copy of it. One call is one undo step, and if anything fails nothing is left behind.
- `create_sticky` now takes `items` to make up to 200 stickies in one call (one undo step). Each item can set its own text, position, author and color; items without a position are laid out in a grid. Needs the updated plugin.

## 0.9.3

**Fixes a wrong hint when your imported plugin is already up to date.**

- If the Grip plugin you imported (even a git clone of yours) is already current but another Figma window still runs an older plugin, Grip no longer tells your agent to "git pull and rebuild" a folder that is already up to date. It now shows that window the "Reopen the plugin" message, which is what is actually left to do. Right after Grip refreshes an imported plugin it stays quiet for a minute, because that plugin reloads itself.

## 0.9.2

**Grip now tells you inside Figma when it has updated, and what to do next.**

- After an update, every open Figma window with the Grip plugin shows a short message ("Grip updated to 0.9.2"). If the update fails, the window you clicked says why. A Community plugin that needs reopening gets that in the same message ("Reopen the plugin to load its new version"), and the reopen message is shorter than in 0.9.1. These messages come from the bridge, so they work with any plugin version.

## 0.9.1

**Grip now keeps the plugin you imported up to date, and your agent only steps in for what Grip cannot do.**

- When your Grip plugin needs a newer bridge than the one you run, clicking the purple bar now asks the bridge to update itself (any bridge from 0.8.0 on). Only a bridge too old to update itself sends you to the install page. Needs the updated plugin.
- The bridge now keeps the Grip plugin you imported into Figma up to date, wherever you imported it from. Figma records every plugin you imported; when you click the purple bar to update (or, if only your plugin is behind, a purple bar offering "Refresh the Grip plugin you imported"), Grip also copies the new plugin files into that folder, and Figma reloads the plugin by itself. It only touches a folder whose `manifest.json` is Grip's, never a git checkout (your own clone), never writes more than the three plugin files, never downgrades, and reads only the plugin list from Figma's settings. Nothing is written without your click.
- If the Grip plugin you run came from Figma Community and is older than the plugin your bridge ships, Grip shows a short message inside that Figma window after the update ("Close and reopen the Grip plugin to load its newer version"), once per window. Figma cannot reload a running plugin, and loads the newest published version when it is opened. Your agent can also mention it if you ask. Works with any plugin version, no plugin update needed.
- Your agent now steps in only for what Grip cannot do itself: a plugin copy it will not write to (a git checkout), a plugin whose origin it cannot find out, a Community plugin that needs reopening, or a bridge that cannot update itself (a developer install, or no update on offer). It offers help once, never changes anything on its own, shows each notice at most once per 3 days, and `GRIP_NO_UPDATE_CHECK=1` silences it. `grip_health.update` always shows the facts (`pluginBehind`, `pluginCopies`, `pluginHelp`, `bridgeHelp`). The update result lists which plugin folders were refreshed or left alone.

## 0.9.0

**Several agents can now work in the same Figma file, or in several files, without stepping on each other.**

- Local and unsaved Figma files are no longer mixed up. These files have no real file key (Figma gives all of them the same placeholder, "0:0"), and Grip used to treat them as one file: your agent could end up reading or editing whichever of those windows had most recently switched pages. Now each of those windows is listed on its own, and when more than one is open your agent is asked to choose instead of guessing.
- Binding your agent to a local file by its name (or by its window) now sticks to that file instead of drifting to another local file.
- When Figma restarts the plugin (it does this every few minutes), an agent bound to that file moves to the fresh connection right away instead of lingering on the old one.
- `list_files` now shows one entry per file, with its open windows, whether your agent is bound and connected, and how many other agents are working on the same file. Binding to a file another agent is already using gives a warning, so two agents don't edit the same thing by accident.
- If the name you bind to matches more than one open file, Grip now says so and lists them (with their keys and window ids) instead of claiming the file isn't open.
- `get_page_context` and `grip_health` now tell the truth about your agent's binding (connected, waiting for the file, or not bound), and `grip_health` shows how many other agents are connected.
- Agents that connect over HTTP can pick their file in the address, for example `http://127.0.0.1:7778/mcp?file=<file key, name or link>`, the same way `GRIP_FILE` works for other agents.
- Several agents can share one Figma window more smoothly. Calls wait in a fair queue: each agent gets its turn, so one agent sending many calls no longer holds up another agent's single call. A call that waited 2 seconds or more says so in its result.
- A slow but healthy call (an export, loading a big page, a long `map_nodes` or a `run_script` with a larger `timeoutMs`) no longer makes other agents' calls fail with "the Figma tab must be reloaded". While the plugin is busy, other calls either go through or get a new `plugin_working` error that names what the plugin is doing and says when to retry. `plugin_busy` (and the reload advice) is now only for a call that ran past its own time limit with no reply.
- "Too busy" errors (`plugin_working`, `plugin_busy`, `plugin_overloaded`) now say how long to wait before retrying (`retryAfterMs`).
- Several agents editing the same file no longer see healthy edits fail. The plugin runs edits one at a time, and Grip used to start each edit's time limit when it sent it, so an edit that waited behind other agents' edits could time out (and the plugin could still apply it later), and a read sent meanwhile could be told the plugin was stuck and the tab needed a reload. Now Grip sends a file's edits one at a time and holds the rest in a fair queue (each agent gets its turn), so an edit's time limit starts when it can actually run. Reads keep their own slots: one agent sending many edits no longer holds up other agents' reads, and a long edit never makes reads fail (or the other way round). An edit that waits more than 60 seconds behind a long edit fails without being sent (`plugin_working`, nothing changed). Needs the updated plugin; with an older plugin nothing changes.
- When the plugin is stuck, calls that were waiting in Grip's queue now fail at once (`plugin_busy`, never sent) instead of each waiting out its own time limit.
- A change that times out now says `maybe_applied`: the plugin may have started it in time and cannot stop it, so it may still be applied after the error. Re-read before retrying.
- When Figma reconnects the plugin in the middle of a call, Grip re-sends reads, and calls that had not been sent yet, once to the reconnected plugin instead of failing them. A change that had already been sent is never re-sent: it fails with a new `maybe_applied` error that says the change may already have been made and to check before retrying. Messages that used to say "retry safe" for any call now only say so when it is true.
- Live event subscriptions only deliver events from the file the agent is working on (its bound file, or the only open file), and each event now says which file it came from (`fileKey`, `fileName`) and whether this agent, another agent, or probably the user caused it (`causedBy`).
- When several agents edit the same file at once, their edits no longer get tangled. Each edit now runs to the end before the next one starts, in the order they arrived, so every tool call is exactly one undo step. Reads still run alongside edits without waiting. Undo requests wait for the edit in progress instead of landing in the middle of it.
- An edit that waited in the plugin until its time limit had already run out is skipped (`plugin_queue_timeout`, nothing changed) instead of running after the agent was told it failed. The plugin now uses the time limit Grip sends with each call (before, it assumed 10 seconds whatever Grip used). This only covers an edit that has not started: an edit that started in time and is still running when the time limit passes cannot be stopped, and the agent gets `maybe_applied`.
- Scripts that run at the same time no longer disturb each other's pacing.
- When Figma restarts the plugin while an edit is running, edits waiting behind it now move to the new connection and wait their turn there. Before, they could be sent to the old, dying connection and fail with `maybe_applied` although they never ran, while a newer edit went out on the new connection at the same time. A file now never gets two edits at once, also during the switch, and moving an edit does not restart its 60-second waiting limit.
- With two plugin windows open on the same file, switching pages in the older window no longer makes your agent's calls go to it instead of the newer one.
- Renaming a local or unsaved file no longer loses your agent's binding when Figma restarts the plugin. A copy of the file (same file ID, another name) is still never mistaken for it.
- An edit that times out while an earlier, already timed-out edit is still running in the plugin now says it was most likely skipped (the plugin does not start it), instead of only `maybe_applied`. Re-read before retrying all the same.
- If the connection to Grip drops during `trigger_undo`, `notify` or `open_external_url`, the error now says to check before retrying instead of calling the call safe to retry (retrying an undo could undo twice).
- `set_selection` and `scroll_to` accept `keepPage: true`, which never switches the page you are looking at (it reports an error naming the other page instead). `get_selection`, `find_with_criteria` and `create_node` accept `pageId` to work on a specific page without switching to it. Without these options nothing changes.
- Each file now gets its own ID, stored in the file, so files that have no Figma file key (local or unsaved files) can be told apart. A file you can only view gets no ID. A duplicated file can start with the same ID as its original, so the ID never overrides a real Figma file key: an agent bound to the original stays on it when a copy opens. For local files the ID counts together with the file name, so a copy under another name is listed on its own and an agent that is not bound is asked to choose.
- Document change notifications now say how many changes came from this Figma session and how many from other people in the file, and count every change in the half-second window instead of only the last batch.

The changes to edit ordering, skipped late edits, script pacing, `keepPage`/`pageId`, file IDs and change notifications are in the Figma plugin, so they take effect only once the updated plugin is republished in Figma (and each user's plugin has updated).

## 0.8.0

**Grip can update itself, but only when you say so, and only to a version your Figma plugin can talk to.**

- Grip works with any MCP agent, not just Claude. The install steps now let the installing agent decide how to register Grip in its own client: `install.mjs --no-register` installs the files and prints how to connect (HTTP address, stdio command, example snippets for Cursor and Codex), and `--print-config` prints that without installing anything. The default still registers with Claude.
- When a newer version is available, the plugin's status strip in Figma turns **purple** and pulses. Hover it for a short "Update available" tooltip; **one click installs it**. The strip goes grey for a second while Grip restarts, then green again. If something goes wrong it flashes red once and goes back to purple.
- If your bridge is older than 0.8.0 (it cannot update itself), the plugin's strip also turns purple with "Bridge update needed"; clicking it opens the install page.
- Grip checks that your Figma plugin is new enough for the update first. The update is offered per Figma window: a window whose plugin is too old never turns purple, and it does not stop other windows from being offered the update. If no open window has a new enough plugin, the update is not offered at all (not in the strip, not to your agent) and Grip tells you to update the plugin in Figma first. When you update, any other window with an old plugin stops working until you update that plugin in Figma, and Grip warns about it. A release that cannot prove its compatibility is never offered.
- Ask your agent to "update Grip" and it tells you what is new, then installs only after you say yes; if your agent can show prompts, Grip asks you itself. Nothing is ever installed on its own, and your agent hears about a given update at most once every three days.
- You can also update from a terminal: `node ~/.grip/grip-bridge.mjs update` (add `--check` to only look, `--rollback` to go back to the previous bridge; the plugin files stay at the new version).
- Updates come from this repository's GitHub Releases. Every file is checked against the SHA-256 list published with the release, and the new bridge must start and report its version before it replaces the old one. The previous bridge is kept so you can undo.
- Grip looks once a day whether a newer version exists. Set `GRIP_NO_UPDATE_CHECK=1` to turn that off completely.
- Installing is now one download: tell your agent "Install Grip from https://github.com/spendolas/grip/releases/latest" and the steps in the README fetch a single zip from that release, verify it, and run the installer.
- If you installed from a git clone, Grip never overwrites that install. Update it with `git pull`, `npm run build` and `node bridge/install.mjs`.
- Bridge schemas moved to zod 4, which fixes the one dependency advisory the audit used to accept (zod memory exhaustion on oversized lists). The tool descriptions agents see are unchanged, and the dependency audit now has no accepted advisories.

## 0.7.0

**Grip now covers many more of Figma's newer plugin features.**

- Dev Mode status: read and set the "Ready for dev" / "Completed" status on a node.
- Pages: page guides, page background colors and prototype starting points can be read and changed.
- Components: description with Markdown, default variants, and a way to clear a slot back to its default.
- Text: leading trim, list and hanging indents, extra decoration options, and a flag for text whose font is missing.
- Variables: resolve what a variable ends up as for a specific layer, see the modes a layer actually uses, read values of extended collections, and remove a mode override or a code syntax.
- Styles: reorder style folders, and read the file's color profile.
- Layout and shapes: wrap alignment, mask types, mirrored handles on vectors, fixed children in auto layout, appending into specific grid cells, optional geometry data on reads, and pattern paints.
- FigJam and Slides: more sticky, connector and table-cell properties, and slide focus and skip.

## 0.6.1

**Importing a library item with a wrong key now fails in seconds instead of hanging.**

- Importing a component, style or variable by key from a team library used to wait for Figma, which never answers for a key it cannot resolve. Grip now gives up after 6 seconds with a clear `library_key_unresolved` error that explains the usual causes: an unknown key, a library that is not enabled for this file, or an item that was never published.

## 0.6.0

**Browse team libraries, and a clear message when a Figma plugin is out of date.**

- Team libraries: list the variables a library offers, so you can find the keys needed to import them.
- Extended variable collections: see which collections extend others, with their parents, overrides and per-mode inheritance. You can create an extended collection and remove its overrides.
- Publish status now works for components and component sets, not only styles and variables.
- Fixed extending a library collection by key, which never worked.
- If the plugin open in Figma is older than the bridge, calls it cannot answer now say so and tell you to re-run the plugin, instead of failing with a confusing protocol error. The plugin and bridge versions now move together.
