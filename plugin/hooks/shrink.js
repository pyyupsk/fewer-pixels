// Runs after a tool, so Claude Code has already applied the user's permissions.
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MAX_EDGE = 1280;
const MIN_SHORT_EDGE = 192; // in our test, Claude misread small text below this

const TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const CROP = join(import.meta.dirname, '..', 'scripts', 'crop.js');

/** @param {string} base64 */
async function shrink(base64) {
  const { default: sharp } = await import('sharp'); // loaded here, so other reads stay fast
  return sharp(Buffer.from(base64, 'base64'))
    .autoOrient()
    .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside' })
    .jpeg({ quality: 90, force: false })
    .webp({ quality: 90, force: false })
    .toBuffer({ resolveWithObject: true });
}

/** @param {number} width @param {number} height */
function tokens(width, height) {
  // Claude counts one token for each 28x28 px patch.
  return Math.ceil(width / 28) * Math.ceil(height / 28);
}

/** @param {number} before @param {number} after */
function record(before, after) {
  const day = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD in local time

  try {
    const line = JSON.stringify({ day, before, after });
    appendFileSync(join(process.argv[2], 'images.jsonl'), `${line}\n`);
  } catch (error) {
    process.stderr.write(`fewer-pixels: did not record this image. ${error}\n`);
  }
}

// On a 2x display, a screenshot has two pixels for each pixel that a click uses.
const CLICK_NOTE =
  'These are positions in the image file, not on a web page. Before you click by coordinates, compare the file width with the page width (window.innerWidth). If the file is wider, also divide by file width / page width.';

/** @typedef {{ width: number, height: number }} Size */

/** @param {Size} size */
function canShrink({ width, height }) {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  return long > MAX_EDGE && (short * MAX_EDGE) / long >= MIN_SHORT_EDGE;
}

/** @param {Size} shown @param {Size} original @param {boolean} hasFile */
function note(shown, original, hasFile) {
  // Long edge by long edge, because a sideways photo can arrive with its width and height swapped.
  const scale = Math.max(original.width, original.height) / Math.max(shown.width, shown.height);
  const name = hasFile ? 'file' : 'original';
  const text = `fewer-pixels: this image is shown at ${shown.width}x${shown.height}. The ${name} is ${original.width}x${original.height}. Multiply coordinates by ${scale.toFixed(2)} to get the position in the ${name}. Ignore any other displayed size or scale that you get for this image, because it is from before the shrink.`;

  return hasFile
    ? `${text} To judge small text, fine lines or exact pixels, crop that area from the file, at most ${MAX_EDGE} px on each side, to a new PNG file, and read it: node "${CROP}" <file> <left> <top> <width> <height> <new file>`
    : text;
}

/** @param {any} response the result of the Read tool */
async function shrinkRead(response) {
  const { file } = response;
  const size = file?.dimensions;
  if (!TYPES.has(file?.type) || !size) {
    return;
  }

  const before = { width: size.displayWidth, height: size.displayHeight };
  if (!canShrink(before)) {
    return;
  }

  const { data, info } = await shrink(file.base64);
  const original = { width: size.originalWidth, height: size.originalHeight };

  return {
    output: {
      updatedToolOutput: {
        ...response,
        file: {
          ...file,
          base64: data.toString('base64'),
          originalSize: data.length,
          dimensions: { ...size, displayWidth: info.width, displayHeight: info.height },
        },
      },
      additionalContext: note(info, original, true),
    },
    sizes: [{ before, after: info }],
  };
}

/** @param {any[]} blocks the result of an MCP tool */
async function shrinkBlocks(blocks) {
  /** @type {{ before: Size, after: Size }[]} */
  const sizes = [];

  const updated = await Promise.all(
    blocks.map(async (block, index) => {
      const source = block?.type === 'image' ? block.source : undefined;
      if (source?.type !== 'base64' || !TYPES.has(source.media_type)) {
        return [block];
      }

      const { default: sharp } = await import('sharp');
      const { autoOrient: before } = await sharp(Buffer.from(source.data, 'base64')).metadata();
      if (!canShrink(before)) {
        return [block];
      }

      const { data, info } = await shrink(source.data);
      sizes.push({ before, after: info });

      // Claude Code saves the image and names the file in the next block, with the original size
      // when it already shrank the image itself.
      const caption = String(blocks[index + 1]?.text);
      const [, width, height] = /, original (\d+)x(\d+), /.exec(caption) ?? [];
      const original = width ? { width: Number(width), height: Number(height) } : before;
      const text = note(info, original, caption.startsWith('[Image: source: '));

      return [
        { ...block, source: { ...source, data: data.toString('base64') } },
        { type: 'text', text: `${text}\n\n${CLICK_NOTE}` },
      ];
    }),
  );

  return sizes.length > 0 ? { output: { updatedToolOutput: updated.flat() }, sizes } : undefined;
}

try {
  const { tool_response: response } = JSON.parse(readFileSync(0, 'utf8'));
  const result = Array.isArray(response)
    ? await shrinkBlocks(response)
    : await shrinkRead(response ?? {});

  if (result) {
    const hookSpecificOutput = { hookEventName: 'PostToolUse', ...result.output };
    process.stdout.write(JSON.stringify({ hookSpecificOutput }));

    for (const { before, after } of result.sizes) {
      record(tokens(before.width, before.height), tokens(after.width, after.height));
    }
  }
} catch (error) {
  const reason = error instanceof Error ? error.message : String(error);
  process.stderr.write(`fewer-pixels: kept the full image. ${reason}\n`);
  process.exitCode = 1;
}
