> **Unofficial Personal Fork:** **ST Code** is an unofficial personal fork based on the MIT-licensed [T3 Code](https://github.com/pingdotgg/t3code) source code. It is **not** affiliated with, endorsed by, or maintained by T3 Tools, Inc.

<p align="center">
  <img src="./assets/personal/st-icon.png" width="96" height="96" alt="ST Code icon" />
</p>

<h1 align="center">ST Code</h1>

<p align="center">Personal coding-agent control plane (unofficial fork based on the T3 Code source code).</p>

## About This Fork

ST Code runs local coding agents (Claude Code, Codex, OpenCode, Antigravity, Pi, and ACP agents) through a unified web, desktop, and mobile interface, with modular personal extensions isolated under `apps/server/src/personal/` and `apps/web/src/personal/`.

> **Platform Support:** Personal extensions in this fork are developed and tested on **Linux (Arch Linux)**. Windows-specific code paths (such as `.cmd` shims or NTFS junctions) in personal modules are not supported.

## Branching & Syncing Upstream

- `main` mirrors `upstream/main` (`pingdotgg/t3code`) cleanly.
- `master` holds the personal branding layer and README.
- Feature branches (such as `feat/personal-skills`) diverge from `master` with minimal seams into upstream files.

To regenerate all app/web/mobile icons from `assets/personal/st-icon.png` (or a new source image) after an upstream rebase:

```bash
bash scripts/personal/apply-brand-icons.sh
```

## Development

```bash
pnpm install
vp run dev
```

See [docs/operations/00_development.md](./docs/operations/00_development.md) for local development setup.

## License & Trademarks

- Source code is licensed under the [MIT License](./LICENSE).
- Original T3 Tools, Inc. trademark policy is preserved in [TRADEMARK.md](./TRADEMARK.md). All T3 Code names, wordmarks, logos, and application icons have been replaced with ST Code branding in this fork.
