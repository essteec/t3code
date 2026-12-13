> **Unofficial Personal Fork:** **ST Code** is an unofficial personal fork based on the MIT-licensed [T3 Code](https://github.com/pingdotgg/t3code) source code. It is **not** affiliated with, endorsed by, or maintained by T3 Tools, Inc.

<p align="center">
  <img src="./assets/personal/st-icon.png" width="96" height="96" alt="ST Code icon" />
</p>

<h1 align="center">ST Code (unofficial fork of T3 Code)</h1>

<p align="center">Personal coding-agent control plane built on top of T3 Code — with curated skills, reusable Markdown agents, and zero-pollution ephemeral overlays.</p>

## Why This Fork Exists

[T3 Code](https://github.com/pingdotgg/t3code) moves fast and already nails the hard parts of running multiple coding agents (Claude Code, Codex, OpenCode, Antigravity, Pi, and ACP agents) across web and desktop, locally or remotely.

I created **ST Code** as a public personal fork so I can layer my own day-to-day agent workflows on top of it—without opening noisy upstream PRs, without polluting my repositories with symlinks or dotfiles, and without getting stuck on an old snapshot. The guiding rule of this fork is simple: **stay genuinely up to date with `upstream/main`** by keeping personal features cleanly isolated and touching upstream files only at the thinnest possible seams.

> **Platform note:** Personal extensions in this fork are built and tested on **Linux (Arch Linux)** for web, Electron desktop, remote/relay usage, and **Android (`apps/mobile`)**. Windows-specific paths (such as `.cmd` shims or NTFS junctions) in personal modules are intentionally omitted.

## What's Added Since Forking

### 1. Curated Skill Management & Unified `unify` Maintainer (`~/.unify/`)

- **Deterministic upstream mirroring with filesystem categories:** Track upstream skill repositories via blobless git clones under `skills/raw/[<category>/]<owner-repo>/`, pinned in `.sync-lock.json` and managed through an auto-scaffolded `~/.unify/scripts/sources.py` CLI helper (`list`, `add`, `remove`, `move`, `watch`, `sync`, `status`, `pin`).
- **Curated Skill Sets (`skills/collections/<set-name>/`):** Organize skills into named bundles with optional always-on `rules.md` and `SOURCES.md` provenance.
- **Unified `unify` Library Maintainer:** Instead of a one-shot embedded runner, launch a full ST Code project thread rooted at `~/.unify/` (`Open Maintainer` on `/skills`). Sessions in `~/.unify/` automatically receive locked Maintainer instructions, an ephemeral `unify-maintainer` skill, and auto-scaffolded `~/.unify/AGENTS.md` + `scripts/sources.py` to manage upstream repos, curated Skill Sets, Personal Agents, `global.md`, and autonomous git commits in `skills/`.
- **Global Prompt (`~/.unify/global.md`):** Dedicated **Global Prompt** tab (web, desktop, and mobile) for Layer 1 instructions injected into every normal ST Code run—kept cleanly separate from `~/.unify/AGENTS.md` so Maintainer rules never leak into regular project threads.

### 2. Ephemeral, Additive Overlays (Zero Worktree Pollution)

- **Nothing written into your repos or global CLI configs:** Per-session skills and instructions are staged ephemerally in `os.tmpdir()` and cleaned up automatically when the session closes.
- **4 deterministic instruction layers:** User global (`~/.unify/global.md`) → workspace root (`AGENTS.md` on worktree runs) → attached Skill Set `rules.md` → selected Agent role instructions.
- **Concurrent agents in the same worktree:** Multiple threads/agents can share one worktree without clobbering each other's overlays.
- **Effective Overlay Inspector:** Every thread records a read-only snapshot of the exact Agent, Skill Sets, skill paths, instruction layers, and rendered instructions delivered to the model.

### 3. Personal Agents (`~/.unify/agents/<id>.md`)

- **Zero built-in agents or skills:** Everything starts empty—you define your own reusable presets (e.g., `build-agent`, `code-review`, `security-audit`) as human-editable, git-friendly Markdown files with YAML frontmatter.
- **One-click defaults, per-thread freedom:** An Agent bundles default `skill_sets`, Layer 4 Markdown role instructions, and optional `runtime_mode`, `workspace_mode` (`local` / `worktree`), `provider`, and `model`.
- **Upgraded `Agent & Skills` thread control:** Picking an Agent applies its defaults to the thread while still letting you add/remove individual Skill Sets or override permissions/model for that thread alone without mutating the saved Agent file. Uncustomized threads automatically track future edits to the Agent file.
- **Graceful validation:** Malformed YAML frontmatter or broken files surface clear warnings without crashing or hiding valid Agents.

### 4. Mobile Support (`apps/mobile`, Android-first)

- **Native Agents & Skills management:** Manage Personal Agents, curated Skill Sets, categorized upstream Sources, and your `~/.unify/global.md` **Global Prompt** directly from **Settings → Agents → Agents & Skills** over LAN, Tailscale, or T3 Connect relay (including DPoP auth).
- **Thread-level Agent & Skills sheet + Effective Overlay Inspector:** Pick an Agent, override Skill Sets on both new drafts (flushed before the first turn starts) and existing server threads, and inspect recorded Effective Overlays right from the thread header.

## Added Directories & Isolation Intent

To keep rebasing against upstream `main` low-friction, 95%+ of personal code lives inside dedicated `personal/` roots—avoiding high-churn shared files like `packages/contracts`, the 11 i18n JSON catalogs, `pnpm-lock.yaml`, `package.json`, SQLite migrations, and CORS config:

| Path                            | Purpose                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/server/src/personal/`     | Personal backend modules: `skills/` (git mirror sync, filesystem categories, curated library, `unify` workspace scaffolding & `sources.py`, global prompt, ephemeral overlay staging, sidecar state store, `/api/skills/*`), `agents/` (Markdown/YAML store & `/api/agents/*`), `routes.ts`, and `providerHooks.ts`.                          |
| `apps/web/src/personal/`        | Personal web/desktop views: `skills/` (`/skills` Agents & Skills page, Sources, Skill Sets, Global Prompt editor, `useOpenMaintainer` launcher, upgraded `Agent & Skills` thread header popover + overlay inspector), `agents/` (Agents CRUD panel & provider/model mapping), `PersonalNavItems.tsx`, and `PersonalThreadHeaderControls.tsx`. |
| `apps/mobile/src/personal/`     | Personal React Native mobile UI: `PersonalAgentsSkillsScreen.tsx` (**Settings → Agents → Agents & Skills** with Agents, Skill Sets, Sources, and Global Prompt tabs), `ThreadPersonalAgentsSheet.tsx` (thread-header Agent & Skills sheet + overlay inspector), `PersonalSourcesPanel.tsx`, draft flush store, and DPoP-aware API client.     |
| `.agents/skills/sync-upstream/` | Project-local agent skill to fast-forward `main` from `upstream/main`, rebase `master`, resolve personal-seam/branding conflicts, sync deps, and run targeted verification.                                                                                                                                                                   |
| `scripts/personal/`             | Maintenance utilities for the fork (including `apply-brand-icons.sh` to regenerate all desktop/web/mobile icons after upstream asset updates).                                                                                                                                                                                                |
| `assets/personal/`              | Source ST Code icon and branding assets.                                                                                                                                                                                                                                                                                                      |
| `docs/personal/`                | Fork-specific guides (including the full Arch Linux & Android installation guide).                                                                                                                                                                                                                                                            |
| `PERSONAL_AGENTS.md`            | Fork-specific engineering and isolation rules for coding/review agents working on this repo.                                                                                                                                                                                                                                                  |

At runtime, user data for personal features lives outside the repo in `~/.unify/` (`global.md`, `agents/`, `skills/`, plus auto-scaffolded `AGENTS.md` and `scripts/sources.py`; configurable via `UNIFY_HOME`, `UNIFY_SKILLS_DIR`, `UNIFY_AGENTS_DIR`, or `~/.unify/config.json`), with per-thread selections and overlay snapshots stored in the server's sidecar state directory (`<stateDir>/personal-skills/`).

## Quick Install (Arch Linux)

Build and run the Linux desktop AppImage:

```bash
sudo pacman -S --needed base-devel libsecret pkgconf imagemagick gtk3 nss alsa-lib mesa fuse2 rustup
rustup default stable && rustup target add x86_64-unknown-linux-gnu
curl -fsSL https://vite.plus | bash   # installs vp (pinned Node + pnpm)

git clone https://github.com/essteec/t3code.git && cd t3code
git checkout master && vp i
T3CODE_LINUX_GLIBC_CEILING=2.99 vp run dist:desktop:linux   # outputs release/*.AppImage
```

- **Full installation guide:** See **[docs/personal/install.md](./docs/personal/install.md)** for replacing an existing T3 Code AUR install safely, setting up the `.desktop` launcher, running headless server+web mode, **using the official T3 Code mobile app vs. building a standalone ST Code Android APK locally**, and configuring `~/.unify/`.

## Keeping Up to Date with Upstream

- `main` mirrors `upstream/main` (`pingdotgg/t3code`) cleanly.
- `master` stacks the ST Code branding layer and merged personal features linearly on top of `main`.

To regenerate all app/web/mobile icons from `assets/personal/st-icon.png` after an upstream rebase:

```bash
bash scripts/personal/apply-brand-icons.sh
```

## Development

```bash
vp i
vp run dev
```

See [docs/operations/00_development.md](./docs/operations/00_development.md) for local development setup.

## License & Trademarks

- Source code is licensed under the [MIT License](./LICENSE).
- Original T3 Tools, Inc. trademark policy is preserved in [TRADEMARK.md](./TRADEMARK.md). All T3 Code names, wordmarks, logos, and application icons have been replaced with ST Code branding in this fork.
