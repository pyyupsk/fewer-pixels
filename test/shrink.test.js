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

for (const [width, height] of /** @type {const} */ ([
  [299, 2000],
  [2000, 299],
])) {
  test(`leaves a ${width}x${height} image alone, too narrow to read when shrunk`, async () => {
    assert.equal(runHook(await readResult(width, height)).stdout, '');
    assert.equal(runHook([await block(width, height)]).stdout, '');
  });
}

test('shrinks an image to a short edge of 192 px', async () => {
  const { stdout } = runHook(await readResult(300, 2000));
  const { dimensions } = JSON.parse(stdout).hookSpecificOutput.updatedToolOutput.file;
  assert.deepEqual([dimensions.displayWidth, dimensions.displayHeight], [192, 1280]);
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
  assert.doesNotMatch(additionalContext, /page width/); // only screenshots need it
});

/** @param {number} width @param {number} height @param {ImageType} [type] */
async function block(width, height, type = 'image/png') {
  const data = (await image(width, height, type).toBuffer()).toString('base64');
  return { type: 'image', source: { type: 'base64', media_type: type, data } };
}

test('shrinks only the large images in an MCP result', async () => {
  const data = mkdtempSync(join(DATA, 'mcp-'));
  const text = { type: 'text', text: 'Took 3 screenshots.' };
  const small = await block(800, 600);
  // Claude Code shrank the first image to 2000 px before the hook got it.
  const first = {
    type: 'text',
    text: '[Image: source: /tmp/a.png, original 3000x1500, displayed at 2000x1000. Multiply coordinates by 1.50 to map to original image.]',
  };
  const last = { type: 'text', text: '[Image: source: /tmp/b.jpg]' };
  const { stdout } = runHook(
    [text, await block(2000, 1000), first, small, await block(1920, 1080, 'image/jpeg'), last],
    data,
  );
  const output = JSON.parse(stdout).hookSpecificOutput.updatedToolOutput;

  assert.equal(output.length, 8);
  assert.deepEqual([output[0], output[3], output[4], output[7]], [text, first, small, last]);

  const png = await probe(output[1].source.data);
  assert.deepEqual([png.format, png.width, png.height], ['png', 1280, 640]);
  assert.match(output[2].text, /shown at 1280x640\. The file is 3000x1500.* by 2\.34 .*crop\.js/);

  const jpeg = await probe(output[5].source.data);
  assert.deepEqual([jpeg.format, jpeg.width, jpeg.height], ['jpeg', 1280, 720]);
  assert.match(output[6].text, /The file is 1920x1080.* by 1\.50 /);
  assert.match(output[6].text, /divide by file width \/ page width/);

  const lines = readFileSync(join(data, 'images.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 2);
});

test('does not offer a crop when an MCP image has no saved file', async () => {
  const { stdout } = runHook([await block(1920, 1080)]);
  const [, note] = JSON.parse(stdout).hookSpecificOutput.updatedToolOutput;
  assert.match(note.text, /The original is 1920x1080/);
  assert.doesNotMatch(note.text, /crop/);
});

test('leaves an MCP result without a large image alone', async () => {
  for (const result of ['done', [{ type: 'text', text: 'done' }], [await block(1280, 720)]]) {
    const { status, stdout } = runHook(result);
    assert.deepEqual([status, stdout], [0, '']);
  }
});
