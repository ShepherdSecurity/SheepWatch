# SheepWatch

Live cameras from different brands on one screen. Pick exactly how many to show and the grid fills the screen, with no empty boxes. For Windows, with a kiosk mode.

It only shows cameras. Your recorder keeps doing the recording.

## Install

1. Get `SheepWatch-Setup-….exe` from the [latest release](https://github.com/ShepherdSecurity/SheepWatch/releases/latest).
2. Run it. It isn't code signed yet, so Windows may warn you: choose **More info**, then **Run anyway**.
3. Open **SheepWatch**, or **SheepWatch Kiosk** from the Start menu for full screen with no menus.

To leave kiosk mode, press Alt+F4.

## Updates

SheepWatch checks for a newer version when it starts and every 6 hours. A small dot on **Setup** means one is waiting. **Setup** shows what changed, with **Update now** and **Later**. The cameras keep running while it downloads, and it asks before it restarts. Your recorders, views and PIN are kept. It never updates by itself, and kiosk screens and screens with a PIN show no notice; it waits in Setup.

## Connect your recorder

1. Open **SheepWatch** on a PC that's on the camera network, then **Connect a recorder**.
2. Type the recorder's IP address and a username and password (a view-only user made for SheepWatch is best).
3. **Check connection**, untick any channel you don't want, name them, then **Add cameras**.

Anything else (UniFi Protect, Hanwha, Digital Watchdog, single cameras) goes under **Add by address**.

## Arrange

**Arrange** on the bottom bar: drag a camera onto another and they trade places. Drag it onto ◀ or ▶ to send it to another page. **Larger** (on the picture, or right-click) gives that spot double size. Keyboard: arrows pick a camera, Enter grabs and drops it. **Done** saves, **Cancel** puts it back. Each view remembers its own arrangement.

## Movement

A red box shows on the live picture where the recorder says something is moving, on the grid and on the big picture. It can't tell a person from a car, a dog, snow or a moving branch. A flash that doesn't carry on (night-vision grain, a change of light) gets no box. If boxes show on a still picture, right-click it → **Save motion report**; it's saved in `%APPDATA%\SheepWatch\motion-reports` (the newest 20, camera number only). For now it works with cameras sending **H.265** from an Alibi Vigilant / Uniview recorder; H.264 cameras get no boxes yet. Right-click a camera: **Motion boxes** says Yes, Needs H.265, or that the camera doesn't send them. **Setup** → **Red boxes around movement** turns them off.

## Replay (being built)

First step, to prove it works with your recorder: **Setup** → open the recorder → pick a camera → **Check replay**. It plays a short stretch of the recording and gives a result you can copy. Alibi Vigilant / Uniview only for now.

## Setup

- **Names, order and size:** drag cameras into order; tick **Larger** to give one a double-size spot. This is the **All cameras** order; a view you've arranged keeps its own.
- **Views:** make named sets (Kids area, Parking lot) and switch with one tap at the bottom of the screen. **Starts on** picks the one shown at start.
- **PIN:** with a PIN, setup and closing the kiosk ask for it.
- **Start with Windows in kiosk mode:** one tick.
- **Camera health:** what each camera has been doing, worst first, including dropped frames in a row, time spent catching up and how unevenly its video arrives. **Copy report** makes text with no names, addresses or passwords in it.
- **Back up or move to another PC:** Export settings, then Import on the other PC and type each recorder's password again.

**Choppy video?** Pictures run a second or two behind live so they stay smooth, and a few seconds behind for a camera whose video arrives unevenly (never more than about 5). Watch Show all for 5 minutes, then copy the report from Setup → Camera health. The app's log is `%APPDATA%\SheepWatch\sheepwatch.log`.

**Pictures smearing, freezing or flashing with many cameras?** **Setup** → **Video decoding** → **Processor only**. SheepWatch restarts, and the processor works harder. **Automatic** uses the graphics card and, when two or more cameras have video errors that don't clear in 10 s (or keep coming back), says so and offers to switch. The message goes away by itself. It never shows on a kiosk or locked screen. H.265 cameras need the graphics card, so Processor only is greyed out while you have any; set their sub stream to H.264 in the recorder instead. SheepWatch notices the change the next time each camera is on screen (**Show all** does them all at once). Camera health shows decode errors, reconnects and what decodes each picture.

**Locking the PC:** when you lock Windows (Windows+L), SheepWatch stops the pictures so the monitors can go to sleep on Windows' own timer. Unlock and the same cameras come back.

**Forgot the PIN?** Close SheepWatch, open `%APPDATA%\SheepWatch\config.json` in Notepad, delete the line that starts with `"pin":`, save, and open SheepWatch again.

## Volunteer guide (print this)

**SheepWatch: watching the cameras**

1. **Switch views:** move the mouse, then tap a name at the bottom (All cameras, Parking lot…).
2. **See one camera big:** click it. The arrow keys go to the next one.
3. **Go back:** click again, or press Esc.
4. **Right-click a camera** (or press and hold) to see how its picture is doing.
5. **More or fewer on screen:** use **−** and **+** at the bottom. Extra cameras turn by page.
6. **A grey picture that says "Reconnecting", or "No picture":** that camera isn't showing live right now. Tell whoever looks after the cameras. Don't count on it until the picture is back.

## For developers

- `npm test` runs every test with no network and no cameras.
- `npm ci`, `npm run engine`, `npm start` runs the app. `npm run dist` builds the installer (on Windows).
- The video engine is [go2rtc](https://github.com/AlexxIT/go2rtc) v1.11.0 (MIT, license in `third-party/`).
