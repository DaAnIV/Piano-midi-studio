# Concert MIDI Studio

A 100% client-side **Web MIDI & Web Bluetooth MIDI** piano studio hosted on GitHub Pages with continuous half-damper physics, true sostenuto, multi-sampled Concert Grand audio, live piano roll, MIDI recorder, and interactive OpenSheetMusicDisplay training.

Live app: **https://daaniv.github.io/Piano-midi-studio/**

## Features

- **Hardware & Bluetooth MIDI**: Connect USB MIDI keyboards, dedicated external pedal boxes, or BLE MIDI pianos with automatic port routing and per-device saved profiles.
- **Dynamic 1–3 Pedal Engine**: Half-damper sustain (CC 64), true sostenuto (CC 66), and una corda soft (CC 67) with guided pedal detection, polarity invert, continuous/switch auto-promotion, and adjustable decay curve.
- **Concert Grand Web Audio Engine**: Progressive Salamander Grand sample loading with zero-latency synthesized physical-model fallback, stereo soundboard imaging, hall reverb, and vintage electric piano preset.
- **Multi-Touch 88-Key Piano Roll**: Touch-friendly zoom, octave jump controls, real-time upward-scrolling waterfall roll, polyphonic pointer chords, glissando drag, and QWERTY shortcuts (`Z–M` / `Q–P`, `Space` / `Shift` / `Alt` pedals).
- **Quick MIDI Recorder**: Wait-for-note armed recording, bounded playback lookahead for Web Audio and timestamped Web MIDI with seekable scrubbing, IndexedDB persistence, and Standard MIDI (`.mid`) export.
- **Interactive Score Training (`#train`)**:
  - Client-side engraving powered by OpenSheetMusicDisplay v3 (Page & Strip views, full-screen music stand, transposition, A–B section looping, inline Quick-Fix note editing).
  - **Wait Mode** (Flow-Through & Strict Wait) and **Tempo Mode** with an audible woodblock metronome and count-in.
  - Supports **`.mxl`**, **`.musicxml`**, **`.xml`**, and **`.mid`** (Format 0 two-channel & Format 1 two-track) locally with zero server required.
  - Opens **`.pdf`**, **`.png`**, **`.jpg`**, and **`.webp`** files directly in the built-in multi-page **Reference Sheet Viewer** (use MuseScore, Audiveris, or PlayScore 2 to convert PDFs to `.mxl`/`.musicxml` for interactive note grading).

## Browser Support

- **Web MIDI (USB)**: Chrome, Edge, Opera, and Chromium-based browsers on desktop/Android.
- **Web Bluetooth (BLE MIDI)**: Chrome/Edge on desktop/Android, or Bluefy on iOS/iPadOS.
- **Audio & Touch / QWERTY**: Modern Safari, Chrome, Edge, and Firefox.

## Local Development

Local development and CI use [Bun 1.5.0](https://bun.sh/) and Node.js 24.15.0.

```bash
bun install --frozen-lockfile
bun run dev
```

### Verification & Build

```bash
git diff --check                            # whitespace check
bun run lint                                # Oxlint correctness rules
bun run typecheck                           # strict TypeScript check
bun test --coverage                         # unit tests and coverage by module
bun run build                               # static Vite bundle and gzip sizes
npx --no-install playwright install chromium
bun run test:browser                        # phone, tablet, and desktop Chromium
bun run preview                             # preview ./dist locally
```

Browser tests serve the existing production build under `/Piano-midi-studio/`. Each test uses its own browser context. The suite covers mocked MIDI, recovery after blocked storage, both practice modes, all hand filters, keyboard navigation, and automated accessibility scans. The [validation workflow](.github/workflows/mobile-build.yml) checks the tested Play controls in both themes and uploads axe results and failure traces.

### Native builds

The [validation workflow](.github/workflows/mobile-build.yml) builds the web bundle once for the browser tests and all native builds. Download these files from the workflow run’s **Artifacts** section. Each artifact name includes the commit SHA.

| Artifact name prefix | Package |
| --- | --- |
| `concert-midi-studio-android-debug` | Debug APK for an Android tablet or emulator |
| `concert-midi-studio-android-release-signed` | Signed release APK for Android devices |
| `concert-midi-studio-ios-simulator` | Debug `App.app` ZIP for iOS Simulator |
| `concert-midi-studio-ios-simulator-release` | Release `App.app` ZIP for iOS Simulator |
| `concert-midi-studio-ios-device-release-unsigned` | Release `.xcarchive` ZIP for iPhone and iPad, ready for signing and export in Xcode |

The Android APKs and both Simulator ZIPs can be installed directly on their respective test targets. Sign and export the iOS device archive in Xcode before installing it on an iPhone or iPad.

Android release signing runs on `main` when the repository has Actions secrets `ANDROID_RELEASE_KEYSTORE_BASE64` (the Base64-encoded PKCS#12 keystore) and `ANDROID_RELEASE_KEYSTORE_PASSWORD` (the keystore and key password). CI uses alias `concert-midi-studio-release` and checks the certificate fingerprint before uploading the APK. Keep a secure backup of the dedicated key and password so future releases can update existing installs.

For local builds, install the pinned Node and Bun versions from the workflow, then run `bun install --frozen-lockfile` and `bun run build` from the repository root.

- **Android.** Install Temurin JDK 21, Android SDK platform 36, and Build Tools 35.0.0. Run `npx --no-install cap sync android`, then run `./gradlew --no-daemon :app:testDebugUnitTest :app:assembleDebug :app:assembleRelease` from `android/`. The APKs are in `android/app/build/outputs/apk/debug/` and `android/app/build/outputs/apk/release/`. Install the debug build on an emulator or tablet with `adb install -r app-debug.apk`.
- **iOS Simulator.** Use Xcode 26.4.1, run `npx --no-install cap sync ios`, and build the App scheme for an iOS Simulator with code signing disabled. To try a CI artifact, unzip it, boot an iPad Simulator, then run `xcrun simctl install booted App.app` and `xcrun simctl launch booted io.github.daaniv.concertmidistudio`.

On real devices, test USB and Bluetooth separately. Check that each key registers once, continuous pedals release, and disconnecting or backgrounding during playback clears held notes. Cold-launch offline, import a score, rotate the tablet, and reopen the saved score after terminating the app. Verify touch, stylus input, keyboard focus, and screen-reader output.

## Google Sync

Open **Settings → General → Data → Google Sync** to connect. The first connection lets you include data already saved on the device. Google Sync shares general preferences, saved MIDI and pedal profiles, and the score library with its original MXL, MusicXML, and MIDI files. Apply a saved profile explicitly on each device. Recordings, history, practice positions, and standalone reference sheets stay on the device.

Offline edits remain on the device and sync when Google authorization and the network are available. Use **Reconnect** after your web access token or Google's seven-day testing authorization expires. **Disconnect** returns to the device-only workspace. It keeps your saved Drive data and pending account edits available when you reconnect. You can remove the project's app data from Google Drive's **Settings → Manage apps**.

### Set up the testing project

1. Create a Google Cloud project and enable the **Google Drive API**. In Google Auth Platform, select **External** and keep the publishing status **In Testing**. Add your Google account to **Test users** and enable the `https://www.googleapis.com/auth/drive.appdata` scope. [Google OAuth audience settings](https://support.google.com/cloud/answer/15549945)
2. Create a **Web application** OAuth client with authorized JavaScript origin `https://daaniv.github.io`. Add the exact localhost origin you use for local development if needed.
3. Create an **Android** OAuth client for package `io.github.daaniv.concertmidistudio` and the release certificate SHA-1 `C2:22:9B:39:E6:D3:1B:1C:58:DA:1B:1B:9C:07:98:B5:15:C5:AC:C6`. To try sign-in in a debug APK, add another Android client for its debug certificate.
4. Create an **iOS** OAuth client for bundle ID `io.github.daaniv.concertmidistudio`.
5. In the GitHub repository's **Settings → Secrets and variables → Actions → Variables**, set `GOOGLE_SYNC_WEB_CLIENT_ID` and `GOOGLE_SYNC_IOS_CLIENT_ID` to the corresponding public client IDs. Run the Pages and native build workflows to include them. For local builds, copy `.env.example` to `.env.local` and set the same client IDs. For a local iOS build, also set the Xcode `GOOGLE_IOS_URL_SCHEME` build setting to the reversed iOS client ID, such as `com.googleusercontent.apps.123-abc`. Client secrets are unnecessary for these flows.

## Deployment

Pushes to `main` run the [Pages workflow](.github/workflows/deploy.yml). It runs the frozen install, typecheck, unit tests, and static build before publishing `dist/`. Pull requests run the separate read-only validation workflow.
