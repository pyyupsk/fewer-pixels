import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

const CROP = fileURLToPath(new URL('../plugin/scripts/crop.js', import.meta.url));
const DIR = mkdtempSync(join(tmpdir(), 'fewer-pixels-'));
const PHOTO = join(DIR, 'photo.png');
after(() => rmSync(DIR, { recursive: true }));

/** @param {string[]} args */
function crop(...args) {
  return spawnSync(process.execPath, [CROP, ...args], { encoding: 'utf8' });
}

// A blue 400x300 image with a red 100x50 area at 200,100, stored on its side.
await sharp({ create: { width: 400, height: 300, channels: 3, background: 'blue' } })
  .composite([
    {
      input: { create: { width: 100, height: 50, channels: 3, background: 'red' } },
      left: 200,
      top: 100,
    },
  ])
  .png()
  .toBuffer()
  .then((upright) => sharp(upright).rotate(270).withMetadata({ orientation: 6 }).toFile(PHOTO));

test('cuts out the area as the upright image shows it, at full size', async () => {
  const output = join(DIR, 'red.png');
  const { status, stderr } = crop(PHOTO, '200', '100', '100', '50', output);
  assert.equal(status, 0, stderr);
  const { data, info } = await sharp(readFileSync(output))
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [100, 50]);
  assert.equal(data.equals(Buffer.alloc(100 * 50 * 3, Buffer.from([255, 0, 0]))), true);
});

test('never replaces a file', () => {
  const before = readFileSync(PHOTO);
  const { status, stderr } = crop(PHOTO, '0', '0', '10', '10', PHOTO);
  assert.equal(status, 1);
  assert.match(stderr, /fewer-pixels: no crop.*EEXIST/);
  assert.deepEqual(readFileSync(PHOTO), before);
});

test('says why when the area is outside the image', () => {
  const { status, stderr } = crop(PHOTO, '390', '0', '100', '50', join(DIR, 'outside.png'));
  assert.equal(status, 1);
  assert.match(stderr, /fewer-pixels: no crop.*extract/);
});
