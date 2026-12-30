<h1 align="center">Glassine</h1>

<p align="center">
  <strong>Everything you need for shooting film, in one app.</strong><br>
  Track every roll from purchase to scan, log your shots as you take them, and put the real camera, film and settings into your scans.
</p>

<p align="center">
  macOS · Windows · Linux · iPhone · iPad &nbsp;|&nbsp; free, open source, no ads, no account
</p>

![Contact sheet of a scanned roll, with the logged settings and note under each frame](docs/screenshots/contact-sheet.png)

---

## Why I built it

I'm Luke, an electrician who loves to tinker and make things that solve everyday problems. I'm particular about how my scans are organised, so every roll went into a folder named after the camera, film and lab. I sometimes kept notes in another app and never looked at them again. My Leica M4 has no film memo holder either, so if I hadn't shot for a while I'd forget what was loaded.

I tried a few apps, and none of them covered a film's whole life, from the rolls in stock through to the finished scans. I also wanted something my mates on Windows and Android could use. So I made it.

Glassine logs your shots as you take them, records where you shot a roll and who developed it, and writes all of it into the scans. You can search your photos instead of decoding folder names. It also fixes camera scans, which otherwise say they were taken with the camera you scanned them with.

**One record per physical roll.** A roll is created when you buy it and moves through its life. Nothing is typed twice.

```
In stock → Loaded → Exposed → At lab → Developed → Scanned
                              (skipped for home development)
```

## Features

### What's loaded
One card per camera: the roll inside it, the shot ISO (with push/pull noted), how long it's been loaded and how many frames are logged. Load, log and finish rolls from here.

![Cameras view](docs/screenshots/cameras.png)

### Inventory
- **Batch purchases**: add 10 rolls of Portra 400 in one go, with price, supplier, storage and expiry.
- **Scan a box**: hold a film box's barcode up to your computer's camera, or use a USB scanner. The first time, you choose the film. After that Glassine remembers the box, including how many rolls are in it.
- **Stock on hand** grouped by film and format, plus every in-stock roll sorted by expiry.
- **Expiry badges**: red when expired, amber within six months.
- **Costs**: stock plus development, per roll and per frame.
- **Reminders** when a film you shoot is running low ("2 rolls of HP5 left") or about to expire. Set the limits in **Settings**, or per film under **Gear → Film stocks**. **Not needed** puts one away until you buy that film again and it runs out.
- **300 films are included**, from Portra and HP5 to discontinued ones still in people's freezers. Start typing to find one. If yours isn't there, type its name and add it on the spot. Cameras and lenses work the same way wherever you pick one.

![Inventory](docs/screenshots/inventory.png)

### iPhone and iPad app
Log shots in the field with the Glassine iPhone app (iOS 17 or later), then sync them to your computer. You can also use it without a computer, and pair it later if you want to.

- **Quick Shot** saves the frame number, time, location and the settings carried over from the frame before in one tap. It works with no signal and never waits for GPS.
- Load and finish rolls, edit any frame, keep a **reference photo** for each frame, taken with the phone or chosen from its photo library, and scan film boxes into stock. Reference photos show beside your scans when you match them to frames.
- Put a shot's **date and time** right, and say when a roll was loaded if it was before today.
- Log **any shutter speed or aperture**: **Other** on the dials takes what older cameras have, like 1/50 or f/3.5.
- **Filters and accessories**: tick what's on the camera while you log. A yellow filter can stay on for the roll, and a flash can come off after one shot.
- **Film backs**: a camera that takes them can hold a roll in each. Turn on **Takes film backs** for it under **Gear**.
- **Stock**, **Lab**, **Gear** and **Stats** tabs, and a map of where each frame was taken.
- **Widgets** for the Home and Lock Screen show how far through the roll you are. Log a shot from the medium one, with Siri or with the Action button.
- **Light meter**: reads the light with the phone's camera, for the whole scene or a spot, and shows every aperture and shutter pair on one dial. Log the shot straight from it. **Match another meter** corrects every reading. No picture is saved.
- **Long exposures**: the corrected time for your film from its maker's own figures, with a timer.
- **Export** the shot log as a CSV spreadsheet.
- Everything is saved on the phone first and kept until the computer confirms it.

On an **iPad**, there's room for lists and details side by side, and **Contact sheets** shows your scanned rolls to mark up with an Apple Pencil: red, white and yellow grease pencil, crops, picks and stars. The marks show on the computer's contact sheet and in its PDF, and your scans are never changed. Contact sheets need the computer on the same Wi-Fi.

**One log on all your devices:** turn on **Sync** in Settings and every iPhone, iPad, Android phone, Mac and PC keeps the whole log. Each works on its own, and none has to be on for the others to sync. Use **iCloud** between iPhone, iPad and Mac, **your own website** for every device, or both. If two devices change different things, both changes stay, and no shot is ever dropped. Scans stay on your computer. How it works: [`docs/sync.md`](docs/sync.md).

**Pairing with one computer** is the other way, and what brings contact sheets to a tablet: turn on **Settings → iPhone and iPad** on the computer, choose **Pair an iPhone or iPad** and scan the code with the phone. They sync over your own Wi-Fi, and **Sync iPhone** on the top line shows how many changes are waiting. For syncing from anywhere, **cloud sync** is optional and off by default. It works through one small file on a website of your own, and messages are encrypted with a key only your phone and computer have. There's no Glassine account, and cloud sync never sends your scans. See [`relay/`](relay/README.md).

The app isn't on the App Store yet. It's being tested now: see [Be a tester](#be-a-tester). Developers can also install it from Xcode on a Mac: see [`ios/`](ios/README.md).

### Android app
The same shot logger for Android 9 or later, on phones and tablets, with film backs, the light meter, long exposure timer, CSV export, a widget and one-tap logging. Use it on its own, or pair it with your computer and sync over your own Wi-Fi or with cloud sync, or keep one log on all your devices through your own website. Every change is saved on the phone first, and it uses none of Google's services, so it works on phones without them too.

On a **tablet**, lists and details sit side by side, and **Sheets** shows your scanned rolls to mark up with a pen, with the same marks as the iPad. A test version is out now: **[download it](https://lukeymorris.com/glassine-download.html#android)**, or see [Be a tester](#be-a-tester). You can also build it yourself from [`android/`](android/README.md).

### Expired film helper
When you load an expired roll, Glassine works out how many years past expiry it is and suggests a shot ISO using the usual rule of thumb (about one stop over per decade). The suggestion is pre-filled and you can change it.

![Loading an expired roll of Velvia 50 suggests ISO 16](docs/screenshots/load-expired.png)

### Shot logger
Built for speed: big buttons for lens, aperture (full or half stops) and shutter speed, a note, then **Save → next**. The next frame keeps the same lens, aperture and shutter, so most frames take one or two taps. The time is recorded automatically, and everything can be edited later.

**Quick Shot** logs a frame with one tap, using the last lens, aperture and shutter speed, and has an **Undo**. Those carried-over settings are marked *assumed*, and an assumed aperture or shutter speed isn't written to your scans until you confirm it.

For each frame you can also keep the **focus distance** and **exposure mode**, and log a **double exposure** as a second shot on the same frame. If a lens has unusual aperture stops, list them under **Gear → Lenses** and the logger shows those. Film in another format, like Minox or 110, goes under **Gear → Film formats**.

If your camera has a speed or stop that isn't in the lists, choose **Other…** and type it, like 1/50 or f/3.5. It stays there for the rest of the roll.

Does your camera take **film backs**? Turn on **Takes film backs** under **Gear → Cameras**, and it can hold more than one roll. Each gets a letter, and the logger switches between them. The lens carries over from the last shot on the camera, and the aperture and shutter speed from the last shot on that back.

Moved a part-shot roll to another camera? Use **Move…** and each frame keeps the camera it was shot with.

Logging is optional. For a camera you never log with, set it to **Whole roll only** under Gear. A roll you shot without notes can still be scanned and tagged with the roll's details.

<p align="center"><img src="docs/screenshots/logger.png" alt="Shot logger" width="720"></p>

### Scan ingest
Point a roll at its folder. Glassine lists the images in natural order (`DSCF2.jpg` before `DSCF10.jpg`) and matches file *n* to frame *n*.

- An **offset** handles blank leader frames or a missed first frame.
- **Per-file overrides** handle doubles and skips.
- Thumbnails let you check the mapping before you save.
- If you didn't log the roll, frames are created from the files.
- **Scan recipes**: save the light levels, camera, lens and exposure that worked for a film. Glassine suggests the recipe the next time you scan that film, keeps it with the roll and writes it into the scans. Manage them under **Gear → Scan recipes**.
- **File names** (optional): rename the scans after the roll and frame, like `2026-014_22.jpg`. You see every new name first, and you can put the original names back.

![Matching scans to frames](docs/screenshots/scan-ingest.png)

### Your rolls and their photos
**Rolls** is the one place for your film and your scans. See it as a **List**, as **Covers** with each roll's best photo, on the **Light table** by stage, or as **Folders** on your disk. The Library that was a page of its own before 1.6 is now part of it.

Open a roll and its contact sheet shows every scan as cut film. Click a photo to fill the window with it, then swipe or use the arrow keys to move through the roll. To work on photos, tick them, choose **Select**, or shift- or ⌘-click. A panel opens beside the film:

- **Ratings and picks**: press 1 to 5 for stars, P to pick and X to reject, then filter by them. The other frames fade, so the strips stay whole. **Write ratings** puts them into the files for Lightroom.
- **Edit metadata**: lens, location, date, filters and notes for the photos you selected. **Save and write** puts it straight into the files. Camera, film and lab belong to the whole roll and are in its **Details** tab.
- **Edit several frames together** in a roll's Frames tab too, which also covers frames without scans. There, **Delete details** clears what was logged for the frames you picked, with Undo. The frames, their scans and ratings stay.
- **Sync** rescans the photos folder. New images in a roll's folder are added to that roll and matched to frames the same way as the existing ones. Files that have gone missing are listed, and folders of images that don't belong to a roll yet are offered for **Add to a roll**.

![Rolls as covers](docs/screenshots/covers.png)

![Selecting photos on a contact sheet](docs/screenshots/select.png)

### Stats, comparisons and the map
- **Stats**: rolls per year, cost per frame, and your most-used film, cameras and lenses.
- **Compare film**: the same film side by side across cameras, ISOs or labs.
- **Map**: every frame that has a location. A frame also shows its own small map when you open it, on the computer and in the iPhone app. On the computer, map images come from OpenStreetMap, so it can see which area you look at. Your photos and notes aren't sent.
- **Change location** on a frame, in the viewer's Details or the contact sheet's panel, opens a map to correct where it was taken. Drag it, click a spot, search for a place or copy another frame on the roll.
- **Place search**: start typing in any Location field to find a town, city or suburb. These come with the app and work offline. For a street or landmark, press Enter to search the whole map, which sends what you typed to OpenStreetMap. Choosing a place also puts the frames on the map and its coordinates in your scans, but never replaces a GPS point. You can still type anything you like.

![Stats](docs/screenshots/stats.png)

### Editing scans
Fill the window with a frame and choose **Edit**. What you change shows as you change it, in Glassine's thumbnails and contact sheets too, and the scan's file stays as it is.

- **Light**: exposure, contrast, highlights, shadows and a tone curve.
- **Colour**: temperature, tint and saturation, or black and white with a cool to warm tone.
- **Detail**: sharpening and grain. Click the picture to see it close up.
- **Crop**: straighten, crop to a shape, turn and flip.
- **Looks**: save an edit under a name and use it on any frame. **Copy to other frames** does the rest of the roll at once.
- **Export** saves finished copies as JPEG or 16-bit TIFF, with the film camera, lens and film written in. They go in an **Edited** folder beside the scans.

It's for finishing scans. It doesn't turn negatives into positives or remove dust. A raw scan is edited from the preview picture inside it, so scan to TIFF or JPEG for the best copies.

### Contact sheets and sleeve labels
- **Click a frame** on a roll's contact sheet to fill the window with it. Swipe or use the arrow keys for the next one, rate it, and choose **Details** for its settings and metadata.
- **Export contact sheet** saves a roll as a PDF or an image, with your settings and notes under each frame. Marks drawn on a tablet are included, and you can turn them off.
- **Sleeve labels** print on common label sheets with a QR code. Use **Scan a label** with your computer's camera to open the roll, or scan it with another device that has Glassine installed.
- **Negative finder**: give a roll a binder and page, and it shows on the roll, its label and its contact sheet.

### Light and dark mode
Follows your computer's setting by default. Choose Light or Dark in **Settings → Appearance**, or switch with the button at the right of the top line. The accent colour marks what's selected or needs you, and can be Yellow, Green, Red or Purple. The same settings choose the **start page**: where Glassine opens, and where clicking its logo takes you.

### Import from a lab
Got your scans back by email? Download them, then **Rolls → Import scans** (or drag the folder or `.zip` onto the Rolls page). Glassine copies the images into a year folder inside your photos folder, keeping the name the lab or you gave the download, files them under the roll you logged (or a new one, for rolls you never logged) and marks it scanned. If the download has `JPEG/` and `TIFF/` subfolders, you choose which to import. The download itself is left as it is, and existing files are never overwritten.

**Many rolls at once:** when several folders in your photos folder aren't in a roll yet, **Rolls → Folders → Add all to rolls** files them together, one roll each. For folders elsewhere, use **Import scans → Choose a folder of rolls**. Glassine reads each folder's name, so `25 - Sunny16 Lab PH - Leica M4 - Agfa 200` fills in the lab, camera and film for you to check. It runs in the background, and the bar at the bottom of the window shows how far it is.

Folders always show their own names under **Rolls → Folders**. Use the pencil next to a folder's name to rename it on disk; its rolls and scans stay linked.

<p align="center"><img src="docs/screenshots/import.png" alt="Import dialog" width="520"></p>

### Metadata write-back
**Preview** shows, file by file, exactly which tags will be set and which will be cleared. **Write** updates the whole roll in one batch and reports each file's result.

![Metadata preview](docs/screenshots/metadata.png)

What gets written:

| From | Tags |
|---|---|
| Camera | `Make`, `Model`, `SerialNumber` if you've entered one |
| Lens | `LensMake`, `LensModel`, `XMP-aux:Lens`, `LensSerialNumber`, `FocalLength` and `FocalLengthIn35mmFormat` (the frame's lens, else the roll's, else the camera's default) |
| Frame | `FNumber`, `ApertureValue`, `ExposureTime`, `ExposureCompensation` |
| Roll | `ISO` (the ISO you shot at) |
| Time | `DateTimeOriginal`, `CreateDate`, `XMP:DateCreated` (only `XMP:DateCreated` if you know the day but not the time) |
| Rating | `XMP:Rating`, and the pick flag for Lightroom Classic |
| Location | GPS latitude/longitude (the frame's, else the place chosen for the roll); the place name in `XMP-iptcCore:Location` (Lightroom's *Sublocation*), from the frame or else the roll |
| Note | `XMP-dc:Description`, `ImageDescription` |
| Keywords | `film:Kodak Portra 400`, `roll:2026-002`, `camera:Olympus XA`, `process:C-41`, `type:colour`, `lab:…`, `scanned:…` |
| Film fields | Custom `XMP-film` namespace: stock, box ISO, shot ISO, process, format, roll code, frame number, lab, dev notes, scan setup, scanned by, location, expired |

The scanning camera's leftovers are **removed** so they can't mislead: maker notes, its own lens make, serial numbers and 35mm-equivalent focal length, flash, exposure program, metering mode and similar. If a value is unknown (a Bulb exposure, say), the old value is cleared rather than left behind.

**Raw files are never changed.** For a raw scan (`.raf`, `.cr3`, `.nef`, `.arw` and others) the same details go into an `.xmp` file beside it, which Lightroom and most raw editors read. Anything an editor already keeps in that file stays. When a raw file and a JPEG, TIFF or DNG have the same name, Glassine shows the finished one and keeps the raw with it when you rename.

**Your original EXIF is never lost.** Before the first write to any file, Glassine saves the file's full original metadata in its database. To see it, open the frame and choose **Details**, then **Original EXIF**.

![A frame filling the window, with its details and the saved original EXIF](docs/screenshots/scan-detail.png)

### Browse and search
- Filter rolls by status, film, camera, year and type, and click a heading to sort. From a roll, the trail at the top goes back to the list as you left it.
- **Export CSV** saves the shot log as a spreadsheet, one line for each exposure, with the serial numbers of the camera and lens in the last columns: the rolls you've filtered, or a single roll from its **⋯** menu.
- Full history of every status change.
- Click a date to correct it: on a roll, in its history, in the lists, or on a frame. **Undo** puts the old date back.
- Search across roll notes, frame notes, dev notes, labs and film names.

![Rolls list](docs/screenshots/rolls.png)

![Search finds frames by their notes](docs/screenshots/search.png)

## Install

**[Download the latest release](https://github.com/lukey-morris/Glassine/releases/latest)** and pick the file for your system:

| System | File |
|---|---|
| macOS (Apple silicon) | `Glassine-<version>-mac-arm64.dmg` |
| Windows (64-bit) | `Glassine-<version>-win-x64.exe` |
| Linux (64-bit) | the `.AppImage` (any distro) or the `.deb` (Debian, Ubuntu) |

ExifTool comes bundled, so there's nothing else to install. **Settings → About** shows the ExifTool version in use.

### First launch

**macOS**: open the `.dmg` and drag **Glassine** to **Applications**. The app is signed and notarized by Apple, so it opens like any other app.

**Windows**: the installer isn't signed with a Microsoft certificate yet. If SmartScreen says "Windows protected your PC", click **More info → Run anyway**.

**Linux**: make the AppImage executable (`chmod +x Glassine-*.AppImage`) and run it, or install the `.deb` with `sudo apt install ./Glassine-*.deb`.

### Updating
Glassine checks GitHub for new versions, downloads them and asks before restarting to install. You can check by hand or turn this off in **Settings → Updates**. If an update changes your library's format, Glassine backs the library up first.

Your rolls carry over between versions. On Linux, updating the `.deb` may ask for your password.

## Be a tester

The iPhone, iPad and Android apps are being tested now:

- **iPhone and iPad**: a TestFlight beta, waiting on Apple's review before outside testers can join.
- **Android phones and tablets**: **[download the test version](https://lukeymorris.com/glassine-download.html#android)** (Android 9 or later), also on [GitHub](https://github.com/lukey-morris/Glassine/releases/tag/android-1.3.2-9). On your phone, allow installing from your browser when it asks. Test versions don't update themselves, so check back for new ones. Google Play comes later.

The iPhone and iPad link will go here as soon as it's available. If you'd like to test before then, email **glassine@lukeymorris.com** and say which devices you have, or say so in [Discussions](https://github.com/lukey-morris/Glassine/discussions). Bug reports are especially welcome: [open an issue](https://github.com/lukey-morris/Glassine/issues).

## Getting started

1. **Choose your photos folder.** On first launch Glassine asks for the folder that holds your scans, with one subfolder per roll:
   ```
   Film/
     2026/
       2026-014_Portra400/
         DSCF4101.JPG …
       2026-015_HP5/
   ```
   Scans are stored relative to this folder, so you can move the library or the drive and just point Glassine at the new location in **Settings**.
2. **Add your gear** under **Gear**: cameras, lenses and any film stocks that are missing. A camera's *EXIF Make/Model* is what Lightroom will show, e.g. Make `Nikon`, Model `FM2`.
3. **Add a purchase** under **Inventory**.
4. **Load a roll** from **Cameras**. It gets a roll code (`2026-001`, `2026-002`, …) and your shot ISO.
5. **Log frames** as you shoot, then **Finish roll**.
6. Move the roll along as it goes to the lab and comes back, using the buttons on the roll page.
7. **Rolls → Import scans** brings in the lab's scans (or, for scans already in your photos folder, the roll's **Scans tab**: pick the folder, check the matching and save).
8. **Metadata tab**: preview, then write. Import into Lightroom or digiKam and the film camera, lens and keywords are there.

### What Glassine touches
Glassine never moves or deletes your folders or images. It changes your files in four ways only, and only when you ask:

- **Import** copies images into a new folder inside your photos folder. It never overwrites a file, and the folder or `.zip` you imported from is left as it is.
- **Write** updates the metadata of the original files, after saving their original EXIF in the database. For raw files it writes an `.xmp` file beside them instead.
- **Rename** (optional) names a roll's scans after the roll and frame. It never overwrites a file, and it can be undone.
- **Export** from the editor saves new copies in an **Edited** folder beside the scans. It never overwrites a file, and editing by itself changes no files.

### Your data
Everything is in one SQLite file, `glassine.db`, in the app's data folder (the path is shown in **Settings**):

| OS | Location |
|---|---|
| macOS | `~/Library/Application Support/Glassine/` |
| Windows | `%APPDATA%\Glassine\` |
| Linux | `~/.config/Glassine/` |

Glassine backs this file up every day it's open and keeps the last 30 days. **Settings → Backups** restores any of them in one click, and backs up what you have now first. Backups don't include the photos themselves. They start on the same disk as the library, so choose a folder in iCloud Drive or on a NAS to be safe if the disk fails.

## Roadmap

**Coming next**
- **iPhone and iPad app**: being tested now, with a public TestFlight beta once Apple approves it, then the App Store. No date yet. Want to help? See [Be a tester](#be-a-tester).
- **Android app** for phones and tablets: a [test version](https://lukeymorris.com/glassine-download.html#android) is out now, then Google Play.

**Later**
- Signed Windows builds, so SmartScreen stops warning.
- An Intel Mac build.

**If there's interest**
- **Hosted cloud sync**: turn on sync without a website of your own. See the [plan](docs/ideas/hosted-sync.md).
- **Development log** for home developers: developer, dilution, time, temperature and agitation per roll, and the age of each chemistry batch.

Ideas and requests are welcome in [Discussions](https://github.com/lukey-morris/Glassine/discussions).

## Development

Needs Node 22.13+ and `exiftool` on your PATH (`brew install exiftool`, `apt install libimage-exiftool-perl`).

```sh
npm install
npm start                  # build the UI and open the app
npm test                   # API tests, including real ExifTool writes

# run the pieces separately
PHOTOS_DIR=~/Pictures/Film npm run dev:server    # API on 127.0.0.1:47311
npm run dev:web                                   # UI on :5173 with hot reload

npm run dist:mac           # or dist:win / dist:linux → release/
```

```
desktop/   Electron shell: starts the API on 127.0.0.1, opens the window, native
           folder picker, finds ExifTool. The only platform-specific code.
server/    Fastify API, SQLite (built-in node:sqlite), migrations + film stock seed,
           ExifTool wrapper (one long-lived -stay_open process, argfile per file)
web/       React + Vite UI
ios/       iPhone and iPad app (SwiftUI); see ios/README.md
android/   Android app (Kotlin, Jetpack Compose); see android/README.md
relay/     The optional cloud sync file for your own website
scripts/   Build helpers, e.g. fetch-exiftool.js bundles ExifTool for each platform
assets/    Icon and social preview sources
docs/      Screenshots, Mac signing setup, ideas
```

Because it uses Node's built-in SQLite, there are no native modules to rebuild per platform. (`sharp`, used for thumbnails, ships prebuilt binaries for all three.) Schema changes go in `server/src/migrations.js` as a new numbered migration. CI runs the tests and builds all three platforms on every push.

### Releasing

```sh
npm version 0.2.0 -m "Release %s"   # bumps package.json and tags v0.2.0
git push --follow-tags
```

The tag starts the **Release** workflow: it runs the tests, builds macOS, Windows and Linux, and attaches the installers, a `SHA256SUMS.txt` and release notes (install steps plus the changes since the last tag) to a **draft** release. Check it on the [Releases page](https://github.com/lukey-morris/Glassine/releases) and click **Publish**. A tag with a hyphen, such as `v0.2.0-beta.1`, is published as a pre-release. The tag must match the version in `package.json`, which `npm version` takes care of.

To rebuild an existing tag, run the Release workflow from the Actions tab and enter the tag. The install steps in the notes come from `.github/release-notes.md`.

Mac builds are signed and notarized automatically once the Apple secrets are added to the repository. [docs/mac-signing.md](docs/mac-signing.md) walks through the one-time setup.

## Free, open source and ad-free

I got tired of needing a subscription for everything, or putting up with ads and limited features. Glassine is free, and I'm hoping to keep it that way forever. If anything ever costs money, it would be an optional extra that costs money to run, such as cloud hosting.

## How it's made

I didn't hand-code this. AI tools have been integral to building Glassine. I decide what it should do, cross-check the work and test it myself. If something looks wrong, please say so.

## How you can help

Test it, use it, share it, and try to break it. To try the phone and tablet apps early, see [Be a tester](#be-a-tester). [Open an issue](https://github.com/lukey-morris/Glassine/issues) for a bug, or to tell me what you'd like to see next.

Donations are always welcome too. If Glassine has saved you some time, you can [leave a tip on Ko-fi](https://ko-fi.com/lukeymorris).

## License

[MIT](LICENSE) © 2026 Luke Morris

Place names: [GeoNames](https://www.geonames.org), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Map: [OpenFreeMap](https://openfreemap.org) © [OpenMapTiles](https://openmaptiles.org). Map data and map search: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.
