# Personal Fork Guidelines (ST Code)

This repository is an **unofficial personal fork** (`essteec/t3code`, branded **ST Code**) based on `pingdotgg/t3code`. It is regularly rebased/merged against `upstream/main`.

Whenever a rule in upstream [AGENTS.md](AGENTS.md) or `docs/internals/*` conflicts with the personal-fork constraints below, **this file takes precedence** for code under `apps/server/src/personal/`, `apps/web/src/personal/`, `apps/mobile/src/personal/`, and personal integration seams.

> **Local Session Context:** If `.scratch/CONTEXT.md` exists in the local workspace (gitignored), read it too for active personal feature goals, settled design decisions, and workflow context before planning or reviewing changes.

## 1. Rebase Hygiene & Minimal Upstream Diff (Top Priority)

- Isolate 95%+ of personal feature code inside dedicated directories:
  - Backend: `apps/server/src/personal/` (mounted via `apps/server/src/personal/routes.ts` and `apps/server/src/personal/providerHooks.ts`)
  - Web/Desktop frontend: `apps/web/src/personal/` (mounted via `PersonalNavItems.tsx` and `PersonalThreadHeaderControls.tsx`)
  - Mobile frontend: `apps/mobile/src/personal/` (mounted via minimal seams in `Stack.tsx`, `SettingsRouteScreen.tsx`, `SettingsRow.tsx`, `settings-page-targets.ts`, `ThreadHeader.tsx`, `DraftThreadHeader.tsx`, `ThreadRouteScreen.tsx`, and `NewTaskDraftScreen.tsx`)
  - Scripts/assets/docs: `scripts/personal/`, `assets/personal/`, `docs/personal/`
- Keep upstream file edits as thin as possible. Do **not** refactor, reformat, or restructure unrelated upstream code.
- **Avoid editing high-churn shared upstream files** unless explicitly requested:
  - Do not add personal wire DTOs to `packages/contracts` (keep personal DTOs inside `apps/server/src/personal/`, `apps/web/src/personal/`, and `apps/mobile/src/personal/`).
  - Do not edit the `apps/{web,mobile}/src/i18n/translations/*.json` catalogs for personal UI copy; keep English copy in `apps/{web,mobile}/src/personal/` with `/* oxlint-disable t3code/no-untranslated-copy -- personal fork extension UI does not edit shared translation catalogs */`.
  - Do not edit `pnpm-lock.yaml`, root/app `package.json`, `apps/server/src/httpCors.ts`, or SQLite migrations for personal features. Use `GET`/`POST` routes for personal HTTP APIs so existing CORS rules work untouched on Electron and remote web.

## 2. Platform & Deployment Scope

- **Target OS:** Linux (primarily Arch Linux). Do not add Windows-only workarounds (`.cmd` shims, NTFS junctions, etc.) in personal modules.
- **Single-user personal server:** Enterprise/org lockdown features such as `ManagedPolicy` ceilings or multi-tenant `permissionAtom` UI gating are not required in personal extensions (keep standard route auth scopes like `AuthOrchestrationReadScope` / `AuthOrchestrationOperateScope`).
- **Active surfaces & providers:** Web, Electron desktop, React Native mobile (`apps/mobile`, Android-first), and remote/relay connections (including DPoP auth) matter. `apps/mobile-nitro`, command palette entries, and non-target providers (`kiro`, `fx`, `muse`, `cursor`, `acp-registry`) are opt-in only when explicitly requested.

## 3. Architecture Conventions for `personal/`

- Standalone async Node/TypeScript modules in `apps/server/src/personal/` are preferred over Effect `Context.Service` + `Layer` boilerplate when capabilities do not need MCP tool or cron exposure.
- Keep `packages/provider-core` generic (pass generic overlay fields such as `skillRoots`, `renderedInstructions`, `instructionsFilePath`, and `workspaceDir` rather than leaking vendor-specific directory layouts into shared provider packages).
- Keep vendor-specific mounting inside each vendor's own adapter (never leak Antigravity/Codex/Claude quirks into shared `packages/provider-acp`).
- Use `components/ui` primitives in `apps/web/src/personal/` (no raw `<input type="checkbox">` or restyled primitives) and keep React Compiler coverage green (`vp test run apps/web/src/reactCompilerCoverage.test.ts`).

## 4. Security & Reliability Floor

Even on a single-user personal fork, untrusted upstream skill repos and prompt injection are real threats:

- Never pass unvalidated refs/SHAs/URLs/prompts as git or CLI flags; always validate inputs and use `--end-of-options` / `--`.
- Disable repo-local git hooks/config (`-c core.hooksPath=/dev/null -c core.fsmonitor=false -c protocol.ext.allow=never`, plus `--no-ext-diff` on `git diff` and `--no-verify` on `git commit`) in personal git helpers.
- Enforce `realpath` containment inside `skillsDir` when reading curated files, never overwrite corrupt JSON config files on write, and never leak provider sessions/scopes on overlay errors.
