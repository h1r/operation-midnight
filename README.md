# NYE Savran Couch Defense: Operation Midnight

A mobile-first Tower Defense + Roguelike Card Drafting game built as a single self-contained offline HTML file for New Year's Eve 2026.

## Play Online

- **Live Game (GitHub Pages):** https://h1r.github.io/operation-midnight/
- **Offline Single-File Build:** `dist/operation-midnight.html`

## Development

Zero external runtime dependencies. Requires Node.js (and Python 3 + Pillow to re-compress portraits; inline SVG monogram fallbacks are used otherwise).

```bash
# Build dist/operation-midnight.html and mirror to docs/index.html
node build.mjs

# Run geometry, balance, combo, boss, draft & Wave 1-17 simulation checks
node scripts/sim-check.mjs
```

## Project Structure

- `src/` — Modular source files (`config.js`, `audio.js`, `renderer.js`, `engine.js`, `ui.js`, `styles.css`, `template.html`)
- `assets/` — Cast portraits embedded as 256×256 base64 JPEGs during build
- `build.mjs` — Zero-dependency single-file bundler with syntax & offline URL checks
- `scripts/sim-check.mjs` — Headless simulation & invariant checks
- `dist/operation-midnight.html` — Standalone offline bundle
- `docs/index.html` — GitHub Pages copy (with `.nojekyll`)
