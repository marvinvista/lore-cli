# Architecture

Lore has three layers:

- `raw/`: immutable source files selected by the human.
- `wiki/`: compiled markdown maintained by agents.
- `AGENTS.md`: the operating contract that tells agents how to maintain the workspace.

The CLI handles mechanical work:

- create the folder structure;
- capture local files or URLs;
- create source notes;
- create entity/concept source trails;
- register source status and attachments;
- refresh the index;
- append the log;
- produce extractive sourced answers for questions;
- generate first-class agent prompts for ingest and query workflows;
- create maintenance harnesses that freeze raw/wiki state before agent judgment work;
- score agent maintenance against evidence, claims, review progress, raw immutability, and lint health;
- queue contradiction and stale-claim review reports;
- run health checks.

The agent handles judgment:

- decide which claims matter;
- reconcile contradictions;
- update concept/entity pages;
- produce durable synthesis;
- inspect raw sources for exact evidence.

This split keeps Lore useful without pretending a deterministic CLI can replace an LLM.

## Full Loop

The intended loop is:

1. `lore add <source>` captures source truth under `raw/` or `raw/assets/`.
2. `lore ingest` creates deterministic source notes, updates entity/concept source trails, records source status, and writes an exact follow-up task under `wiki/maintenance/`.
3. `lore ingest` also creates a maintenance harness under `.lore/harness/` and a scoreable task under `wiki/maintenance/`.
4. An agent completes the judgment-heavy task: reconcile claims, update pages, cite evidence, append the log, and leave unresolved work in `wiki/review/`.
5. `lore harness score` verifies the maintenance pass against the frozen snapshot and any required/forbidden claim assertions.
6. `lore ask "question" --save` writes a sourced answer that can become durable synthesis.
7. `lore reconcile`, `lore review`, `lore status --json`, and `lore lint` keep the workspace inspectable.

Lore keeps this local and dependency-free. The CLI proves the filesystem loop; the agent supplies judgment.

The harness does not pretend deterministic code can reason like an LLM. It makes the judgment auditable: raw files cannot drift, current claims must appear where specified, stale claims must disappear from maintained pages, changed pages must cite evidence, review items must move, and lint must pass.

## Karpathy Dogfood

`lore init --example karpathy` preloads a source-attributed corpus derived from Karpathy's LLM Wiki guidance. `lore demo karpathy` runs that corpus through the same harness path users will run locally:

1. initialize a workspace;
2. add the Karpathy example sources;
3. ingest into source/entity/concept pages;
4. create a strict semantic harness;
5. perform a Codex-style maintenance pass;
6. score the result;
7. save a reusable answer back into `wiki/synthesis/`.
