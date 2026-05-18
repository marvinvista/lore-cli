# Release Checklist

Run these before publishing:

```bash
npm run check
npm test
npm run eval
npm pack --dry-run
npm publish --access public
```

Manual smoke:

```bash
lore demo /tmp/lore-release-demo --force
lore demo karpathy /tmp/lore-karpathy-release-demo --force
lore status --root /tmp/lore-release-demo --json
lore review --root /tmp/lore-release-demo
lore harness list --root /tmp/lore-release-demo
```

Release rules:

- keep the package dependency-free unless a dependency removes real complexity;
- keep `lore demo` inspectable in a terminal;
- keep source truth under `raw/` immutable;
- keep agent prompts concrete enough to paste into Codex, Claude Code, or OpenCode;
- keep maintenance harness scoring strict enough to fail stale or uncited current claims;
- keep `lore demo karpathy` passing with a 100 harness score before publishing;
- ship only when `lore lint` passes on the demo workspace.
