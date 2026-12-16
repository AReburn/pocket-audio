# Plan

The work is tracked as GitHub milestones and issues. This file is the overview.

| Milestone | Outcome | Release |
|---|---|---|
| **M1 – Scaffold & Infrastructure** | App shell with four tabs, CI, deploy, installable PWA | — |
| **M2 – Audio Core** | Shared AudioContext, mic input, settings, note math, shared controls | — |
| **M3 – Metronome** | Usable metronome replacing Pulse | — |
| **M4 – Tuner** | Usable tuner replacing PanoTuner | — |
| **M5 – Tone Generator** | Usable tone and drone generator replacing Sonic | — |
| **M6 – Analyzer** | Usable spectrum analyzer replacing SonicTools | v0.5.0 (M2–M6 together) |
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

Run on an iPhone against the development preview (https://development.pocket-audio.pages.dev), before each release and for v1.0.0 (#36). Unless an item says
otherwise, use the app **installed to the home screen**; repeat the starred (★) items once in Safari too.
This list collects the "Needs device check" items from the M2–M6 pull requests (#38–#42) and M7.

### Install and offline

- [ ] ★ App installs from Share → Add to Home Screen and launches full-screen with the correct icon and name
- [ ] Layout respects the notch/Dynamic Island and the home indicator; nothing hides under the tab bar
- [ ] Works offline (airplane mode) after the first launch: all three tabs and the tone generator, the metronome Worker and the pitch worklet load from the precache
- [ ] An update deploys without a stale shell (reopen after a release shows the new version)

### Audio session and microphone

- [ ] ★ The first tap anywhere unlocks audio (resume plus silent buffer inside the gesture)
- [ ] Metronome and Tone are audible with the ringer/silent switch **on silent** (`playback` session); check again while the mic is open (`play-and-record`)
- [ ] ★ The mic permission prompt appears once; Tuner and Analyzer share the stream without a second prompt, also after switching between them
- [ ] Denied mic: the help text's iOS Settings path is right for Safari and for the installed app (Settings → Apps → Safari → Microphone; iOS 17: Settings → Safari → Microphone)
- [ ] `RAW_MIC_CONSTRAINTS` really turns off auto-gain and noise suppression (levels don't pump; quiet tones aren't removed)
- [ ] The AudioContext sample rate is 48 kHz (the pitch frame size adapts above 50 kHz)
- [ ] Switching tabs stops the previous tab's sound with no click (20 ms fade) and the orange mic indicator turns off
- [ ] Stop on the Tuner and Analyzer turns the mic indicator off

### Interruptions, wake lock and route changes (M7)

- [ ] Screen wake lock: the screen stays on while the Metronome or Tone plays and while the Tuner or Analyzer listens; it dims normally once stopped or after leaving the tab
- [ ] Wake lock comes back after locking and unlocking the phone or switching apps while still running (with Low Power Mode on too, where iOS may refuse it: no error either way)
- [ ] Phone call (or FaceTime) during the Metronome and during the Tone: playback stops, "Stopped because audio was interrupted" shows, nothing restarts by itself after the call, and one tap on Start/Play works
- [ ] Siri and Control Center (pull down, change volume, dismiss) during the Metronome: same as above, or keeps playing if iOS didn't really interrupt; never shows Stop while silent
- [ ] Locking the screen while playing, then unlocking: the tab shows Start/Play, not a stuck Stop
- [ ] Phone call / Siri during the Tuner and Analyzer: they show "Paused…" (no frozen needle or spectrum) and carry on by themselves afterwards, or after one tap on "Tap to resume…"
- [ ] If iOS ends the mic during a call, the Tuner/Analyzer drop to Start with "The microphone stopped" and Start/Try again reopens it without a new permission prompt
- [ ] Plugging and unplugging wired or Bluetooth headphones while the Metronome or Tone plays: output moves to the new route and keeps playing (or stops with the message, never stuck)
- [ ] Switching to AirPods while the Tuner listens: it follows the new mic or drops to Start with the message
- [ ] `navigator.audioSession.state` reports `interrupted` during a call (the app treats that as interrupted even if the context claims to run)

### Metronome

- [ ] Clicks are crisp on the speaker and headphones; accent, beat and subdivision voices are clearly different
- [ ] No pops or crackle at 300 BPM; the click is at a fixed level, so use the phone's volume buttons
- [ ] Holds steady for 5 minutes against a reference, also while scrolling and with the screen dimmed but unlocked
- [ ] The beat dots look in sync with the click on the speaker and on Bluetooth (`getOutputTimestamp()`/`outputLatency` on Safari)
- [ ] Tap tempo feels responsive: stable values from `pointerdown`, no double-tap zoom on Tap
- [ ] Stepper press-and-hold: no text selection or callout, no double step on release; the slider drags without scrolling the page

### Tuner

- [ ] Reads a reference tone (tone generator on another phone, or a tuning fork) within ±1 cent
- [ ] The AudioWorklet loads in Safari and in the installed app (no "compatibility mode" notice), also offline
- [ ] Nothing is audible from the speaker while tuning and there is no feedback (muted connection to the tab bus)
- [ ] Gate (clarity 0.8, RMS −54 dBFS): a quiet room gives no readings, a decaying banjo string holds instead of jittering, the needle is responsive while turning a peg
- [ ] The banjo 5th string (G4) and 3rd string (G3) read as different notes; bass E1 (41 Hz) reads on the phone mic
- [ ] The A4 pill in the header opens the stepper; the stepper and 440 reset are easy to tap, and the pill closes again
- [ ] The whole tab fits without scrolling in Safari on a 6.1″ iPhone (it does at 390 × 664 in tests)

### Tone

- [ ] Default 50% (about −20 dBFS) is comfortable on the speaker and headphones; 100% (about −8 dBFS) is useful without distortion, incl. sine and square at 3–5 kHz
- [ ] No clicks on Play/Stop, waveform changes, slider drags, interval toggles, drone root changes or switching tabs while playing
- [ ] The warm drone sounds warm, not buzzy, at G2–G4 (C1–C2 being mostly inaudible on the speaker is expected)
- [ ] Numeric frequency entry: decimal keypad, no zoom on focus, "Done" commits, text can be selected and edited
- [ ] The Hz | Note | Drone picker, note grid and octave/fine-tune steppers are comfortable to tap; Hz, Note and Drone views fit without scrolling

### Analyzer

- [ ] The spectrum moves on iOS (the analyser now feeds a muted gain into the tab bus so WebKit keeps pulling it)
- [ ] 60 fps at 3× DPR in all four resolutions; the loop stops in the background and resumes cleanly
- [ ] The dominant frequency reads a reference tone to within ~0.5 Hz
- [ ] Noise floor and levels without AGC: `DOMINANT_THRESHOLD_DB` (−90 dB) neither hides quiet tones nor reports room noise
- [ ] Tap and drag on the graph: a horizontal drag moves the cursor, a vertical swipe scrolls, a second tap on the cursor clears it
- [ ] At 1/3 octave the dB labels stay readable above the bars and peak ticks

### Accessibility

- [ ] VoiceOver: every control on all three tabs and the tone generator is announced with a name, role and value (e.g. "Tempo, 100 BPM, adjustable"; "C♯" reads as "C sharp"); Start/Stop and tab switches are announced
- [ ] VoiceOver announces "Stopped because audio was interrupted" / "Paused…" when they appear, and the Tuner's note changes politely
- [ ] Dynamic Type: at Settings → Accessibility → Larger Text, one and two steps up (about 112–130%), text grows, nothing overlaps or is cut off, and tabs scroll instead of breaking; check the largest standard size too
- [ ] Reduce Motion on: beat dots light without the pulse, the needle and level meter jump without easing, and nothing else animates
- [ ] Pinch and double-tap zoom are disabled and the page doesn't scroll or bounce; sliders, steppers and the graph cursor still work (#47)
- [ ] Increase Contrast / Smart Invert: still readable (not a WCAG requirement; note anything broken)
