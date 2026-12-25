import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** @typedef {{ images: number, before: number, after: number }} Sum */

/** @param {string} name @param {Sum} sum */
function row(name, { images, before, after }) {
  const saved = before - after;
  const percent = Math.round((saved / before) * 100);
  const [b, a, s] = [before, after, saved].map((tokens) => tokens.toLocaleString('en-US'));
  return `| ${name} | ${images} | ${b} | ${a} | ${s} (${percent}%) |`;
}

const log = join(process.argv[2], 'images.jsonl');

if (existsSync(log)) {
  const total = { images: 0, before: 0, after: 0 };
  /** @type {Map<string, Sum>} */
  const days = new Map();

  for (const line of readFileSync(log, 'utf8').trim().split('\n')) {
    const { day, before, after } = JSON.parse(line);
    const sum = days.get(day) ?? { images: 0, before: 0, after: 0 };
    days.set(day, sum);

    for (const target of [sum, total]) {
      target.images += 1;
      target.before += before;
      target.after += after;
    }
  }

  console.log('| Day | Images | Tokens before | Tokens after | Saved |');
  console.log('|---|---|---|---|---|');
  for (const [day, sum] of days) {
    console.log(row(day, sum));
  }
  console.log(row('Total', total));
} else {
  console.log('No image was shrunk yet.');
}
