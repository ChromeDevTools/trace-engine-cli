# Trace Engine CLI (`trace-engine-cli`)

A fast, standalone, token-efficient command-line tool built on top of Chrome DevTools Trace Engine. It inspects Chromium performance traces (`.json` or `.json.gz`) and converts them into structured, high-signal summaries optimized for LLM context windows, AI coding agents, and developer performance diagnostics.

---

## Why `trace-engine-cli`?

Raw Chromium performance traces are massive (often 20MB–200MB+ uncompressed), containing millions of low-level JSON events. Feeding raw traces directly to an LLM quickly exhausts token limits, incurs high costs, and drowns the model in noise.

`trace-engine-cli` solves this by:
- **Token Compression**: Reduces trace context sizes by up to **95%+** through domain-specific extractors and tabular **TOON** (Token-Oriented Object Notation) serialization.
- **Chrome DevTools Trace Engine Integration**: Uses Chrome DevTools' battle-tested Trace Engine (`@paulirish/trace_engine`) to compute exact Core Web Vitals, task trees, and insight models.
- **Relative Timeline Model**: Defaults to elapsed time from trace start (`0ms`), matching the DevTools Performance panel timeline ruler and eliminating timestamp calculation errors.
- **Progressive Drill-Down**: Guides agents and humans from high-level summaries (`overview`) down into specific performance bottlenecks (`insights`, `tasks`, `find`, `profile`, `diff`, `scheduling`, `network`, `interactions`, `shifts`, `events`, `navigations`, `scan`).
- **Flexible Engine Resolution**: Uses `@paulirish/trace_engine` by default, or bundles single-file trace engine artifacts directly from local `devtools-frontend` checkouts.

---

## Installation

Requires Node.js 22.17 or later.

Install [`trace-engine-cli`](https://www.npmjs.com/package/trace-engine-cli) globally from npm to add `trace-engine-cli` to your `$PATH`:

```bash
npm install -g trace-engine-cli
trace-engine-cli /path/to/trace.json.gz
```

Or run it directly with `npx`:

```bash
npx trace-engine-cli /path/to/trace.json.gz
```

---

## Using with AI Coding Agents

`trace-engine-cli` is designed for progressive self-discovery so AI coding agents can learn its capabilities at runtime without loading the entire manual into your system prompt.

### How Agents Discover Capabilities

1. **Default overview + built-in drill-down hints (`trace-engine-cli <file>`)**:
   Calling `trace-engine-cli <file>` with no subcommand runs `overview` and appends a `# Drill-down commands:` reference footer to the output. That first call gives the agent the trace bounds, Core Web Vitals, main-thread category breakdown, and syntax for follow-up commands.
2. **Top-level command discovery (`trace-engine-cli` or `trace-engine-cli --help`)**:
   Running `trace-engine-cli` with no arguments or passing `--help` prints the available commands and global options.
3. **Subcommand flag discovery (`trace-engine-cli <subcommand> --help`)**:
   Running `--help` on any subcommand (for example, `trace-engine-cli insights --help` or `trace-engine-cli events --help`) prints the flags, choices, and defaults for that command.

### Option 1: Minimal `AGENTS.md` / `CLAUDE.md` Rule

Add this snippet to your project instruction file (`AGENTS.md`, `CLAUDE.md`, or `.cursorrules`) to stop your agent from writing ad-hoc JSON parsing scripts and direct it to `trace-engine-cli`:

```markdown
## Performance Trace Analysis (`.json`, `.json.gz`)

- Never parse or search trace files manually with `jq`, `python`, `node -e`, `zcat`, or shell loops. Use `trace-engine-cli`, which handles gzip decompression, DevTools Trace Engine parsing, and token-compact TOON formatting.
- Start an open-ended trace investigation with `trace-engine-cli <file>`. Use its drill-down suggestions to choose follow-up commands.
- When you already know which analyses you need for one trace, run `trace-engine-cli report <file> --sections <list>` to parse it once.
- To search across multiple trace files or directories, run `trace-engine-cli scan <dir-or-glob> [options]`.
- Run `trace-engine-cli --help` or `trace-engine-cli <subcommand> --help` to inspect available subcommands and flags.
```

### Option 2: Install the Trace Analysis Skill

**Codex**

```bash
codex plugin marketplace add ChromeDevTools/trace-engine-cli
codex plugin add trace-engine-cli@trace-engine-cli
```

The plugin provides the `chrome-trace-analysis` skill. Follow [Installation](#installation) to set up the CLI. For another agent, copy the [skill file](skills/chrome-trace-analysis/SKILL.md) into its skills directory.

---

## Quick Start

Invoking `trace-engine-cli` with a trace file path runs the `overview` command and appends the `# Drill-down commands:` reference footer:

```bash
# Default overview + drill-down hints in TOON format (optimized for LLMs)
trace-engine-cli trace.json.gz

# Overview in Markdown format (optimized for humans & GitHub)
trace-engine-cli trace.json.gz --format md

# Show all available subcommands and global flags
trace-engine-cli --help
```

Pass `-` as the file to read the trace from stdin. Plain JSON and gzip data are both accepted. `scan` reads files and directories only.

```bash
cat trace.json.gz | trace-engine-cli -
curl -s https://example.com/trace.json | trace-engine-cli tasks - --top 5
```

### Global Options

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `-f, --format` | `'toon' \| 'md' \| 'json'` | `'toon'` | Output serialization format |
| `--trace-engine`| `string` | — | Path to a custom DevTools trace engine bundle |
| `--help` | `boolean` | — | Show help and synopsis |

### Time Range Options

All commands except `threads`, `diff` and `scan` accept these options. `diff` accepts `--absolute-timestamps` for its `--window-a` and `--window-b` values. `threads` and `scan` reject both options.

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `--time-range` | `string` | — | Filter window relative to trace start (e.g. `"3500,4200"`, `"3.5s,4.2s"`, `"100ms-500ms"`) |
| `--absolute-timestamps` | `boolean` | `false` | Treat time ranges as raw absolute trace timestamps rather than relative to trace start |

---

## Relative vs. Absolute Timestamps & Units

All time-range inputs (`--time-range`, `--window-a`, `--window-b`, `--bucket`) support:
- **Relative timestamps by default**: `0` or `0ms` represents trace start (`bounds.minMs`). `3500` or `3.5s` represents `bounds.minMs + 3500ms`.
- **Unit suffixes**:
  - `s` (seconds): e.g. `3.5s`, `4.2s`
  - `ms` (milliseconds, default): e.g. `3500ms`, `500`
  - `us` / `µs` (microseconds): e.g. `3500000us`
- **Range formats**: Comma (`"3.5s,4.2s"`), colon (`"3.5s:4.2s"`), range dots (`"3500ms..4200ms"`), or hyphen (`"100ms-500ms"`).
- **Absolute mode**: Pass `--absolute-timestamps` to specify raw trace timestamps.

---

## Subcommands

### 1. `overview` (default)
High-level trace metadata, Core Web Vitals (FCP, LCP, CLS, INP), a non-overlapping breakdown of main-thread time, and diagnostic warnings.

The breakdown uses the same instrumented timeline events with and without CPU
samples. With `--thread PID:TID`, the breakdown describes that
renderer thread and Web Vitals still describe the page.
Style recalculation appears in `styleMs`, and `interruptMs` tracks V8 API interrupt callbacks used by the tracer and CPU throttling.

```bash
# Default invocation (includes the drill-down commands footer)
trace-engine-cli trace.json.gz

# Explicit subcommand (omits the drill-down commands footer)
trace-engine-cli overview trace.json.gz
```

**Example TOON Output (`trace-engine-cli trace.json.gz`):**
```yaml
bounds:
  minMs: 122410994.89
  maxMs: 122416385.85
  durationMs: 5390.96
mainUrl: "https://web.dev/"
navigationStartMs: 122410996.89
coreWebVitals:
  fcp:
    valueMs: 129.21
    rating: good
  lcp:
    valueMs: 129.21
    rating: good
    url: "https://web-dev.imgix.net/image/example.svg"
  cls:
    value: 0
    rating: good
    worstClusterScore: null
  inp: null
mainThreadBreakdown:
  scriptingMs: 1.69
  styleMs: 30
  layoutMs: 50.13
  paintMs: 14.9
  compositeMs: 3
  gcMs: 0.07
  interruptMs: 100
  systemMs: 133.52
  idleMs: 5057.65
  totalMs: 5390.96
warnings[1]: 1 render-blocking resource(s) detected.

# Drill-down commands:
# - trace-engine-cli report <file> [--sections <list>] [--tasks-tree <bottom-up|top-down>] [--tasks-top <n>] [--network-top <n>]
# - trace-engine-cli insights <file> [--category <lcp|inp|cls|render-blocking|third-parties>] [--navigation <id>]
# - trace-engine-cli tasks <file> [--min-duration <ms>] [--tree <bottom-up|top-down>] [--url-only] [--top <n>]
# - trace-engine-cli find <file> [--function <name>] [--url <pattern>] [--time-range <start,end>]
# - trace-engine-cli threads <file>
# - trace-engine-cli profile <file> [--time-range <start,end>] [--bucket <ms>]
# - trace-engine-cli diff <file> --window-a <start,end> --window-b <start,end>
# - trace-engine-cli scheduling <file> [--time-range <start,end>]
# - trace-engine-cli network <file> [--render-blocking] [--slowest <n>] [--initiator-chain <url>] [--strip-query]
# - trace-engine-cli interactions <file>
# - trace-engine-cli shifts <file> [--events]
# - trace-engine-cli events <file> [--name <names>] [--cat <category>] [--fields <fields>]
# - trace-engine-cli navigations <file>
#
# Multi-file search:
# - trace-engine-cli scan <dir-or-glob> [--name <names>] [--cat <category>] [--grep <pattern>]
```

---

### 2. `insights`
Extracts actionable diagnostic insight cards generated by Chrome DevTools Insight models.

The default is a main-frame navigation with a measured LCP when available.
Use `--navigation` to select a trace navigation ID or InsightSet ID.
With `--time-range`, insights select from navigation windows that overlap the range.

Without `--category`, the output starts with `models`. It lists every insight model of the selected navigation:

- `state`: `fail`, `informative` or `pass`. Failing models come first.
- `metricSavings`: the estimated improvement in `fcpMs`, `lcpMs`, `tbtMs`, `inpMs` or `cls`, when the engine gives one.
- `wastedBytes`: the estimated transfer size that can be saved, when the engine gives one.

If the engine cannot compute a model, `warnings` gives the model key and the error.

```bash
# All insights
trace-engine-cli insights trace.json.gz

# Filter by diagnostic category
trace-engine-cli insights trace.json.gz --category lcp
trace-engine-cli insights trace.json.gz --category inp
trace-engine-cli insights trace.json.gz --category cls
trace-engine-cli insights trace.json.gz --category render-blocking
trace-engine-cli insights trace.json.gz --category third-parties

# Target a specific navigation ID or InsightSet ID
trace-engine-cli insights trace.json.gz --navigation NAVIGATION_0
trace-engine-cli insights trace.json.gz --navigation 9E74B39B7C378297071F6E3618C4BC14
```

---

### 3. `tasks`
Long tasks and aggregated call trees for a renderer thread. Aggregated rows
show their first event timestamp. Top-down rows include the call path, and
`--url-only` limits output to rows with source URLs.

```bash
# List long tasks above 50ms (default)
trace-engine-cli tasks trace.json.gz

# Custom duration threshold and limit within relative window
trace-engine-cli tasks trace.json.gz --min-duration 20 --time-range "1s,4s" --top 10

# Bottom-up call tree with source URLs, sorted by self-time
trace-engine-cli tasks trace.json.gz --tree bottom-up --url-only --top 20

# Top-down call tree (aggregated and sorted by total duration)
trace-engine-cli tasks trace.json.gz --tree top-down --top 20
```

---

### 4. `find`
Search executions by function name or script URL substring to inspect call
frequency and duration. Pass both `--function` and `--url` to require both matches.

```bash
# Search for invocations of a function across the whole trace
trace-engine-cli find trace.json.gz --function "drawEventTiles"

# Search calls in one script within a relative time window
trace-engine-cli find trace.json.gz --url "/app.js" --time-range "3.5s,4.2s"
```

---

### 5. `profile`
Time-bucketed CPU profiling progression across discrete slices (e.g. 50ms buckets) to analyze temporal shifts in CPU consumption during gestures.

```bash
# Profile with automatic bucket sizing
trace-engine-cli profile trace.json.gz --time-range "3.5s,4.1s"

# Specify 50ms bucket slices and top 5 functions per slice
trace-engine-cli profile trace.json.gz --time-range "3500ms,4100ms" --bucket 50ms --top 5
```

`--bucket` must be at least `0.01ms`. A profile can have a maximum of 1000 buckets. If the time range divided by the bucket size is more than 1000, the command fails and shows the smallest valid bucket size.

---

### 6. `diff`
Differential CPU profiling comparing non-overlapping time windows in the trace (e.g. stalled gesture window vs healthy recovery window).

```bash
trace-engine-cli diff trace.json.gz --window-a "3.55s,4.0s" --window-b "4.0s,4.45s" --top 10
```

---

### 7. `scheduling`
Inspects async task and animation frame scheduling lifecycle (`requestAnimationFrame`, `setTimeout`), detecting cancellation rates and rAF/timer thrashing.

```bash
# Async task metrics for the full trace
trace-engine-cli scheduling trace.json.gz

# Narrow to a specific relative interaction window
trace-engine-cli scheduling trace.json.gz --time-range "3.5s,4.1s"
```

---

### 8. `network`
Network request waterfall, priority, timings (Queueing, DNS, SSL, TTFB, Download), and request initiator chains.

Use `--strip-query` to remove query strings from request and initiator URLs in
output. Initiator-chain matching still uses the original URLs.

```bash
# Top 20 slowest requests
trace-engine-cli network trace.json.gz --slowest 20

# Filter render-blocking resources only
trace-engine-cli network trace.json.gz --render-blocking

# Inspect the upstream initiator chain for a request (by requestId or URL)
trace-engine-cli network trace.json.gz --initiator-chain "analytics.js"
```

---

### 9. `interactions`
Inspects user interaction latencies (Interaction to Next Paint - INP), broken down into input delay, processing duration, and presentation delay with target DOM node selectors.

```bash
trace-engine-cli interactions trace.json.gz
```

---

### 10. `shifts`
Cumulative Layout Shift (CLS) session window clusters, cumulative scores, and culprit DOM elements causing visual instability. Pass `--events` to include individual shift event payloads, navigation IDs, and impacted DOM nodes.

For shifted nodes, the CLI reports recorded backend node IDs, renderer process and
frame, and bounding rectangles. It also shows any DOM names and selectors
present in the recording.

```bash
# Cluster summary
trace-engine-cli shifts trace.json.gz

# Include individual shift events and impacted node debug names
trace-engine-cli shifts trace.json.gz --events
```

---

### 11. `events`
Inspect and filter raw trace events directly without custom parsing scripts. Supports filtering by event name, category, phase, time range, and projecting arbitrary nested payload fields via dot-notation:

```bash
# Match specific event names
trace-engine-cli events trace.json.gz --name LayoutShift,navigationStart

# Extract specific dot-notation payload fields
trace-engine-cli events trace.json.gz --name LayoutShift --fields args.data.navigationId,args.data.is_main_frame

# Filter by category and phase
trace-engine-cli events trace.json.gz --cat devtools.timeline --phase X --top 20
```

---

### 12. `navigations` (alias: `navs`)
Inspect navigations, their primary main frame status, and their mapped Chrome DevTools Trace Engine `InsightSet` IDs. Pass `--time-range` to list starts within a window.

```bash
trace-engine-cli navigations trace.json.gz
```

---

### 13. `scan`
Scan multiple trace files, directories, or glob patterns for specific events, categories, phases, raw text substrings, or payload property existence. Uses fast string pre-filtering before JSON parsing for rapid discovery across hundreds of test fixtures without loading heavy trace engine pipelines:

```bash
# Scan a directory for a specific event name
trace-engine-cli scan front_end/panels/timeline/fixtures/traces/ --name LayoutShift

# Find which fixture contains a specific string in event payloads
trace-engine-cli scan test/fixtures/ --grep "LayerTreeHostImpl:snapshot"

# Scan multiple glob patterns for composite categories
trace-engine-cli scan "traces/*.json.gz" --cat devtools.timeline --top 10

# Find traces containing specific payload fields
trace-engine-cli scan fixtures/ --name TracingStartedInBrowser --fields args.data.frames
```

Files that scan cannot read, decompress or parse are listed in `skippedFiles` with the reason. Scan continues with the other files. A file with invalid JSON is only reported when its text contains the query, because a file without the query text cannot match.

---

### 14. `threads`

List renderer threads, their frame URLs, and CPU sample availability. Use
`--thread PID:TID` with `overview`, `tasks`, `profile`, `find`, or `diff` to
select a renderer, including one for an out-of-process iframe.

```bash
trace-engine-cli threads trace.json.gz
```

---

### 15. `report`

Run selected analyses from one trace parse. Each section uses its standalone
command's defaults.

| Option | Description |
| --- | --- |
| `--sections <list>` | Comma-separated section names. Defaults to `overview,tasks,shifts,network`. Use `report --help` to list the available sections. |
| `--time-range <range>` | Shared time window. Each section interprets it as its standalone command does. |
| `--thread <PID:TID>` | Renderer thread for `overview`, `tasks`, and `profile`. |
| `--tasks-tree <mode>` | Show `bottom-up` or `top-down` call rows in `tasks`. Defaults to the long-task list. |
| `--tasks-top <n>` | Limit the `tasks` section to the top N rows. Defaults to 20. |
| `--network-top <n>` | Limit the `network` section to the N slowest requests. Defaults to 20. |
| `--strip-query` | Remove query strings from URLs in the `network` section. |

```bash
trace-engine-cli report trace.json.gz
trace-engine-cli report trace.json.gz --sections overview,insights,tasks --format md
```

---

## Output Formats

### TOON (Default)
[TOON (Token-Oriented Object Notation)](https://github.com/toon-format/toon) is a compact, uniform tabular format designed to maximize information density for LLMs. It avoids verbose JSON syntax delimiters while preserving structured typing.

### Markdown (`--format md`)
Generates standard GitHub Flavored Markdown (GFM) tables and summary headings, ideal for terminal viewing or pasting into PR descriptions.

### JSON (`--format json`)
Prints the command result as JSON for scripts and automations. The default
overview omits its drill-down footer in this format.

```bash
trace-engine-cli overview trace.json.gz --format json | jq '.mainThreadBreakdown.scriptingMs'
```

### Check thresholds in CI

`jq -e` exits with code 1 when the result is `false` or `null`. Use it to fail a CI job when a metric is over a threshold:

```bash
# Fail if LCP is over 2.5 s or CLS is over 0.1
trace-engine-cli overview trace.json.gz --format json \
  | jq -e '(.coreWebVitals.lcp.valueMs // infinite) <= 2500 and (.coreWebVitals.cls.value // infinite) <= 0.1'

# Fail if a Core Web Vital has a poor rating
trace-engine-cli overview trace.json.gz --format json \
  | jq -e '[.coreWebVitals[].rating] | all(. != "poor")'
```

A metric that the trace does not contain is `null`. In jq, `null <= 2500` is `true`, so `// infinite` makes the first check fail when the metric is missing.

---

## Bundling Local DevTools Trace Engine

To run `trace-engine-cli` against the latest Chrome DevTools Trace Engine changes from a local `devtools-frontend` repository without needing Ninja:

```bash
DEVTOOLS_PATH=/path/to/devtools-frontend npm run bundle:engine
```

This compiles a zero-dependency bundle into `src/engine/vendor/trace_engine.js`. `trace-engine-cli` will automatically detect and prioritize this local vendor file over the npm module.

---

## Development & Testing

```bash
# Install dependencies, build, and link locally
npm install
npm run build
npm link

# Run test suite (118+ unit tests via node:test)
npm test

# Run linter and type-checking (Biome & tsc)
npm run check

# Auto-format codebase
npm run format
```

---

## License

Apache-2.0

Eligibility for the [Google Open Source Software Vulnerability Rewards Program](https://bughunters.google.com/open-source-security) is determined by the [Google Open Source Software Vulnerability Reward Program Rules](https://bughunters.google.com/about/rules/open-source/google-open-source-software-vulnerability-reward-program-rules).
