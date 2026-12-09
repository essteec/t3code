#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off - standalone CLI entrypoint
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { resolveSkillsDir } from "./config.ts";
import {
  discoverSkillSets,
  loadLibrarySnapshot,
  pinSourceById,
  removeSource,
  syncAllSources,
  syncSourceById,
  upsertSource,
} from "./library.ts";

interface ParsedFlags {
  readonly json: boolean;
  readonly flags: Map<string, Array<string>>;
  readonly positionals: Array<string>;
}

function parseArgs(argv: ReadonlyArray<string>): ParsedFlags {
  let json = false;
  const flags = new Map<string, Array<string>>();
  const positionals: Array<string> = [];

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] ?? "";
    if (token === "--json") {
      json = true;
      continue;
    }
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        const list = flags.get(key) ?? [];
        list.push(next);
        flags.set(key, list);
        i++;
      } else {
        const list = flags.get(key) ?? [];
        list.push("true");
        flags.set(key, list);
      }
      continue;
    }
    positionals.push(token);
  }

  return { json, flags, positionals };
}

function formatOutput(data: unknown, asJson: boolean, humanText?: string): string {
  if (asJson) {
    return `${JSON.stringify(data, null, 2)}\n`;
  }
  return `${humanText ?? JSON.stringify(data, null, 2)}\n`;
}

function usage(): string {
  return [
    "Usage: skills <command> [args] [--json]",
    "",
    "Commands:",
    "  sources list",
    "  sources add <url> --name <name> [--id <id>] [--ref <branch>] [--watch <path>]...",
    "  sources remove <id>",
    "  sets list",
    "  sync [sourceId]",
    "  diff [sourceId]",
    "  pin <sourceId> [--sha <sha>]",
  ].join("\n");
}

export async function runPersonalSkillsCli(
  argv: ReadonlyArray<string>,
  options?: { readonly skillsDir?: string },
): Promise<string> {
  const parsed = parseArgs(argv);
  const [command, subcommand, ...rest] = parsed.positionals;
  const skillsDir = options?.skillsDir ?? (await resolveSkillsDir());

  if (!command || command === "help" || parsed.flags.has("help")) {
    return formatOutput({ usage: usage() }, parsed.json, usage());
  }

  if (command === "sources") {
    if (!subcommand || subcommand === "list") {
      const snapshot = await loadLibrarySnapshot(skillsDir);
      const human =
        snapshot.sources.length === 0
          ? "No Skill Sources registered."
          : snapshot.sources
              .map(
                (entry) =>
                  `${entry.source.id}  ${entry.source.url}  pinned=${entry.pinnedSha?.slice(0, 8) ?? "unpinned"}  head=${entry.headSha?.slice(0, 8) ?? "unsynced"}  watch=[${entry.source.watchedPaths.join(", ")}]`,
              )
              .join("\n");
      return formatOutput(
        { skillsDir, sources: snapshot.sources, issues: snapshot.issues },
        parsed.json,
        human,
      );
    }

    if (subcommand === "add" || subcommand === "update") {
      const url = rest[0] ?? parsed.flags.get("url")?.[0] ?? "";
      const name = parsed.flags.get("name")?.[0] ?? url;
      const id = parsed.flags.get("id")?.[0];
      const ref = parsed.flags.get("ref")?.[0] ?? null;
      const watchedPaths = parsed.flags.get("watch") ?? [];
      const source = await upsertSource(skillsDir, {
        ...(id ? { id } : {}),
        name,
        url,
        ref,
        watchedPaths,
      });
      return formatOutput({ source }, parsed.json, `Saved source "${source.id}" (${source.url})`);
    }

    if (subcommand === "remove") {
      const id = rest[0] ?? "";
      const removed = await removeSource(skillsDir, id);
      return formatOutput(
        { id, removed },
        parsed.json,
        removed ? `Removed source "${id}".` : `Source "${id}" not found.`,
      );
    }
  }

  if (command === "sets") {
    const result = await discoverSkillSets(skillsDir);
    const human =
      result.skillSets.length === 0
        ? "No curated Skill Sets found."
        : result.skillSets
            .map(
              (set) =>
                `${set.name}  skills=[${set.skills.map((s) => s.name).join(", ")}]  rules=${set.hasRules ? "yes" : "no"}`,
            )
            .join("\n");
    return formatOutput(result, parsed.json, human);
  }

  if (command === "sync") {
    const deltas = subcommand
      ? [await syncSourceById(skillsDir, subcommand)]
      : await syncAllSources(skillsDir);
    const human = deltas
      .map((delta) =>
        delta.error
          ? `${delta.sourceId}: ERROR ${delta.error}`
          : `${delta.sourceId}: head=${delta.headSha?.slice(0, 8) ?? "?"} pinned=${delta.pinnedSha?.slice(0, 8) ?? "none"} changes=${delta.changedFiles.length}`,
      )
      .join("\n");
    return formatOutput({ deltas }, parsed.json, human || "No sources to sync.");
  }

  if (command === "diff") {
    const snapshot = await loadLibrarySnapshot(skillsDir);
    const matching = subcommand
      ? snapshot.sources.filter((entry) => entry.source.id === subcommand)
      : snapshot.sources;
    const deltas = matching.map((entry) => entry.delta).filter((d) => d !== null);
    const human = deltas
      .map((delta) =>
        delta.hasChanges
          ? `=== ${delta.sourceId} (${delta.changedFiles.length} watched files changed) ===\n${delta.diff}`
          : `=== ${delta.sourceId} (no watched changes) ===`,
      )
      .join("\n\n");
    return formatOutput({ deltas }, parsed.json, human || "No synced mirrors found.");
  }

  if (command === "pin") {
    if (!subcommand) {
      throw new Error("Usage: skills pin <sourceId> [--sha <sha>]");
    }
    const sha = parsed.flags.get("sha")?.[0];
    const pinned = await pinSourceById(skillsDir, subcommand, sha);
    return formatOutput(
      pinned,
      parsed.json,
      `Pinned "${pinned.sourceId}" at ${pinned.sha.slice(0, 12)}.`,
    );
  }

  throw new Error(`Unknown command "${command}".\n\n${usage()}`);
}

const isDirectExecution =
  globalThis.process?.argv?.[1] !== undefined &&
  NodePath.resolve(globalThis.process.argv[1]) ===
    NodePath.resolve(NodeURL.fileURLToPath(import.meta.url));

if (isDirectExecution) {
  runPersonalSkillsCli(globalThis.process.argv.slice(2))
    .then((output) => {
      globalThis.process.stdout.write(output);
    })
    .catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      globalThis.process.stderr.write(`Error: ${message}\n`);
      globalThis.process.exitCode = 1;
    });
}
