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

The [validation workflow](.github/workflows/mobile-build.yml) builds the web bundle once and uses it for the browser tests, Android debug APK, and iOS Simulator ZIP. Artifacts include the tested commit SHA. Both native targets build without distribution credentials.

- **Android** Install the downloaded debug APK on an emulator or tablet with `adb install -r app-debug.apk`. The [Android build instructions](.review/reports/Mobile-validation.md#build-the-android-prototype) list the SDK versions and local commands.
- **iOS Simulator** Unzip the artifact, start an iPad Simulator, then run `xcrun simctl install booted App.app` and `xcrun simctl launch booted io.github.daaniv.concertmidistudio`. The [iOS build and device checklist](.review/reports/Mobile-validation.md#build-the-ios-prototype) covers the pinned Xcode version, unsigned Simulator builds, and physical-device checks.

Use the [manual device checklist](.review/reports/Mobile-validation.md#device-checklist) for touch, Pencil, USB, Bluetooth, continuous pedals, disconnects, and audio timing. Verify keyboard focus and screen-reader output on an actual browser and device.

## Deployment

Pushes to `main` run the [Pages workflow](.github/workflows/deploy.yml). It runs the frozen install, typecheck, unit tests, and static build before publishing `dist/`. Pull requests run the separate read-only validation workflow.
