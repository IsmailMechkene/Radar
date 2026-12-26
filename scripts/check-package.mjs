// electron-builder runs this before it makes the installer (afterPack in electron-builder.yml).
// It stops the build when app.asar holds anything but the app itself: a wrong `files` pattern once
// packed the whole project folder, local settings and .env included.
import { closeSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';

const ALLOWED = new Set(['out', 'seeds', 'resources', 'node_modules', 'package.json']);
const ALLOWED_MODULES = new Set([
  'better-sqlite3-multiple-ciphers',
  'zod',
  // electron-updater and what it requires at run time (npm ls --omit=dev --all).
  'electron-updater',
  'argparse',
  'builder-util-runtime',
  'debug',
  'fs-extra',
  'graceful-fs',
  'js-yaml',
  'jsonfile',
  'lazy-val',
  'lodash.escaperegexp',
  'lodash.isequal',
  'ms',
  'sax',
  'semver',
  'tiny-typed-emitter',
  'universalify',
]);

/** The file tree at the start of an asar: sizes in 16 bytes, then JSON. */
function readTree(path) {
  const fd = openSync(path, 'r');
  try {
    const head = Buffer.alloc(16);
    readSync(fd, head, 0, 16, 0);
    const json = Buffer.alloc(head.readUInt32LE(12));
    readSync(fd, json, 0, json.length, 16);
    return JSON.parse(json.toString('utf8')).files;
  } finally {
    closeSync(fd);
  }
}

export default function checkPackage({ appOutDir }) {
  const tree = readTree(join(appOutDir, 'resources', 'app.asar'));
  const extra = [
    ...Object.keys(tree).filter((name) => !ALLOWED.has(name)),
    ...Object.keys(tree.node_modules?.files ?? {})
      .filter((name) => !ALLOWED_MODULES.has(name))
      .map((name) => `node_modules/${name}`),
  ];
  if (extra.length > 0) throw new Error(`These must not be in the package: ${extra.join(', ')}`);
}
