import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const config = {
  port: Number(process.env.PORT || 8080),
  host: process.env.HOST || '0.0.0.0',
  dataDir: path.resolve(process.env.DATA_DIR || '/data'),
  photosDir: path.resolve(process.env.PHOTOS_DIR || '/photos'),
  webDir: path.resolve(process.env.WEB_DIR || path.join(here, '../../web/dist')),
  exiftoolBin: process.env.EXIFTOOL_BIN || 'exiftool',
  exiftoolConfig: path.resolve(process.env.EXIFTOOL_CONFIG || path.join(here, '../exiftool.config')),
};
