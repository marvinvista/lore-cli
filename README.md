# Lore

A markdown memory layer your agents can maintain.

Lore turns a folder of sources into a local, inspectable knowledge base: raw files stay immutable, compiled pages live in `wiki/`, and coding agents get a clear contract for ingesting, querying, and repairing the workspace.

It is intentionally boring infrastructure: files, folders, logs, links, and a CLI your agent can call.

## Install

```bash
npm install -g @marvinvista/lore-cli
```

For local development:

```bash
npm link
```

## Quick Start

```bash
lore init my-research
cd my-research

lore add ../notes/interview.md
lore ingest
lore prompt ingest
# complete the generated maintenance task with your agent
lore harness score
lore ask "what are the strongest product signals?" --save
lore reconcile
lore lint
lore doctor
```

For the canonical LLM Wiki example:

```bash
lore init karpathy-lore --example karpathy
cd karpathy-lore
lore ingest
lore harness score
```

That creates:

```text
raw/                 # human-curated source truth
raw/assets/          # local attachments and images
wiki/index.md        # first-read navigation surface
wiki/log.md          # append-only timeline
wiki/pages/          # deterministic source notes
wiki/entities/       # entity pages maintained from source trails
wiki/concepts/       # concept pages maintained from source trails
wiki/synthesis/      # durable answers and memos
wiki/review/         # source-status, stale-claim, contradiction queue
wiki/maintenance/    # exact follow-up tasks for agents
.lore/harness/       # scoreable maintenance contracts and reports
AGENTS.md            # instructions for Codex, Claude Code, OpenCode, etc.
```

## Commands

| Command | What it does |
| --- | --- |
| `lore init [dir]` | Creates a local Lore workspace. |
| `lore init [dir] --example karpathy` | Creates a Lore workspace preloaded with a source-attributed Karpathy LLM Wiki example corpus. |
| `lore add <file-or-url>` | Copies a local source, fetches a URL, or stores an image/attachment under `raw/`. |
| `lore ingest` | Creates source notes, updates entity/concept source trails, queues review items, and emits an agent task. |
| `lore ask "question"` | Produces an extractive answer with local file citations. |
| `lore ask "question" --save` | Files the sourced answer into `wiki/synthesis/` and logs it. |
| `lore search "query"` | Searches `raw/` and `wiki/` with a local BM25-style scorer. |
| `lore prompt ingest` | Prints the exact agent task for post-ingest wiki maintenance. |
| `lore prompt query "question"` | Prints the exact agent task for sourced query work. |
| `lore harness create` | Freezes raw/wiki state and writes a scoreable agent maintenance contract. |
| `lore harness score [id]` | Scores whether the agent maintained the wiki correctly after the snapshot. |
| `lore harness list` | Lists available maintenance harnesses. |
| `lore reconcile` | Creates a stale-claim and contradiction review report. |
| `lore review` | Lists pending source-status and review-queue work. |
| `lore status --json` | Prints machine-readable workspace health. |
| `lore lint` | Checks index drift, source coverage, broken wiki links, and missing required files. |
| `lore doctor` | Prints workspace health and the next useful command. |
| `lore demo [dir]` | Builds and runs a complete tiny workspace end to end. |
| `lore demo karpathy [dir]` | Runs the Karpathy LLM Wiki dogfood loop through harness scoring. |
| `lore serve` | Serves the markdown workspace locally. |

## Why This Exists

Most document workflows retrieve raw chunks at question time. Lore compiles knowledge once and keeps it current. Every ingest, query, and lint pass can improve the repo, so the knowledge base compounds instead of disappearing into chat history.

Lore does not try to replace your agent. It gives the agent a filesystem it can reason about, verify, and maintain.

## Agent Workflow

1. Run `lore doctor`.
2. Read `wiki/index.md`.
3. Run `lore ingest`, then complete the generated task in `wiki/maintenance/`.
4. Run `lore harness score` after the agent maintenance pass.
5. Use `lore prompt query "..."` for reusable answer work.
6. Inspect raw files for exact evidence.
7. Reconcile affected entity, concept, synthesis, and review pages.
8. Run `lore lint` before handoff.

## Maintenance Harness

`lore ingest` automatically creates a maintenance harness. You can also create stricter semantic harnesses:

```bash
lore harness create \
  --name acme-export-reconciliation \
  --claim "Acme Analytics export is planned for Q2" \
  --forbid "Acme Analytics export is not planned" \
  --page "wiki/entities/Acme Analytics.md"
```

The harness freezes raw/wiki state and writes an agent task. After the agent updates the wiki:

```bash
lore harness score
```

The score gate checks raw immutability, lint health, maintained-page changes, required current claims, superseded claims, source citations, review progress, and a parseable log entry. It cannot make the agent intelligent by itself; it guarantees that judgment-heavy maintenance is inspected against an explicit contract.

See `examples/reconciliation-corpus/` for the eval corpus used to prove stale-roadmap reconciliation.

## Demo

```bash
lore demo /tmp/lore-demo
cd /tmp/lore-demo
lore status --json
lore review
```

The demo runs `init`, `add`, `ingest`, `ask --save`, `reconcile`, and `lint` against a tiny corpus with a stale roadmap claim.

```bash
lore demo karpathy /tmp/lore-karpathy-demo
```

The Karpathy demo runs `init --example karpathy`, `ingest`, strict harness creation, a Codex-style maintenance pass, `harness score`, `ask --save`, and `lint`. It should end with `Harness score: 100 (pass)`.

## Development

```bash
npm test
npm run eval
npm run check
npm pack --dry-run
```

No runtime dependencies. Node 20+.
