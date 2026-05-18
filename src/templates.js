export function agentInstructions() {
  return `# Lore Agent Contract

This workspace is a local-first markdown knowledge base maintained by coding agents.

## Operating Model

- Humans curate sources in \`raw/\`.
- Agents maintain compiled knowledge in \`wiki/\`.
- \`wiki/index.md\` is the first-read navigation surface.
- \`wiki/log.md\` is append-only and chronological.
- Raw sources are source of truth; do not rewrite them during synthesis.

## Workflows

- Ingest: run \`lore ingest\` to create source notes mechanically, then complete the generated task in \`wiki/maintenance/\`.
- Maintain: update related entity pages in \`wiki/entities/\`, concept pages in \`wiki/concepts/\`, durable answers in \`wiki/synthesis/\`, and review queue files in \`wiki/review/\`.
- Query: read \`wiki/index.md\`, run \`lore search\`, open cited files, inspect raw sources for exact evidence, answer with sourced facts before inference, and file reusable answers in \`wiki/synthesis/\`.
- Reconcile: run \`lore reconcile\` when sources disagree, claims look stale, or status changed. Resolve the page when evidence is clear; otherwise leave an explicit review item.
- Lint: run \`lore lint\` before handoff and fix mechanical issues.

## Commands

- \`lore add <file-or-url>\` captures a source into \`raw/\`.
- \`lore ingest\` creates deterministic source notes, routing pages, and an exact follow-up agent task.
- \`lore ask "question" --save\` writes an extractive sourced answer into \`wiki/synthesis/\`.
- \`lore search "query"\` ranks local raw/wiki files.
- \`lore prompt ingest\` and \`lore prompt query "question"\` print first-class agent tasks.
- \`lore reconcile\` creates contradiction and stale-claim review reports.
- \`lore review\` shows pending source-status and review queue work.
- \`lore harness create\` freezes a maintenance contract before agent judgment work.
- \`lore harness score <id>\` verifies the agent maintained the wiki with evidence.
- \`lore status --json\` gives machine-readable workspace health.
- \`lore lint\` and \`lore doctor\` verify the workspace.
`;
}

export function indexTemplate() {
  return `# Lore Index

Read this file first. It catalogs compiled pages in this Lore workspace.
`;
}

export function logTemplate() {
  return `# Lore Log

Append-only record of ingests, durable queries, and maintenance passes.
`;
}

export function sourceNoteTemplate({
  title,
  sourcePath,
  sourceHash,
  summary,
  signals = [],
  entities = [],
  concepts = [],
  attachments = [],
}) {
  return `---
title: "${escapeYaml(title)}"
category: Source
source: ${sourcePath}
source_hash: ${sourceHash}
source_status: ingested
updated: ${new Date().toISOString().slice(0, 10)}
---

# ${title}

## Source

- Raw file: \`${sourcePath}\`
- Source hash: \`${sourceHash}\`

## Summary

${summary || "No summary extracted yet."}

## Signals

${listOrNone(signals)}

## Entities

${listOrNone(entities)}

## Concepts

${listOrNone(concepts.map((concept) => concept.replace(/-/g, " ")))}

## Attachments

${listOrNone(attachments.map((attachment) => `\`${attachment}\``))}

## Carry Forward

- Use this page as the compiled entry point for \`${sourcePath}\`.
- Inspect the raw source for exact wording, quotes, or disputed claims.
- Update related concept/entity pages when this source changes the durable picture.
- If this source contradicts earlier pages, update the current claim and leave the older claim in review history.
`;
}

export function entityPageTemplate({ entity, sourceLink }) {
  return `---
title: "${escapeYaml(entity)}"
category: Entity
updated: ${new Date().toISOString().slice(0, 10)}
---

# ${entity}

## Current Understanding

- Needs agent synthesis from cited sources.

## Source Trail

${sourceLink}

## Review Notes

- Keep claims current when newer sources supersede older notes.
`;
}

export function conceptPageTemplate({ concept, sourceLink }) {
  return `---
title: "${escapeYaml(concept)}"
category: Concept
updated: ${new Date().toISOString().slice(0, 10)}
---

# ${concept}

## Current Understanding

- Needs agent synthesis from cited sources.

## Source Trail

${sourceLink}

## Review Notes

- Prefer stable patterns over one-off mentions.
`;
}

export function reviewReportTemplate({ kind, items = [] }) {
  const rows = items.length
    ? items.map((item) => `- ${item.reason}: ${item.source}${item.title ? ` (${item.title})` : ""}`).join("\n")
    : "- No contradiction or stale-claim candidates found.";

  return `---
title: "${escapeYaml(`${kind} review ${new Date().toISOString().slice(0, 10)}`)}"
category: Review
updated: ${new Date().toISOString().slice(0, 10)}
---

# ${titleCase(kind)} Review - ${new Date().toISOString().slice(0, 10)}

## Queue

${rows}

## Agent Instructions

1. Open each cited source or page.
2. Decide which claim is current and which evidence supports it.
3. Update entity, concept, or synthesis pages with the reconciled claim.
4. Leave unresolved items here until a human or agent can decide.
5. Run \`lore lint\` after edits.
`;
}

export function harnessTaskTemplate({ spec }) {
  const requiredClaims = spec.requirements.requiredClaims.length
    ? spec.requirements.requiredClaims.map((claim) => `- ${claim}`).join("\n")
    : "- None specified. Preserve evidence-backed current claims.";
  const forbiddenClaims = spec.requirements.forbiddenClaims.length
    ? spec.requirements.forbiddenClaims.map((claim) => `- ${claim}`).join("\n")
    : "- None specified. Remove or quarantine stale claims when evidence supersedes them.";
  const expectedPages = spec.requirements.expectedPages.length
    ? spec.requirements.expectedPages.map((page) => `- ${page}`).join("\n")
    : "- Agent should choose the right entity, concept, synthesis, and review pages.";

  return `# Lore Maintenance Harness - ${spec.name}

Harness id: \`${spec.id}\`

This is a scoreable contract for judgment-heavy wiki maintenance. The CLI froze raw and wiki state after creating this task. Finish the maintenance work, then run:

\`\`\`bash
lore harness score ${spec.id}
\`\`\`

## Required Agent Work

1. Run \`lore status --json\`.
2. Read \`wiki/index.md\`, recent \`wiki/log.md\`, relevant source notes, and raw files.
3. Update entity, concept, synthesis, and review pages so the current wiki reflects the newest evidence.
4. Cite source notes or raw files for maintained claims.
5. Mark resolved review items with clear status text. Leave uncertain items open with the missing evidence named.
6. Preserve files under \`raw/\`.
7. Append a parseable \`wiki/log.md\` entry that mentions \`${spec.id}\`.
8. Run \`lore lint\`, then \`lore harness score ${spec.id}\`.

## Required Current Claims

${requiredClaims}

## Claims That Must Not Remain Current

${forbiddenClaims}

## Expected Pages

${expectedPages}

## Scoring Rules

- Raw files must remain byte-for-byte unchanged.
- Lint must pass.
- At least one maintained wiki page must change after the harness snapshot.
- Required current claims must appear on maintained pages.
- Forbidden stale claims must not appear on maintained pages.
- Changed maintained pages must include source evidence.
- Review items must move toward resolved or explicitly blocked.
`;
}

export function harnessScoreTemplate({ spec, score, pass, checks }) {
  return [
    `# Lore Harness Score - ${spec.id}`,
    "",
    `Score: ${score}`,
    `Minimum: ${spec.minimumScore}`,
    `Pass: ${pass ? "yes" : "no"}`,
    "",
    "## Checks",
    "",
    ...checks.map((check) => `- ${check.pass ? "PASS" : "FAIL"} ${check.name}: ${check.detail} (${check.points}/${check.maxPoints})`),
    "",
  ].join("\n");
}

function listOrNone(items) {
  return items.length ? items.map((item) => `- ${item}`).join("\n") : "- None";
}

function escapeYaml(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function titleCase(value) {
  return String(value).replace(/[-_/]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}
