# Lore Development Notes

Build Lore as a CLI-first local tool for coding agents.

## Product Rules

- Keep the first-run path fast: `lore init`, `lore add`, `lore ingest`, `lore ask`, `lore lint`.
- Prefer deterministic filesystem behavior over hidden services.
- Do not require an API key for core commands.
- Keep raw sources immutable and make compiled wiki files explicit.
- Make outputs easy for agents to parse and verify.
- Add dependencies only when they remove real complexity.
- Keep public language about Lore, not underlying architecture notes.

## Engineering Rules

- Use dependency-free Node unless a dependency earns its keep.
- Run `npm test` and `npm run check` before handoff.
- Keep examples small enough to inspect in a terminal.
- Keep the CLI usable from any current working directory via `--root`.
- Treat `npm run eval` as the product eval suite for wiki maintenance behavior.
- Keep `lore demo` green; it is the public proof of the full loop.
- Keep `lore demo karpathy` green; it is the canonical Karpathy LLM Wiki proof path.
- Keep `lore harness score` meaningful: it should fail when an agent leaves stale claims current, omits citations, mutates raw sources, or skips review/log updates.
