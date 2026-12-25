import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../hooks/shrink.js', import.meta.url));

const CODECS = { 'image/png': 'png', 'image/jpeg': 'mjpeg', 'image/webp': 'libwebp' };

/** @typedef {keyof typeof CODECS} ImageType */

/** @param {number} width @param {number} height @param {ImageType} type */
function image(width, height, type) {
  const args = ['-v', 'error', '-f', 'lavfi', '-i', `testsrc=s=${width}x${height}`];
  const out = ['-frames:v', '1', '-f', 'image2pipe', '-c:v', CODECS[type], '-'];
  return spawnSync('ffmpeg', [...args, ...out], { maxBuffer: 2 ** 26 }).stdout;
}

/** @param {number} width @param {number} height @param {ImageType} [type] */
function readResult(width, height, type = 'image/png', bytes = image(width, height, type)) {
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

/** @param {unknown} toolResponse @param {NodeJS.ProcessEnv} [env] @param {string} [cwd] @param {string} [data] */
function runHook(toolResponse, env = process.env, cwd = process.cwd(), data = DATA) {
  const input = JSON.stringify({ tool_name: 'Read', tool_response: toolResponse });
  return spawnSync(process.execPath, [HOOK, data], {
    input,
    env,
    cwd,
    encoding: 'utf8',
    maxBuffer: 2 ** 26,
  });
}

/** @param {string} base64 */
function probe(base64) {
  const args = ['-v', 'error', '-show_entries', 'stream=codec_name,width,height', '-of', 'csv=p=0'];
  const input = Buffer.from(base64, 'base64');
  return spawnSync('ffprobe', [...args, '-'], { input, encoding: 'utf8' }).stdout.trim();
}

for (const [
  type,
  width,
  height,
  shownWidth,
  shownHeight,
  codec,
  shownType,
] of /** @type {const} */ ([
  ['image/png', 2000, 1500, 1280, 960, 'png', 'image/png'],
  ['image/png', 900, 1800, 640, 1280, 'png', 'image/png'],
  ['image/jpeg', 2000, 1500, 1280, 960, 'mjpeg', 'image/jpeg'],
  ['image/webp', 2000, 1500, 1280, 960, 'png', 'image/png'],
])) {
  test(`shrinks a ${width}x${height} ${type} to a 1280 px long edge`, () => {
    const { stdout } = runHook(readResult(width, height, type));
    const { updatedToolOutput, additionalContext } = JSON.parse(stdout).hookSpecificOutput;
    const { base64, dimensions, originalSize, type: outputType } = updatedToolOutput.file;
    assert.equal(probe(base64), `${codec},${shownWidth},${shownHeight}`);
    assert.equal(outputType, shownType);
    assert.deepEqual(
      [dimensions.displayWidth, dimensions.displayHeight],
      [shownWidth, shownHeight],
    );
    assert.deepEqual([dimensions.originalWidth, dimensions.originalHeight], [width, height]);
    assert.equal(originalSize, Buffer.from(base64, 'base64').length);
    assert.match(additionalContext, new RegExp(`${width}x${height}`));
  });
}

test('turns a sideways phone photo upright once', () => {
  const jpeg = image(2000, 1500, 'image/jpeg');
  // An Exif block with one entry: orientation 6, "turn 90 degrees clockwise to view".
  const exif = Buffer.from(
    'ffe1002245786966000049492a0008000000010012010300010000000600000000000000',
    'hex',
  );
  const photo = Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]);
  const { stdout } = runHook(readResult(1500, 2000, 'image/jpeg', photo));
  const { base64, dimensions } = JSON.parse(stdout).hookSpecificOutput.updatedToolOutput.file;
  assert.equal(probe(base64), 'mjpeg,960,1280');
  assert.deepEqual([dimensions.displayWidth, dimensions.displayHeight], [960, 1280]);
  assert.equal(Buffer.from(base64, 'base64').includes('Exif'), false);
});

test('leaves a PNG of 1280 px alone', () => {
  const { status, stdout } = runHook(readResult(1280, 720));
  assert.deepEqual([status, stdout], [0, '']);
});

test('leaves a text file alone', () => {
  const { status, stdout } = runHook({ type: 'text', file: { content: 'hello' } });
  assert.deepEqual([status, stdout], [0, '']);
});

test('keeps the full image and says why when ffmpeg is missing', () => {
  const { status, stdout, stderr } = runHook(readResult(2000, 1500), { PATH: '' });
  assert.deepEqual([status, stdout], [1, '']);
  assert.match(stderr, /fewer-pixels: kept the full image.*ffmpeg/);
});

test('does not run an ffmpeg that sits in the open project', () => {
  const project = mkdtempSync(join(tmpdir(), 'fewer-pixels-'));

  try {
    writeFileSync(join(project, 'ffmpeg'), `#!/bin/sh\n: > "${project}/ran"\n`);
    chmodSync(join(project, 'ffmpeg'), 0o755);
    const env = { ...process.env, PATH: `.:${process.env.PATH}` };
    const { stdout } = runHook(readResult(2000, 1500), env, project);
    assert.equal(existsSync(join(project, 'ran')), false);
    assert.match(stdout, /updatedToolOutput/);
  } finally {
    rmSync(project, { recursive: true });
  }
});

test('records the image tokens before and after', () => {
  const data = mkdtempSync(join(DATA, 'log-'));
  runHook(readResult(2000, 1200), process.env, DATA, data);
  runHook(readResult(1280, 720), process.env, DATA, data);
  runHook(readResult(1900, 1400, 'image/jpeg'), process.env, DATA, data);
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

test('still shrinks the image when the record cannot be written', () => {
  const missing = join(DATA, 'missing');
  const { status, stdout, stderr } = runHook(readResult(2000, 1500), process.env, DATA, missing);
  assert.equal(status, 0);
  assert.match(stdout, /updatedToolOutput/);
  assert.match(stderr, /fewer-pixels: did not record this image/);
});
