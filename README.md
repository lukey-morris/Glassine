# Glassine

Self-hosted film photography app. One record per physical roll, from purchase to archive:

1. **Inventory**: every roll you own, with expiry badges and costs.
2. **Shot logging**: a fast, offline-capable mobile log of each frame.
3. **Scan catalogue + metadata write-back**: match camera-scan files to frames, then write the real camera, lens, exposure and film data into the files with ExifTool, overwriting the digitising camera's EXIF (the original is kept in the database first).

Single user, single container, SQLite. No Immich or Lightroom dependency.

```
in_stock → loaded → exposed → at_lab → developed → scanned
                              (at_lab is skipped for home development)
```

## Run it (Docker Compose)

```sh
git clone https://github.com/morris-industries/neg-sleeve glassine && cd glassine
# edit docker-compose.yml: photos path, user, TZ
docker compose up -d --build
```

Open `http://<host>:8080`.

| Volume | What |
|---|---|
| `/data` | `glassine.db` (SQLite, WAL) and `thumbs/` (JPEG preview cache). Back up `glassine.db*`. |
| `/photos` | The scan library. Mount it **read-write**: write-back edits files in place. All paths in the DB are relative to `/photos`. |

Environment: `PORT` (8080), `DATA_DIR` (/data), `PHOTOS_DIR` (/photos), `TZ` (local time for frame timestamps and roll codes).

### TrueNAS Scale ("Valkyrie")

- Run it as a Custom App, or with Compose from a shell. Point `/photos` at the dataset holding the scans, e.g. `/mnt/tank/photos:/photos`.
- Set `user:` to a uid:gid that can write that dataset (TrueNAS `apps` is `568:568`). `/data` must be writable by the same user.
- **Put it behind the reverse proxy with HTTPS.** Browsers only allow the service worker (offline mode, install to home screen) and GPS on HTTPS or `localhost`. Over plain `http://<ip>:8080` the app still works, but without offline logging or location.
- There is no in-app auth in v1. Keep it on the LAN or behind the proxy's auth. `server/src/auth.js` is the single hook for adding it later.

## Using it

- **Gear**: add cameras (their EXIF Make/Model is what Lightroom will show), lenses and any film stocks missing from the ~30 seeded ones.
- **Inventory → Add purchase**: one entry creates N rolls with the same expiry, price and storage.
- **Cameras**: one card per camera. *Load roll* lists in-stock rolls of the camera's format, oldest expiry first, assigns the roll code (`YYYY-NNN`, sequential per year) and pre-fills shot ISO. Expired film gets a prompt with a suggested ISO (about 1 stop per decade past expiry; a rule of thumb only).
- **Log frame** (phone): tap lens, aperture (½ stops optional), shutter, add a note, *Save → next*. The next frame carries over lens/aperture/shutter. Time and GPS are captured automatically and are editable. Works in airplane mode: writes queue in IndexedDB and sync when back online, without duplicates (each frame has a client-generated id and the server upserts on it).
- **Roll page**: lifecycle buttons (each step records a dated event), frames table, details form for manual correction of any field or status, history.
- **Scans tab**: browse to the roll's folder under `/photos`, then check the mapping (file *n* → frame *n* + offset; per-file override; blank = skip). Rolls with no logged frames get frames created from the files. Save.
- **Metadata tab**: *Preview tags* shows exactly what will be set and cleared per file; *Write* runs the batch and reports per-file success or failure.
- **Contact sheet**, **Rolls** filters (status, film, camera, year, type) and **Search** across roll, frame and dev notes.

## Metadata write-back

ExifTool runs as one long-lived `-stay_open` process; each file is one `-@` argfile command (no shell, no process per tag). Before the first write to a file, `exiftool -j -G` output is stored in `scan_file.original_exif` and never overwritten.

Written: `Make`/`Model`, `LensModel` + `XMP-aux:Lens`, `FocalLength`, `FNumber`/`ApertureValue`, `ExposureTime`, `ExposureCompensation`, `ISO` (shot ISO), `DateTimeOriginal`/`CreateDate`/`XMP:DateCreated` (frame time, else roll load time), GPS, `XMP-dc:Description`/`ImageDescription` (frame note), keywords in `XMP-dc:Subject` + `IPTC:Keywords` (`film:`, `roll:`, `camera:`, `process:`, `type:`, `lab:`), and the custom `XMP-film` namespace (`server/exiftool.config`).

Every write also clears values that would otherwise describe the scanning camera: maker notes, `LensMake`, `LensSerialNumber`, `SerialNumber`, `FocalLengthIn35mmFormat`, `Flash`, `ExposureProgram`, `MeteringMode`, `LensInfo`, `ShutterSpeedValue`, `BrightnessValue`, `MaxApertureValue`, `SensitivityType`, `RecommendedExposureIndex`, `BodySerialNumber`. Fields with no data (for example shutter `B`, or no GPS) are cleared rather than left with the Fuji value.

If a frame has no lens, the camera's default lens is used.

## Development

Needs Node 22+ and `exiftool` on the PATH.

```sh
npm run install:all
npm run dev:server        # API on :8080 using ./data and ./photos
npm run dev:web           # Vite on :5173, proxies /api
npm test                  # API tests incl. the acceptance checks (real ExifTool writes)
```

```
server/   Fastify API, SQLite migrations + seed, ExifTool wrapper, routes
web/      React + Vite PWA
```

Schema changes go in `server/src/migrations.js` as a new numbered migration.

## Decisions on the open questions (easy to change)

- **Folders**: the app only reads folders; it never creates or renames them. Suggested convention: `/photos/film/YYYY/YYYY-NNN_<Stock>/`.
- **Originals vs copies**: writes to originals, with the original EXIF backed up in the DB.
- **Formats**: 35mm, 120, sheet and half frame. Panoramic is not tracked separately.
- **Barcode scanning**: not in v1.
