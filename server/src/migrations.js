// Append-only list. Never edit a migration once released; add a new one.
export const migrations = [
  {
    version: 1,
    sql: `
CREATE TABLE film_stock (
  id INTEGER PRIMARY KEY,
  manufacturer TEXT NOT NULL,
  name TEXT NOT NULL,
  box_iso INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('bw','colour_neg','slide')),
  process TEXT NOT NULL CHECK (process IN ('C-41','E-6','BW','ECN-2')),
  notes TEXT
);

CREATE TABLE lens (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  mount TEXT,
  focal_mm REAL,
  max_aperture REAL
);

CREATE TABLE camera (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  make TEXT, model TEXT,
  format TEXT NOT NULL CHECK (format IN ('35mm','120','sheet','half_frame')),
  default_lens_id INTEGER REFERENCES lens(id) ON DELETE SET NULL,
  notes TEXT
);

CREATE TABLE film_roll (
  id INTEGER PRIMARY KEY,
  code TEXT UNIQUE,
  stock_id INTEGER NOT NULL REFERENCES film_stock(id),
  format TEXT NOT NULL,
  exposures INTEGER,
  purchased_on DATE, supplier TEXT, price_cents INTEGER,
  expires_on DATE,
  storage TEXT,
  status TEXT NOT NULL DEFAULT 'in_stock'
    CHECK (status IN ('in_stock','loaded','exposed','at_lab','developed','scanned')),
  camera_id INTEGER REFERENCES camera(id) ON DELETE SET NULL,
  loaded_on DATETIME,
  shot_iso INTEGER,
  finished_on DATETIME,
  lab TEXT,
  dev_notes TEXT,
  dev_cost_cents INTEGER,
  sent_on DATE, returned_on DATE,
  scanned_on DATE,
  scan_setup TEXT,
  folder TEXT,
  notes TEXT
);
CREATE INDEX film_roll_status ON film_roll(status);
CREATE INDEX film_roll_camera ON film_roll(camera_id);

CREATE TABLE roll_event (
  id INTEGER PRIMARY KEY,
  roll_id INTEGER NOT NULL REFERENCES film_roll(id) ON DELETE CASCADE,
  from_status TEXT, to_status TEXT NOT NULL,
  at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  note TEXT
);
CREATE INDEX roll_event_roll ON roll_event(roll_id);

CREATE TABLE frame (
  id INTEGER PRIMARY KEY,
  roll_id INTEGER NOT NULL REFERENCES film_roll(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  lens_id INTEGER REFERENCES lens(id) ON DELETE SET NULL,
  aperture REAL,
  shutter TEXT,
  exposure_comp REAL,
  taken_at DATETIME,
  lat REAL, lng REAL,
  notes TEXT,
  client_id TEXT UNIQUE,              -- client-generated id for idempotent offline sync
  UNIQUE (roll_id, number)
);

CREATE TABLE scan_file (
  id INTEGER PRIMARY KEY,
  frame_id INTEGER REFERENCES frame(id) ON DELETE SET NULL,
  roll_id INTEGER NOT NULL REFERENCES film_roll(id) ON DELETE CASCADE,
  path TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'final'
    CHECK (kind IN ('raw_scan','inverted','final')),
  original_exif TEXT,
  exif_written_at DATETIME
);
CREATE INDEX scan_file_roll ON scan_file(roll_id);
`,
  },
  {
    version: 2,
    sql: `CREATE TABLE setting (key TEXT PRIMARY KEY, value TEXT);`,
  },
  {
    // Roll-level lens and location (defaults for frames that don't set their own),
    // who scanned the roll, and a free-text location per frame.
    version: 3,
    sql: `
ALTER TABLE film_roll ADD COLUMN lens_id INTEGER REFERENCES lens(id) ON DELETE SET NULL;
ALTER TABLE film_roll ADD COLUMN location TEXT;
ALTER TABLE film_roll ADD COLUMN scanned_by TEXT;
ALTER TABLE frame ADD COLUMN location TEXT;
`,
  },
  {
    version: 4,
    sql: `
-- Library ratings. NULL = never rated here (a rating already in the file is left alone), 0 = cleared.
ALTER TABLE frame ADD COLUMN rating INTEGER CHECK (rating BETWEEN 0 AND 5);
ALTER TABLE frame ADD COLUMN flag INTEGER CHECK (flag IN (-1, 0, 1));
-- Rating and flag last written to the file ('4,1'), to know which files are behind.
ALTER TABLE scan_file ADD COLUMN rating_written TEXT;

-- Exposure fields carried over by Quick Shot and not confirmed yet, e.g. 'lens_id,aperture,shutter'.
ALTER TABLE frame ADD COLUMN assumed TEXT;
ALTER TABLE frame ADD COLUMN filter TEXT;

-- 'roll_only' rolls aren't expected to have logged frames. The camera holds the default.
ALTER TABLE film_roll ADD COLUMN log_mode TEXT NOT NULL DEFAULT 'frames' CHECK (log_mode IN ('frames','roll_only'));
ALTER TABLE camera ADD COLUMN log_mode TEXT NOT NULL DEFAULT 'frames' CHECK (log_mode IN ('frames','roll_only'));

-- Where the negatives are filed.
ALTER TABLE film_roll ADD COLUMN binder TEXT;
ALTER TABLE film_roll ADD COLUMN binder_page TEXT;
ALTER TABLE film_roll ADD COLUMN binder_note TEXT;
-- File name before Glassine renamed the scan (NULL = never renamed).
ALTER TABLE scan_file ADD COLUMN original_name TEXT;

-- Only for rolls that moved between cameras: each row's camera shot from start_frame up to
-- the next row's start_frame. Rolls without rows were shot entirely in film_roll.camera_id.
CREATE TABLE roll_camera (
  id INTEGER PRIMARY KEY,
  roll_id INTEGER NOT NULL REFERENCES film_roll(id) ON DELETE CASCADE,
  camera_id INTEGER NOT NULL REFERENCES camera(id),
  start_frame INTEGER NOT NULL CHECK (start_frame >= 1),
  loaded_on DATETIME,
  UNIQUE (roll_id, start_frame)
);

-- Remind when this many rolls or fewer are left (NULL = the general setting, 0 = never).
ALTER TABLE film_stock ADD COLUMN low_at INTEGER;

-- Original EXIF of files that a restored backup doesn't know were already tagged.
CREATE TABLE original_exif_archive (path TEXT PRIMARY KEY, original_exif TEXT NOT NULL);
`,
  },
  {
    // A point on the map for the roll's place, used by frames that have no place or point of their own.
    // place_point = 1: the frame's point came from choosing its place, not from GPS or by hand.
    version: 5,
    sql: `
ALTER TABLE film_roll ADD COLUMN lat REAL;
ALTER TABLE film_roll ADD COLUMN lng REAL;
ALTER TABLE frame ADD COLUMN place_point INTEGER;
`,
  },
  {
    // What each film box barcode holds, learned the first time the box is added to stock.
    version: 6,
    sql: `
CREATE TABLE film_barcode (
  code TEXT PRIMARY KEY,
  stock_id INTEGER NOT NULL REFERENCES film_stock(id) ON DELETE CASCADE,
  format TEXT NOT NULL,
  exposures INTEGER,
  pack INTEGER NOT NULL DEFAULT 1 CHECK (pack >= 1)
);
CREATE INDEX film_barcode_stock ON film_barcode(stock_id);
`,
  },
  {
    // iPhone app: paired phones, purchases already received from them, and a reference photo per frame.
    version: 7,
    sql: `
CREATE TABLE sync_device (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  paired_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen DATETIME
);
CREATE TABLE sync_op (id TEXT PRIMARY KEY, at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);
ALTER TABLE frame ADD COLUMN photo TEXT; -- file name in the app's reference-photos folder
`,
  },
  {
    // Gear you've sold or put away stays on its rolls but leaves the lists. A serial number tells two of the same apart.
    version: 8,
    sql: `
ALTER TABLE camera ADD COLUMN serial TEXT;
ALTER TABLE camera ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
ALTER TABLE lens ADD COLUMN serial TEXT;
ALTER TABLE lens ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
`,
  },
  {
    // Scan recipes, a second exposure on the same frame, focus distance and exposure mode,
    // lenses with their own aperture stops, film formats of your own, and iCloud syncing.
    version: 9,
    sql: `
CREATE TABLE scan_recipe (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  stock_id INTEGER REFERENCES film_stock(id) ON DELETE SET NULL, -- NULL = any film
  red REAL, green REAL, blue REAL, white REAL,
  camera TEXT, lens TEXT, aperture REAL, shutter TEXT, iso INTEGER,
  notes TEXT
);
-- film_roll.scan_setup keeps the recipe as it was when the roll was scanned; this says which one it was.
ALTER TABLE film_roll ADD COLUMN scan_recipe_id INTEGER REFERENCES scan_recipe(id) ON DELETE SET NULL;

ALTER TABLE frame ADD COLUMN focus TEXT;          -- metres, or 'inf'
ALTER TABLE frame ADD COLUMN exposure_mode TEXT;  -- see exposure.js

-- The second and later exposures of a multiple exposure. The first one is the frame itself.
CREATE TABLE exposure (
  id INTEGER PRIMARY KEY,
  frame_id INTEGER NOT NULL REFERENCES frame(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL UNIQUE,
  lens_id INTEGER REFERENCES lens(id) ON DELETE SET NULL,
  aperture REAL, shutter TEXT, exposure_comp REAL,
  focus TEXT, exposure_mode TEXT, filter TEXT,
  taken_at DATETIME, lat REAL, lng REAL,
  notes TEXT
);
CREATE INDEX exposure_frame ON exposure(frame_id);

ALTER TABLE lens ADD COLUMN apertures TEXT; -- its own stops, '2,2.9,4.5'. NULL = the standard ones

CREATE TABLE film_format (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE, -- what film_roll.format and camera.format hold
  width_mm REAL, height_mm REAL,
  exposures INTEGER
);
-- camera.format only allowed the built-in formats. Rebuilding the table would unlink its rolls, so swap the column.
ALTER TABLE camera RENAME COLUMN format TO old_format;
ALTER TABLE camera ADD COLUMN format TEXT NOT NULL DEFAULT '35mm';
UPDATE camera SET format = old_format;
ALTER TABLE camera DROP COLUMN old_format;

-- Changes that came through iCloud can arrive again much later, so frames are remembered too.
ALTER TABLE sync_op ADD COLUMN client_id TEXT;
`,
  },
  {
    version: 10,
    // The Map and search look up each frame's scan. Without this, that reads every scan for every frame.
    sql: 'CREATE INDEX scan_file_frame ON scan_file(frame_id);',
  },
  {
    // Marks drawn on the contact sheet with an iPad, one JSON list per frame. See sync/marks.js.
    version: 11,
    sql: `
ALTER TABLE frame ADD COLUMN marks TEXT;
ALTER TABLE frame ADD COLUMN marks_at INTEGER; -- when they were drawn, in milliseconds
`,
  },
  {
    // Edits to scans and saved looks, each as JSON. What they hold: develop.js. The files themselves are never changed.
    version: 12,
    sql: `
CREATE TABLE scan_edit (
  scan_id INTEGER PRIMARY KEY REFERENCES scan_file(id) ON DELETE CASCADE,
  edit TEXT NOT NULL
);
CREATE TABLE look (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  settings TEXT NOT NULL
);
`,
  },
  {
    // Cameras with film backs hold a roll in each, told apart by a letter. See cameras.js.
    version: 13,
    sql: `
ALTER TABLE camera ADD COLUMN backs INTEGER NOT NULL DEFAULT 0;
ALTER TABLE film_roll ADD COLUMN back TEXT; -- 'A', 'B'… while it's in a camera with backs. A finished roll keeps the one it had
ALTER TABLE lens ADD COLUMN make TEXT;
`,
  },
  {
    // One log shared by several devices. See docs/sync.md and sync/shared.js.
    version: 14,
    sql: `
-- Which row is which item. local is emptied when the row is deleted, which is how that's noticed: an id can be used again.
CREATE TABLE sync_uid (type TEXT NOT NULL, uid TEXT NOT NULL, local, PRIMARY KEY (type, uid));
CREATE INDEX sync_uid_local ON sync_uid(type, local);
CREATE TABLE sync_log (key TEXT PRIMARY KEY, value BLOB);
CREATE TRIGGER sync_gone_camera AFTER DELETE ON camera BEGIN UPDATE sync_uid SET local = NULL WHERE type = 'camera' AND local = OLD.id; END;
CREATE TRIGGER sync_gone_lens AFTER DELETE ON lens BEGIN UPDATE sync_uid SET local = NULL WHERE type = 'lens' AND local = OLD.id; END;
CREATE TRIGGER sync_gone_stock AFTER DELETE ON film_stock BEGIN UPDATE sync_uid SET local = NULL WHERE type = 'stock' AND local = OLD.id; END;
CREATE TRIGGER sync_gone_roll AFTER DELETE ON film_roll BEGIN UPDATE sync_uid SET local = NULL WHERE type = 'roll' AND local = OLD.id; END;
CREATE TRIGGER sync_gone_frame AFTER DELETE ON frame BEGIN UPDATE sync_uid SET local = NULL WHERE type = 'frame' AND local = OLD.id; END;
CREATE TRIGGER sync_gone_exposure AFTER DELETE ON exposure BEGIN UPDATE sync_uid SET local = NULL WHERE type = 'exposure' AND local = OLD.id; END;
CREATE TRIGGER sync_gone_format AFTER DELETE ON film_format BEGIN UPDATE sync_uid SET local = NULL WHERE type = 'format' AND local = OLD.id; END;
CREATE TRIGGER sync_gone_barcode AFTER DELETE ON film_barcode BEGIN UPDATE sync_uid SET local = NULL WHERE type = 'barcode' AND local = OLD.rowid; END;
`,
  },
];
