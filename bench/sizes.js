// Asks Claude to find planted defects in generated images, with and without the plugin.
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const WIDTH = 2000;
const HEIGHT = 1200;
const IMAGES_PER_LAYOUT = 3;
const RUNS = 2;
const PARALLEL = 6;
const MODEL = process.argv[2] ?? 'opus';
const PLUGIN = join(import.meta.dirname, '..', 'plugin');
const LAYOUTS = {
  'page, 12 cards': [4, 3],
  'sheet, 30 cards': [6, 5],
  'dense sheet, 80 cards': [10, 8],
};
const DEFECTS = ['overflow', 'overlap', 'shifted button', 'faint text', 'typo', 'broken border'];
const TITLES = [
  ['Settings', 'Setings'],
  ['Calendar', 'Calender'],
  ['Messages', 'Mesages'],
  ['Payments', 'Paymants'],
  ['Security', 'Securlty'],
];
const PROMPT = `Use the Read tool once on image.png. It shows numbered cards that must all follow one template: a title, two lines of text and a button. Some cards break it: text runs past the card edge, the title overlaps the text, the button is not aligned with the text, a line of text is too faint, the title is misspelled, or the border has a gap. Reply with only a JSON array of the numbers of the broken cards.`;

/** @param {number} seed */
function randomFrom(seed) {
  let state = seed;

  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

/** @param {string} words @param {number} size @param {number} x @param {number} y @param {string} color */
function text(words, size, x, y, color) {
  return `drawtext=font=Sans:text='${words}':fontsize=${size}:fontcolor=${color}:x=${x}:y=${Math.round(y)}`;
}

/** @param {number} x @param {number} y @param {number} w @param {number} h @param {string} style */
function box(x, y, w, h, style) {
  return `drawbox=x=${Math.round(x)}:y=${Math.round(y)}:w=${Math.round(w)}:h=${Math.round(h)}:${style}`;
}

/** @param {string} path @param {number} columns @param {number} rows @param {number} seed */
function draw(path, columns, rows, seed) {
  const random = randomFrom(seed);
  const cells = Array.from({ length: columns * rows }, (_, index) => index);
  const order = cells
    .map((cell) => /** @type {const} */ ([random(), cell]))
    .toSorted((a, b) => a[0] - b[0]);
  const broken = new Map(DEFECTS.map((defect, index) => [order[index][1], defect]));
  const filters = cells.flatMap((cell) => {
    const defect = broken.get(cell);
    const cellWidth = WIDTH / columns;
    const w = Math.round(cellWidth * 0.88);
    const h = Math.round((HEIGHT / rows) * 0.86);
    const x = Math.round((cell % columns) * cellWidth + cellWidth * 0.06);
    const y = Math.round((Math.floor(cell / columns) + 0.07) * (HEIGHT / rows));
    const left = x + Math.round(w * 0.08);
    const small = Math.round(w * 0.05);
    const [title, typo] = TITLES[Math.floor(random() * TITLES.length)];
    const line =
      defect === 'overflow' ? 'Choose what to show on your home page' : 'Choose what to show here';
    const buttonX = defect === 'shifted button' ? left + w * 0.025 : left;

    return [
      box(x, y, w, h, 'color=white:t=fill'),
      box(x, y, w, h, 'color=0x8a93a5:t=2'),
      box(
        x + w * 0.4,
        y,
        w * 0.12,
        2,
        `color=${defect === 'broken border' ? 'white' : '0x8a93a5'}:t=fill`,
      ),
      text(String(cell + 1), small, x + Math.round(w * 0.86), y + h * 0.07, '0x5a6580'),
      text(
        defect === 'typo' ? typo : title,
        Math.round(w * 0.085),
        left,
        y + h * (defect === 'overlap' ? 0.27 : 0.14),
        '0x1d2433',
      ),
      text(line, small, left, y + h * 0.37, '0x4f5d75'),
      text(
        'Saved for all devices',
        small,
        left,
        y + h * 0.5,
        defect === 'faint text' ? '0xd4d7dd' : '0x4f5d75',
      ),
      box(buttonX, y + h * 0.7, w * 0.34, h * 0.18, 'color=0x2456c9:t=fill'),
      text('Open', small, Math.round(buttonX + w * 0.11), y + h * 0.75, 'white'),
    ];
  });
  const source = `color=c=0xeef0f4:s=${WIDTH}x${HEIGHT},${filters.join(',')}`;
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', source, '-frames:v', '1', path]); // NOSONAR: a developer runs this by hand, with their own PATH

  return broken;
}

/** @param {string} cwd @param {boolean} withPlugin */
async function ask(cwd, withPlugin) {
  const flags = ['--model', MODEL, '--tools', 'Read', '--setting-sources', 'project'];
  const output = ['--strict-mcp-config', '--output-format', 'stream-json', '--verbose'];
  const plugin = withPlugin ? ['--plugin-dir', PLUGIN] : [];
  const child = promisify(execFile)('claude', ['-p', PROMPT, ...flags, ...output, ...plugin], {
    cwd,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 120_000,
  });
  child.child.stdin?.end();
  const events = (await child).stdout
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line));
  const images = events
    .flatMap((event) => (Array.isArray(event.message?.content) ? event.message.content : []))
    .flatMap((block) => (Array.isArray(block.content) ? block.content : []))
    .filter((block) => block.type === 'image')
    .map((block) => Buffer.from(block.source.data, 'base64'));
  const answer = events.find((event) => event.type === 'result')?.result ?? '';
  const numbers = /\[[\d,\s]*\](?!.*\[)/s.exec(answer);

  if (images.length !== 1 || !numbers) {
    throw new Error(`Expected one image and a JSON array, got ${images.length} and: ${answer}`);
  }

  const [width, height] = [images[0].readUInt32BE(16), images[0].readUInt32BE(20)];
  // Claude counts one token for each 28x28 patch.
  const tokens = Math.ceil(width / 28) * Math.ceil(height / 28);

  return { size: `${width}x${height}`, tokens, found: new Set(JSON.parse(numbers[0])) };
}

const root = mkdtempSync(join(tmpdir(), 'fewer-pixels-bench-'));

try {
  const jobs = Object.entries(LAYOUTS).flatMap(([layout, [columns, rows]]) =>
    Array.from({ length: IMAGES_PER_LAYOUT }, (_, index) => {
      const cwd = mkdtempSync(join(root, 'image-'));
      const broken = draw(join(cwd, 'image.png'), columns, rows, 101 + index * 7 + columns);

      return [false, true].flatMap((withPlugin) =>
        Array.from({ length: RUNS }, () => ({ layout, cwd, broken, withPlugin })),
      );
    }).flat(),
  );
  /** @type {((typeof jobs)[number] & Awaited<ReturnType<typeof ask>>)[]} */
  const results = [];
  const queue = [...jobs];
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        // oxlint-disable-next-line no-await-in-loop -- each worker runs one job at a time
        results.push({ ...job, ...(await ask(job.cwd, job.withPlugin)) });
      }
    }),
  );

  const rows = Object.keys(LAYOUTS).flatMap((layout) =>
    [false, true].map((withPlugin) => {
      const group = results.filter((r) => r.layout === layout && r.withPlugin === withPlugin);
      const hits = group.flatMap((r) => [...r.broken].filter(([cell]) => r.found.has(cell + 1)));
      const total = group.length * DEFECTS.length;
      const found = group.reduce((sum, r) => sum + r.found.size, 0);
      const missed = DEFECTS.map((defect) => [
        defect,
        group.length - hits.filter(([, hit]) => hit === defect).length,
      ]).filter(([, count]) => count);

      return {
        layout,
        plugin: withPlugin ? 'on' : 'off',
        size: group[0].size,
        tokens: group[0].tokens,
        found: `${hits.length}/${total}`,
        'false alarms': found - hits.length,
        missed: missed.map(([defect, count]) => `${defect} ${count}`).join(', ') || '-',
      };
    }),
  );
  console.table(rows);
} finally {
  rmSync(root, { recursive: true });
}
