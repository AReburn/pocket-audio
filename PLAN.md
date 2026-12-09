# Plan

The work is tracked as GitHub milestones and issues. This file is the overview.

| Milestone | Outcome | Release |
|---|---|---|
| **M1 – Scaffold & Infrastructure** | App shell with four tabs, CI, Pages deploy, installable PWA | v0.1.0 |
| **M2 – Audio Core** | Shared AudioContext, mic input, settings, note math, shared controls | — |
| **M3 – Metronome** | Usable metronome replacing Pulse | v0.2.0 |
| **M4 – Tuner** | Usable tuner replacing PanoTuner | v0.3.0 |
| **M5 – Tone Generator** | Usable tone and drone generator replacing Sonic | v0.4.0 |
| **M6 – Analyzer** | Usable spectrum analyzer replacing SonicTools | v0.5.0 |
| **M7 – Polish & PoC Release** | Wake lock, interruptions, accessibility, device pass | v1.0.0 |

Issues labeled `stretch` are nice-to-haves that can slip without blocking a milestone.

## Dependency order

```
M1 ─▶ M2 ─┬─▶ M3 (Metronome)  needs: context, scheduler, settings, controls
          ├─▶ M4 (Tuner)      needs: context, mic, notes, settings, controls
          ├─▶ M5 (Tone)       needs: context, notes, settings, controls
          └─▶ M6 (Analyzer)   needs: context, mic, notes, controls
M3–M6 ─▶ M7
```

M3–M6 are independent once M2 lands and can be worked in any order.

## Real-device checklist

Run on an iPhone against the deployed build, installed to the home screen, before each release:

- [ ] App installs and launches full-screen with the correct icon
- [ ] Works offline (airplane mode) after first launch
- [ ] First tap unlocks audio; metronome and tone are audible with the ringer switch both on and off
- [ ] Microphone permission prompt appears once; Tuner and Analyzer react to sound
- [ ] Metronome holds steady for 5 minutes against a reference
- [ ] Tuner reads a reference tone within ±1 cent
- [ ] Switching tabs stops the previous tab's audio and mic
- [ ] Returning from background, a phone call, or Control Center resumes cleanly
- [ ] Layout respects the notch and home indicator
