# Karpathy Dogfood

This is the canonical smoke path for proving Lore implements the LLM Wiki loop as a local CLI.

```bash
lore demo karpathy /tmp/lore-karpathy-demo
```

Expected result:

```text
Karpathy demo workspace: /tmp/lore-karpathy-demo
Source: https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f
Ran: init --example karpathy, ingest, harness create, Codex-style maintenance, harness score, ask --save, lint
Harness score: 100 (pass)
Lore lint passed.
```

What this proves:

- raw source notes remain immutable;
- source notes, entity pages, concept pages, index, and log are generated;
- a semantic harness can require current claims and forbid stale claims;
- the maintained synthesis page must cite source notes;
- review items must be marked resolved or blocked;
- reusable query output is filed back into `wiki/synthesis/`.

This does not claim deterministic code performs human-level judgment. It proves the CLI can create and score the contract an agent must satisfy.
