---
name: sync-upstream
description: >-
  Sync this personal fork with upstream/main: fast-forward local main, rebase
  master onto main, automatically resolve personal-seam and branding conflicts,
  reinstall updated dependencies, run targeted verification, and optionally push
  to origin when authorized. Use when asked to pull upstream changes, sync the
  fork, rebase master onto upstream/main, or run the upstream sync pipeline.
---

# Sync Upstream Fork

Keep `main` as a clean mirror of `upstream/main` and stack `master` linearly on top of `main` while honoring every fork boundary in [PERSONAL_AGENTS.md](../../../PERSONAL_AGENTS.md).

## Execution Mode

- **Sync & Push (pipeline mode):** When the user's prompt explicitly authorizes pushing to `origin` (for example, a dedicated upstream-sync session), execute step 6 automatically after every verification check passes.
- **Sync Only (default):** Otherwise stop before step 6 and print the ready-to-run push commands.

Never push if any conflict was escalated, any verification check failed, or `git status -sb` is dirty.

## 1. Pre-flight and Branch Safety

Run `git status -sb`, `git branch -vv`, and `git worktree list`.

- Ensure `master` is checked out in the main local checkout (`git checkout master`). If `master` is locked by another worktree, stop and report it rather than rebasing in a detached worktree. Keep `main` strictly as an untouched mirror of `upstream/main`.
- If tracked files are modified:
  - Inspect `git diff` first. Restore confirmed build-regenerated artifacts (such as `apps/desktop/src/preview/AnnotationStyles.generated.ts`) via `git checkout -- <path>`.
  - If genuine uncommitted work exists, commit it only if explicitly asked; otherwise stop and report it so nothing is lost.
  - Leave gitignored `.scratch/` untouched.
- Record recovery points before changing any ref:
  - `oldMain=$(git rev-parse main)`
  - `oldMaster=$(git rev-parse master)`
  - `oldBase=$(git merge-base main master)`

Completion criterion: `master` is checked out, `git status -sb` is clean, and recovery SHAs are recorded.

## 2. Fetch Remotes, Guard Divergence, and Fast-Forward `main`

Run network/ref writes outside the sandbox (`BypassSandbox: true`).

1. Fetch both remotes:
   - `git fetch upstream main`
   - `git fetch origin main master`
2. Verify branch invariants before mutating anything:
   - `git merge-base --is-ancestor main upstream/main` (local `main` has no stray commits).
   - `git merge-base --is-ancestor origin/main upstream/main` (`origin/main` can fast-forward cleanly).
   - `git merge-base --is-ancestor origin/master master` (local `master` contains everything already on `origin/master`; if false, stop immediately so commits pushed from another machine or session are never overwritten).
3. Fast-forward local `main` without checking it out:
   `git branch -f main upstream/main`
4. **No-op fast path:** If `main` equals `oldBase`, `origin/main` equals `main`, and `origin/master` equals `master`, stop immediately and report that the fork is already up to date.
5. Record the upstream delta and touched surfaces:
   - `git rev-list --count <oldBase>..main`
   - `git diff --name-only <oldBase>..main -- pnpm-lock.yaml package.json 'apps/*/package.json' 'packages/*/package.json'`
   - `git diff --name-only <oldBase>..master` (active fork seams and personal files)

Completion criterion: `main` equals `upstream/main`, divergence guards passed, and manifest/seam diffs are known.

## 3. Rebase `master` onto `main` and Resolve Conflicts

If `main` equals `oldBase` (no upstream commits to rebase, only unpushed local/origin sync needed), skip directly to step 5.

Otherwise run `git rebase main` (outside the sandbox because `.git/rebase-merge` writes and partial-clone blob fetches require it).

When a conflict stops the rebase:

1. Inspect the full conflict context (`git diff <file>` and surrounding lines in `HEAD` vs the rebased commit).
2. Resolve according to seam type:
   - **Thin upstream integration seams** (provider adapters, `ProviderSessionManager.ts`, `server.ts`, web/mobile route and header seams): keep every upstream addition, internal rename, and removed deprecated prop, and re-apply only the minimal personal hook alongside upstream's new code.
   - **Branding assets and metadata** (`assets/prod/*`, `assets/nightly/*`, `apps/mobile/assets/*`, `T3Wordmark.tsx`, `brandAssets.ts`): preserve upstream structural updates while keeping ST Code branding (`#AB8B5A` accent, `#240702` dark bg, `ST Code` name). If upstream modifies icon binaries, accept upstream during conflict resolution, run `bash scripts/personal/apply-brand-icons.sh`, and stage the regenerated icons into the branding commit.
   - **Upstream refactors breaking personal imports:** adapt code inside `apps/{server,web,mobile}/src/personal/` to upstream's new APIs rather than patching upstream modules. Preserve hard fork boundaries (no personal DTOs in `packages/contracts`, no edits to shared i18n JSON catalogs, no `httpCors.ts` or SQLite migration edits).
   - **Ambiguous architectural redesigns:** stop, leave the conflict/rollback state clear (with `<oldMain>` and `<oldMaster>`), report options concisely, and **do not push**.
3. Stage resolved files and continue non-interactively:
   `git add <resolved-files> && GIT_EDITOR=true git rebase --continue`
   (`GIT_EDITOR=true` prevents failures when `GIT_EDITOR=false` is exported.)

Completion criterion: `git rebase` finishes with `Successfully rebased and updated refs/heads/master` and `git log --oneline main..master` lists only the personal fork commits.

## 4. Sync Updated Dependencies

If step 2 detected changes in `pnpm-lock.yaml` or any `package.json`:

1. Confirm `.t3/setup-running` does not exist.
2. Run global `vp i` outside the sandbox (`BypassSandbox: true`). Running `./node_modules/.bin/vp i` inside the sandbox cannot reach `~/.local/share/pnpm/store/v11` and causes pnpm to recreate `node_modules` from scratch.

Completion criterion: `vp i` exits 0 with lockfile in sync.

## 5. Verify the Rebased Branch

Run targeted checks inside the sandbox (avoid repo-wide `vp run -r test` and avoid `vp run check:changed` when branding asset diffs trigger `Runs everything`):

1. Format, lint, types, and Effect rules on every conflict-resolved file plus personal modules and build overrides:
   `./node_modules/.bin/effect-tsgo vp check <conflict-resolved-files> scripts/linux-glibc.ts apps/server/src/personal apps/web/src/personal apps/mobile/src/personal`
2. Personal and build-script unit tests:
   `./node_modules/.bin/vp test run apps/server/src/personal/ apps/web/src/personal/ apps/mobile/src/personal/ scripts/linux-glibc.test.ts`
3. React Compiler coverage on personal web/mobile files and any conflicted React components:
   - `./node_modules/.bin/vp test run apps/web/src/reactCompilerCoverage.test.ts -t "personal|<ConflictedWebComponent>"`
   - `./node_modules/.bin/vp test run apps/mobile/src/reactCompilerCoverage.test.ts -t "personal|<ConflictedMobileComponent>"`
4. Typecheck touched packages:
   - `./node_modules/.bin/effect-tsgo tsrs -p apps/server/tsconfig.json --noEmit`
   - `./node_modules/.bin/effect-tsgo tsrs -p apps/web/tsconfig.json --noEmit`
   - `./node_modules/.bin/effect-tsgo tsrs -p apps/mobile/tsconfig.json --noEmit`
   - Any additional package with conflict resolutions (e.g., `packages/provider-opencode/tsconfig.json`).
5. Repo hygiene:
   `node scripts/knip-check.ts && node scripts/i18n-check.ts`

If a check fails because upstream changed an API consumed by personal code, fix the personal integration cleanly (amended onto the relevant commit or as a small follow-up commit on `master`) and re-run every affected check until all five pass.

Completion criterion: all five verification checks pass with zero errors and `git status -sb` is clean.

## 6. Push to `origin` and Report

- **In Sync & Push (pipeline mode):**
  1. Push `main` as a strict fast-forward (never force-push `main`):
     `git push origin main`
  2. Push rebased `master` with lease protection:
     `git push --force-with-lease origin master`
  3. Confirm with `git branch -vv` that `main == origin/main == upstream/main` and `master == origin/master`.
- **In Sync Only (default mode):**
  Do not push; include the two push commands above for the user to run.

Finish with a concise summary containing:

- Upstream range (`<oldBase>..main` commit count) and personal commit count (`main..master`).
- Every conflict resolved (with clickable `file://` links) and any branding/dependency/API fixups applied.
- Verification results for all five checks.
- Push status (or ready-to-run push commands in Sync Only mode) and recovery SHAs (`<oldMain>`, `<oldMaster>`) if anything was rewritten.
