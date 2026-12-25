# Glassine for Android

The same shot logger as [the iPhone app](../ios/README.md), for Android 9 or later. Use it on its own, or as a companion to Glassine on your computer.

- **On its own**: add your cameras, lenses and film, log every frame, then follow each roll through developing and scanning. You can pair with a computer later, and everything goes across.
- **Paired**: log shots in the field and sync them to your computer over your own Wi-Fi, or from anywhere with optional cloud sync. Cameras and lenses are added on the computer.
- Every change is saved on the phone first and stays there until the computer confirms it.

It uses none of Google's services, so it also works on phones without them.

What differs from the iPhone app: a frame's location opens in your maps app, instead of showing a small map.

## Pair it with your computer

In Glassine on your computer, open **Settings**, turn on sync and choose **Pair an iPhone or iPad**. That code works for Android too. Scan it from the app.

- Stock, Lab, Stats and Gear need desktop version 0.5.0 or later.
- Taking a phone's own rolls across to the computer needs desktop version 0.6.4 or later. With an older one the app says so and keeps them.

## Build it

You need JDK 17 or later and the Android SDK (Android Studio brings both). Then, in this folder:

```
./gradlew :app:assembleTrial     # app/build/outputs/apk/trial/app-trial.apk
```

Copy the file to the phone and open it, or run `adb install` with it. This test build is called `com.lukeymorris.glassine.test`, so it stays apart from a released app. Set `GLASSINE_TEST_KEYSTORE` to a debug keystore to sign every test build with the same key; otherwise a build from another computer won't install over it.

## Tests

```
npm ci                                              # once, at the top of the repository
./gradlew :core:test :app:testDebugUnitTest         # no phone needed
node scripts/android-check.js <app.apk> <folder>    # from the top, with an emulator or phone connected
```

The app tests tap through the real app against a real desktop server (`scripts/ios-test-server.js`) and leave pictures of the screens in `app/build/screens`. Set `GLASSINE_DESKTOP` to another copy of the repository to test against that desktop version.

## Code

- `core/`: the data, the offline queue and the messages, in plain Kotlin. It mirrors `ios/Core`, and both speak to `server/src/sync`. Change them together.
- `app/`: the screens, camera, location and network.
- `core/src/main/resources/films.txt` is made from the desktop's film list by `node scripts/android-films.js`.
- Anything added to `Library` or `Roll` has to be optional. The phone reads back copies saved by earlier versions, and one it can't read may hold unsent shots.
