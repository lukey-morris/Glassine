# Glassine

A desktop app for film photography (macOS first; Windows and Linux builds too). One record per physical roll, from purchase to archive:

1. **Inventory**: every roll you own, with expiry badges and costs.
2. **Shot logging**: a quick per-frame log (lens, aperture, shutter, note, time).
3. **Scan catalogue + metadata write-back**: match the scans in each roll's folder to frames, then write the real camera, lens, exposure and film data into the files with ExifTool, overwriting the digitising camera's EXIF (the original is kept in the database first).

Everything runs locally. Your library is a SQLite file; your scans stay where they are.

```
in_stock → loaded → exposed → at_lab → developed → scanned
                              (at_lab is skipped for home development)
```

## Install

Download the latest build from the **Actions** tab (CI run → Artifacts):

| Platform | File |
|---|---|
| macOS (Apple silicon) | `Glassine-macOS` → `.dmg` |
| Windows | `Glassine-Windows` → setup `.exe` |
| Linux | `Glassine-Linux` → `.AppImage` or `.deb` |

The builds are **not code-signed yet**:

- **macOS**: the first time, right-click Glassine in Applications → **Open** → **Open**. If macOS says the app is damaged, run `xattr -cr /Applications/Glassine.app` once.
- **Windows**: SmartScreen may warn; choose **More info → Run anyway**.

ExifTool is bundled (Perl version on macOS/Linux, which uses the system Perl; standalone `.exe` on Windows). **Settings → About** shows the ExifTool version it found.

## First run: choose your photos folder

On first launch Glassine asks for your **photos folder**: the folder that holds one subfolder per roll, e.g.

```
Film/
  2026/
    2026-014_Portra400/
      DSCF4101.JPG …
    2026-015_HP5/
```

Scan paths are stored relative to this folder, so you can move the library (or plug the drive into another machine) and just point Glassine at the new location in **Settings**. Glassine never creates, renames or deletes folders or files; the only thing it changes is metadata inside scan files when you click **Write**.

The library database lives in the app's data folder (shown in Settings): `~/Library/Application Support/Glassine/glassine.db` on macOS, `%APPDATA%\Glassine` on Windows, `~/.config/Glassine` on Linux. Back up `glassine.db*`.

## Using it

- **Gear**: add cameras (their EXIF Make/Model is what Lightroom will show), lenses and any film stocks missing from the ~30 seeded ones.
- **Inventory → Add purchase**: one entry creates N rolls with the same expiry, price and storage.
- **Cameras**: one card per camera. *Load roll* lists in-stock rolls of the camera's format, oldest expiry first, assigns the roll code (`YYYY-NNN`, sequential per year) and pre-fills shot ISO. Expired film gets a prompt with a suggested ISO (about 1 stop per decade past expiry; a rule of thumb only).
- **Log frame**: tap lens, aperture (½ stops optional), shutter, add a note, *Save → next*. The next frame carries over lens/aperture/shutter.
- **Roll page**: lifecycle buttons (each step records a dated event), frames table, details form for correcting any field or status, history.
- **Scans tab**: browse to the roll's folder, check the mapping (file *n* → frame *n* + offset; per-file override; blank = skip), save. Rolls with no logged frames get frames created from the files.
- **Metadata tab**: *Preview tags* shows exactly what will be set and cleared per file; *Write* runs the batch and reports per-file success or failure.
- **Contact sheet**, **Rolls** filters (status, film, camera, year, type) and **Search** across roll, frame and dev notes.

An iPhone logger that syncs to the desktop app is planned. The frame API (`POST /api/rolls/:id/frames` with a client-generated `client_id`, idempotent) is the sync contract for it.

## Metadata write-back

ExifTool runs as one long-lived `-stay_open` process; each file is one `-@` argfile command (no shell, no process per tag). Before the first write to a file, `exiftool -j -G` output is stored in `scan_file.original_exif` and never overwritten.

Written: `Make`/`Model`, `LensModel` + `XMP-aux:Lens`, `FocalLength`, `FNumber`/`ApertureValue`, `ExposureTime`, `ExposureCompensation`, `ISO` (shot ISO), `DateTimeOriginal`/`CreateDate`/`XMP:DateCreated` (frame time, else roll load time), GPS, `XMP-dc:Description`/`ImageDescription` (frame note), keywords in `XMP-dc:Subject` + `IPTC:Keywords` (`film:`, `roll:`, `camera:`, `process:`, `type:`, `lab:`), and the custom `XMP-film` namespace (`server/exiftool.config`, namespace `https://glassine.local/ns/1.0/`).

Every write also clears values that would otherwise describe the scanning camera: maker notes, `LensMake`, `LensSerialNumber`, `SerialNumber`, `FocalLengthIn35mmFormat`, `Flash`, `ExposureProgram`, `MeteringMode`, `LensInfo`, `ShutterSpeedValue`, `BrightnessValue`, `MaxApertureValue`, `SensitivityType`, `RecommendedExposureIndex`. Fields with no data (for example shutter `B`, or no GPS) are cleared rather than left with the scanning camera's value. If a frame has no lens, the camera's default lens is used.

## How it's built

```
desktop/   Electron shell: starts the API on 127.0.0.1:47311, opens the window,
           native folder picker, finds ExifTool. The only platform-specific code.
server/    Fastify API, SQLite (built-in node:sqlite) migrations + seed, ExifTool wrapper
web/       React + Vite UI
scripts/   fetch-exiftool.js (bundles ExifTool per platform at build time)
```

Using the built-in `node:sqlite` means there are no native modules to rebuild per platform (sharp ships prebuilt binaries for all three).

### Development

Needs Node 22.13+ and `exiftool` on the PATH (`brew install exiftool`).

```sh
npm install
npm start                 # build the UI and open the Electron app
npm test                  # API tests incl. real ExifTool writes

# or run the pieces separately
PHOTOS_DIR=~/Pictures/Film npm run dev:server   # API on :47311
npm run dev:web                                  # Vite on :5173, proxies /api

npm run dist:mac          # or dist:win / dist:linux → release/
```

Schema changes go in `server/src/migrations.js` as a new numbered migration.

## Decisions on the open questions (easy to change)

- **Folders**: read only; Glassine never creates or renames them.
- **Originals vs copies**: writes to originals, with the original EXIF backed up in the database.
- **Formats**: 35mm, 120, sheet and half frame.
- **Barcode scanning**: not in v1.
