# CLAUDE.md: SheepWatch

## What it is
SheepWatch is a live camera viewer for Windows: many cameras from different brands on one screen, any number at a time, with no empty boxes. Electron app with an installer, a normal window and a kiosk mode. The screen is plain web code so a phone app can reuse it later. Tests: `npm test`. It runs on the customer's PC, not on MainServer. It never records.

## Source of truth
- Specs: the Shepherd Security vault, `Roadmap/Coding Queue.md`, lines ending `→ SheepWatch`. If this repo and the vault disagree, the vault wins.
- Design decisions are Bruce's: draft options, never decide.

## Rules
- **This repo is public.** No customer names, site details, IP addresses, camera names, passwords or screenshots of real cameras, in code, tests, Issues or commit messages.
- **Never commit secrets** or camera logins. Keys live in Keeper.
- Tests run with no network and no real cameras: use the fake recorder.
- A frozen picture must never look live.
- Stop at the first refused recorder login; repeated tries can lock the account.
- Only `rtsp`, `rtsps` and `rtspx` camera addresses. The video engine can also run programs from an address: keep those modules off.
- Everything listens on 127.0.0.1 only.
- Stay on one of Electron's three newest major versions (`test/app.test.js` holds the floor; raise it with each update). Electron 46 removes the synchronous `safeStorage` calls in `desktop/secrets.js`: move to the async ones in the same change.

## Layout
- `web/`: the screen, plain web code with no Electron calls of its own (`window.sheepwatch` is the only bridge, and the page must work without it). `grid-math.js` places the cameras, `wall-logic.js` holds the live screen's rules (pages, freeze), `wall.js` and `tile.js` draw it, `setup.js` and `setup-more.js` are Setup; `player/video-rtc.js` is go2rtc's player, unchanged except the lines marked "SheepWatch"; `h265-extras.js` blanks the recorder's motion map out of H.265 video before it is decoded, and `motion.js` reads it first and draws the red boxes.
- `desktop/`: the Windows app. `main.js` wires Electron; everything with rules in it lives in its own module with no Electron import so `npm test` can cover it (`engine-config.js`, `engine.js`, `config-store.js`, `secrets.js`, `kiosk.js`, `brands.js` (one entry per recorder brand), `rtsp.js`, `scan.js`, `addresses.js`, `recorders.js`, `pin.js`).
- Updates: `desktop/updates.js` (rules; never restarts without a yes) and `web/update-panel.js`. Every merge to `main` that changes the app is published as a GitHub Release by `.github/workflows/build.yml`; `scripts/release.mjs` picks the number (raise `package.json` `version` only to start a new 0.x).
- `e2e/sample.mjs`: sample mode in a real browser with screenshots (needs Playwright; run by hand).
- `scripts/fetch-engine.mjs`: downloads the pinned video engine for the build. `test/`: `node --test`.
- Settings: `%APPDATA%\SheepWatch\config.json`.

## Git (Workshop)
- Issues are the start of all code work. Minions never push to `main`. Push finished work to `claude/test/<N>-<slug>` with `Closes #N` (or `Part of #N`) in the last commit message; the Test Bench runs the tests and commits green branches into `main`.
- Plain-English commit messages.

## Unfinished work: flag it for the Workshop
If you stop before an Issue is done, push what you have to its `claude/workshop-…` branch and say in the Issue what works, what's left and the next step.
