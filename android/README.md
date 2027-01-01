# Glassine for Android

The same shot logger as [the iPhone app](../ios/README.md), for Android 9 or later. Use it on its own, or as a companion to Glassine on your computer.

- **On its own**: add your cameras, lenses and film, log every frame, then follow each roll through developing and scanning. You can pair with a computer later, and everything goes across.
- **Paired**: log shots in the field and sync them to your computer over your own Wi-Fi, or from anywhere with optional cloud sync. Cameras and lenses are added on the computer.
- Every change is saved on the phone first and stays there until the computer confirms it.

Out in the field, it also has:

- **Light meter**, on phones: reads the light with the phone's camera, for the whole scene or a spot you place as a shadow, mid-tone or highlight. It reads once and keeps the settings, or follows the light with **Live**. One dial has every aperture and shutter pair for it. Use the settings, or log the shot from there. **Match another meter** corrects every reading. No picture is saved.
- **Long exposure**: the time a film needs once the meter says a second or more, from the maker's own data sheet, with a timer that logs the frame.
- **Without opening the app**: a home screen widget with the frame count and a button that logs the next frame, a **Log a shot** tile for Quick Settings, and the same on a long press of the app's icon. These shots have no location.
- **Locations**: open a frame to see where it was taken. **Change location** moves it: slide the map, search for a place, copy another frame or use where you are now. Finished rolls open too. The map comes from [OpenFreeMap](https://openfreemap.org), which sees the area you look at. The search is whatever looks up addresses on your phone, which on most phones is Google's. Without one there's no search box.
- **Filters and accessories**: tick what's on the camera before the shot, like a yellow filter or a flash and its power, and add your own. Each one stays on until you take it off, or comes off after one shot. They're written in the frame's Filter field, so any version of the desktop app shows them. The list is kept on each device, unless they share a log.
- **Film backs**: a camera that takes them holds a roll in each, and the log screen switches between them. Turn it on for a camera in Gear.
- **Any setting**: **Other** beside a dial takes a shutter speed or aperture it doesn't have, and it stays there for that roll.
- **Corrections**: change when a shot was taken, and say when a roll was loaded if it was before today.
- **Reference photos**: take one, or choose it from the phone's photos without giving permission to see the rest.
- **Shot log**: share a roll, or every roll on the phone, as a CSV spreadsheet.

It doesn't need Google's services, so it also works on phones without them.

On a tablet, the tabs run along the bottom and what you open stays beside its list:

- **Cameras**: your cameras, the open roll and one of its frames. A new shot's details open as soon as you log it. Choosing another frame, or turning the tablet, saves what you changed.
- **Stock**: your films lined up by expiry date, and the rolls of the one you choose.
- **Lab**: your rolls on a light table. Drag a canister to the roll's next stage, or tap the words under it. Nothing changes until you save that step.
- **Stats** are laid out side by side.
- **Sheets**: your scanned rolls from the computer, to draw on with a pen. See below.

A window narrower than 600 dp, such as beside another app, gets the phone's layout, and so does a phone on its side.

## Test it

A test version is out now: **[download it](https://lukeymorris.com/glassine-download.html#android)** (also on [GitHub](https://github.com/lukey-morris/Glassine/releases/tag/android-1.3.2-9)). On your phone, allow installing from your browser when it asks. Test versions don't update themselves, so check back for new ones. Tell us how it goes: email glassine@lukeymorris.com or [open an issue](https://github.com/lukey-morris/Glassine/issues). See [Be a tester](../README.md#be-a-tester).

## Pair it with your computer

In Glassine on your computer, open **Settings**, turn on sync under **iPhone and iPad** and choose **Pair an iPhone or iPad**. That code works for Android too. Scan it from the app.

- Stock, Lab, Stats and Gear need desktop version 0.5.0 or later.
- Opening finished rolls that weren't logged on this phone needs a desktop version newer than 1.3.0.
- Taking a phone's own rolls across to the computer needs desktop version 0.6.4 or later. With an older one the app says so and keeps them.

## Keep one log on several devices

In **Settings → Your devices**, scan the code from a computer, phone or tablet that already syncs through your own website. The phone then keeps the whole log itself. Set the website up in Glassine on your computer, under **Settings → Sync**. iCloud is only for iPhone, iPad and Mac, but a device that uses both passes everything on. See [`docs/sync.md`](../docs/sync.md).

## Contact sheets on a tablet

Needs a paired computer with desktop version 1.1.0 or later, and the same Wi-Fi. Sheets you've opened stay on the tablet, so you can mark them anywhere and sync later. Until then, the tab shows how to pair.

- A pen draws in red, white or yellow, or draws a crop. Fingers scroll and pinch, and tapping a frame opens it large, with Pick, Reject and stars. Turn on **Finger** to draw without a pen.
- The pen's eraser end, or its button held down, rubs marks out.
- Picks are ringed in red pencil and rejects are crossed out. Rings and crosses are not marks, so the eraser leaves them.
- The **Loupe** enlarges what's under it. Slide it with a finger or the pen, or tap it to open that frame.
- **Share** makes a PDF or a picture, with or without the marks.
- Your scans are never changed. The marks also show on your computer and on an iPad.

## Build it

You need JDK 17 or later and the Android SDK (Android Studio brings both). Then, in this folder:

```
./gradlew :app:assembleTrial     # app/build/outputs/apk/trial/app-trial.apk
```

Copy the file to the phone and open it, or run `adb install` with it. This test build is called `com.lukeymorris.glassine.test`, so it stays apart from a released app. Set `GLASSINE_TEST_KEYSTORE` to a debug keystore to sign every test build with the same key; otherwise a build from another computer won't install over it.

The released app for Google Play is a bundle, signed with an upload key that isn't in the repository:

```
GLASSINE_UPLOAD_KEYSTORE=<file> GLASSINE_UPLOAD_PASSWORD=<password> ./gradlew :app:bundleRelease     # app/build/outputs/bundle/release/app-release.aab
```

The key's alias is `upload`. Without those two variables, the bundle is built unsigned.

## Tests

```
npm ci                                              # once, at the top of the repository
./gradlew :core:test :app:testDebugUnitTest         # no phone needed
node scripts/android-check.js <app.apk> <folder>    # from the top, with an emulator or phone connected
```

The app tests tap through the real app against a real desktop server (`scripts/ios-test-server.js`) and leave pictures of the screens in `app/build/screens`. Set `GLASSINE_DESKTOP` to another copy of the repository to test against that desktop version.

## Code

- `core/`: the data, the offline queue and the messages, in plain Kotlin. It mirrors `ios/Core`, and both speak to `server/src/sync`. Change them together.
- `app/`: the screens, camera, location and network. `ui/Wide.kt` puts the same screens beside each other on a tablet.
- The look: `ui/Theme.kt` has the colours and lettering, `ui/Parts.kt` the rows and underlined actions, `ui/Scales.kt` the scales to slide and `ui/Bed.kt` the light table, which is only for film. `ui/Canister.kt` draws each film in its real colours, the same as the desktop and iPhone apps, so change a colour in all of them. The 32 main films are in the code and 156 more in `src/main/resources/canisters.txt`, which is the same file in every app. Any other film wears its brand's usual colours, or plain grey if the brand has none.
- The light meter: `core/.../LightMeter.kt` is the arithmetic and mirrors the iPhone's, `ui/LightReader.kt` the camera and `ui/Meter.kt` the screen.
- The map: `ui/SpotPicker.kt`, drawn by MapLibre. `src/main/assets/map-*.json` are the desktop's map style (`web/src/mapstyle.js`), so run `node scripts/android-map.js` after changing that. The map's own code is most of the app's size.
- `Outside.kt`: the widget, the tile and the shortcut. They use the same `Store` as the screens.
- Contact sheets: `core/.../Marks.kt` and `Sheets.kt` mirror the ones in `ios/Core`, and `ui/MarkDrawing.kt` has to draw a mark as `web/src/Marks.jsx` does. `ui/MarkCanvas.kt` handles the pen and fingers, and `SheetStore.kt` keeps the sheets, apart from the shots.
- `core/src/main/resources/films.txt` is made from the desktop's film list by `node scripts/android-films.js`.
- Anything added to `Library` or `Roll` has to be optional. The phone reads back copies saved by earlier versions, and one it can't read may hold unsent shots.

The lettering is [Barlow](https://github.com/jpt/barlow), under the SIL Open Font License, which is in `app/src/main/assets/barlow-licence.txt`.
