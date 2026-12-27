# Project Guidelines — Concert MIDI Studio

## Deployment Target
- **GitHub Pages only**: 100% static client-side SPA (`base: './'` in `vite.config.ts`).
- Navigation uses URL hashes (`#play`, `#train`, `#settings-connections`, `#settings-sound`, `#settings-pedals`).
- No server, Express, or Node.js runtime backend.

## Browser Support Policy
- Target modern evergreen browsers that support Web Audio, Web MIDI, and Web Bluetooth.
- Allow **Baseline Widely Available** and **Baseline Newly Available** web platform features.
- For Newly or Limited Availability features, include lightweight CSS/JS progressive-enhancement fallbacks (`<= 20` lines) with **zero** external runtime polyfill dependencies.
