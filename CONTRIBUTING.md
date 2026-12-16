# Contributing

## Branches

| Branch | Purpose | Deploys |
|---|---|---|
| `main` | Released, working app. Only receives merges from `development`. | Cloudflare Pages production: https://pocket-audio.pages.dev |
| `development` | Integration branch and the repo's default. All feature work merges here. | Cloudflare Pages preview: https://development.pocket-audio.pages.dev |
| `feature/<issue>-<slug>` | One issue per branch, cut from `development`. | — |
| `fix/<issue>-<slug>` | Bug fixes, cut from `development`. | — |
| `hotfix/<slug>` | Urgent fix for `main`. Merge to `main`, then back into `development`. | — |

```
feature/12-tap-tempo ──PR──▶ development ──release PR──▶ main ──▶ Cloudflare
```

## Workflow

1. Pick an issue from the current milestone and assign yourself.
2. `git switch development && git pull && git switch -c feature/<issue>-<slug>`
3. Commit in small steps. Run `npm run typecheck && npm test` before pushing.
4. Open a PR into `development` with `Closes #<issue>` in the description. CI must pass.
5. Squash-merge and delete the branch.

Cloudflare builds only `main` and `development`; feature branches get no preview. To try a change on a phone,
merge it to `development` and open (or keep installed) the development preview. CI runs on every PR.

## Releases

When a milestone is complete:

1. Open a PR from `development` into `main` titled `Release vX.Y.Z – <milestone>`.
2. Merge with a merge commit (not squash) so `main` and `development` share history.
3. Tag the merge commit on `main` (Releases → Draft a new release → tag `vX.Y.Z`, target `main`).
4. Cloudflare deploys `main` automatically. Run the real-device checklist in PLAN.md against the deployed build.

## Conventions

- DSP code in `src/dsp/` is pure functions with no DOM or Web Audio dependency, so it runs in worklets and in Vitest.
- Every DSP function gets tests built from `tests/helpers/signals.ts` (sine, harmonics, noise).
- Anything that touches audio output, the mic, or install behavior needs a real-iPhone check before release.
- Non-DSP unit tests live in `tests/unit/`; component tests there opt into `// @vitest-environment happy-dom`.

## Writing a tab

Only the selected tab is mounted. Switching tabs unmounts it and ends its `TabScope` (`src/tabs/lifecycle.tsx`),
so nothing keeps running in a hidden tab — the metronome included (deliberate default; see that file).

- Connect sound to `useTabScope().output()`, not `ctx.destination`; it is faded out and disconnected on leave.
- Start audio in `useEffect` and stop it in the cleanup. Use `useMic(enabled)` for the microphone.
- Register anything started outside an effect with `scope.onLeave(stop)`.
- Keep the screen awake while running with `useWakeLock(running)`; it is released on stop and when the tab is left.
- Handle interruptions (calls, Siri, screen lock): sound tabs stop with `useStopOnInterruption`, listening tabs pause with `listenStatus` (see `src/audio/interruptions.ts`).
- Keep values that should survive a tab switch or restart in the settings store (`useSetting('metronome.bpm')`).
- Register the tab in `src/tabs/index.ts`. Tabs other than the Metronome are lazy-loaded (`lazyTab`), so each
  gets its own chunk. A page with `parent` and no `icon` (the tone generator) is left out of the tab bar and keeps
  its parent tab selected; link to it with `navigate(id)`.
- There is no visible page title: the shell renders a visually hidden `<h1>` from the tab's label, so spend the
  screen on controls.
- Lay a tab out as a `.screen` with a `.screen-body` (everything but the main action; it centres in the free height
  and scrolls if it must) above one `.screen-action` holding the primary Start/Stop, so it sits in the same slot over the
  tab bar on every tab.
- Use the shared controls from `src/ui` (`Stepper`, `Slider`, `Segmented`, `useCanvas`, `AudioPrompt`, `MicNotice`).
