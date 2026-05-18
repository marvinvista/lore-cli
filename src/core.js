import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  agentInstructions,
  conceptPageTemplate,
  entityPageTemplate,
  harnessScoreTemplate,
  harnessTaskTemplate,
  indexTemplate,
  logTemplate,
  reviewReportTemplate,
  sourceNoteTemplate,
} from "./templates.js";

const SOURCE_EXTENSIONS = new Set([".md", ".markdown", ".txt", ".html", ".htm", ".json", ".csv"]);
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"]);
const KARPATHY_GIST_URL = "https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f";
const STOP_WORDS = new Set([
  "about", "after", "also", "and", "are", "because", "been", "before", "being", "between", "but", "can",
  "could", "from", "has", "have", "into", "its", "more", "not", "our", "that", "the", "their", "then",
  "there", "these", "this", "those", "through", "use", "was", "were", "what", "when", "where", "which",
  "while", "with", "would", "you", "your",
]);

export async function initProject(dir = ".", options = {}) {
  const root = path.resolve(dir);
  const created = [];

  for (const relative of [
    ".lore",
    ".lore/harness",
    ".lore/harness/reports",
    "raw",
    "raw/assets",
    "wiki",
    "wiki/pages",
    "wiki/entities",
    "wiki/concepts",
    "wiki/synthesis",
    "wiki/review",
    "wiki/maintenance",
  ]) {
    await fs.mkdir(path.join(root, relative), { recursive: true });
    created.push(relative);
  }

  await writeIfMissing(path.join(root, ".lore/config.json"), `${JSON.stringify({
    version: 2,
    rawDir: "raw",
    assetDir: "raw/assets",
    wikiDir: "wiki",
    sourceNotesDir: "wiki/pages",
    entityDir: "wiki/entities",
    conceptDir: "wiki/concepts",
    synthesisDir: "wiki/synthesis",
    reviewDir: "wiki/review",
  }, null, 2)}\n`, options.force);
  await writeJson(path.join(root, ".lore/sources.json"), await readJson(path.join(root, ".lore/sources.json"), { sources: [] }), false);
  await writeJson(path.join(root, ".lore/attachments.json"), await readJson(path.join(root, ".lore/attachments.json"), { attachments: [] }), false);
  await writeIfMissing(path.join(root, "AGENTS.md"), agentInstructions(), options.force);
  await writeIfMissing(path.join(root, "wiki/index.md"), indexTemplate(), options.force);
  await writeIfMissing(path.join(root, "wiki/log.md"), logTemplate(), options.force);
  await writeIfMissing(path.join(root, "wiki/review/README.md"), "# Lore Review Queue\n\nOpen source-status, contradiction, stale-claim, and agent-follow-up items.\n", false);
  await writeIfMissing(path.join(root, ".gitignore"), "node_modules/\ndist/\n.DS_Store\n.lore/tmp/\ncoverage/\n", false);
  const exampleLines = options.example ? await writeExampleSources(root, options.example, options.force) : [];

  return {
    lines: [
      `Initialized Lore workspace at ${root}`,
      `Created or verified: ${created.join(", ")}`,
      ...exampleLines,
      "Next: lore add <file-or-url> && lore ingest",
    ],
  };
}

export async function addSource(source, options = {}) {
  const root = await resolveRoot(options.root ?? ".");
  await ensureWorkspace(root);

  if (isUrl(source)) {
    const response = await fetch(source);
    if (!response.ok) throw new Error(`Failed to fetch ${source}: ${response.status} ${response.statusText}`);
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.startsWith("image/")) {
      const extension = extensionFromContentType(contentType) ?? ".bin";
      const title = options.title ?? (path.basename(new URL(source).pathname) || source);
      const target = await uniquePath(path.join(root, "raw/assets"), `${today()}-${slugify(title)}${extension}`);
      await fs.writeFile(target, Buffer.from(await response.arrayBuffer()));
      await recordAttachment(root, { path: relative(root, target), sourceUrl: source, title });
      return { lines: [`Added URL attachment: ${relative(root, target)}`] };
    }

    const body = await response.text();
    const title = options.title ?? extractHtmlTitle(body) ?? source;
    const markdown = contentType.includes("html") ? htmlToMarkdown(body) : body;
    const target = await uniquePath(path.join(root, "raw"), `${today()}-${slugify(title)}.md`);
    await fs.writeFile(target, sourceMarkdown({ title, sourceUrl: source, body: markdown }), "utf-8");
    await updateSourceStatus(root, { path: relative(root, target), status: "raw", title, sourceUrl: source });
    return { lines: [`Added URL source: ${relative(root, target)}`] };
  }

  const sourcePath = path.resolve(source);
  if (!existsSync(sourcePath)) throw new Error(`Source file not found: ${source}`);
  const stat = await fs.stat(sourcePath);
  if (!stat.isFile()) throw new Error(`Source is not a file: ${source}`);
  const extension = path.extname(sourcePath).toLowerCase();

  if (IMAGE_EXTENSIONS.has(extension)) {
    const target = await uniquePath(path.join(root, "raw/assets"), `${today()}-${slugify(options.title ?? path.basename(sourcePath, extension))}${extension}`);
    await fs.copyFile(sourcePath, target);
    await recordAttachment(root, { path: relative(root, target), title: options.title ?? path.basename(sourcePath) });
    return { lines: [`Added attachment: ${relative(root, target)}`] };
  }

  if (extension && !SOURCE_EXTENSIONS.has(extension)) {
    throw new Error(`Unsupported source extension ${extension}. Use markdown, text, html, json, csv, or image assets.`);
  }

  const target = await uniquePath(path.join(root, "raw"), `${today()}-${slugify(options.title ?? path.basename(sourcePath, extension))}${extension || ".txt"}`);
  await fs.copyFile(sourcePath, target);
  const title = options.title ?? titleFromPath(sourcePath);
  await updateSourceStatus(root, { path: relative(root, target), status: "raw", title });
  return { lines: [`Added file source: ${relative(root, target)}`] };
}

export async function ingest(options = {}) {
  const root = await resolveRoot(options.root ?? ".");
  await ensureWorkspace(root);

  const rawFiles = (await listFiles(path.join(root, "raw")))
    .filter((file) => SOURCE_EXTENSIONS.has(path.extname(file).toLowerCase()));
  const created = [];
  const skipped = [];
  const touchedEntities = new Set();
  const touchedConcepts = new Set();
  const reviewItems = [];

  for (const rawFile of rawFiles) {
    const rawRelative = relative(root, rawFile);
    const rawText = await fs.readFile(rawFile, "utf-8");
    const title = extractTitle(rawText) ?? titleFromPath(rawFile);
    const pagePath = path.join(root, "wiki/pages", `${safeFileName(title)}.md`);
    const existing = existsSync(pagePath) ? await fs.readFile(pagePath, "utf-8") : "";
    if (existing.includes(rawRelative)) {
      skipped.push(relative(root, pagePath));
      continue;
    }

    const summary = summarizeText(rawText);
    const signals = extractSignals(rawText);
    const entities = extractEntities(rawText);
    const concepts = extractConcepts(rawText);
    const note = sourceNoteTemplate({
      title,
      sourcePath: rawRelative,
      sourceHash: sha256(rawText),
      summary,
      signals,
      entities,
      concepts,
      attachments: await attachmentsForSource(root, rawRelative),
    });
    await fs.writeFile(pagePath, note, "utf-8");
    const noteRelative = relative(root, pagePath);
    created.push(noteRelative);
    await updateSourceStatus(root, {
      path: rawRelative,
      status: "ingested",
      title,
      sourceNote: noteRelative,
      hash: sha256(rawText),
    });

    for (const entity of entities.slice(0, 8)) {
      await upsertEntityPage(root, entity, { title, noteRelative, summary });
      touchedEntities.add(entity);
    }
    for (const concept of concepts.slice(0, 8)) {
      await upsertConceptPage(root, concept, { title, noteRelative, summary });
      touchedConcepts.add(concept);
    }
    reviewItems.push(...detectReviewItems(rawText, { title, rawRelative, noteRelative }));
  }

  const agentTaskPath = await writeIngestAgentTask(root, { created, touchedEntities, touchedConcepts, reviewItems });
  if (reviewItems.length > 0) await writeReviewReport(root, "reconcile", reviewItems);
  await refreshIndex(root);
  await appendLog(root, "ingest", `${created.length} source note(s), ${touchedEntities.size} entity page(s), ${touchedConcepts.size} concept page(s), ${reviewItems.length} review item(s)`);
  const harness = await createHarness({
    root,
    name: "post-ingest-maintenance",
    expectedPages: [
      ...created,
      ...[...touchedEntities].map((entity) => `wiki/entities/${safeFileName(entity)}.md`),
      ...[...touchedConcepts].map((concept) => `wiki/concepts/${safeFileName(titleCase(concept))}.md`),
    ],
    minimumScore: 85,
  });

  return {
    lines: [
      `Ingested ${rawFiles.length} raw source(s).`,
      `Created ${created.length} source note(s).`,
      `Skipped ${skipped.length} already-ingested source(s).`,
      `Updated ${touchedEntities.size} entity page(s) and ${touchedConcepts.size} concept page(s).`,
      `Queued ${reviewItems.length} contradiction/staleness review item(s).`,
      `Agent follow-up: ${relative(root, agentTaskPath)}`,
      `Maintenance harness: ${harness.data.id}`,
      "Updated wiki/index.md and wiki/log.md.",
    ],
  };
}

export async function askLore(question, options = {}) {
  const root = await resolveRoot(options.root ?? ".");
  await ensureWorkspace(root);
  const search = await searchLore(question, { root, limit: 8 });
  const answer = buildExtractiveAnswer(question, search.data.results);
  let savedPath = "";
  if (options.save) {
    const target = await uniquePath(path.join(root, "wiki/synthesis"), `${today()}-${slugify(question)}.md`);
    await fs.writeFile(target, `${answer}\n`, "utf-8");
    await refreshIndex(root);
    await appendLog(root, "query", `${question} -> ${relative(root, target)}`);
    savedPath = relative(root, target);
  }
  const data = { question, savedPath, results: search.data.results, answer };
  return {
    data,
    output: savedPath ? `${answer}\n\nSaved: ${savedPath}\n` : `${answer}\n`,
  };
}

export async function searchLore(query, options = {}) {
  const root = await resolveRoot(options.root ?? ".");
  const limit = Number(options.limit ?? 10);
  const files = await listFiles(root);
  const searchable = files.filter((file) => isSearchable(file) && (
    file.includes(`${path.sep}wiki${path.sep}`) || file.includes(`${path.sep}raw${path.sep}`)
  ));
  const results = await bm25Search(searchable, query, root, limit);
  return {
    data: { query, results },
    output: results.length === 0
      ? `No results for: ${query}`
      : results.map((hit, index) => `${index + 1}. ${hit.path} (${hit.score.toFixed(2)})\n   ${hit.snippet}`).join("\n"),
  };
}

export async function promptLore(kind, options = {}) {
  const root = await resolveRoot(options.root ?? ".");
  const statusResult = await status({ root });
  if (kind === "ingest") {
    return {
      output: [
        "# Lore ingest agent task",
        "",
        "You are maintaining this Lore workspace.",
        "",
        "1. Run `lore status --json` and inspect the raw/source-note state.",
        "2. Read `wiki/index.md` and recent `wiki/log.md` entries.",
        "3. For newly ingested source notes, update relevant entity, concept, and synthesis pages.",
        "4. Reconcile contradictions or stale claims. If judgment is uncertain, add a review item under `wiki/review/`.",
        "5. Preserve raw sources. Do not rewrite files under `raw/` except explicit source capture metadata.",
        "6. Run `lore lint` and fix mechanical issues before handoff.",
        "",
        `Current status: ${JSON.stringify(statusResult.data.counts)}`,
      ].join("\n"),
    };
  }
  if (kind === "query") {
    const question = options.question?.trim();
    if (!question) throw new Error("lore prompt query requires a question");
    return {
      output: [
        "# Lore query agent task",
        "",
        `Question: ${question}`,
        "",
        "1. Read `wiki/index.md` first.",
        `2. Run \`lore search ${JSON.stringify(question)}\` and inspect the highest-signal files.`,
        "3. Open raw sources for exact evidence if the claim is disputed, quoted, stale, or high stakes.",
        "4. Answer with sourced facts first, then synthesis, then explicit gaps.",
        "5. If the answer is reusable, save it under `wiki/synthesis/`, update affected pages, append `wiki/log.md`, and run `lore lint`.",
      ].join("\n"),
    };
  }
  throw new Error(`Unknown prompt kind: ${kind}`);
}

export async function createHarness(options = {}) {
  const root = await resolveRoot(options.root ?? ".");
  await ensureWorkspace(root);
  const name = options.name ?? "agent-maintenance";
  const id = await uniqueHarnessId(root, name);
  const spec = {
    id,
    name,
    created: new Date().toISOString(),
    minimumScore: Number(options.minimumScore ?? 90),
    taskPath: "",
    reportPath: `.lore/harness/reports/${id}-score.json`,
    requirements: {
      preserveRaw: true,
      lintClean: true,
      requireMaintainedWikiChange: true,
      requireEvidenceOnChangedPages: true,
      requireReviewProgress: true,
      requiredClaims: normalizeList(options.requiredClaims),
      forbiddenClaims: normalizeList(options.forbiddenClaims),
      expectedPages: normalizeList(options.expectedPages).map(normalizeRelativePath),
    },
    before: null,
  };

  const taskPath = path.join(root, "wiki/maintenance", `harness-${id}.md`);
  await fs.writeFile(taskPath, harnessTaskTemplate({ spec }), "utf-8");
  spec.taskPath = relative(root, taskPath);
  await appendLog(root, "harness", `${id} created`);
  await refreshIndex(root);
  spec.before = await snapshotWorkspace(root);
  await writeJson(harnessSpecPath(root, id), spec, true);

  return {
    data: spec,
    lines: [
      `Created maintenance harness: ${id}`,
      `Task: ${spec.taskPath}`,
      `Spec: ${relative(root, harnessSpecPath(root, id))}`,
      `Score after agent maintenance: lore harness score ${id}`,
    ],
  };
}

export async function listHarnesses(options = {}) {
  const root = await resolveRoot(options.root ?? ".");
  await ensureWorkspace(root);
  const harnesses = await readHarnesses(root);
  const output = harnesses.length === 0
    ? "No Lore maintenance harnesses found."
    : harnesses.map((spec) => `${spec.id} | ${spec.name} | min ${spec.minimumScore} | ${spec.created}`).join("\n");
  return { data: { harnesses }, output };
}

export async function scoreHarness(id, options = {}) {
  const root = await resolveRoot(options.root ?? ".");
  await ensureWorkspace(root);
  const spec = await readHarness(root, id);
  const before = spec.before ?? { raw: {}, wiki: {}, reviewFiles: [], logHash: "" };
  const current = await snapshotWorkspace(root);
  const lintResult = await lint({ root });
  const changedWikiFiles = diffSnapshotFiles(before.wiki, current.wiki)
    .filter((file) => isMaintainedWikiFile(file));
  const targetPages = await targetMaintainedPages(root, spec);
  const targetText = targetPages.map((page) => page.text).join("\n\n");
  const changedTargetPages = targetPages.filter((page) => changedWikiFiles.includes(page.path));
  const reviewProgress = await hasReviewProgress(root, before.reviewFiles);
  const logChanged = before.logHash !== current.logHash && await textFileIncludes(path.join(root, "wiki/log.md"), spec.id);
  const checks = [];
  addCheck(checks, "raw sources preserved", 20, sameSnapshot(before.raw, current.raw), "raw/ hashes match the harness snapshot");
  addCheck(checks, "lint passes", 15, lintResult.issues.length === 0, lintResult.issues.length === 0 ? "lore lint passed" : `${lintResult.issues.length} lint issue(s)`);
  addCheck(checks, "maintained wiki changed", 15, changedWikiFiles.length > 0, changedWikiFiles.length ? changedWikiFiles.join(", ") : "no maintained wiki pages changed");
  if (spec.requirements.expectedPages.length > 0) {
    const missingPages = spec.requirements.expectedPages.filter((page) => !existsSync(path.join(root, page)));
    addCheck(checks, "expected pages exist", 10, missingPages.length === 0, missingPages.length ? `missing: ${missingPages.join(", ")}` : `${spec.requirements.expectedPages.length} expected page(s) present`);
  }
  if (spec.requirements.requiredClaims.length > 0) {
    const missingClaims = spec.requirements.requiredClaims.filter((claim) => !containsClaim(targetText, claim));
    addCheck(checks, "required current claims present", 20, missingClaims.length === 0, missingClaims.length ? `missing: ${missingClaims.join("; ")}` : `${spec.requirements.requiredClaims.length} required claim(s) present`);
  }
  if (spec.requirements.forbiddenClaims.length > 0) {
    const presentClaims = spec.requirements.forbiddenClaims.filter((claim) => containsClaim(targetText, claim));
    addCheck(checks, "superseded claims removed from maintained pages", 10, presentClaims.length === 0, presentClaims.length ? `still current: ${presentClaims.join("; ")}` : "forbidden claims absent from maintained pages");
  }
  addCheck(checks, "changed maintained pages cite evidence", 15, changedTargetPages.some((page) => hasEvidenceCitation(page.text)), changedTargetPages.length ? "changed maintained page has wiki/raw citation" : "no changed maintained page to inspect");
  if (before.reviewFiles.length > 0) {
    addCheck(checks, "review queue moved", 10, reviewProgress, reviewProgress ? "review item marked resolved or blocked" : "review queue did not show resolved/blocked status");
  }
  addCheck(checks, "log records harness maintenance", 5, logChanged, logChanged ? "wiki/log.md mentions harness id" : "wiki/log.md does not mention harness id after snapshot");

  const maxScore = checks.reduce((sum, check) => sum + check.maxPoints, 0);
  const points = checks.reduce((sum, check) => sum + check.points, 0);
  const score = maxScore === 0 ? 100 : Math.round((points / maxScore) * 100);
  const pass = score >= spec.minimumScore && checks.every((check) => check.pass || check.optional);
  const report = {
    id: spec.id,
    name: spec.name,
    score,
    pass,
    minimumScore: spec.minimumScore,
    checkedAt: new Date().toISOString(),
    checks,
  };
  await writeJson(path.join(root, spec.reportPath), report, true);
  return {
    data: report,
    output: harnessScoreTemplate({ spec, score, pass, checks }),
  };
}

export async function reconcile(options = {}) {
  const root = await resolveRoot(options.root ?? ".");
  await ensureWorkspace(root);
  const reviewItems = [];
  for (const file of (await listFiles(path.join(root, "wiki"))).filter((file) => file.endsWith(".md"))) {
    const text = await fs.readFile(file, "utf-8");
    reviewItems.push(...detectReviewItems(text, {
      title: extractTitle(text) ?? path.basename(file, ".md"),
      rawRelative: relative(root, file),
      noteRelative: relative(root, file),
    }));
  }
  const reportPath = await writeReviewReport(root, "reconcile", reviewItems);
  await appendLog(root, "reconcile", `${reviewItems.length} review item(s) -> ${relative(root, reportPath)}`);
  await refreshIndex(root);
  return {
    lines: [
      `Reconcile scan found ${reviewItems.length} contradiction/staleness candidate(s).`,
      `Review report: ${relative(root, reportPath)}`,
    ],
  };
}

export async function review(options = {}) {
  const root = await resolveRoot(options.root ?? ".");
  await ensureWorkspace(root);
  const sourceRegistry = await readJson(path.join(root, ".lore/sources.json"), { sources: [] });
  const reviewFiles = (await listFiles(path.join(root, "wiki/review"))).filter(isReviewQueueFile);
  const data = {
    pendingSources: sourceRegistry.sources.filter((source) => source.status !== "ingested"),
    reviewFiles: reviewFiles.map((file) => relative(root, file)),
  };
  const output = [
    "Lore review",
    "",
    `Pending sources: ${data.pendingSources.length}`,
    ...data.pendingSources.map((source) => `- ${source.path} (${source.status})`),
    "",
    `Review files: ${data.reviewFiles.length}`,
    ...data.reviewFiles.map((file) => `- ${file}`),
  ].join("\n");
  return { data, output };
}

export async function status(options = {}) {
  const root = await resolveRoot(options.root ?? ".");
  const rawFiles = await listFiles(path.join(root, "raw"));
  const wikiFiles = await listFiles(path.join(root, "wiki"));
  const sources = await readJson(path.join(root, ".lore/sources.json"), { sources: [] });
  const attachments = await readJson(path.join(root, ".lore/attachments.json"), { attachments: [] });
  const lintResult = await lint({ root });
  const harnesses = await readHarnesses(root);
  const latestHarness = await latestHarnessStatus(root, harnesses[harnesses.length - 1]);
  const data = {
    root,
    counts: {
      rawFiles: rawFiles.filter((file) => SOURCE_EXTENSIONS.has(path.extname(file).toLowerCase())).length,
      attachments: attachments.attachments.length,
      sourceNotes: wikiFiles.filter((file) => file.includes(`${path.sep}wiki${path.sep}pages${path.sep}`) && file.endsWith(".md")).length,
      entityPages: wikiFiles.filter((file) => file.includes(`${path.sep}wiki${path.sep}entities${path.sep}`) && file.endsWith(".md")).length,
      conceptPages: wikiFiles.filter((file) => file.includes(`${path.sep}wiki${path.sep}concepts${path.sep}`) && file.endsWith(".md")).length,
      synthesisPages: wikiFiles.filter((file) => file.includes(`${path.sep}wiki${path.sep}synthesis${path.sep}`) && file.endsWith(".md")).length,
      reviewFiles: wikiFiles.filter(isReviewQueueFile).length,
      registeredSources: sources.sources.length,
      lintIssues: lintResult.issues.length,
    },
    health: lintResult.issues.length === 0 ? "green" : "needs-review",
    issues: lintResult.issues,
    latestHarness,
  };
  const output = [
    "Lore status",
    "",
    `Root: ${data.root}`,
    `Health: ${data.health}`,
    ...Object.entries(data.counts).map(([key, value]) => `${key}: ${value}`),
    latestHarness ? `latestHarness: ${latestHarness.id} (${latestHarness.score ?? "unscored"})` : "latestHarness: none",
  ].join("\n");
  return { data, output };
}

export async function lint(options = {}) {
  const root = await resolveRoot(options.root ?? ".");
  const issues = [];

  for (const required of ["raw", "raw/assets", "wiki", "wiki/pages", "wiki/entities", "wiki/concepts", "wiki/review", "wiki/index.md", "wiki/log.md", "AGENTS.md", ".lore/sources.json"]) {
    if (!existsSync(path.join(root, required))) issues.push(`Missing ${required}`);
  }

  const wikiFiles = existsSync(path.join(root, "wiki")) ? await listFiles(path.join(root, "wiki")) : [];
  const indexPath = path.join(root, "wiki/index.md");
  const index = existsSync(indexPath) ? await fs.readFile(indexPath, "utf-8") : "";
  for (const file of wikiFiles.filter((file) => file.endsWith(".md") && !file.endsWith("index.md") && !file.endsWith("log.md") && !file.endsWith("review/README.md"))) {
    const name = path.basename(file, ".md");
    if (!index.includes(`[[${name}]]`)) issues.push(`Index missing [[${name}]]`);
  }

  const sources = await readJson(path.join(root, ".lore/sources.json"), { sources: [] });
  for (const source of sources.sources) {
    if (source.status === "ingested" && source.sourceNote && !existsSync(path.join(root, source.sourceNote))) {
      issues.push(`Source note missing for ${source.path}: ${source.sourceNote}`);
    }
    if (source.status !== "ingested") issues.push(`Source not ingested: ${source.path} (${source.status})`);
  }

  issues.push(...await findBrokenLinks(root, wikiFiles));
  const output = issues.length === 0
    ? "Lore lint passed."
    : `Lore lint found ${issues.length} issue(s):\n${issues.map((issue) => `- ${issue}`).join("\n")}`;
  return { issues, output };
}

export async function doctor(options = {}) {
  const statusResult = await status(options);
  return {
    output: [
      "Lore doctor",
      "",
      `Root: ${statusResult.data.root}`,
      `Health: ${statusResult.data.health}`,
      "",
      ...Object.entries(statusResult.data.counts).map(([key, value]) => `${key}: ${value}`),
      "",
      statusResult.data.issues.length === 0 ? "Lore lint passed." : statusResult.data.issues.map((issue) => `- ${issue}`).join("\n"),
      statusResult.data.latestHarness ? `Latest harness: ${statusResult.data.latestHarness.id} (${statusResult.data.latestHarness.score ?? "unscored"})` : "Latest harness: none",
      "",
      statusResult.data.counts.rawFiles === 0 ? "Next: lore add <file-or-url>" : "Next: lore ingest && lore prompt ingest",
    ].join("\n"),
  };
}

export async function demo(dir, options = {}) {
  const root = path.resolve(dir ?? path.join(tmpdir(), `lore-demo-${Date.now()}`));
  if (options.kind === "karpathy") return demoKarpathy(root, options);
  await initProject(root, { force: options.force });
  const demoSources = [
    {
      file: "2026-01-01-alpha-memo.md",
      body: "# Alpha Memo\n\n- Acme Analytics customers keep asking for CSV export.\n- The answer should cite sources.\n- Old roadmap says export is not planned.\n",
    },
    {
      file: "2026-01-02-beta-memo.md",
      body: "# Beta Memo\n\n- Acme Analytics now treats export as planned for Q2.\n- Support loses context when answers stay in chat.\n- Source-linked answers are a recurring workflow need.\n",
    },
  ];
  for (const source of demoSources) {
    await fs.writeFile(path.join(root, source.file), source.body, "utf-8");
    await addSource(path.join(root, source.file), { root });
  }
  await ingest({ root });
  await askLore("What do customers need from Acme Analytics?", { root, save: true });
  await reconcile({ root });
  const lintResult = await lint({ root });
  return {
    lines: [
      `Demo workspace: ${root}`,
      "Ran: init, add, ingest, ask --save, reconcile, lint",
      lintResult.output,
      `Open: ${path.join(root, "wiki/index.md")}`,
    ],
  };
}

async function demoKarpathy(root, options = {}) {
  await initProject(root, { force: options.force, example: "karpathy" });
  await ingest({ root });
  const harness = await createHarness({
    root,
    name: "karpathy-llm-wiki-dogfood",
    requiredClaims: [
      "Lore should maintain a persistent compounding wiki instead of rediscovering raw documents on every query",
      "Raw sources are immutable source truth",
      "Good reusable answers should be filed back into wiki synthesis",
    ],
    forbiddenClaims: [
      "RAG is the complete workflow",
      "Raw sources can be rewritten during synthesis",
    ],
    expectedPages: ["wiki/synthesis/Karpathy LLM Wiki Dogfood.md"],
    minimumScore: 90,
  });
  await writeKarpathyDogfoodPages(root, harness.data.id);
  const score = await scoreHarness(harness.data.id, { root });
  await askLore("How should Lore implement Karpathy's LLM Wiki loop?", { root, save: true });
  const lintResult = await lint({ root });
  return {
    lines: [
      `Karpathy demo workspace: ${root}`,
      `Source: ${KARPATHY_GIST_URL}`,
      "Ran: init --example karpathy, ingest, harness create, Codex-style maintenance, harness score, ask --save, lint",
      `Harness: ${harness.data.id}`,
      `Harness score: ${score.data.score} (${score.data.pass ? "pass" : "fail"})`,
      lintResult.output,
      `Open: ${path.join(root, "wiki/synthesis/Karpathy LLM Wiki Dogfood.md")}`,
    ],
  };
}

export async function serve(options = {}) {
  const root = await resolveRoot(options.root ?? ".");
  const port = options.port || 4763;
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", `http://localhost:${port}`);
      const requested = url.pathname === "/" ? "/wiki/index.md" : decodeURIComponent(url.pathname);
      const filePath = path.normalize(path.join(root, requested));
      if (!filePath.startsWith(root)) {
        response.writeHead(403);
        response.end("Forbidden");
        return;
      }
      const data = await fs.readFile(filePath);
      response.writeHead(200, { "content-type": contentType(filePath) });
      response.end(data);
    } catch {
      response.writeHead(404);
      response.end("Not found");
    }
  });
  await new Promise((resolve) => server.listen(port, resolve));
  console.log(`Lore serving ${root} at http://localhost:${port}`);
}

async function ensureWorkspace(root) {
  if (!existsSync(path.join(root, ".lore/config.json"))) await initProject(root);
}

async function resolveRoot(start) {
  let current = path.resolve(start);
  if (existsSync(path.join(current, ".lore/config.json"))) return current;
  while (current !== path.dirname(current)) {
    current = path.dirname(current);
    if (existsSync(path.join(current, ".lore/config.json"))) return current;
  }
  return path.resolve(start);
}

async function writeIfMissing(filePath, content, force) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  if (!force && existsSync(filePath)) return;
  await fs.writeFile(filePath, content, "utf-8");
}

async function writeExampleSources(root, example, force = false) {
  if (example !== "karpathy") throw new Error(`Unknown example: ${example}`);
  const sources = karpathyExampleSources();
  for (const source of sources) {
    const target = path.join(root, "raw", source.file);
    await writeIfMissing(target, source.body, force);
    await updateSourceStatus(root, {
      path: relative(root, target),
      status: "raw",
      title: extractTitle(source.body) ?? titleFromPath(target),
      sourceUrl: KARPATHY_GIST_URL,
    });
  }
  return [`Loaded example corpus: karpathy (${sources.length} raw source notes)`];
}

function karpathyExampleSources() {
  return [
    {
      file: "karpathy-llm-wiki-core-idea.md",
      body: [
        "# Karpathy LLM Wiki - Core Idea",
        "",
        `Source: ${KARPATHY_GIST_URL}`,
        "",
        "- The LLM Wiki pattern keeps a persistent compounding wiki between the user and raw documents.",
        "- The point is not to rediscover raw chunks on every query; the wiki should accumulate synthesis over time.",
        "- The LLM maintains summaries, cross-references, entity pages, concept pages, and evolving synthesis.",
        "- RAG is useful but not the complete workflow for a live knowledge base.",
      ].join("\n"),
    },
    {
      file: "karpathy-llm-wiki-architecture.md",
      body: [
        "# Karpathy LLM Wiki - Architecture",
        "",
        `Source: ${KARPATHY_GIST_URL}`,
        "",
        "- Raw sources are immutable source truth.",
        "- The wiki is generated markdown owned by the LLM agent.",
        "- The schema, such as AGENTS.md, disciplines the agent so it behaves like a wiki maintainer.",
        "- Index and log files make the wiki navigable and auditable with simple tools.",
      ].join("\n"),
    },
    {
      file: "karpathy-llm-wiki-operations.md",
      body: [
        "# Karpathy LLM Wiki - Operations",
        "",
        `Source: ${KARPATHY_GIST_URL}`,
        "",
        "- Ingest should summarize a source, update index and log, and revise related entity and concept pages.",
        "- Query answers should cite wiki/raw evidence and good reusable answers should be filed back into wiki synthesis.",
        "- Lint should look for contradictions, stale claims, missing links, orphan pages, and data gaps.",
        "- Newer sources can contradict old claims, so stale claims should be reconciled instead of staying current.",
      ].join("\n"),
    },
    {
      file: "karpathy-llm-wiki-assets-and-tools.md",
      body: [
        "# Karpathy LLM Wiki - Assets And Tools",
        "",
        `Source: ${KARPATHY_GIST_URL}`,
        "",
        "- Local image assets are useful because URLs can break and agents may need to inspect images separately.",
        "- CLI tools are optional but useful for search, lint, indexing, and agent-callable maintenance.",
        "- Markdown plus git history keeps the wiki inspectable and reversible.",
      ].join("\n"),
    },
  ];
}

async function writeKarpathyDogfoodPages(root, harnessId) {
  const target = path.join(root, "wiki/synthesis/Karpathy LLM Wiki Dogfood.md");
  await fs.writeFile(target, [
    "---",
    "title: \"Karpathy LLM Wiki Dogfood\"",
    "category: Synthesis",
    `updated: ${today()}`,
    "---",
    "",
    "# Karpathy LLM Wiki Dogfood",
    "",
    "## Current Implementation Thesis",
    "",
    "- Lore should maintain a persistent compounding wiki instead of rediscovering raw documents on every query. Evidence: [[Karpathy LLM Wiki - Core Idea]].",
    "- Raw sources are immutable source truth. Evidence: [[Karpathy LLM Wiki - Architecture]].",
    "- Good reusable answers should be filed back into wiki synthesis. Evidence: [[Karpathy LLM Wiki - Operations]].",
    "- Agent-callable CLI tools should handle deterministic work while the agent performs synthesis, reconciliation, and page maintenance. Evidence: [[Karpathy LLM Wiki - Assets And Tools]].",
    "",
    "## Harness Result",
    "",
    `- ${harnessId} reconciled the Karpathy demo corpus into a maintained synthesis page with citations.`,
  ].join("\n"), "utf-8");

  const reviewDir = path.join(root, "wiki/review");
  for (const file of await listFiles(reviewDir)) {
    if (isReviewQueueFile(file)) {
      await fs.appendFile(file, "\nStatus: resolved - Karpathy dogfood synthesis reconciled the stale/contradiction guidance into the maintained synthesis page.\n", "utf-8");
    }
  }
  await appendLog(root, "harness", `${harnessId} dogfood maintenance completed`);
  await refreshIndex(root);
}

async function latestHarnessStatus(root, spec) {
  if (!spec) return null;
  const reportPath = path.join(root, spec.reportPath);
  const report = existsSync(reportPath) ? await readJson(reportPath, null) : null;
  return {
    id: spec.id,
    name: spec.name,
    minimumScore: spec.minimumScore,
    score: report?.score ?? null,
    pass: report?.pass ?? null,
    reportPath: spec.reportPath,
  };
}

async function uniqueHarnessId(root, name) {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
  let id = `${stamp}-${slugify(name)}`;
  let counter = 2;
  while (existsSync(harnessSpecPath(root, id))) {
    id = `${stamp}-${slugify(name)}-${counter}`;
    counter += 1;
  }
  return id;
}

function harnessSpecPath(root, id) {
  return path.join(root, ".lore/harness", `${id}.json`);
}

async function readHarness(root, id) {
  const harnesses = await readHarnesses(root);
  const selected = id
    ? harnesses.find((spec) => spec.id === id || spec.id.startsWith(id))
    : harnesses[harnesses.length - 1];
  if (!selected) throw new Error(id ? `Harness not found: ${id}` : "No harnesses found");
  return selected;
}

async function readHarnesses(root) {
  const dir = path.join(root, ".lore/harness");
  const files = (await listFiles(dir)).filter((file) => file.endsWith(".json") && !file.includes(`${path.sep}reports${path.sep}`));
  const specs = [];
  for (const file of files) specs.push(await readJson(file, null));
  return specs.filter(Boolean).sort((a, b) => String(a.created).localeCompare(String(b.created)));
}

async function snapshotWorkspace(root) {
  const raw = await snapshotFiles(root, "raw");
  const wiki = await snapshotFiles(root, "wiki");
  const reviewFiles = Object.keys(wiki).filter(isReviewQueueRelativePath);
  const logPath = path.join(root, "wiki/log.md");
  const logHash = existsSync(logPath) ? sha256(await fs.readFile(logPath, "utf-8")) : "";
  return {
    capturedAt: new Date().toISOString(),
    raw,
    wiki,
    reviewFiles,
    logHash,
  };
}

async function snapshotFiles(root, directory) {
  const base = path.join(root, directory);
  const files = await listFiles(base);
  const snapshot = {};
  for (const file of files) {
    const rel = relative(root, file);
    snapshot[rel] = sha256(await fs.readFile(file));
  }
  return snapshot;
}

function sameSnapshot(left = {}, right = {}) {
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key, index) => key === rightKeys[index] && left[key] === right[key]);
}

function diffSnapshotFiles(left = {}, right = {}) {
  return [...new Set([...Object.keys(left), ...Object.keys(right)])]
    .filter((file) => left[file] !== right[file])
    .sort();
}

async function targetMaintainedPages(root, spec) {
  const paths = spec.requirements.expectedPages.length
    ? spec.requirements.expectedPages.filter(isMaintainedWikiFile)
    : (await listFiles(path.join(root, "wiki"))).map((file) => relative(root, file)).filter(isMaintainedWikiFile);
  const pages = [];
  for (const pagePath of [...new Set(paths)].sort()) {
    const fullPath = path.join(root, pagePath);
    if (existsSync(fullPath)) pages.push({ path: pagePath, text: await fs.readFile(fullPath, "utf-8") });
  }
  return pages;
}

async function hasReviewProgress(root, reviewFiles) {
  for (const file of reviewFiles) {
    const fullPath = path.join(root, file);
    if (!existsSync(fullPath)) return true;
    const text = await fs.readFile(fullPath, "utf-8");
    if (/\b(status:\s*)?(resolved|blocked|closed|superseded|reconciled)\b/i.test(text)) return true;
  }
  return false;
}

async function textFileIncludes(filePath, text) {
  if (!existsSync(filePath)) return false;
  return (await fs.readFile(filePath, "utf-8")).includes(text);
}

function addCheck(checks, name, maxPoints, pass, detail, optional = false) {
  checks.push({
    name,
    maxPoints,
    points: pass ? maxPoints : 0,
    pass,
    detail,
    optional,
  });
}

function normalizeList(values) {
  if (!values) return [];
  return (Array.isArray(values) ? values : [values])
    .map((value) => String(value).trim())
    .filter(Boolean);
}

function normalizeRelativePath(value) {
  return value.replace(/^\.?\//, "").split(path.sep).join("/");
}

function containsClaim(text, claim) {
  return normalizeClaim(text).includes(normalizeClaim(claim));
}

function normalizeClaim(value) {
  return String(value).toLowerCase().replace(/[`*_()[\].,;:!?'"-]+/g, " ").replace(/\s+/g, " ").trim();
}

function hasEvidenceCitation(text) {
  return /\[\[[^\]]+\]\]/.test(text) || /\braw\/[^\s)]+/.test(text) || /^source:\s*raw\//im.test(text);
}

async function listFiles(dir) {
  if (!existsSync(dir)) return [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(full));
    else files.push(full);
  }
  return files;
}

async function refreshIndex(root) {
  const wikiDir = path.join(root, "wiki");
  const files = (await listFiles(wikiDir)).filter((file) => file.endsWith(".md"));
  const groups = new Map();
  for (const file of files) {
    const base = path.basename(file);
    if (base === "index.md" || base === "log.md") continue;
    if (file.endsWith(`${path.sep}wiki${path.sep}review${path.sep}README.md`)) continue;
    const text = await fs.readFile(file, "utf-8");
    const title = extractTitle(text) ?? path.basename(file, ".md");
    const summary = summarizeText(text).replace(/\n/g, " ");
    const group = relative(root, path.dirname(file)).replace(/^wiki\/?/, "") || "root";
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(`- [[${path.basename(file, ".md")}]] - ${summary || title}`);
  }
  const sections = [];
  for (const [group, rows] of [...groups.entries()].sort()) {
    sections.push(`## ${titleCase(group)}\n\n${rows.sort().join("\n")}`);
  }
  await fs.writeFile(path.join(wikiDir, "index.md"), `${indexTemplate().trimEnd()}\n\n${sections.join("\n\n")}\n`, "utf-8");
}

async function appendLog(root, type, message) {
  const line = `\n## [${today()}] ${type} | ${message}\n`;
  await fs.appendFile(path.join(root, "wiki/log.md"), line, "utf-8");
}

async function upsertEntityPage(root, entity, source) {
  const filePath = path.join(root, "wiki/entities", `${safeFileName(entity)}.md`);
  const link = `- [[${path.basename(source.noteRelative, ".md")}]] - ${source.summary}`;
  if (!existsSync(filePath)) {
    await fs.writeFile(filePath, entityPageTemplate({ entity, sourceLink: link }), "utf-8");
    return;
  }
  const current = await fs.readFile(filePath, "utf-8");
  if (!current.includes(link)) await fs.writeFile(filePath, `${current.trimEnd()}\n${link}\n`, "utf-8");
}

async function upsertConceptPage(root, concept, source) {
  const title = titleCase(concept);
  const filePath = path.join(root, "wiki/concepts", `${safeFileName(title)}.md`);
  const link = `- [[${path.basename(source.noteRelative, ".md")}]] - ${source.summary}`;
  if (!existsSync(filePath)) {
    await fs.writeFile(filePath, conceptPageTemplate({ concept: title, sourceLink: link }), "utf-8");
    return;
  }
  const current = await fs.readFile(filePath, "utf-8");
  if (!current.includes(link)) await fs.writeFile(filePath, `${current.trimEnd()}\n${link}\n`, "utf-8");
}

async function writeIngestAgentTask(root, details) {
  const target = path.join(root, "wiki/maintenance", `agent-ingest-task-${today()}.md`);
  const body = [
    `# Agent Ingest Task - ${today()}`,
    "",
    "Lore created deterministic source notes and routing pages. Finish the judgment-heavy maintenance pass.",
    "",
    "## Source Notes Created",
    "",
    ...(details.created.length ? details.created.map((item) => `- ${item}`) : ["- None"]),
    "",
    "## Pages To Review",
    "",
    `- Entity pages touched: ${[...details.touchedEntities].sort().join(", ") || "none"}`,
    `- Concept pages touched: ${[...details.touchedConcepts].sort().join(", ") || "none"}`,
    "",
    "## Required Agent Work",
    "",
    "1. Read `wiki/index.md` first.",
    "2. Open each new source note and inspect raw files for exact evidence where needed.",
    "3. Update entity, concept, and synthesis pages with durable claims.",
    "4. Reconcile stale or contradictory claims. If uncertain, add a review item under `wiki/review/`.",
    "5. Run `lore lint` and repair mechanical issues before handoff.",
    "",
    "## Review Items",
    "",
    ...(details.reviewItems.length ? details.reviewItems.map((item) => `- ${item.reason}: ${item.source}`) : ["- None"]),
    "",
  ].join("\n");
  await fs.writeFile(target, body, "utf-8");
  return target;
}

async function writeReviewReport(root, kind, items) {
  const target = await uniquePath(path.join(root, "wiki/review"), `${today()}-${kind}.md`);
  await fs.writeFile(target, reviewReportTemplate({ kind, items }), "utf-8");
  return target;
}

async function findBrokenLinks(root, wikiFiles) {
  const issues = [];
  const wikiNames = new Set(
    wikiFiles
      .filter((file) => file.endsWith(".md"))
      .map((file) => path.basename(file, ".md")),
  );
  for (const file of wikiFiles.filter((file) => file.endsWith(".md"))) {
    const text = await fs.readFile(file, "utf-8");
    for (const match of text.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) {
      const target = match[1].trim();
      if (!wikiNames.has(target)) issues.push(`Broken wiki link in ${relative(root, file)}: [[${target}]]`);
    }
  }
  return issues;
}

function buildExtractiveAnswer(question, results) {
  const citations = results.slice(0, 5);
  const bullets = citations.length
    ? citations.map((hit) => `- ${hit.snippet} [${hit.path}]`)
    : ["- No local evidence matched this question yet."];
  return [
    `# ${question}`,
    "",
    "## Answer",
    "",
    ...bullets,
    "",
    "## Confidence",
    "",
    citations.length ? "This is an extractive answer from local Lore files. Ask an agent to synthesize if you need judgment beyond these snippets." : "Low: add or ingest more sources.",
    "",
    "## Follow-Up Agent Task",
    "",
    "If this answer matters, inspect the cited files, check raw sources for exact evidence, reconcile affected pages, and keep or replace this extractive draft in `wiki/synthesis/`.",
  ].join("\n");
}

async function bm25Search(files, query, root, limit) {
  const terms = [...new Set(tokenize(query))];
  const docs = [];
  for (const file of files.filter(isSearchable)) {
    const text = await fs.readFile(file, "utf-8");
    const tokens = tokenize(text);
    docs.push({ file, text, tokens, length: tokens.length });
  }
  const avgLength = docs.reduce((sum, doc) => sum + doc.length, 0) / Math.max(docs.length, 1);
  const documentFrequency = new Map();
  for (const term of terms) {
    documentFrequency.set(term, docs.filter((doc) => doc.tokens.includes(term)).length);
  }
  const k1 = 1.2;
  const b = 0.75;
  const results = [];
  for (const doc of docs) {
    let score = 0;
    for (const term of terms) {
      const frequency = doc.tokens.filter((token) => token === term).length;
      if (frequency === 0) continue;
      const df = documentFrequency.get(term) || 0;
      const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
      score += idf * ((frequency * (k1 + 1)) / (frequency + k1 * (1 - b + b * (doc.length / Math.max(avgLength, 1)))));
    }
    if (score > 0) {
      results.push({
        path: relative(root, doc.file),
        score,
        snippet: bestSnippet(doc.text, terms),
      });
    }
  }
  return results.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path)).slice(0, limit);
}

function detectReviewItems(text, source) {
  const triggers = [
    ["contradiction", /\b(contradict|conflict|inconsistent|disagree)\w*\b/i],
    ["stale claim", /\b(no longer|deprecated|outdated|stale|superseded|previously|old roadmap)\b/i],
    ["status change", /\b(now|newly|changed|reversed|planned|cancelled)\b/i],
    ["thin evidence", /\b(unverified|unknown|rumor|possibly|uncertain|needs evidence|needs review)\b/i],
  ];
  const items = [];
  for (const [reason, pattern] of triggers) {
    if (pattern.test(text)) items.push({ reason, source: source.noteRelative || source.rawRelative, title: source.title });
  }
  return items;
}

function extractEntities(text) {
  const matches = stripFrontmatter(text).match(/\b[A-Z][A-Za-z0-9&.-]+(?:\s+[A-Z][A-Za-z0-9&.-]+){0,3}\b/g) ?? [];
  const blocked = new Set(["The", "This", "That", "These", "Those", "Source", "Summary", "Signals", "Carry Forward"]);
  return [...new Set(matches.map((item) => item.trim()).filter((item) => !blocked.has(item) && item.length > 2))].slice(0, 16);
}

function extractConcepts(text) {
  const counts = new Map();
  for (const token of tokenize(text)) {
    if (token.length < 5 || STOP_WORDS.has(token)) continue;
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 12).map(([token]) => token);
}

function extractSignals(text) {
  const lines = stripFrontmatter(text).split(/\r?\n/);
  const signals = lines
    .filter((line) => /^#{1,3}\s+/.test(line) || /^[-*]\s+/.test(line))
    .map((line) => line.replace(/^#{1,3}\s+/, "").replace(/^[-*]\s+/, "").trim())
    .filter(Boolean)
    .slice(0, 8);
  return signals.length ? signals : [summarizeText(text)].filter(Boolean);
}

async function recordAttachment(root, attachment) {
  const registryPath = path.join(root, ".lore/attachments.json");
  const registry = await readJson(registryPath, { attachments: [] });
  registry.attachments = registry.attachments.filter((entry) => entry.path !== attachment.path);
  registry.attachments.push({ ...attachment, added: today() });
  await writeJson(registryPath, registry, true);
}

async function attachmentsForSource(root) {
  const registry = await readJson(path.join(root, ".lore/attachments.json"), { attachments: [] });
  return registry.attachments.map((attachment) => attachment.path);
}

async function updateSourceStatus(root, update) {
  const registryPath = path.join(root, ".lore/sources.json");
  const registry = await readJson(registryPath, { sources: [] });
  const existing = registry.sources.find((source) => source.path === update.path);
  if (existing) Object.assign(existing, update, { updated: today() });
  else registry.sources.push({ ...update, added: today(), updated: today() });
  await writeJson(registryPath, registry, true);
}

async function readJson(filePath, fallback) {
  if (!existsSync(filePath)) return fallback;
  return JSON.parse(await fs.readFile(filePath, "utf-8"));
}

async function writeJson(filePath, value, overwrite = true) {
  if (!overwrite && existsSync(filePath)) return;
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf-8");
}

function sourceMarkdown({ title, sourceUrl, body }) {
  return `---\ntitle: "${escapeYaml(title)}"\nsource_url: "${escapeYaml(sourceUrl)}"\ncreated: ${today()}\n---\n\n# ${title}\n\n${body.trim()}\n`;
}

function summarizeText(text) {
  const cleaned = stripFrontmatter(text)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`[\]()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned.length > 220 ? `${cleaned.slice(0, 217).trim()}...` : cleaned;
}

function extractTitle(text) {
  const frontmatterTitle = text.match(/^title:\s*["']?([^"'\n]+)["']?/m);
  if (frontmatterTitle) return frontmatterTitle[1].trim();
  const heading = stripFrontmatter(text).match(/^#\s+(.+)$/m);
  if (heading) return heading[1].trim();
  return null;
}

function extractHtmlTitle(html) {
  const match = html.match(/<title[^>]*>(.*?)<\/title>/is);
  return match ? decodeEntities(match[1].replace(/\s+/g, " ").trim()) : null;
}

function htmlToMarkdown(html) {
  return decodeEntities(html)
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<h1[^>]*>(.*?)<\/h1>/gi, "\n# $1\n")
    .replace(/<h2[^>]*>(.*?)<\/h2>/gi, "\n## $1\n")
    .replace(/<h3[^>]*>(.*?)<\/h3>/gi, "\n### $1\n")
    .replace(/<li[^>]*>(.*?)<\/li>/gi, "\n- $1")
    .replace(/<p[^>]*>(.*?)<\/p>/gi, "\n$1\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeEntities(text) {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function stripFrontmatter(text) {
  return text.replace(/^---\n[\s\S]*?\n---\s*/, "");
}

function titleFromPath(filePath) {
  return path.basename(filePath, path.extname(filePath)).replace(/^\d{4}-\d{2}-\d{2}-/, "");
}

function safeFileName(value) {
  return value.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "").replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled";
}

function slugify(value) {
  return value
    .toLowerCase()
    .replace(/https?:\/\//, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "source";
}

async function uniquePath(dir, fileName) {
  await fs.mkdir(dir, { recursive: true });
  const extension = path.extname(fileName);
  const stem = path.basename(fileName, extension);
  let candidate = path.join(dir, fileName);
  let counter = 2;
  while (existsSync(candidate)) {
    candidate = path.join(dir, `${stem}-${counter}${extension}`);
    counter += 1;
  }
  return candidate;
}

function sha256(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

function tokenize(text) {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter((token) => token && !STOP_WORDS.has(token));
}

function bestSnippet(text, terms) {
  const cleaned = stripFrontmatter(text).replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  const lower = cleaned.toLowerCase();
  const first = terms.map((term) => lower.indexOf(term)).filter((index) => index >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, first - 80);
  return cleaned.slice(start, start + 220).trim();
}

function isSearchable(file) {
  return SOURCE_EXTENSIONS.has(path.extname(file).toLowerCase());
}

function isReviewQueueFile(file) {
  return file.endsWith(".md") && file.includes(`${path.sep}wiki${path.sep}review${path.sep}`) && !file.endsWith(`${path.sep}README.md`);
}

function isReviewQueueRelativePath(file) {
  return file.endsWith(".md") && file.startsWith("wiki/review/") && !file.endsWith("/README.md");
}

function isMaintainedWikiFile(file) {
  return file.endsWith(".md") && (
    file.startsWith("wiki/entities/")
    || file.startsWith("wiki/concepts/")
    || file.startsWith("wiki/synthesis/")
    || isReviewQueueRelativePath(file)
  );
}

function isUrl(value) {
  return /^https?:\/\//i.test(value);
}

function extensionFromContentType(contentType) {
  if (contentType.includes("png")) return ".png";
  if (contentType.includes("jpeg")) return ".jpg";
  if (contentType.includes("gif")) return ".gif";
  if (contentType.includes("webp")) return ".webp";
  if (contentType.includes("svg")) return ".svg";
  return null;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function relative(root, filePath) {
  return path.relative(root, filePath).split(path.sep).join("/");
}

function escapeYaml(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function titleCase(value) {
  return value.replace(/[-_/]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function contentType(filePath) {
  if (filePath.endsWith(".html")) return "text/html; charset=utf-8";
  if (filePath.endsWith(".json")) return "application/json; charset=utf-8";
  if (filePath.endsWith(".md") || filePath.endsWith(".txt")) return "text/plain; charset=utf-8";
  return "application/octet-stream";
}
