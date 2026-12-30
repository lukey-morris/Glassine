import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const config = {
  port: Number(process.env.PORT || 47311),
  host: process.env.HOST || '127.0.0.1',
  // The iPhone app connects here once it's turned on in Settings (see sync/phone.js).
  syncHost: process.env.SYNC_HOST || '0.0.0.0',
  syncPort: Number(process.env.SYNC_PORT || 47312),
  dataDir: path.resolve(process.env.DATA_DIR || path.join(os.homedir(), '.glassine')),
  // Photos root. Normally chosen in Settings and stored in the DB; PHOTOS_DIR overrides it.
  photosDir: process.env.PHOTOS_DIR ? path.resolve(process.env.PHOTOS_DIR) : null,
  photosDirFromEnv: !!process.env.PHOTOS_DIR,
  // Glassine's folder in iCloud Drive, when it isn't in the usual place (for tests).
  icloudDir: process.env.ICLOUD_DIR,
  webDir: path.resolve(process.env.WEB_DIR || path.join(here, '../../web/dist')),
  // Search for streets and landmarks (any Nominatim server).
  placeSearchUrl: process.env.PLACE_SEARCH_URL || 'https://nominatim.openstreetmap.org/search',
  exiftoolBin: process.env.EXIFTOOL_BIN || 'exiftool',
  exiftoolArgs: [],
  exiftoolConfig: path.resolve(process.env.EXIFTOOL_CONFIG || path.join(here, '../exiftool.config')),
};
