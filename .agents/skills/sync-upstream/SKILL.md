---
name: sync-upstream
description: >-
  Sync this personal fork with upstream/main: fast-forward local main, rebase
  master onto main, automatically resolve personal-seam and branding conflicts,
  reinstall updated dependencies, and run targeted verification. Use when asked
  to pull upstream changes, sync the fork, or rebase master onto upstream/main.
---

# Sync Upstream Fork

Rebase `master` linearly onto the latest `upstream/main` while keeping local `main` fast-forwarded as a clean mirror of `upstream/main` and preserving all personal fork boundaries in [PERSONAL_AGENTS.md](../../../PERSONAL_AGENTS.md).

## 1. Pre-flight and Branch State

Run `git status -sb` and `git branch -vv`.

- Confirm `master` is checked out (`git checkout master`). Keep `main` strictly as an untouched mirror of `upstream/main`; commit personal work only on `master` or a feature branch off `master`.
- If tracked changes exist in the working tree:
  - Commit genuine local work on `master` first if the user requested it; otherwise confirm before committing or discarding.
  - Inspect generated build noise (e.g., `apps/desktop/src/preview/AnnotationStyles.generated.ts`) via `git diff` and restore it (`git checkout -- <path>`) only after confirming it is pure build output.
  - Leave `.scratch/` untracked/gitignored.

Completion criterion: `master` is checked out and `git status -sb` reports a clean working tree.

## 2. Fetch Upstream and Fast-Forward `main`

Always advance local `main` **before** rebasing `master` so `master` cleanly diverges from `main` by only the personal fork commits.

1. Record the current base: `git rev-parse main`.
2. Fetch upstream: `git fetch upstream main` (`.git` writes and network fetches require running outside the sandbox).
3. Verify fast-forward safety: `git merge-base --is-ancestor main upstream/main`. If this fails, stop and report that local `main` has diverged from `upstream/main`.
4. Fast-forward local `main` without checking it out: `git branch -f main upstream/main`.
5. Record the upstream delta and dependency changes:
   - `git rev-list --count <oldMain>..main`
   - `git diff --name-only <oldMain>..main -- pnpm-lock.yaml package.json 'apps/*/package.json' 'packages/*/package.json'`

Completion criterion: `main` equals `upstream/main`, and you know whether lockfile/manifests changed.

## 3. Rebase `master` onto `main` and Resolve Conflicts

Run `git rebase main` (outside the sandbox because `.git/rebase-merge` writes and partial-clone blob fetches require it).

When a conflict stops the rebase:

1. Inspect the full conflict context (`git diff <file>` and surrounding lines in `HEAD` vs the rebased commit).
2. Resolve according to seam type:
   - **Thin upstream integration seams** (`apps/server/src/orchestration-v2/Adapters/*`, `ProviderSessionManager.ts`, `apps/server/src/server.ts`, `packages/provider-*/src/server/adapter.ts`, `apps/web/src/components/chat/ChatHeader.tsx`, `apps/mobile/src/Stack.tsx`, `SettingsRouteScreen.tsx`, `ThreadHeader.tsx`, `DraftThreadHeader.tsx`, `ThreadRouteScreen.tsx`, `NewTaskDraftScreen.tsx`): preserve every upstream addition, rename (e.g., internal map/helper renames), and deletion (e.g., removed deprecated props), and re-apply only the personal hook alongside upstream's new code.
   - **Branding assets and metadata** (`assets/prod/*`, `assets/nightly/*`, `apps/mobile/assets/*`, `T3Wordmark.tsx`, `brandAssets.ts`): keep upstream structural updates while preserving ST Code branding (`#AB8B5A` accent, `#240702` dark bg, `ST Code` name). If upstream modifies icon binaries, accept upstream during conflict resolution and re-run `bash scripts/personal/apply-brand-icons.sh` to regenerate ST Code icons cleanly.
   - **Upstream refactors breaking personal imports**: adapt code inside `apps/{server,web,mobile}/src/personal/` to match upstream's new signatures rather than modifying upstream code.
   - **Ambiguous architectural redesigns**: stop and report the exact conflict and options to the user rather than guessing.
3. Stage resolved files and continue non-interactively:
   `git add <resolved-files> && GIT_EDITOR=true git rebase --continue`
   (`GIT_EDITOR=true` avoids failures when `GIT_EDITOR=false` is exported.)

Completion criterion: `git rebase` finishes with `Successfully rebased and updated refs/heads/master` and `git log --oneline main..master` shows only the personal fork commits.

## 4. Sync Updated Dependencies

If step 2 detected changes in `pnpm-lock.yaml` or any `package.json`:

1. Confirm `.t3/setup-running` does not exist.
2. Run `vp i` outside the sandbox (`BypassSandbox: true`). Running `./node_modules/.bin/vp i` inside the sandbox cannot reach `~/.local/share/pnpm/store/v11` and causes pnpm to recreate `node_modules` from scratch; always use global `vp i` outside the sandbox.

Completion criterion: `vp i` exits 0 with lockfile in sync.

## 5. Verify the Rebased Branch

Run targeted checks inside the sandbox (avoid repo-wide `vp run -r test` and avoid `vp run check:changed` when branding asset diffs trigger `Runs everything`):

1. Lint, format, types, and Effect rules on all personal modules plus every conflict-resolved file:
   `./node_modules/.bin/effect-tsgo vp check <conflict-resolved-files> scripts/linux-glibc.ts apps/server/src/personal apps/web/src/personal apps/mobile/src/personal`
2. Personal and build-script unit tests:
   `./node_modules/.bin/vp test run apps/server/src/personal/ apps/web/src/personal/ apps/mobile/src/personal/ scripts/linux-glibc.test.ts`
3. React Compiler coverage on personal web/mobile files and any conflicted React components:
   - `./node_modules/.bin/vp test run apps/web/src/reactCompilerCoverage.test.ts -t "personal"`
   - `./node_modules/.bin/vp test run apps/mobile/src/reactCompilerCoverage.test.ts -t "personal|<ConflictedComponent>"`
4. Typecheck touched packages:
   - `./node_modules/.bin/effect-tsgo tsrs -p apps/server/tsconfig.json --noEmit`
   - `./node_modules/.bin/effect-tsgo tsrs -p apps/web/tsconfig.json --noEmit`
   - `./node_modules/.bin/effect-tsgo tsrs -p apps/mobile/tsconfig.json --noEmit`
   - Any additional package with conflict resolutions (e.g., `packages/provider-opencode/tsconfig.json`).
5. Repo hygiene:
   `node scripts/knip-check.ts && node scripts/i18n-check.ts`

If a check fails because upstream changed an API consumed by personal code, fix the personal integration cleanly (either amended onto the relevant commit or as a small follow-up commit on `master`) and re-run verification until every check passes.

Completion criterion: all five verification checks pass with zero errors and `git status -sb` is clean.

## 6. Report and Push Gate

Wait for explicit user confirmation before pushing to `origin`. Summarize:

- Upstream range (`<oldMain>..main` commit count) and personal commit count (`main..master`).
- Each conflict resolved (with clickable `file://` links) and any branding/dependency sync performed.
- Verification results.
- Ready-to-run push commands for approval:
  - `git push origin main`
  - `git push --force-with-lease origin master`
