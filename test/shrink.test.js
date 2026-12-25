import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

const HOOK = fileURLToPath(new URL('../plugin/hooks/shrink.js', import.meta.url));

/** @typedef {'image/png' | 'image/jpeg' | 'image/webp'} ImageType */

/** @param {number} width @param {number} height @param {ImageType} type */
function image(width, height, type) {
  const background = { r: 40, g: 90, b: 200, alpha: 0.5 };
  const format = /** @type {'png' | 'jpeg' | 'webp'} */ (type.slice('image/'.length));
  return sharp({ create: { width, height, channels: 4, background } }).toFormat(format);
}

/** @param {number} width @param {number} height @param {ImageType} [type] */
async function readResult(width, height, type = 'image/png', picture = image(width, height, type)) {
  const bytes = await picture.toBuffer();
  return {
    type: 'image',
    file: {
      base64: bytes.toString('base64'),
      type,
      originalSize: bytes.length,
      dimensions: {
        originalWidth: width,
        originalHeight: height,
        displayWidth: width,
        displayHeight: height,
      },
    },
  };
}

const DATA = mkdtempSync(join(tmpdir(), 'fewer-pixels-'));
after(() => rmSync(DATA, { recursive: true }));

/** @param {unknown} toolResponse @param {string} [data] @param {string} [hook] */
function runHook(toolResponse, data = DATA, hook = HOOK) {
  const input = JSON.stringify({ tool_name: 'Read', tool_response: toolResponse });
  return spawnSync(process.execPath, [hook, data], {
    input,
    encoding: 'utf8',
    maxBuffer: 2 ** 26,
  });
}

/** @param {string} base64 */
function probe(base64) {
  return sharp(Buffer.from(base64, 'base64')).metadata();
}

for (const [type, width, height, shownWidth, shownHeight] of /** @type {const} */ ([
  ['image/png', 2000, 1500, 1280, 960],
  ['image/png', 900, 1800, 640, 1280],
  ['image/jpeg', 2000, 1500, 1280, 960],
  ['image/webp', 2000, 1500, 1280, 960],
])) {
  test(`shrinks a ${width}x${height} ${type} to a 1280 px long edge`, async () => {
    const { stdout } = runHook(await readResult(width, height, type));
    const { updatedToolOutput, additionalContext } = JSON.parse(stdout).hookSpecificOutput;
    const { base64, dimensions, originalSize, type: shownType } = updatedToolOutput.file;
    const shown = await probe(base64);
    assert.deepEqual([shown.width, shown.height], [shownWidth, shownHeight]);
    assert.equal(`image/${shown.format}`, type);
    assert.equal(shownType, type);
    assert.equal(shown.hasAlpha, type !== 'image/jpeg');
    assert.deepEqual(
      [dimensions.displayWidth, dimensions.displayHeight],
      [shownWidth, shownHeight],
    );
    assert.deepEqual([dimensions.originalWidth, dimensions.originalHeight], [width, height]);
    assert.equal(originalSize, Buffer.from(base64, 'base64').length);
    assert.match(additionalContext, new RegExp(`${width}x${height}`));
  });
}

test('turns a sideways phone photo upright once', async () => {
  // Orientation 6 means "turn 90 degrees clockwise to view".
  const photo = image(2000, 1500, 'image/jpeg').withMetadata({ orientation: 6 });
  const { stdout } = runHook(await readResult(1500, 2000, 'image/jpeg', photo));
  const { base64, dimensions } = JSON.parse(stdout).hookSpecificOutput.updatedToolOutput.file;
  const shown = await probe(base64);
  assert.deepEqual([shown.width, shown.height, shown.orientation], [960, 1280, undefined]);
  assert.deepEqual([dimensions.displayWidth, dimensions.displayHeight], [960, 1280]);
});

test('leaves a PNG of 1280 px alone', async () => {
  const { status, stdout } = runHook(await readResult(1280, 720));
  assert.deepEqual([status, stdout], [0, '']);
});

test('leaves a text file alone', () => {
  const { status, stdout } = runHook({ type: 'text', file: { content: 'hello' } });
  assert.deepEqual([status, stdout], [0, '']);
});

test('keeps the full image and says why when sharp is not installed', async () => {
  const copy = join(DATA, 'shrink.mjs');
  copyFileSync(HOOK, copy);
  const { status, stdout, stderr } = runHook(await readResult(2000, 1500), DATA, copy);
  assert.deepEqual([status, stdout], [1, '']);
  assert.match(stderr, /^fewer-pixels: kept the full image.*sharp/);
});

test('records the image tokens before and after', async () => {
  const data = mkdtempSync(join(DATA, 'log-'));
  runHook(await readResult(2000, 1200), data);
  runHook(await readResult(1280, 720), data);
  runHook(await readResult(1900, 1400, 'image/jpeg'), data);
  const lines = readFileSync(join(data, 'images.jsonl'), 'utf8').trim().split('\n');
  const day = new Date().toLocaleDateString('en-CA');
  assert.deepEqual(
    lines.map((line) => JSON.parse(line)),
    [
      { day, before: 3096, after: 1288 },
      { day, before: 3400, after: 1564 },
    ],
  );
});

test('still shrinks the image when the record cannot be written', async () => {
  const missing = join(DATA, 'missing');
  const { status, stdout, stderr } = runHook(await readResult(2000, 1500), missing);
  assert.equal(status, 0);
  assert.match(stdout, /updatedToolOutput/);
  assert.match(stderr, /fewer-pixels: did not record this image/);
});

test('gives the scale from the shown image to the file', async () => {
  const read = await readResult(2000, 1125);
  // Claude Code shrank this file to 2000 px before the hook got it.
  Object.assign(read.file.dimensions, { originalWidth: 3840, originalHeight: 2160 });
  const { additionalContext } = JSON.parse(runHook(read).stdout).hookSpecificOutput;
  assert.match(additionalContext, /shown at 1280x720\. The file is 3840x2160/);
  assert.match(additionalContext, /Multiply coordinates by 3\.00 .*Ignore any other/);
});
