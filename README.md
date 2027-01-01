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

Requires [Bun](https://bun.sh/).

```bash
bun install
bun run dev
```

### Verification & Build

```bash
bun run typecheck   # strict TypeScript check
bun test            # unit tests (MIDI/BLE, SMF, MusicXML, damper physics, routing, chord grouping)
bun run build       # typecheck + static Vite bundle in ./dist
bun run preview     # preview ./dist locally
```

## Deployment

Pushes to `main` automatically run `.github/workflows/deploy.yml`, which executes `bun install --frozen-lockfile`, `bun run typecheck`, `bun test`, and `bun run build`, then deploys `./dist` to GitHub Pages.
