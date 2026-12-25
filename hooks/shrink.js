// Runs after Claude reads a file, so Claude Code has already applied the user's read permissions.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MAX_EDGE = 1280;

/** @type {Record<string, string>} */
const DECODERS = { 'image/png': 'png', 'image/jpeg': 'mjpeg', 'image/webp': 'webp' };

/** @param {string} base64 @param {string} decoder @param {string[]} encoder */
function shrink(base64, decoder, encoder) {
  const scale = `scale=${MAX_EDGE}:${MAX_EDGE}:force_original_aspect_ratio=decrease`;
  const input = ['-f', 'image2pipe', '-c:v', decoder, '-i', '-'];
  const args = ['-v', 'error', ...input, '-vf', scale, '-f', 'image2pipe', '-c:v', ...encoder, '-'];
  const options = {
    cwd: import.meta.dirname,
    input: Buffer.from(base64, 'base64'),
    maxBuffer: 64 * 1024 * 1024,
    timeout: 10_000,
  };

  return execFileSync('ffmpeg', args, options); // NOSONAR: cwd keeps a relative PATH entry out of the open project
}

/** @param {Buffer} png */
function pngSize(png) {
  // A PNG stores its width at byte 16 and its height at byte 20.
  return { displayWidth: png.readUInt32BE(16), displayHeight: png.readUInt32BE(20) };
}

/** @param {Buffer} jpeg */
function jpegSize(jpeg) {
  // A JPEG is a list of blocks: 2 bytes of marker, 2 bytes of length. Block C0 holds the size.
  let at = 2;
  while (jpeg[at + 1] !== 0xc0) {
    at += 2 + jpeg.readUInt16BE(at + 2);
  }
  return { displayWidth: jpeg.readUInt16BE(at + 7), displayHeight: jpeg.readUInt16BE(at + 5) };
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
  const decoder = DECODERS[file?.type];

  if (decoder && size && Math.max(size.displayWidth, size.displayHeight) > MAX_EDGE) {
    // A photo saved as PNG is several times larger. WebP becomes PNG to keep transparency.
    const isJpeg = file.type === 'image/jpeg';
    const image = shrink(file.base64, decoder, isJpeg ? ['mjpeg', '-q:v', '2'] : ['png']);
    const { displayWidth, displayHeight } = isJpeg ? jpegSize(image) : pngSize(image);

    const output = {
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        updatedToolOutput: {
          ...response,
          file: {
            ...file,
            base64: image.toString('base64'),
            type: isJpeg ? 'image/jpeg' : 'image/png',
            originalSize: image.length,
            dimensions: { ...size, displayWidth, displayHeight },
          },
        },
        additionalContext: `fewer-pixels: this image is shown at ${displayWidth}x${displayHeight}. The file is ${size.originalWidth}x${size.originalHeight}. To judge small text, fine lines or exact pixels, crop that area from the file with ffmpeg, keep the crop at most ${MAX_EDGE} px on each side, and read the crop.`,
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
