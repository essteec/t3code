/* oxlint-disable effecttsgo/node-builtin-import -- standalone Node module for unify workspace scaffolding */
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  isRealPathInsideDir,
  isRealPathSameOrInsideDir,
  resolveAgentsDir,
  resolveGlobalPromptPath,
  resolveMaintainerAgentsMdPath,
  resolveMaintainerScriptsDir,
  resolveSkillsDir,
  resolveSourcesHelperScriptPath,
  resolveUnifyHomeDir,
  withKeyLock,
  writeTextAtomic,
} from "./config.ts";
import { ensureSkillsGitRepo, pathExists } from "./git.ts";
import type { GlobalPromptSnapshot, UnifyWorkspaceInfo } from "./types.ts";

const UNIFY_PROJECT_TITLE = "unify";

const MANAGED_HEADER_VERSION = "st-code-unify-managed:v2";
const MANAGED_HEADER_PREFIX = "st-code-unify-managed:";

async function writeManagedFileIfNeeded(
  filePath: string,
  content: string,
  mode?: number,
): Promise<void> {
  const exists = await pathExists(filePath);
  if (exists) {
    try {
      const existing = await NodeFSP.readFile(filePath, "utf8");
      // Only auto-refresh files that still carry our managed header and are out of date.
      // If the user explicitly removed the managed marker to customize the file, preserve it.
      if (!existing.includes(MANAGED_HEADER_PREFIX) || existing === content) {
        return;
      }
    } catch {
      return;
    }
  }
  await writeTextAtomic(filePath, content, mode);
}

export function buildLockedMaintainerInstructions(paths: {
  readonly unifyDir: string;
  readonly skillsDir: string;
  readonly agentsDir: string;
}): string {
  const scriptPath = resolveSourcesHelperScriptPath(paths.unifyDir);
  const globalPromptPath = resolveGlobalPromptPath(paths.unifyDir);
  return `You are the unified **unify** Library Maintainer for ST Code (managing both Skills and Personal Agents).

HARD SCOPE & BOUNDARIES (NON-NEGOTIABLE):
1. Operate strictly inside ${paths.unifyDir}. Never read, modify, or delete files outside this directory unless the user explicitly points to an external file to import.
2. Never edit files inside ${paths.skillsDir}/raw/ directly. Upstream mirrors under raw/ are read-only and managed only through \`python3 ${scriptPath}\`.
3. Never run external harness plugin installers (\`agy plugin\`, \`codex plugin\`, \`install_opencode.py\`, etc.). ST Code mounts overlays dynamically for Claude Code, Codex, Antigravity (agy), OpenCode, and Pi directly from \`skills/collections/\`, \`agents/\`, and \`global.md\`.
4. Handle git bookkeeping autonomously inside ${paths.skillsDir}: after curating skills, updating \`SOURCES.md\`, or pinning upstream commits, commit your clean changes with a descriptive commit message (never ask the user to manually review or commit git diffs).
5. You may also create, edit, organize, or delete Personal Agents in ${paths.agentsDir}/<id>.md, update ${globalPromptPath} when asked, and add/remove/categorize/sync/pin upstream repos via \`python3 ${scriptPath}\`.`;
}

function buildMaintainerAgentsMd(paths: {
  readonly unifyDir: string;
  readonly skillsDir: string;
  readonly agentsDir: string;
}): string {
  return `<!-- ${MANAGED_HEADER_VERSION} -->
# AGENTS.md: \`unify\` Skills & Agents Library Maintainer

Central workspace for managing upstream skill mirrors, curated Skill Sets, Personal Agents, and global ST Code instructions.

---

## 1. Hard Scope & Restrictions

- **Workspace root:** \`${paths.unifyDir}\` (stay strictly inside this directory).
- **Read-only mirrors:** Never hand-edit files inside \`skills/raw/\`. Manage upstream repos exclusively via \`python3 scripts/sources.py\`.
- **No external harness installers:** Do **not** run \`agy plugin\`, \`codex plugin\`, or \`install_opencode.py\`. ST Code dynamically mounts \`skills/collections/\`, \`agents/\`, and \`global.md\` across Claude Code, Codex, Antigravity (\`agy\`), OpenCode, and Pi automatically.
- **Autonomous git hygiene:** \`skills/\` is a git repo (\`raw/\` is gitignored). Commit your curated changes in \`skills/\` cleanly yourself with clear commit messages so the user never has to babysit git diffs.

---

## 2. Example \`~/.unify/\` Directory Structure

\`\`\`text
~/.unify/
├── AGENTS.md                        # This restricted Maintainer guide (unify sessions only)
├── global.md                        # Layer 1 Global Instructions injected into every normal ST Code run
├── scripts/
│   └── sources.py                   # Helper CLI for raw/ mirrors, categories, sync deltas, and pinning
├── agents/                          # Personal Agents (Markdown + YAML frontmatter)
│   ├── code-reviewer.md
│   └── playwright-qa.md
└── skills/                          # Git-backed Skills Library
    ├── .gitignore                   # Ignores raw/
    ├── .sync-lock.json              # Reviewed upstream commit SHAs: { "owner/repo": { "reviewed": "<sha>" } }
    ├── sources.json                 # Upstream repo registry (category + optional watchedPaths)
    ├── raw/                         # Blobless upstream mirrors (folder tree = category grouping)
    │   ├── anthropics-skills/       # Uncategorized repo -> directly under raw/
    │   ├── openai-skills/
    │   └── testing/                 # Optional category folder -> raw/<category>/<owner-repo>/
    │       ├── microsoft-playwright-cli/
    │       └── currents-dev-playwright-best-practices-skill/
    └── collections/                 # Curated Skill Sets mounted onto threads & agents
        └── general-coding/
            ├── skills/
            │   └── code-review/
            │       └── SKILL.md     # (+ optional references/, scripts/, etc.)
            ├── rules.md             # Optional always-on instructions injected when this set is mounted
            └── SOURCES.md           # Provenance log (tracked vs synthesized)
\`\`\`

---

## 3. Upstream Repositories & Sync Helper (\`scripts/sources.py\`)

Always use \`python3 scripts/sources.py\` to manage \`skills/raw/\`, \`skills/sources.json\`, and \`skills/.sync-lock.json\`:

- \`python3 scripts/sources.py list\`: Show current filesystem tree (\`raw/\`, categories, lock status, \`collections/\`, \`agents/\`).
- \`python3 scripts/sources.py add <url-or-owner/repo> [--category <name>]\`: Blobless clone into \`skills/raw/[<category>/]<owner-repo>\` and auto-pin initial \`HEAD\`.
- \`python3 scripts/sources.py remove <repo>\`: Delete mirror folder (and empty category dir), \`sources.json\` entry, and \`.sync-lock.json\` entry.
- \`python3 scripts/sources.py move <repo> <category>\` or \`move <repo> --root\`: Move a repo folder into a category folder or back to \`raw/\` root.
- \`python3 scripts/sources.py watch <repo> [paths...]\`: Narrow watched paths for delta reports (omit paths to watch whole repo).
- \`python3 scripts/sources.py sync [repo ...]\`: Fetch blobless history (\`--filter=blob:none\`) and report commits + changed files since \`.sync-lock.json\` \`reviewed\` SHA.
- \`python3 scripts/sources.py status [repo ...]\`: Report unreviewed deltas without fetching.
- \`python3 scripts/sources.py pin [repo ...]\`: Record current \`HEAD\` as \`reviewed\` in \`.sync-lock.json\` after folding updates into \`collections/\`.

---

## 4. Curating Skill Sets (\`skills/collections/<set-name>/\`)

1. **Discover & Search:** Use fast CLI search tools (\`rg\`, \`fd\`) inside \`skills/raw/\` to inspect available skills.
2. **Structure each Skill Set:**
   - \`skills/collections/<set-name>/skills/<skill-name>/SKILL.md\` (plus any supporting \`references/\` or \`scripts/\`).
   - \`skills/collections/<set-name>/rules.md\` (optional always-on instructions for the set).
   - \`skills/collections/<set-name>/SOURCES.md\` (required provenance log).
3. **Two-Mode Provenance in \`SOURCES.md\`:**
   - **\`tracked\` (verbatim):** Copied verbatim (or with small documented edits) from \`skills/raw/...\` at commit \`<sha>\`. On upstream updates, re-copy and re-apply documented edits.
   - **\`synthesized\` (distilled):** Owned rules or distilled/merged skills. Never overwrite blindly; inspect \`git -C skills/raw/<path> diff <old> <new>\`, distill improvements deliberately, and update \`SOURCES.md\`.
4. **No skill name collisions:** Avoid duplicate \`<skill-name>\` folders across Skill Sets commonly mounted together.
5. **Finalize:** Run \`python3 scripts/sources.py pin <repo>\` for reviewed upstreams and commit your clean edits in \`skills/\`.

---

## 5. Authoring Personal Agents (\`agents/<id>.md\`)

Each Personal Agent is a plain Markdown file at \`agents/<id>.md\` (lowercase slug filename: letters, digits, \`.\`, \`_\`, \`-\`):

\`\`\`markdown
---
name: Code Reviewer
description: Strict 3-axis diff review focused on correctness and invariants
skill_sets:
  - general-coding
runtime_mode: approval-required   # optional: approval-required | auto-accept-edits | auto | full-access
workspace_mode: local             # optional: local | worktree
provider: claude-code             # optional: claude-code | codex | opencode | agy | pi
model: claude-sonnet-4-5          # optional model slug
---

Role instructions go here (Layer 4 Markdown body injected after Skill Set rules).
\`\`\`

- Keep \`skill_sets\` aligned with actual folder names in \`skills/collections/\`.
- Omit optional frontmatter keys when the Agent should inherit the thread's current setting.

---

## 6. Global ST Code Prompt (\`global.md\`)

\`global.md\` is injected as **Layer 1 Global Instructions** into every normal ST Code coding session (ideal for OS/environment facts like Arch Linux, preferred CLI tools like \`rg\`/\`fd\`/\`jq\`/\`yq\`, and universal engineering habits). Update it only when the user asks.
`;
}

export function buildMaintainerSkillMd(paths: {
  readonly unifyDir: string;
  readonly skillsDir: string;
  readonly agentsDir: string;
}): string {
  return `---
name: unify-maintainer
description: Manage upstream skill repositories (add, categorize, move, sync, pin, remove), curate Skill Sets under skills/collections/, author Personal Agents in agents/, and update global.md inside ~/.unify.
---

# Unify Library Maintainer

Use this workflow whenever the user asks to organize sources, sync upstream skills, build Skill Sets, or create/update Personal Agents.

## Key Paths
- Workspace root: \`${paths.unifyDir}\`
- Source helper CLI: \`python3 ${resolveSourcesHelperScriptPath(paths.unifyDir)}\`
- Mirrors: \`${paths.skillsDir}/raw/[<category>/]<owner-repo>/\`
- Curated Skill Sets: \`${paths.skillsDir}/collections/<set-name>/\`
- Personal Agents: \`${paths.agentsDir}/<id>.md\`
- Global prompt (all normal threads): \`${resolveGlobalPromptPath(paths.unifyDir)}\`

## Common Tasks
1. **Add / organize repos:** Run \`python3 scripts/sources.py add <url> [--category <cat>]\`, \`move <repo> <cat|--root>\`, or \`remove <repo>\`.
2. **Check upstream updates:** Run \`python3 scripts/sources.py sync\` (or \`status\`), inspect diffs with \`git -C skills/raw/<relpath> diff <old> <new>\`, fold changes into \`skills/collections/\` respecting \`tracked\` vs \`synthesized\` in \`SOURCES.md\`, then run \`python3 scripts/sources.py pin <repo>\`.
3. **Create/update Agents:** Write valid YAML frontmatter + Markdown role body in \`agents/<id>.md\` referencing existing \`skill_sets\`.
4. **Commit curation changes:** Commit inside \`skills/\` with \`git -C skills add -A -- collections sources.json .sync-lock.json .gitignore && git -C skills commit --no-verify -m "..."\`. Never ask the user to commit manually.
`;
}

function buildSourcesHelperScript(): string {
  return `#!/usr/bin/env python3
# ${MANAGED_HEADER_VERSION}
"""Manage upstream skill mirrors in ~/.unify/skills/raw/ (inspired by clone.py).

Commands:
  python3 scripts/sources.py list
  python3 scripts/sources.py add <url-or-owner/repo> [--category <name>] [--watch <path> ...]
  python3 scripts/sources.py remove <repo-or-id>
  python3 scripts/sources.py move <repo-or-id> <category | --root>
  python3 scripts/sources.py watch <repo-or-id> [path ...]
  python3 scripts/sources.py sync [repo-or-id ...]
  python3 scripts/sources.py status [repo-or-id ...]
  python3 scripts/sources.py pin [repo-or-id ...]
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlparse

HARDENED_GIT_FLAGS = [
    "-c", "core.hooksPath=/dev/null",
    "-c", "core.fsmonitor=false",
    "-c", "protocol.ext.allow=never",
]
MAX_LOG = 15
SHORTHAND_RE = re.compile(r"^([A-Za-z0-9][A-Za-z0-9._-]*)/([A-Za-z0-9][A-Za-z0-9._-]*)$")
SCP_URL_RE = re.compile(r"^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^\\s]+$")
GIT_SHA_RE = re.compile(r"^[0-9a-f]{40,64}$", re.IGNORECASE)


def resolve_dirs() -> tuple[Path, Path, Path]:
    unify_env = os.environ.get("UNIFY_HOME", "").strip()
    unify_dir = Path(unify_env).expanduser().resolve() if unify_env else Path(__file__).resolve().parent.parent

    config_data: dict = {}
    config_file = unify_dir / "config.json"
    if config_file.is_file():
        try:
            loaded = json.loads(config_file.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                config_data = loaded
        except Exception:
            pass

    skills_env = os.environ.get("UNIFY_SKILLS_DIR", "").strip()
    if skills_env:
        skills_dir = Path(skills_env).expanduser().resolve()
    elif isinstance(config_data.get("skillsDir"), str) and config_data["skillsDir"].strip():
        skills_dir = Path(config_data["skillsDir"].strip()).expanduser().resolve()
    else:
        skills_dir = unify_dir / "skills"

    agents_env = os.environ.get("UNIFY_AGENTS_DIR", "").strip()
    if agents_env:
        agents_dir = Path(agents_env).expanduser().resolve()
    elif isinstance(config_data.get("agentsDir"), str) and config_data["agentsDir"].strip():
        agents_dir = Path(config_data["agentsDir"].strip()).expanduser().resolve()
    else:
        agents_dir = unify_dir / "agents"

    return unify_dir, skills_dir, agents_dir


def sanitize_slug(value: str) -> str:
    cleaned = re.sub(r"[^a-z0-9._-]+", "-", value.strip().lower())
    cleaned = re.sub(r"\\.{2,}", "-", cleaned).strip(".-")
    return "" if cleaned in ("", ".", "..") else cleaned


def normalize_category(raw: str | None) -> str | None:
    if raw is None or not raw.strip():
        return None
    trimmed = raw.strip()
    if "/" in trimmed or "\\\\" in trimmed or ".." in trimmed or trimmed.startswith("-"):
        raise SystemExit(f"Invalid category '{raw}'. Use a single folder name.")
    slug = sanitize_slug(trimmed)
    if not slug:
        raise SystemExit(f"Invalid category '{raw}'.")
    return slug


def parse_repo_url(raw: str) -> tuple[str, str, str]:
    trimmed = raw.strip()
    if not trimmed or trimmed.startswith("-") or "\\n" in trimmed or "\\r" in trimmed:
        raise SystemExit(f"Invalid repository URL: {raw!r}")
    if trimmed.lower().startswith("ext::"):
        raise SystemExit("The git ext:: protocol is not allowed.")

    m = SHORTHAND_RE.match(trimmed)
    if m:
        owner, repo = m.group(1), re.sub(r"\\.git$", "", m.group(2), flags=re.IGNORECASE)
        url = f"https://github.com/{owner}/{repo}"
    elif re.match(r"^(https?|ssh)://", trimmed, re.IGNORECASE) or SCP_URL_RE.match(trimmed):
        url = trimmed
    elif trimmed.startswith("file://") or os.path.isabs(trimmed):
        url = trimmed
    else:
        raise SystemExit(f"Unsupported repository URL: {raw!r}")

    clean = url.rstrip("/")
    owner = None
    repo = None
    if re.match(r"^(https?|ssh)://", clean, re.IGNORECASE):
        parts = [p for p in urlparse(clean).path.split("/") if p]
        if len(parts) >= 2:
            owner, repo = parts[-2], re.sub(r"\\.git$", "", parts[-1], flags=re.IGNORECASE)
        elif len(parts) == 1:
            repo = re.sub(r"\\.git$", "", parts[0], flags=re.IGNORECASE)
    elif SCP_URL_RE.match(clean):
        path_part = clean.split(":", 1)[1]
        parts = [p for p in path_part.split("/") if p]
        if len(parts) >= 2:
            owner, repo = parts[-2], re.sub(r"\\.git$", "", parts[-1], flags=re.IGNORECASE)
        elif len(parts) == 1:
            repo = re.sub(r"\\.git$", "", parts[0], flags=re.IGNORECASE)
    else:
        repo = re.sub(r"\\.git$", "", Path(clean).name, flags=re.IGNORECASE)

    name = f"{owner}/{repo}" if owner and repo else (repo or clean)
    source_id = sanitize_slug(f"{owner}-{repo}" if owner and repo else name)
    if not source_id:
        raise SystemExit(f"Could not derive folder name from {raw!r}")
    return url, name, source_id


def git(*args: str, cwd: Path, capture: bool = False) -> str | None:
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}
    res = subprocess.run(
        ["git", *HARDENED_GIT_FLAGS, *args],
        cwd=str(cwd),
        env=env,
        check=True,
        text=True,
        capture_output=capture,
    )
    return res.stdout.strip() if capture else None


def ensure_skills_repo(skills_dir: Path) -> None:
    (skills_dir / "raw").mkdir(parents=True, exist_ok=True)
    (skills_dir / "collections").mkdir(parents=True, exist_ok=True)
    gitignore = skills_dir / ".gitignore"
    if not gitignore.exists():
        gitignore.write_text("raw/\\n", encoding="utf-8")
    sources_path = skills_dir / "sources.json"
    if not sources_path.exists():
        sources_path.write_text("[]\\n", encoding="utf-8")
    lock_path = skills_dir / ".sync-lock.json"
    if not lock_path.exists():
        lock_path.write_text("{}\\n", encoding="utf-8")
    if not (skills_dir / ".git").exists():
        git("init", cwd=skills_dir)
        for key, default in (("user.name", "Skills Library"), ("user.email", "skills@local")):
            try:
                git("config", key, cwd=skills_dir, capture=True)
            except subprocess.CalledProcessError:
                git("config", key, default, cwd=skills_dir)
        git("add", "--", ".gitignore", "sources.json", ".sync-lock.json", cwd=skills_dir)
        try:
            git("commit", "--no-verify", "-m", "chore: initialize personal skills library", cwd=skills_dir)
        except subprocess.CalledProcessError:
            pass


def normalize_watched_paths(raw_paths: list) -> list[str]:
    normalized: list[str] = []
    for raw_entry in raw_paths:
        if not isinstance(raw_entry, str):
            raise SystemExit(f"Invalid watched path (must be string): {raw_entry!r}")
        trimmed = raw_entry.strip()
        if not trimmed:
            continue
        if "\\x00" in trimmed or trimmed.startswith("-"):
            raise SystemExit(f"Invalid watched path: {raw_entry!r}")
        stripped = re.sub(r"^(?:\\./)+", "", trimmed)
        if not stripped:
            continue
        if stripped.startswith("/") or stripped.startswith("\\\\"):
            raise SystemExit(f"Watched path must be repository-relative: {raw_entry!r}")
        segments = [part for part in re.split(r"[\\\\/]+", stripped) if part]
        if not segments or any(part in (".", "..") for part in segments):
            raise SystemExit(f"Watched path cannot contain '.' or '..' segments: {raw_entry!r}")
        normalized.append(stripped.replace("\\\\", "/"))
    return normalized


def write_text_atomic(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f"{path.name}.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(text)
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def auto_commit_metadata(skills_dir: Path, message: str) -> None:
    try:
        meta = (".gitignore", "sources.json", ".sync-lock.json")
        git("add", "--", *meta, cwd=skills_dir)
        staged = git("diff", "--no-ext-diff", "--cached", "--name-only", "--", *meta, cwd=skills_dir, capture=True)
        if staged:
            git("commit", "--no-verify", "--only", "-m", message, "--", *meta, cwd=skills_dir)
    except Exception:
        pass


def load_sources(skills_dir: Path) -> list[dict]:
    path = skills_dir / "sources.json"
    if not path.exists():
        return []
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except Exception as err:
        raise SystemExit(f"Refusing to proceed with invalid JSON in {path}: {err}")
    if isinstance(raw, dict) and isinstance(raw.get("sources"), list):
        items = raw["sources"]
    elif isinstance(raw, list):
        items = raw
    else:
        raise SystemExit(f"Refusing to proceed: {path} must be a JSON array.")
    result: list[dict] = []
    seen_ids: set[str] = set()
    for index, item in enumerate(items):
        if not isinstance(item, dict):
            raise SystemExit(f"Malformed entry sources[{index}] in {path}: expected object.")
        raw_url = item.get("url")
        if not isinstance(raw_url, str) or not raw_url.strip():
            raise SystemExit(f"Malformed entry sources[{index}] in {path}: missing string 'url'.")
        url, derived_name, derived_id = parse_repo_url(raw_url)
        raw_id = item.get("id")
        if raw_id is not None and not isinstance(raw_id, str):
            raise SystemExit(f"Malformed entry sources[{index}] in {path}: 'id' must be a string.")
        source_id = sanitize_slug(raw_id) if isinstance(raw_id, str) and raw_id.strip() else derived_id
        if not source_id or source_id in seen_ids:
            raise SystemExit(f"Invalid or duplicate source id {source_id!r} in {path}.")
        seen_ids.add(source_id)
        raw_name = item.get("name")
        if raw_name is not None and not isinstance(raw_name, str):
            raise SystemExit(f"Malformed entry sources[{index}] in {path}: 'name' must be a string.")
        name = raw_name.strip() if isinstance(raw_name, str) and raw_name.strip() else derived_name
        raw_cat = item.get("category")
        if raw_cat is not None and not isinstance(raw_cat, str):
            raise SystemExit(f"Malformed entry sources[{index}] in {path}: 'category' must be a string or null.")
        category = normalize_category(raw_cat)
        raw_watched = item.get("watchedPaths", [])
        if raw_watched is None:
            raw_watched = []
        if not isinstance(raw_watched, list):
            raise SystemExit(f"Malformed entry sources[{index}] in {path}: 'watchedPaths' must be a list.")
        watched = normalize_watched_paths(raw_watched)
        result.append({
            "id": source_id,
            "name": name,
            "url": url,
            "category": category,
            "watchedPaths": watched,
        })
    return result


def save_sources(skills_dir: Path, sources: list[dict]) -> None:
    write_text_atomic(skills_dir / "sources.json", json.dumps(sources, indent=2) + "\\n")


def load_lock(skills_dir: Path) -> dict[str, dict[str, str]]:
    path = skills_dir / ".sync-lock.json"
    if not path.exists():
        return {}
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except Exception as err:
        raise SystemExit(f"Refusing to proceed with invalid JSON in {path}: {err}")
    if not isinstance(raw, dict):
        raise SystemExit(f"Refusing to proceed: {path} must be a JSON object.")
    sources_val = raw.get("sources")
    is_legacy_wrapper = (
        isinstance(sources_val, dict)
        and not isinstance(sources_val.get("reviewed"), str)
        and not isinstance(sources_val.get("sha"), str)
        and all(
            k == "sources" or (k == "version" and isinstance(raw[k], (int, float)) and not isinstance(raw[k], bool))
            for k in raw
        )
    )
    entries = sources_val if is_legacy_wrapper else raw
    lock: dict[str, dict[str, str]] = {}
    for key, entry in entries.items():
        sha = ""
        if isinstance(entry, str):
            sha = entry.strip()
        elif isinstance(entry, dict):
            val = entry.get("reviewed") if isinstance(entry.get("reviewed"), str) else entry.get("sha")
            if isinstance(val, str):
                sha = val.strip()
        if not sha or not GIT_SHA_RE.match(sha):
            raise SystemExit(f"Refusing to proceed: malformed lockfile entry for {key!r} in {path}.")
        lock[key] = {"reviewed": sha}
    return lock


def save_lock(skills_dir: Path, lock: dict[str, dict[str, str]]) -> None:
    write_text_atomic(skills_dir / ".sync-lock.json", json.dumps(lock, indent=2, sort_keys=True) + "\\n")


def raw_root_for(skills_dir: Path) -> Path:
    return (skills_dir / "raw").resolve()


def mirror_path_for(skills_dir: Path, source: dict) -> Path:
    raw_root = raw_root_for(skills_dir)
    rel = Path(source["category"]) / source["id"] if source.get("category") else Path(source["id"])
    target = (raw_root / rel).resolve()
    if raw_root not in target.parents:
        raise SystemExit(f"Mirror path escapes raw/: {target}")
    return target


def assert_no_category_collision(skills_dir: Path, source_id: str, category: str | None) -> None:
    raw_root = raw_root_for(skills_dir)
    if category:
        if (raw_root / category / ".git").exists():
            raise SystemExit(f"Category {category!r} collides with existing root repository raw/{category}.")
    else:
        root_target = raw_root / source_id
        if root_target.exists() and not (root_target / ".git").exists():
            raise SystemExit(f"Repository {source_id!r} collides with existing category folder raw/{source_id}/.")


def find_source(sources: list[dict], target: str) -> dict | None:
    needle = target.strip().lower()
    for s in sources:
        rel = f"{s['category']}/{s['id']}" if s.get("category") else s["id"]
        if needle in (s["id"].lower(), s["name"].lower(), rel.lower(), s["url"].lower()):
            return s
    return None


def get_lock_sha(lock: dict[str, dict[str, str]], source: dict) -> str | None:
    for key in (source["name"], source["id"]):
        if key in lock:
            return lock[key]["reviewed"]
    return None


def set_lock_sha(lock: dict[str, dict[str, str]], source: dict, sha: str) -> None:
    lock.pop(source["id"], None)
    lock[source["name"]] = {"reviewed": sha}


def report_source(skills_dir: Path, source: dict, lock: dict[str, dict[str, str]]) -> None:
    folder = mirror_path_for(skills_dir, source)
    rel = folder.relative_to(raw_root_for(skills_dir))
    if not (folder / ".git").exists():
        print(f"  ({rel}: not cloned yet)")
        return
    head = git("rev-parse", "HEAD", cwd=folder, capture=True) or ""
    base = get_lock_sha(lock, source)
    paths = source.get("watchedPaths") or []
    scope = ["--", *paths] if paths else []

    if not base:
        print(f"  no baseline (HEAD {head[:7]}). Run: python3 scripts/sources.py pin {source['id']}")
        return
    if base == head:
        print(f"  unchanged since reviewed ({head[:7]})")
        return
    try:
        git("cat-file", "-e", f"{base}^{{commit}}", cwd=folder)
    except subprocess.CalledProcessError:
        print(f"  reviewed commit {base[:7]} missing (force-push?). Re-pin with: python3 scripts/sources.py pin {source['id']}")
        return

    changes = git("diff", "--no-ext-diff", "--name-status", "--end-of-options", base, head, *scope, cwd=folder, capture=True) or ""
    if not changes:
        print(f"  {base[:7]}..{head[:7]}: upstream moved, nothing under watched paths")
        return

    print(f"  {base[:7]}..{head[:7]} changed:")
    for line in changes.splitlines():
        print(f"    {line}")
    log = git("log", "--oneline", f"-{MAX_LOG}", f"{base}..{head}", *scope, cwd=folder, capture=True) or ""
    if log:
        print("  commits:")
        for line in log.splitlines():
            print(f"    {line}")
    shown = " ".join(paths)
    print(f"  inspect: git -C skills/raw/{rel} diff {base[:7]} {head[:7]}" + (f" -- {shown}" if paths else ""))


def cmd_add(skills_dir: Path, args: argparse.Namespace) -> None:
    ensure_skills_repo(skills_dir)
    url, name, source_id = parse_repo_url(args.url)
    category = normalize_category(args.category)
    watched_input = normalize_watched_paths(args.watch or [])
    sources = load_sources(skills_dir)
    lock = load_lock(skills_dir)
    assert_no_category_collision(skills_dir, source_id, category)

    existing = find_source(sources, source_id)
    effective_watched = watched_input if watched_input else (existing["watchedPaths"] if existing else [])
    entry = {"id": source_id, "name": name, "url": url, "category": category, "watchedPaths": effective_watched}
    dest = mirror_path_for(skills_dir, entry)

    if existing:
        old_path = mirror_path_for(skills_dir, existing)
        if old_path != dest and old_path.exists():
            if dest.exists():
                raise SystemExit(f"Destination already exists: {dest}")
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(old_path), str(dest))
            if existing.get("category") and old_path.parent.is_dir() and not any(old_path.parent.iterdir()):
                old_path.parent.rmdir()
        sources = [entry if s["id"] == existing["id"] else s for s in sources]
    else:
        sources.append(entry)

    if not (dest / ".git").exists():
        dest.parent.mkdir(parents=True, exist_ok=True)
        print(f"[+] Cloning {name} into skills/raw/{dest.relative_to(raw_root_for(skills_dir))}...")
        git("clone", "--filter=blob:none", "--", url, str(dest), cwd=raw_root_for(skills_dir))

    head = git("rev-parse", "HEAD", cwd=dest, capture=True) or ""
    if head and not get_lock_sha(lock, entry):
        set_lock_sha(lock, entry, head)
        print(f"[✓] Pinned initial HEAD {head[:7]} for {name}")

    save_sources(skills_dir, sources)
    save_lock(skills_dir, lock)
    auto_commit_metadata(skills_dir, f"chore(sources): add {name}")


def cmd_remove(skills_dir: Path, args: argparse.Namespace) -> None:
    ensure_skills_repo(skills_dir)
    sources = load_sources(skills_dir)
    lock = load_lock(skills_dir)
    target = find_source(sources, args.repo)
    if not target:
        raise SystemExit(f"Unknown source: {args.repo}")

    folder = mirror_path_for(skills_dir, target)
    if folder.exists():
        shutil.rmtree(folder)
        if target.get("category") and folder.parent.is_dir() and not any(folder.parent.iterdir()):
            folder.parent.rmdir()

    sources = [s for s in sources if s["id"] != target["id"]]
    lock.pop(target["name"], None)
    lock.pop(target["id"], None)
    save_sources(skills_dir, sources)
    save_lock(skills_dir, lock)
    auto_commit_metadata(skills_dir, f"chore(sources): remove {target['name']}")
    print(f"[✓] Removed {target['name']}")


def cmd_move(skills_dir: Path, args: argparse.Namespace) -> None:
    ensure_skills_repo(skills_dir)
    sources = load_sources(skills_dir)
    target = find_source(sources, args.repo)
    if not target:
        raise SystemExit(f"Unknown source: {args.repo}")
    new_cat = None if args.root else normalize_category(args.category)
    assert_no_category_collision(skills_dir, target["id"], new_cat)
    old_path = mirror_path_for(skills_dir, target)
    updated = {**target, "category": new_cat}
    new_path = mirror_path_for(skills_dir, updated)
    if old_path != new_path and old_path.exists():
        if new_path.exists():
            raise SystemExit(f"Destination already exists: {new_path}")
        new_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(old_path), str(new_path))
        if target.get("category") and old_path.parent.is_dir() and not any(old_path.parent.iterdir()):
            old_path.parent.rmdir()
    sources = [updated if s["id"] == target["id"] else s for s in sources]
    save_sources(skills_dir, sources)
    dest_label = new_cat or "raw root"
    auto_commit_metadata(skills_dir, f"chore(sources): move {target['name']} to {dest_label}")
    print(f"[✓] Moved {target['name']} -> skills/raw/{new_path.relative_to(raw_root_for(skills_dir))}")


def cmd_watch(skills_dir: Path, args: argparse.Namespace) -> None:
    ensure_skills_repo(skills_dir)
    sources = load_sources(skills_dir)
    target = find_source(sources, args.repo)
    if not target:
        raise SystemExit(f"Unknown source: {args.repo}")
    watched = normalize_watched_paths(args.paths)
    updated = {**target, "watchedPaths": watched}
    sources = [updated if s["id"] == target["id"] else s for s in sources]
    save_sources(skills_dir, sources)
    auto_commit_metadata(skills_dir, f"chore(sources): update watched paths for {target['name']}")
    print(f"[✓] Watched paths for {target['name']}: {', '.join(watched) if watched else '(all)'}")


def cmd_sync(skills_dir: Path, targets: list[str], status_only: bool) -> None:
    ensure_skills_repo(skills_dir)
    sources = load_sources(skills_dir)
    lock = load_lock(skills_dir)
    lock_updated = False
    selected = sources
    if targets:
        selected = []
        for t in targets:
            found = find_source(sources, t)
            if not found:
                raise SystemExit(f"Unknown source: {t}")
            selected.append(found)

    failed: list[str] = []
    for source in selected:
        rel = f"{source['category']}/{source['id']}" if source.get("category") else source["id"]
        print(f"== {source['name']} ({rel})")
        try:
            if not status_only:
                folder = mirror_path_for(skills_dir, source)
                if not (folder / ".git").exists():
                    assert_no_category_collision(skills_dir, source["id"], source.get("category"))
                    folder.parent.mkdir(parents=True, exist_ok=True)
                    git("clone", "--filter=blob:none", "--", source["url"], str(folder), cwd=raw_root_for(skills_dir))
                    head = git("rev-parse", "HEAD", cwd=folder, capture=True) or ""
                    if head and not get_lock_sha(lock, source):
                        set_lock_sha(lock, source, head)
                        lock_updated = True
                else:
                    git("remote", "set-url", "origin", source["url"], cwd=folder)
                    git("fetch", "--filter=blob:none", "--prune", "origin", "HEAD", cwd=folder)
                    head = git("rev-parse", "--verify", "FETCH_HEAD^{commit}", cwd=folder, capture=True) or ""
                    git("checkout", "--detach", "--end-of-options", head, cwd=folder)
            report_source(skills_dir, source, lock)
        except subprocess.CalledProcessError as err:
            print(f"[!] {source['name']} failed: {err}")
            failed.append(source["name"])
        print()
    if lock_updated:
        save_lock(skills_dir, lock)
        auto_commit_metadata(skills_dir, "chore(sources): pin initial synced commits")
    if failed:
        raise SystemExit(f"Failed: {', '.join(failed)}")


def cmd_pin(skills_dir: Path, targets: list[str]) -> None:
    ensure_skills_repo(skills_dir)
    sources = load_sources(skills_dir)
    lock = load_lock(skills_dir)
    selected = sources
    if targets:
        selected = []
        for t in targets:
            found = find_source(sources, t)
            if not found:
                raise SystemExit(f"Unknown source: {t}")
            selected.append(found)

    for source in selected:
        folder = mirror_path_for(skills_dir, source)
        if not (folder / ".git").exists():
            print(f"[!] {source['name']}: not cloned, skipping")
            continue
        head = git("rev-parse", "HEAD", cwd=folder, capture=True) or ""
        if head:
            set_lock_sha(lock, source, head)
            print(f"[✓] {source['name']} pinned at {head[:7]}")
    save_lock(skills_dir, lock)
    auto_commit_metadata(skills_dir, "chore(sources): pin reviewed commits")


def cmd_list(skills_dir: Path, agents_dir: Path) -> None:
    sources = load_sources(skills_dir)
    lock = load_lock(skills_dir)
    print(f"Sources ({len(sources)}) in {skills_dir / 'raw'}:")
    for source in sorted(sources, key=lambda s: (s.get("category") or "", s["id"])):
        rel = f"{source['category']}/{source['id']}" if source.get("category") else source["id"]
        sha = get_lock_sha(lock, source)
        watch = ", ".join(source["watchedPaths"]) if source.get("watchedPaths") else "(all)"
        print(f"  - {rel}  [{source['name']}]  reviewed={sha[:7] if sha else 'none'}  watch={watch}")

    collections_dir = skills_dir / "collections"
    sets = sorted([d.name for d in collections_dir.iterdir() if d.is_dir() and not d.name.startswith(".")]) if collections_dir.is_dir() else []
    print(f"\\nSkill Sets ({len(sets)}) in {collections_dir}: {', '.join(sets) or '(none)'}")

    agents = sorted([f.stem for f in agents_dir.iterdir() if f.is_file() and f.suffix == ".md"]) if agents_dir.is_dir() else []
    print(f"Agents ({len(agents)}) in {agents_dir}: {', '.join(agents) or '(none)'}")


def main() -> None:
    _, skills_dir, agents_dir = resolve_dirs()
    parser = argparse.ArgumentParser(description="Manage ~/.unify/skills upstream mirrors")
    sub = parser.add_subparsers(dest="cmd")

    p_add = sub.add_parser("add")
    p_add.add_argument("url")
    p_add.add_argument("--category", "-c", default=None)
    p_add.add_argument("--watch", "-w", nargs="*", default=[])

    p_rm = sub.add_parser("remove")
    p_rm.add_argument("repo")

    p_mv = sub.add_parser("move")
    p_mv.add_argument("repo")
    p_mv.add_argument("category", nargs="?", default=None)
    p_mv.add_argument("--root", action="store_true")

    p_watch = sub.add_parser("watch")
    p_watch.add_argument("repo")
    p_watch.add_argument("paths", nargs="*")

    p_sync = sub.add_parser("sync")
    p_sync.add_argument("repos", nargs="*")

    p_status = sub.add_parser("status")
    p_status.add_argument("repos", nargs="*")

    p_pin = sub.add_parser("pin")
    p_pin.add_argument("repos", nargs="*")

    sub.add_parser("list")

    args = parser.parse_args()
    cmd = args.cmd or "list"
    if cmd == "add":
        cmd_add(skills_dir, args)
    elif cmd == "remove":
        cmd_remove(skills_dir, args)
    elif cmd == "move":
        if not args.root and not args.category:
            raise SystemExit("Provide a category name or --root.")
        cmd_move(skills_dir, args)
    elif cmd == "watch":
        cmd_watch(skills_dir, args)
    elif cmd == "sync":
        cmd_sync(skills_dir, args.repos, status_only=False)
    elif cmd == "status":
        cmd_sync(skills_dir, args.repos, status_only=True)
    elif cmd == "pin":
        cmd_pin(skills_dir, args.repos)
    elif cmd == "list":
        cmd_list(skills_dir, agents_dir)


if __name__ == "__main__":
    main()
`;
}

export async function ensureUnifyWorkspace(options?: {
  readonly unifyDir?: string;
  readonly skillsDir?: string;
  readonly agentsDir?: string;
}): Promise<UnifyWorkspaceInfo> {
  const unifyDir = options?.unifyDir ?? resolveUnifyHomeDir();
  const skillsDir = options?.skillsDir ?? (await resolveSkillsDir());
  const agentsDir = options?.agentsDir ?? (await resolveAgentsDir());

  await withKeyLock(`unify-workspace:${NodePath.resolve(unifyDir)}`, async () => {
    await NodeFSP.mkdir(unifyDir, { recursive: true });
    await NodeFSP.mkdir(agentsDir, { recursive: true });
    await NodeFSP.mkdir(resolveMaintainerScriptsDir(unifyDir), { recursive: true });
    await ensureSkillsGitRepo(skillsDir);

    await writeManagedFileIfNeeded(
      resolveMaintainerAgentsMdPath(unifyDir),
      buildMaintainerAgentsMd({ unifyDir, skillsDir, agentsDir }),
    );
    await writeManagedFileIfNeeded(
      resolveSourcesHelperScriptPath(unifyDir),
      buildSourcesHelperScript(),
      0o755,
    );
  });

  return {
    unifyDir,
    skillsDir,
    agentsDir,
    projectTitle: UNIFY_PROJECT_TITLE,
  };
}

export async function readGlobalPrompt(
  unifyDir = resolveUnifyHomeDir(),
): Promise<GlobalPromptSnapshot> {
  const filePath = resolveGlobalPromptPath(unifyDir);
  try {
    const stat = await NodeFSP.lstat(filePath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      return { filePath, content: "" };
    }
    if (!(await isRealPathInsideDir(unifyDir, filePath))) {
      return { filePath, content: "" };
    }
    const content = await NodeFSP.readFile(filePath, "utf8");
    return { filePath, content };
  } catch {
    return { filePath, content: "" };
  }
}

export async function writeGlobalPrompt(
  content: string,
  unifyDir = resolveUnifyHomeDir(),
): Promise<GlobalPromptSnapshot> {
  const filePath = resolveGlobalPromptPath(unifyDir);
  return withKeyLock(`global-prompt:${NodePath.resolve(unifyDir)}`, async () => {
    await NodeFSP.mkdir(unifyDir, { recursive: true });
    const existingStat = await NodeFSP.lstat(filePath).catch(() => null);
    if (existingStat !== null) {
      if (existingStat.isSymbolicLink()) {
        throw new Error("Refusing to overwrite symlinked global.md.");
      }
      if (!existingStat.isFile()) {
        throw new Error("Target global.md path is not a regular file.");
      }
    }
    const normalized = content.replace(/\r\n/g, "\n");
    const finalText =
      normalized.trim().length === 0
        ? ""
        : normalized.endsWith("\n")
          ? normalized
          : `${normalized}\n`;
    await writeTextAtomic(filePath, finalText);
    return { filePath, content: finalText };
  });
}

export async function isUnifyWorkspaceCwd(
  cwd: string | null,
  unifyDir = resolveUnifyHomeDir(),
): Promise<boolean> {
  if (cwd === null || cwd.trim().length === 0) {
    return false;
  }
  return isRealPathSameOrInsideDir(unifyDir, cwd);
}
