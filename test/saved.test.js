import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SAVED = fileURLToPath(new URL('../plugin/skills/saved/saved.js', import.meta.url));

/** @param {string} [log] */
function report(log) {
  const data = mkdtempSync(join(tmpdir(), 'fewer-pixels-'));

  try {
    if (log) {
      writeFileSync(join(data, 'images.jsonl'), log);
    }
    return spawnSync(process.execPath, [SAVED, data], { encoding: 'utf8' }).stdout;
  } finally {
    rmSync(data, { recursive: true });
  }
}

test('adds up the image tokens of each day and of all days', () => {
  const log = [
    '{"day":"2026-12-25","before":3096,"after":1288}',
    '{"day":"2026-12-25","before":3400,"after":1564}',
    '{"day":"2026-12-26","before":3816,"after":1564}',
    '',
  ].join('\n');
  assert.equal(
    report(log),
    [
      '| Day | Images | Tokens before | Tokens after | Saved |',
      '|---|---|---|---|---|',
      '| 2026-12-25 | 2 | 6,496 | 2,852 | 3,644 (56%) |',
      '| 2026-12-26 | 1 | 3,816 | 1,564 | 2,252 (59%) |',
      '| Total | 3 | 10,312 | 4,416 | 5,896 (57%) |',
      '',
    ].join('\n'),
  );
});

test('says so when no image was shrunk yet', () => {
  assert.equal(report(), 'No image was shrunk yet.\n');
});
