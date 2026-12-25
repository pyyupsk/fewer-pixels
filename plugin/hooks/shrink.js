// Runs after Claude reads a file, so Claude Code has already applied the user's read permissions.
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MAX_EDGE = 1280;

const TYPES = ['image/png', 'image/jpeg', 'image/webp'];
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

try {
  const { tool_response: response } = JSON.parse(readFileSync(0, 'utf8'));
  const file = response?.file;
  const size = file?.dimensions;

  if (
    TYPES.includes(file?.type) &&
    size &&
    Math.max(size.displayWidth, size.displayHeight) > MAX_EDGE
  ) {
    const { data, info } = await shrink(file.base64);
    const { width: displayWidth, height: displayHeight } = info;

    // Long edge by long edge, because a sideways photo can arrive with its width and height swapped.
    const scale =
      Math.max(size.originalWidth, size.originalHeight) / Math.max(displayWidth, displayHeight);

    const output = {
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        updatedToolOutput: {
          ...response,
          file: {
            ...file,
            base64: data.toString('base64'),
            originalSize: data.length,
            dimensions: { ...size, displayWidth, displayHeight },
          },
        },
        additionalContext: `fewer-pixels: this image is shown at ${displayWidth}x${displayHeight}. The file is ${size.originalWidth}x${size.originalHeight}. Multiply coordinates by ${scale.toFixed(2)} to get the position in the file. Ignore any other displayed size or scale that you get for this image, because it is from before the shrink. To judge small text, fine lines or exact pixels, crop that area from the file, at most ${MAX_EDGE} px on each side, to a new PNG file, and read it: node "${CROP}" <file> <left> <top> <width> <height> <new file>`,
      },
    };
    process.stdout.write(JSON.stringify(output));
    record(tokens(size.displayWidth, size.displayHeight), tokens(displayWidth, displayHeight));
  }
} catch (error) {
  const reason = error instanceof Error ? error.message : String(error);
  process.stderr.write(`fewer-pixels: kept the full image. ${reason}\n`);
  process.exitCode = 1;
}
