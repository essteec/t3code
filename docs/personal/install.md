# Installing ST Code (Arch Linux & Android)

This guide covers everything currently supported by **ST Code**: running the desktop app or server+web UI on **Arch Linux**, replacing an existing upstream T3 Code install safely, and connecting from **Android** (either with the official T3 Code app or a self-built ST Code APK).

> **Scope note:** Personal extensions in ST Code are developed and tested on **Arch Linux (`x86_64`)**. Windows and macOS installers are not covered here yet.

---

## 1. Prerequisites on Arch Linux

### System packages (Desktop AppImage + native helpers)

```bash
sudo pacman -S --needed base-devel libsecret pkgconf imagemagick gtk3 nss alsa-lib mesa fuse2
```

- `fuse2` is required to run AppImages directly on Arch Linux (alternatively, launch with `--appimage-extract-and-run`).

### Rust (for `native/resource-monitor` in desktop builds)

```bash
sudo pacman -S --needed rustup
rustup default stable
rustup target add x86_64-unknown-linux-gnu
```

### Vite+ (`vp`, provides pinned Node.js + pnpm)

```bash
curl -fsSL https://vite.plus | bash
```

Restart your shell (or `source` your shell rc) so `vp` is on `PATH`.

### Coding agent CLIs

Install and authenticate at least one coding agent CLI on the host machine before starting threads (e.g. `claude auth login`, `codex login`, `opencode auth login`, `agy`, or `pi`).

### Clone & install dependencies

```bash
git clone https://github.com/essteec/t3code.git
cd t3code
git checkout master
vp i
```

---

## 2. Option A — Desktop App (Recommended on Arch Linux)

Building a local unsigned Linux AppImage bundles Electron, the ST Code server, the web UI (including **Agents & Skills**), and the `t3` CLI together.

### Build the AppImage

```bash
T3CODE_LINUX_GLIBC_CEILING=2.99 vp run dist:desktop:linux
```

`T3CODE_LINUX_GLIBC_CEILING=2.99` relaxes upstream's Ubuntu 24.04 (`glibc 2.39`) CI check because Arch Linux compiles `node-pty` against its newer system `glibc` (e.g. `2.42+`).

The built AppImage is written to `release/` (e.g. `release/ST-Code-*.AppImage`).

### Replacing an existing upstream T3 Code install safely

Upstream T3 Code (`yay -S t3code-bin` / `t3code-nightly-bin`) and ST Code both read `~/.t3/userdata` by default. Never run both against `~/.t3/userdata` at the same time.

1. **Stop upstream T3 Code first** (quit the desktop app, and stop any background service if enabled):
   ```bash
   systemctl --user stop t3code 2>/dev/null || true
   ```
2. **Back up your existing database** before switching:
   ```bash
   cp -a ~/.t3/userdata ~/.t3/userdata.bak
   ```
3. **Choose one of two setups:**
   - **Replace upstream T3 Code (keep your existing threads/projects):** Uninstall the AUR package once you confirm ST Code launches cleanly (`yay -Rns t3code-bin`), and let ST Code use `~/.t3/userdata`.
   - **Run side-by-side with isolated state:** Launch ST Code with a dedicated data directory:
     ```bash
     T3CODE_HOME="$HOME/.st-code" ~/.local/bin/st-code
     ```

### Install the AppImage + launcher entry

```bash
mkdir -p ~/.local/opt/st-code ~/.local/bin ~/.local/share/icons/hicolor/512x512/apps ~/.local/share/applications

cp release/*.AppImage ~/.local/opt/st-code/ST-Code.AppImage
chmod +x ~/.local/opt/st-code/ST-Code.AppImage
ln -sf ~/.local/opt/st-code/ST-Code.AppImage ~/.local/bin/st-code
cp assets/personal/st-icon.png ~/.local/share/icons/hicolor/512x512/apps/st-code.png

cat > ~/.local/share/applications/st-code.desktop <<EOF
[Desktop Entry]
Name=ST Code
Comment=Personal coding-agent control plane
Exec=st-code %U
Icon=st-code
Terminal=false
Type=Application
Categories=Development;IDE;
StartupWMClass=ST Code
EOF

update-desktop-database ~/.local/share/applications
```

If AppImage FUSE mounting fails on your system, change `Exec=` to `$HOME/.local/bin/st-code --appimage-extract-and-run %U`.

### Updating your desktop install after an upstream rebase

```bash
cd /path/to/t3code
git pull --rebase
vp i
T3CODE_LINUX_GLIBC_CEILING=2.99 vp run dist:desktop:linux
cp release/*.AppImage ~/.local/opt/st-code/ST-Code.AppImage
chmod +x ~/.local/opt/st-code/ST-Code.AppImage
```

---

## 3. Option B — Server + Web UI Only (No Electron)

If you prefer running ST Code in your browser or on a headless Linux box (accessed locally or over Tailscale):

```bash
vp run --filter t3 build
node apps/server/dist/bin.mjs
```

- Pass `serve` (`node apps/server/dist/bin.mjs serve`) to run without auto-opening a browser.
- Pass `--base-dir ~/.st-code` to keep state separate from `~/.t3/userdata`.
- For development with hot reload, use `vp run dev` (which automatically isolates state in `~/.t3/dev` and never touches `~/.t3/userdata`).

---

## 4. Mobile (Android): Official T3 Code App vs. Self-Built ST Code APK

### Can I still use the official T3 Code mobile app?

**Yes.** ST Code intentionally avoids modifying `packages/contracts` and the WebSocket wire protocol, so the official **T3 Code** app from Google Play / App Store connects directly to your ST Code server (over LAN, Tailscale, or T3 Connect):

- **What works in the official app:** viewing/creating threads, chatting, approving tool calls, inspecting diffs, terminals, and running turns on threads that already have a Personal Agent or Skill Sets attached (the ST Code server still builds and injects the ephemeral overlay automatically).
- **What is ONLY in the self-built ST Code APK:** the native **Agents & Skills** management UI (**Settings → Agents → Agents & Skills** for Personal Agents, curated Skill Sets, categorized Sources, and `~/.unify/global.md` Global Prompt) and the thread-header **Agent & Skills** sheet (pick Agents and override Skill Sets on new drafts & existing threads, plus inspect **Effective Overlays**).

**Practical recommendation:**

- **Full native ST Code experience on Android (recommended):** Build the standalone ST Code APK below. It includes the complete native **Agents & Skills** UI, ST Code branding, and the independent package ID `dev.essteec.stcode` (so it installs cleanly alongside the official T3 Code app).
- **Zero-build fallback:** Keep using the official T3 Code mobile app for basic chat, and open your ST Code server URL in your phone's browser (over Tailscale / LAN) whenever you need the **Agents & Skills** UI.

---

### Building a Standalone ST Code Android APK on Arch Linux

No Expo/EAS cloud account is required—you can compile a standalone Release APK locally with Gradle.

#### 1. Android build prerequisites on Arch Linux

Install JDK 17 and `adb`:

```bash
sudo pacman -S --needed jdk17-openjdk android-tools
```

Install the Android SDK (either via **Android Studio** from AUR `yay -S android-studio`, or the CLI `android-sdk` packages) and make sure these SDK components are installed:

- **Android SDK Platform** (API 35 / matching Expo SDK 58)
- **Android SDK Build-Tools**
- **NDK (Side by side)** and **CMake** (required for React Native native modules like `react-native-reanimated`, `react-native-nitro-modules`, and `t3-highlights`)

Export environment variables in your shell before building:

```bash
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk
export ANDROID_HOME="$HOME/Android/Sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
```

#### 2. Generate the native Android project (`prebuild`)

Run from `apps/mobile`:

```bash
cd apps/mobile
APP_VARIANT=production \
T3CODE_MOBILE_UPDATES_ENABLED=0 \
EXPO_NO_GIT_STATUS=1 \
npx expo prebuild --clean --platform android
```

- `APP_VARIANT=production` builds **ST Code** (`dev.essteec.stcode`) with production icons and assets (`apps/mobile/android/` is gitignored).
- `T3CODE_MOBILE_UPDATES_ENABLED=0` disables Expo OTA update checks so your self-built APK never tries to pull upstream EAS updates.

#### 3. Compile the Release APK

```bash
cd android
ORG_GRADLE_PROJECT_reactNativeArchitectures=arm64-v8a \
NODE_OPTIONS="--max-old-space-size=4096" \
./gradlew :app:assembleRelease -x lintVitalAnalyzeRelease -x lintVitalRelease
```

- Targeting `arm64-v8a` matches virtually all modern Android phones and cuts C++/CMake compile time significantly (add `,armeabi-v7a` only if you need 32-bit ARM support).
- Output APK:
  ```text
  apps/mobile/android/app/build/outputs/apk/release/app-release.apk
  ```

#### 4. Install on your phone

Over USB debugging:

```bash
adb install -r app/build/outputs/apk/release/app-release.apk
```

Or transfer `app-release.apk` to your phone and install it manually (enable "Install unknown apps" for your file manager/browser).

> **Signing note:** By default, Expo's generated Gradle config signs local `release` builds with `~/.android/debug.keystore`. That works fine for personal sideloading and in-place upgrades (`adb install -r`) as long as you keep the same `~/.android/debug.keystore` across rebuilds. If you ever wipe that keystore (or switch machines), uninstall the old APK on your phone before installing the new one.

#### 5. Pair the mobile app with your ST Code server

1. On your Arch Linux host, open **Settings → Sharing & access** in ST Code Desktop (or run `node apps/server/dist/bin.mjs up` / `t3 up` if using the CLI server) to enable LAN or Tailscale access and display a pairing QR code.
2. In ST Code Mobile (or the official T3 Code app), scan the QR code or paste the pairing URL.

---

## 5. Personal Skills & Agents Storage (`~/.unify/`)

No manual setup is needed—ST Code starts with an empty library (zero built-in agents or skills) and creates files on demand when you save from **Agents & Skills** (`/skills` on web/desktop, or **Settings → Agents → Agents & Skills** on ST Code Mobile):

- **Curated Skills library:** `~/.unify/skills/` (git-backed; `raw/[<category>/]<owner-repo>/` mirrors, `collections/<set-name>/`, `sources.json`, `.sync-lock.json`)
- **Personal Agents:** `~/.unify/agents/<id>.md` (plain Markdown + YAML frontmatter)
- **Global Layer 1 instructions (optional):** `~/.unify/global.md` (editable from the **Global Prompt** tab on web, desktop, and mobile)
- **Unified `unify` Maintainer workspace files (auto-scaffolded):** `~/.unify/AGENTS.md` and `~/.unify/scripts/sources.py` (created automatically when you click **Open Maintainer** or start a thread inside `~/.unify/`)

You can relocate these via environment variables (`UNIFY_HOME`, `UNIFY_SKILLS_DIR`, `UNIFY_AGENTS_DIR`) or `~/.unify/config.json`:

```json
{
  "skillsDir": "~/dotfiles/unify/skills",
  "agentsDir": "~/dotfiles/unify/agents"
}
```
