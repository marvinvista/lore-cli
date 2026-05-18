import test from "node:test";
import assert from "node:assert/strict";
import { appendFile, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  addSource,
  askLore,
  createHarness,
  demo,
  doctor,
  ingest,
  initProject,
  listHarnesses,
  lint,
  promptLore,
  reconcile,
  review,
  searchLore,
  scoreHarness,
  status,
} from "../src/core.js";

test("init creates a lore workspace", async () => {
  const root = await tempRoot();
  await initProject(root);

  const doctorResult = await doctor({ root });
  assert.match(doctorResult.output, /Lore doctor/);
  assert.match(doctorResult.output, /Health: green/);
});

test("init can preload the Karpathy example corpus", async () => {
  const root = await tempRoot();
  const result = await initProject(root, { example: "karpathy" });

  assert.match(result.lines.join("\n"), /Loaded example corpus: karpathy/);
  const rawFiles = await readdir(path.join(root, "raw"));
  assert.ok(rawFiles.includes("karpathy-llm-wiki-core-idea.md"));
  const statusResult = await status({ root });
  assert.equal(statusResult.data.counts.registeredSources, 4);
});

test("add and ingest compile a local source into the wiki", async () => {
  const root = await tempRoot();
  await initProject(root);
  const source = path.join(root, "note.md");
  await writeFile(source, "# Alpha Memo\n\n- Durable signal about beta customers.\n", "utf-8");

  await addSource(source, { root });
  const result = await ingest({ root });

  assert.deepEqual(result.lines.slice(0, 2), [
    "Ingested 1 raw source(s).",
    "Created 1 source note(s).",
  ]);

  const index = await readFile(path.join(root, "wiki/index.md"), "utf-8");
  assert.match(index, /\[\[Alpha Memo\]\]/);
});

test("ingest creates routing pages, review queue, and agent task", async () => {
  const root = await tempRoot();
  await initProject(root);
  const source = path.join(root, "note.md");
  await writeFile(source, [
    "# Acme Analytics Memo",
    "",
    "- Acme Analytics customers ask for CSV export.",
    "- Old roadmap says export is not planned.",
    "- Export is now planned for Q2.",
  ].join("\n"), "utf-8");

  await addSource(source, { root });
  const result = await ingest({ root });

  assert.match(result.lines.join("\n"), /Updated \d+ entity page\(s\) and \d+ concept page\(s\)\./);

  const entityPage = await readFile(path.join(root, "wiki/entities/Acme Analytics.md"), "utf-8");
  assert.match(entityPage, /\[\[Acme Analytics Memo\]\]/);

  const agentTask = await readFile(path.join(root, "wiki/maintenance", `agent-ingest-task-${today()}.md`), "utf-8");
  assert.match(agentTask, /Update entity, concept, and synthesis pages/);
  assert.match(agentTask, /Run `lore lint`/);

  const reviewResult = await review({ root });
  assert.equal(reviewResult.data.pendingSources.length, 0);
  assert.equal(reviewResult.data.reviewFiles.length, 1);

  const harnesses = await listHarnesses({ root });
  assert.equal(harnesses.data.harnesses.length, 1);
  assert.match(harnesses.data.harnesses[0].taskPath, /^wiki\/maintenance\/harness-/);
});

test("ask saves a final extractive sourced answer", async () => {
  const root = await tempRoot();
  await initProject(root);
  const source = path.join(root, "note.md");
  await writeFile(source, "# Alpha Memo\n\nBeta customers ask for export.\n", "utf-8");
  await addSource(source, { root });
  await ingest({ root });

  const result = await askLore("What do beta customers ask for?", { root, save: true });
  assert.match(result.output, /## Answer/);
  assert.match(result.output, /\[wiki\/pages\/Alpha Memo\.md\]|\[raw\/\d{4}-\d{2}-\d{2}-note\.md\]/);
  assert.match(result.output, /Saved: wiki\/synthesis\//);

  const lintResult = await lint({ root });
  assert.equal(lintResult.issues.length, 0);
});

test("search ranks local wiki and raw evidence", async () => {
  const root = await tempRoot();
  await initProject(root);
  const source = path.join(root, "exports.md");
  await writeFile(source, "# Export Notes\n\nCustomers mention export export export and billing once.\n", "utf-8");
  await addSource(source, { root });
  await ingest({ root });

  const result = await searchLore("export", { root, limit: 3 });

  assert.equal(result.data.results.length, 3);
  assert.match(result.output, /export/i);
});

test("image attachments are captured and surfaced during ingest", async () => {
  const root = await tempRoot();
  await initProject(root);
  const image = path.join(root, "chart.png");
  const source = path.join(root, "attachment-memo.md");
  await writeFile(image, Buffer.from("not-a-real-png"));
  await writeFile(source, "# Attachment Memo\n\nThe chart supports the export claim.\n", "utf-8");

  await addSource(image, { root, title: "Export Chart" });
  await addSource(source, { root });
  await ingest({ root });

  const statusResult = await status({ root });
  assert.equal(statusResult.data.counts.attachments, 1);

  const sourceNote = await readFile(path.join(root, "wiki/pages/Attachment Memo.md"), "utf-8");
  assert.match(sourceNote, /raw\/assets\/\d{4}-\d{2}-\d{2}-export-chart\.png/);
});

test("prompt commands are first-class agent handoffs", async () => {
  const root = await tempRoot();
  await initProject(root);

  const ingestPrompt = await promptLore("ingest", { root });
  assert.match(ingestPrompt.output, /Run `lore status --json`/);
  assert.match(ingestPrompt.output, /run `lore lint`/i);

  const queryPrompt = await promptLore("query", { root, question: "What changed?" });
  assert.match(queryPrompt.output, /Question: What changed\?/);
  assert.match(queryPrompt.output, /lore search/);
});

test("harness scores judgment-heavy maintenance against expected claims", async () => {
  const root = await tempRoot();
  await initProject(root);
  const fixtureDir = path.join(process.cwd(), "examples/reconciliation-corpus/raw");
  for (const file of await readdir(fixtureDir)) {
    await addSource(path.join(fixtureDir, file), { root });
  }
  await ingest({ root });

  const harness = await createHarness({
    root,
    name: "acme-export-reconciliation",
    requiredClaims: ["Acme Analytics export is planned for Q2"],
    forbiddenClaims: ["Acme Analytics export is not planned"],
    expectedPages: ["wiki/entities/Acme Analytics.md"],
    minimumScore: 90,
  });

  const beforeScore = await scoreHarness(harness.data.id, { root });
  assert.equal(beforeScore.data.pass, false);
  assert.ok(beforeScore.data.score < 90);

  await writeFile(path.join(root, "wiki/entities/Acme Analytics.md"), [
    "---",
    "title: \"Acme Analytics\"",
    "category: Entity",
    `updated: ${today()}`,
    "---",
    "",
    "# Acme Analytics",
    "",
    "## Current Understanding",
    "",
    "- Acme Analytics export is planned for Q2. Evidence: [[Acme Analytics New Roadmap]].",
    "",
    "## Source Trail",
    "",
    "- [[Acme Analytics New Roadmap]] - Newer roadmap supersedes the older roadmap.",
    "- [[Acme Analytics Old Roadmap]] - Historical note only; no longer current.",
    "",
  ].join("\n"), "utf-8");
  await appendFile(path.join(root, "wiki/log.md"), `\n## [${today()}] harness | ${harness.data.id} reconciled Acme Analytics export roadmap\n`, "utf-8");
  for (const file of await readdir(path.join(root, "wiki/review"))) {
    if (file.endsWith(".md") && file !== "README.md") {
      await appendFile(path.join(root, "wiki/review", file), "\nStatus: resolved - newer roadmap supersedes the stale claim.\n", "utf-8");
    }
  }

  const afterScore = await scoreHarness(harness.data.id, { root });
  assert.equal(afterScore.data.pass, true);
  assert.equal(afterScore.data.score, 100);
});

test("harness fails if raw sources change after snapshot", async () => {
  const root = await tempRoot();
  await initProject(root);
  const source = path.join(root, "source.md");
  await writeFile(source, "# Alpha\n\nOriginal source truth.\n", "utf-8");
  await addSource(source, { root });
  await ingest({ root });
  const harness = await createHarness({ root, name: "raw-immutability", minimumScore: 80 });
  const rawFile = path.join(root, "raw", (await readdir(path.join(root, "raw"))).find((file) => file.endsWith(".md")));

  await appendFile(rawFile, "\nMutation that should fail the harness.\n", "utf-8");

  const score = await scoreHarness(harness.data.id, { root });
  assert.equal(score.data.pass, false);
  assert.match(score.output, /FAIL raw sources preserved/);
});

test("harness fails when maintained claims lack citations", async () => {
  const root = await tempRoot();
  await initProject(root);
  const source = path.join(root, "new-roadmap.md");
  await writeFile(source, "# Acme Analytics New Roadmap\n\n- Acme Analytics export is planned for Q2.\n", "utf-8");
  await addSource(source, { root });
  await ingest({ root });
  const harness = await createHarness({
    root,
    name: "citation-required",
    requiredClaims: ["Acme Analytics export is planned for Q2"],
    expectedPages: ["wiki/entities/Acme Analytics.md"],
  });

  await writeFile(path.join(root, "wiki/entities/Acme Analytics.md"), "# Acme Analytics\n\n## Current Understanding\n\n- Acme Analytics export is planned for Q2.\n", "utf-8");
  await appendFile(path.join(root, "wiki/log.md"), `\n## [${today()}] harness | ${harness.data.id} updated claim without citation\n`, "utf-8");

  const score = await scoreHarness(harness.data.id, { root });
  assert.equal(score.data.pass, false);
  assert.match(score.output, /FAIL changed maintained pages cite evidence/);
});

test("thin and disputed sources enter the review queue", async () => {
  const root = await tempRoot();
  await initProject(root);
  const source = path.join(root, "thin.md");
  await writeFile(source, "# Thin Source\n\n- Rumor says export is possibly planned but this is unverified and needs evidence.\n- Customer notes disagree about timing.\n", "utf-8");

  await addSource(source, { root });
  await ingest({ root });

  const reviewResult = await review({ root });
  assert.equal(reviewResult.data.reviewFiles.length, 1);
  const report = await readFile(path.join(root, reviewResult.data.reviewFiles[0]), "utf-8");
  assert.match(report, /thin evidence|contradiction/);
});

test("status exposes machine-readable workspace health", async () => {
  const root = await tempRoot();
  await initProject(root);
  const result = await status({ root });

  assert.equal(result.data.health, "green");
  assert.equal(result.data.counts.rawFiles, 0);
  assert.equal(result.data.counts.reviewFiles, 0);
});

test("reconcile writes a review report for stale or conflicting claims", async () => {
  const root = await tempRoot();
  await initProject(root);
  await writeFile(path.join(root, "wiki/synthesis/status.md"), "# Status\n\nThis is outdated and now planned.\n", "utf-8");

  const result = await reconcile({ root });

  assert.match(result.lines.join("\n"), /Reconcile scan found \d+ contradiction\/staleness candidate\(s\)/);
  const reviewResult = await review({ root });
  assert.equal(reviewResult.data.reviewFiles.length, 1);
});

test("demo proves the full loop end to end", async () => {
  const root = await tempRoot();
  const result = await demo(root);

  assert.match(result.lines.join("\n"), /Ran: init, add, ingest, ask --save, reconcile, lint/);
  assert.match(result.lines.join("\n"), /Lore lint passed/);
});

test("karpathy demo dogfoods the full harness loop", async () => {
  const root = await tempRoot();
  const result = await demo(root, { kind: "karpathy" });

  assert.match(result.lines.join("\n"), /Karpathy demo workspace/);
  assert.match(result.lines.join("\n"), /Harness score: 100 \(pass\)/);
  const statusResult = await status({ root });
  assert.equal(statusResult.data.latestHarness.pass, true);
  assert.equal(statusResult.data.latestHarness.score, 100);
});

async function tempRoot() {
  return mkdtemp(path.join(tmpdir(), "lore-test-"));
}

function today() {
  return new Date().toISOString().slice(0, 10);
}
