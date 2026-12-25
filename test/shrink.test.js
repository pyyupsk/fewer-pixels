import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../hooks/shrink.js', import.meta.url));

/** @param {number} width @param {number} height */
function png(width, height) {
  const args = ['-v', 'error', '-f', 'lavfi', '-i', `testsrc=s=${width}x${height}`];
  const out = ['-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'];
  return spawnSync('ffmpeg', [...args, ...out], { maxBuffer: 2 ** 26 }).stdout;
}

/** @param {number} width @param {number} height */
function readResult(width, height) {
  const bytes = png(width, height);
  return {
    type: 'image',
    file: {
      base64: bytes.toString('base64'),
      type: 'image/png',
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

/** @param {unknown} toolResponse @param {NodeJS.ProcessEnv} [env] @param {string} [cwd] */
function runHook(toolResponse, env = process.env, cwd = process.cwd()) {
  const input = JSON.stringify({ tool_name: 'Read', tool_response: toolResponse });
  return spawnSync(process.execPath, [HOOK], {
    input,
    env,
    cwd,
    encoding: 'utf8',
    maxBuffer: 2 ** 26,
  });
}

/** @param {string} base64 */
function size(base64) {
  const bytes = Buffer.from(base64, 'base64');
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

for (const [width, height, expected] of /** @type {const} */ ([
  [2000, 1500, [1280, 960]],
  [900, 1800, [640, 1280]],
])) {
  test(`shrinks a ${width}x${height} PNG to a 1280 px long edge`, () => {
    const { stdout } = runHook(readResult(width, height));
    const { updatedToolOutput, additionalContext } = JSON.parse(stdout).hookSpecificOutput;
    const { base64, dimensions, originalSize } = updatedToolOutput.file;
    assert.deepEqual(size(base64), expected);
    assert.deepEqual([dimensions.displayWidth, dimensions.displayHeight], expected);
    assert.deepEqual([dimensions.originalWidth, dimensions.originalHeight], [width, height]);
    assert.equal(originalSize, Buffer.from(base64, 'base64').length);
    assert.match(additionalContext, new RegExp(`${width}x${height}`));
  });
}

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
