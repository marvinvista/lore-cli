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
  serve,
  scoreHarness,
  status,
} from "./core.js";

const HELP = `Lore

Local-first markdown knowledge bases for coding agents.

Usage:
  lore init [dir] [--force] [--example karpathy]
  lore add <file-or-url> [--title "Title"] [--root dir]
  lore ingest [--root dir]
  lore ask "question" [--root dir] [--save] [--json]
  lore search "query" [--root dir] [--limit 10] [--json]
  lore prompt ingest [--root dir]
  lore prompt query "question" [--root dir]
  lore harness create [--root dir] [--name name] [--claim text] [--forbid text] [--page path] [--min-score 90] [--json]
  lore harness score [id] [--root dir] [--json]
  lore harness list [--root dir] [--json]
  lore reconcile [--root dir]
  lore review [--root dir] [--json]
  lore status [--root dir] [--json]
  lore lint [--root dir] [--json]
  lore doctor [--root dir]
  lore demo [karpathy|tiny] [dir] [--force]
  lore serve [--root dir] [--port 4763]

Commands:
  init       Create raw/, wiki/, .lore/, AGENTS.md, index, and log.
  add        Copy a local source or fetch a URL into raw/ or raw/assets/.
  ingest     Compile raw sources into source, entity, and concept pages.
  ask        Produce an extractive sourced answer and optional synthesis file.
  search     Search raw and wiki files with a local BM25-style scorer.
  prompt     Print exact agent tasks for ingest or query work.
  harness    Create and score judgment-heavy agent maintenance contracts.
  reconcile  Create a contradiction/staleness review report.
  review     List source-status and review-queue items.
  status     Print machine-readable workspace health.
  lint       Check index, log, source coverage, review queue, and links.
  doctor     Print project health and suggested next commands.
  demo       Build and run a complete tiny Lore workspace.
  serve      Serve the markdown workspace over local HTTP.
`;

export async function main(argv) {
  const [command, ...rest] = argv;

  if (!command || command === "-h" || command === "--help") {
    console.log(HELP.trimEnd());
    return;
  }

  if (command === "--version" || command === "version") {
    console.log("0.4.0");
    return;
  }

  if (command === "init") {
    const parsed = parseOptions(rest);
    printResult(await initProject(parsed.positionals[0] ?? ".", {
      force: parsed.flags.force,
      example: parsed.values.example,
    }));
    return;
  }

  if (command === "add") {
    const parsed = parseOptions(rest);
    const source = parsed.positionals[0];
    if (!source) throw new Error("lore add requires a file path or URL");
    printResult(await addSource(source, {
      root: parsed.values.root ?? ".",
      title: parsed.values.title,
    }));
    return;
  }

  if (command === "ingest") {
    const parsed = parseOptions(rest);
    printResult(await ingest({ root: parsed.values.root ?? "." }));
    return;
  }

  if (command === "ask") {
    const parsed = parseOptions(rest);
    const question = parsed.positionals.join(" ").trim();
    if (!question) throw new Error("lore ask requires a question");
    const result = await askLore(question, {
      root: parsed.values.root ?? ".",
      save: parsed.flags.save,
      json: parsed.flags.json,
    });
    console.log(parsed.flags.json ? JSON.stringify(result.data, null, 2) : result.output.trimEnd());
    return;
  }

  if (command === "search") {
    const parsed = parseOptions(rest);
    const query = parsed.positionals.join(" ").trim();
    if (!query) throw new Error("lore search requires a query");
    const result = await searchLore(query, {
      root: parsed.values.root ?? ".",
      limit: Number(parsed.values.limit ?? 10),
    });
    console.log(parsed.flags.json ? JSON.stringify(result.data, null, 2) : result.output.trimEnd());
    return;
  }

  if (command === "prompt") {
    const parsed = parseOptions(rest);
    const kind = parsed.positionals[0];
    const question = parsed.positionals.slice(1).join(" ").trim();
    if (!kind) throw new Error("lore prompt requires a kind: ingest or query");
    console.log((await promptLore(kind, { root: parsed.values.root ?? ".", question })).output.trimEnd());
    return;
  }

  if (command === "harness") {
    const parsed = parseOptions(rest);
    const subcommand = parsed.positionals[0];
    if (!subcommand) throw new Error("lore harness requires a subcommand: create, score, or list");
    if (subcommand === "create") {
      const result = await createHarness({
        root: parsed.values.root ?? ".",
        name: parsed.values.name,
        minimumScore: parsed.values["min-score"],
        requiredClaims: parsed.multiValues.claim,
        forbiddenClaims: parsed.multiValues.forbid,
        expectedPages: parsed.multiValues.page,
      });
      console.log(parsed.flags.json ? JSON.stringify(result.data, null, 2) : result.lines.join("\n"));
      return;
    }
    if (subcommand === "score") {
      const result = await scoreHarness(parsed.positionals[1], { root: parsed.values.root ?? "." });
      console.log(parsed.flags.json ? JSON.stringify(result.data, null, 2) : result.output.trimEnd());
      if (!result.data.pass) process.exitCode = 1;
      return;
    }
    if (subcommand === "list") {
      const result = await listHarnesses({ root: parsed.values.root ?? "." });
      console.log(parsed.flags.json ? JSON.stringify(result.data, null, 2) : result.output.trimEnd());
      return;
    }
    throw new Error(`Unknown lore harness subcommand: ${subcommand}`);
  }

  if (command === "reconcile") {
    const parsed = parseOptions(rest);
    printResult(await reconcile({ root: parsed.values.root ?? "." }));
    return;
  }

  if (command === "review") {
    const parsed = parseOptions(rest);
    const result = await review({ root: parsed.values.root ?? "." });
    console.log(parsed.flags.json ? JSON.stringify(result.data, null, 2) : result.output.trimEnd());
    return;
  }

  if (command === "status") {
    const parsed = parseOptions(rest);
    const result = await status({ root: parsed.values.root ?? "." });
    console.log(parsed.flags.json ? JSON.stringify(result.data, null, 2) : result.output.trimEnd());
    return;
  }

  if (command === "lint") {
    const parsed = parseOptions(rest);
    const result = await lint({ root: parsed.values.root ?? "." });
    console.log(parsed.flags.json ? JSON.stringify({ issues: result.issues }, null, 2) : result.output.trimEnd());
    if (result.issues.length > 0) process.exitCode = 1;
    return;
  }

  if (command === "doctor") {
    const parsed = parseOptions(rest);
    console.log((await doctor({ root: parsed.values.root ?? "." })).output.trimEnd());
    return;
  }

  if (command === "demo") {
    const parsed = parseOptions(rest);
    const first = parsed.positionals[0];
    const isKind = ["karpathy", "tiny"].includes(first);
    printResult(await demo(isKind ? parsed.positionals[1] : first, {
      force: parsed.flags.force,
      kind: isKind ? first : "tiny",
    }));
    return;
  }

  if (command === "serve") {
    const parsed = parseOptions(rest);
    await serve({
      root: parsed.values.root ?? ".",
      port: Number(parsed.values.port ?? 4763),
    });
    return;
  }

  throw new Error(`Unknown command: ${command}\n\n${HELP}`);
}

function parseOptions(args) {
  const flags = {};
  const values = {};
  const multiValues = {};
  const positionals = [];

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (["--force", "--save", "--json"].includes(arg)) {
      flags[arg.slice(2)] = true;
      continue;
    }
    if (["--root", "--title", "--port", "--limit", "--name", "--min-score", "--example"].includes(arg)) {
      const value = args[index + 1];
      if (!value) throw new Error(`${arg} requires a value`);
      values[arg.slice(2)] = value;
      index += 1;
      continue;
    }
    if (["--claim", "--forbid", "--page"].includes(arg)) {
      const value = args[index + 1];
      if (!value) throw new Error(`${arg} requires a value`);
      const key = arg.slice(2);
      if (!multiValues[key]) multiValues[key] = [];
      multiValues[key].push(value);
      index += 1;
      continue;
    }
    if (arg.startsWith("--")) throw new Error(`Unknown option: ${arg}`);
    positionals.push(arg);
  }

  return { flags, values, multiValues, positionals };
}

function printResult(result) {
  for (const line of result.lines) console.log(line);
}
