# Pocket Audio

A lightweight installable web app (PWA) that replaces four separate music apps with one tool in three tabs:

| Tab | Replaces | Does |
|---|---|---|
| **Metronome** | Pulse | Sample-accurate click, tap tempo, time signatures (6/8 and 7/8 grouped), accents, subdivisions, trainers, presets |
| **Tuner** | PanoTuner | Chromatic needle, A4 calibration |
| **Analyzer** | SonicTools | Log-frequency spectrum, scope, peak hold, dominant note, level meter, dB(A) estimate |
| ↳ **Tone generator** (Analyzer → More) | Sonic | Tone by frequency or note, drone, sweep, noise |

Built with Vite, TypeScript and Preact. No backend; works offline once installed.

**Live app:** https://pocket-audio.pages.dev (Cloudflare Pages, deployed from `main`)  
**Test copy:** https://development.pocket-audio.pages.dev (deployed from `development`)

## Getting started

```bash
npm install
npm run dev          # http://localhost:5173
```

To try it on an iPhone during development, run `npm run dev -- --host` and open the LAN address in Safari.
The microphone only works over HTTPS (or localhost), so use the development preview (https://development.pocket-audio.pages.dev) to test the Tuner and Analyzer on a phone.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload |
| `npm run build` | Typecheck and production build into `dist/` |
| `npm run preview` | Serve the production build on port 4173 |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | Browser tests (Playwright, iPhone viewport) |
| `npm run icons` | Re-render PNG icons from `public/icon.svg` |

## Install on iPhone

1. Open https://pocket-audio.pages.dev in Safari.
2. Share → **Add to Home Screen**.
3. Launch from the home screen icon. Allow microphone access when the Tuner or Analyzer asks.

Known PWA limits: audio stops when the screen locks or the app is backgrounded. The screen is kept awake while a tab
is running (where iOS allows it), and after a call or Siri the Metronome and Tone stay stopped until you tap Start again.

## Known limitations

- **Audio stops when the screen locks or the app is backgrounded.** This is an iOS limit for web apps. The screen is
  kept awake while a tab is running so this rarely comes up mid-practice.
- **The level meter is relative unless you calibrate it.** The Analyzer reads dBFS from the phone mic. The dB(A) figure
  is an estimate: set an offset against a reference meter under Analyzer → More, and phone mics still vary.
- **Tuner range is 40 Hz–2 kHz.** That covers bass through banjo and guitar; notes outside it read as no pitch.
- **One tab at a time.** Switching tabs stops the previous tab's sound and releases the mic, including the Metronome.
- **Tuner is chromatic only.** No instrument presets or strobe view; the needle and the note name cover tuning any
  instrument.

## Project layout

```
src/
  app.tsx          app shell and bottom tab bar
  tabs/            one folder per tab
  audio/           AudioContext, mic input, metronome scheduler, worklets
  dsp/             pure signal-processing functions (unit tested)
  ui/              shared controls and icons
  state/           persisted settings
tests/
  helpers/         synthetic signal generators
  dsp/             unit tests
  e2e/             Playwright tests
```

See [PLAN.md](PLAN.md) for the roadmap and [CONTRIBUTING.md](CONTRIBUTING.md) for the branch workflow.
