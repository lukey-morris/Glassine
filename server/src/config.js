import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const config = {
  port: Number(process.env.PORT || 47311),
  host: process.env.HOST || '127.0.0.1',
  dataDir: path.resolve(process.env.DATA_DIR || path.join(os.homedir(), '.glassine')),
  // Photos root. Normally chosen in Settings and stored in the DB; PHOTOS_DIR overrides it.
  photosDir: process.env.PHOTOS_DIR ? path.resolve(process.env.PHOTOS_DIR) : null,
  photosDirFromEnv: !!process.env.PHOTOS_DIR,
  webDir: path.resolve(process.env.WEB_DIR || path.join(here, '../../web/dist')),
  // Search for streets and landmarks (any Nominatim server).
  placeSearchUrl: process.env.PLACE_SEARCH_URL || 'https://nominatim.openstreetmap.org/search',
  exiftoolBin: process.env.EXIFTOOL_BIN || 'exiftool',
  exiftoolArgs: [],
  exiftoolConfig: path.resolve(process.env.EXIFTOOL_CONFIG || path.join(here, '../exiftool.config')),
};
