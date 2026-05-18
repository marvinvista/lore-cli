# Evals

Lore's evals are executable product checks, not model benchmarks.

Run:

```bash
npm run eval
```

The current suite verifies:

- workspace initialization and health checks;
- source capture and deterministic source-note creation;
- entity and concept routing pages from ingest;
- generated post-ingest agent tasks;
- image attachment capture and source-note surfacing;
- review queue creation for stale or changed claims;
- final extractive answers with local citations;
- BM25-style local search;
- first-class ingest and query prompts;
- automatic maintenance harness creation during ingest;
- semantic harness scoring for required current claims and forbidden stale claims;
- harness failure on raw-source mutation;
- a fixture corpus in `examples/reconciliation-corpus/` with old/new roadmap evidence and customer-call context;
- machine-readable `lore status --json` data;
- latest harness status in `lore status --json`;
- end-to-end `lore demo`;
- end-to-end `lore demo karpathy`.

When adding features, add an eval that proves the agent-maintained wiki loop improved or stayed intact.
