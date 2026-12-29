# SheepWatch

Live cameras from different brands on one screen. Pick exactly how many to show and the grid fills the screen, with no empty boxes. For Windows, with a kiosk mode.

It only shows cameras. Your recorder keeps doing the recording.

## Install

1. Get `SheepWatch-Setup-….exe` (GitHub → Actions → Build Windows installer → latest run → Artifacts).
2. Run it. It isn't code signed yet, so Windows may warn you: choose **More info**, then **Run anyway**.
3. Open **SheepWatch**, or **SheepWatch Kiosk** from the Start menu for full screen with no menus.

To leave kiosk mode, press Alt+F4.

## Connect your recorder

1. Open **SheepWatch** on a PC that's on the camera network, then **Connect a recorder**.
2. Type the recorder's IP address and a username and password (a view-only user made for SheepWatch is best).
3. **Check connection**, untick any channel you don't want, name them, then **Add cameras**.

Anything else (UniFi Protect, Hanwha, Digital Watchdog, single cameras) goes under **Add by address**.

## For developers

- `npm test` runs every test with no network and no cameras.
- `npm ci`, `npm run engine`, `npm start` runs the app. `npm run dist` builds the installer (on Windows).
- The video engine is [go2rtc](https://github.com/AlexxIT/go2rtc) v1.11.0 (MIT, license in `third-party/`).
