# Glassine for iPhone and iPad

Logs shots in the field. It works on its own, or syncs with the desktop app over your own Wi-Fi, or from anywhere with optional cloud sync. Needs iOS 17 or later.

- **Quick Shot**: one tap saves the frame number, time, location and the settings carried over from the frame before. It works with no signal, and never waits for GPS.
- Load film, finish a roll, edit any frame and when it was taken, take or choose a reference photo per frame, and scan film boxes into stock.
- Focus distance, exposure mode and double exposures, for the frames where they matter.
- **Stock**: what's left and what expires first. Add film, move rolls between fridge, freezer, shelf and camera, correct an expiry or remove rolls.
- **Filters and accessories**: tick what's on the camera before the shot, like a yellow filter or a flash and its power, and add your own. Each one stays on until you take it off, or comes off after one shot. They're written in the frame's Filter field, so any version of the desktop app shows them. The list is kept on each device.
- **Film backs**: a camera that takes them holds a roll in each, and the log screen switches between them. Turn it on for a camera in Gear.
- **Gear**: give cameras and lenses serial numbers, and archive what you no longer use. Without a computer, add and correct them too.
- **Lab**: send finished rolls to the lab and mark them developed. Open them to see and correct their frames. Without a computer, mark them scanned too.
- **Stats**: yearly stats, from the desktop app as of the last sync, or worked out on the phone without one.
- **Frame map**: open a frame to see where it was taken, whether it was logged on the phone or the computer. **Change location** moves it: slide the map, search for a place, copy another frame or use where you are now. The map and the search are Apple's, so Apple sees which area you look at and what you search for.
- **Widgets**, for the Home and Lock Screen: the roll in the camera and how many frames are shot. The medium one has a button that logs the next frame. **Siri**, Shortcuts, the Action button and, from iOS 18, a control for Control Center and the Lock Screen log a shot too. These shots have no location.
- **Light meter**, on iPhone: reads the light with the phone's camera, once or live, for the whole scene or a spot you place as a shadow, mid-tone or highlight. One dial has every aperture and shutter pair for it. Use the settings, or log the shot from there. **Match another meter** corrects every reading. No picture is saved.
- **Long exposure**: the time a film needs once the meter says a second or more, from the maker's own data sheet, with a timer that logs the frame. Films without published figures say so.
- **Shot log**: share a roll, or every roll on the phone, as a CSV spreadsheet.
- **Settings**: whether shots save your location, vibration, keeping the screen on, light or dark, and which tab opens first.
- Every change is saved on the phone first and stays there until the computer confirms it.

## Test it

The app is being tested now, and download links will be added here when they're available. To be a tester, email glassine@lukeymorris.com and say which devices you have. See [Be a tester](../README.md#be-a-tester).

## Put it on your iPhone

You need a Mac with Xcode 27 and your Apple Developer account.

1. Open `ios/Glassine.xcodeproj`.
2. Select the **Glassine** target, open **Signing & Capabilities** and choose your team.
3. Connect the iPhone, choose it at the top of the window and press **Run**.
4. Choose **Use on this iPhone**, or to pair: in Glassine on your computer, open **Settings**, turn on **Sync with the Glassine app for iPhone and iPad** and choose **Pair an iPhone or iPad**. Scan the code with the phone.

## Without a computer

Everything works except scans. Finished rolls keep their frames on the phone. The film list is the desktop app's: run `node scripts/ios-films.js` after changing `server/src/seed.js`.

Pair later, and it all goes across. From then on the phone is the computer's companion: gear and new films are added there, and so are scans (`Store.canAdd`). Cameras, lenses, films and rolls added on the phone have ids below zero until the computer answers with its own (`Core/…/Own.swift`). A camera, lens or film the computer has already is used instead of added twice. The desktop app says it can take them with `adds` in `/sync/state`. An older one is left alone, and the phone keeps everything until it's updated.

## One log on several devices

**Settings → Your devices** turns on Sync through iCloud, your own website or both. The phone then keeps the whole log itself, without a computer in charge. See [`docs/sync.md`](../docs/sync.md). The code is in `Core/…/SharedLog.swift` (the records), `SharedNotebook.swift` (the notebook as records), `Group.swift` (what's sent and when) and `Glassine/SharedPlaces.swift` (iCloud and the website). iCloud needs the container `iCloud.com.lukeymorris.glassine` in the signing profile, and an Apple Account on the device.

## How pairing with a computer works

- The desktop app listens on port 47312 only while iPhone sync is on. It serves a few `/sync` routes, not the whole app.
- The pairing code holds the computer's addresses, a one-time secret that lasts 10 minutes, and the fingerprint of its certificate. The phone talks only to a computer with that certificate.
- The phone sends its changes in order and repeats them until it gets an answer. Repeats are harmless (`server/src/sync/ops.js`).
- A change the computer refuses is kept on the phone and shown on the Sync screen.
- **Cloud sync** is off unless you turn it on in the desktop app. The phone tries the computer on Wi-Fi first. If it isn't there, the phone leaves one encrypted message on your website with everything the computer hasn't answered, and collects the computer's latest copy (`Core/…/Cloud.swift`, `server/src/sync/relay.js`, [`relay/`](../relay/README.md)).
- Stock changes, Lab and Stats need desktop version 0.5.0 or later. With an older one the app says so, and logging still works. Focus distance, exposure mode and double exposures appear once the desktop app supports them. Desktop 1.3.0 and earlier don't send the frames of finished rolls, so only those logged on the phone open.
- Anything added to `Library` or `Roll` in `Core/` has to be optional. The phone reads back copies saved by earlier versions, and one it can't read may hold unsent shots.

## Contact sheets on the iPad

- Only paired, and only on the same Wi-Fi: `/sync/sheets`, `/sync/sheets/:id` and `/sync/scans/:id` send the list, a roll's frames and marks, and smaller copies of its scans. Cloud sync leaves them out. `sheets` in `/sync/state` says the computer can do this.
- A mark belongs to the frame it starts on. Its points are fractions of that picture's width, so it lands on the same spot on the iPad, the computer and paper. The format is in `server/src/sync/marks.js`; `Marks.swift`, `MarkDrawing.swift` and `web/src/Marks.jsx` follow it and have to draw the same.
- Marks waiting to sync are in `SheetBook`, in a file apart from the shots. The whole list of a frame's marks is sent each time, and the latest wins.
- Scan files are never changed. Marks are in the library's database, so its backups have them.

## How widgets log a shot

The app and its widgets share a folder, the App Group `group.com.lukeymorris.glassine` (`Core/…/Glance.swift`). The notebook isn't in it. The app writes a short summary of the loaded rolls there. A shot logged from a widget or by Siri is a small file of its own, which the app adds to the notebook the next time it opens and then deletes. Its id becomes the frame's id, so taking it in twice is still one frame. Until then the shot isn't synced.

With your own Apple Developer account, change the bundle ids of both targets, and the App Group in `Glassine.entitlements` and `Shared/LogShot.swift`.

## Code

- `Core/`: the data, the offline queue and the messages. No iPhone needed: `swift test --package-path ios/Core`.
- `Widgets/`: the widgets and the control. `Shared/` is in both the app and the widgets: the actions behind their buttons and Siri.
- `Glassine/`: the screens, camera, location and network.
- `Core/…/LightMeter.swift` is the arithmetic, `LightReader.swift` the camera and `LightMeterView.swift` the screen. The simulator has no camera: `METER_EV=13` in the environment pretends one there, in debug builds; `13.4,10.4` changes it after 3 seconds. The Android app has the same three.
- `GlassineUITests/`: logs a roll on a simulated iPhone against a real desktop server (`scripts/ios-test-server.js`). See `.github/workflows/ios.yml`.
- `GlassineUITests/IPadTests.swift`: marks a contact sheet on a simulated iPad. Skipped on an iPhone. Afterwards, `node scripts/ios-test-server.js check-sheet` looks for the marks.
- `GlassineUITests/SyncTests.swift`: joins the desktop app's log through a folder. Skipped unless `TEST_RUNNER_SYNC_DIR` is set.
- `GlassineUITests/WidgetTests.swift`: puts the widget on the simulator's Home Screen and logs a shot with it. Skipped unless `TEST_RUNNER_WIDGETS=1` is set.
- `GlassineUITests/StoreScreenshots.swift`: takes the App Store screenshots from a made-up library (`Glassine/Demo.swift`, debug builds only). Skipped unless `TEST_RUNNER_STORE_SHOTS=1` is set.

## Look

- Lettering is Barlow, with Barlow Condensed Light for large numbers. The files are in `Shared/Fonts`, with their licence (SIL Open Font License), and are listed in both `Info.plist` files. Use `Font.app` and `Font.number` from `Shared/Look.swift`, so text still follows the size chosen in iOS Settings.
- A pressed button shrinks to 96%, without a bounce, and only fades with Reduce Motion on (`PressButton`, `BigButton` and `WordButton` in `Glassine/Style.swift`). List rows only fade. Nothing the app moves itself takes longer than 300 ms.
- The app's own tab bar is in `Glassine/MainView.swift`, with its icons in `TabIcon.swift`. Every tab stays open behind the one on screen; `tabIsOpen` says which that is. With Reduce Motion on, pages fade instead of sliding.
- `LoadingView.swift` is drawn over the app for 1.6 seconds when it's opened, and a tap skips it. A widget or a pairing code goes straight in. In debug builds, `LOADING=0` in the environment leaves it out and `LOADING=5` makes it five times slower.
- Things you read or set are drawn as in a viewfinder: thin lines, scales and corners. Film lies on a light table.
- `CanisterView` draws the film's canister in the real product's colours, without logos. The colours are in `Canister.swift` and `CanisterColours.swift` in `Core/Sources/GlassineCore`. A film that isn't there gets its brand's usual colours, or plain grey. Keep them the same as `web/src/canister.jsx`.
- The version number is the same on every platform. The build number is this app's own and goes up with each fix or upload. Settings shows both.
