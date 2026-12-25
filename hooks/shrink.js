// Runs after Claude reads a file, so Claude Code has already applied the user's read permissions.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const MAX_EDGE = 1280;

/** @param {string} base64 */
function shrink(base64) {
  const scale = `scale=${MAX_EDGE}:${MAX_EDGE}:force_original_aspect_ratio=decrease`;
  const input = ['-f', 'image2pipe', '-c:v', 'png', '-i', '-'];
  const args = ['-v', 'error', ...input, '-vf', scale, '-f', 'image2pipe', '-c:v', 'png', '-'];
  const options = {
    cwd: import.meta.dirname,
    input: Buffer.from(base64, 'base64'),
    maxBuffer: 64 * 1024 * 1024,
    timeout: 10_000,
  };

  return execFileSync('ffmpeg', args, options); // NOSONAR: cwd keeps a relative PATH entry out of the open project
}

try {
  const { tool_response: response } = JSON.parse(readFileSync(0, 'utf8'));
  const file = response?.file;
  const size = file?.dimensions;

  if (
    file?.type === 'image/png' &&
    size &&
    Math.max(size.displayWidth, size.displayHeight) > MAX_EDGE
  ) {
    const png = shrink(file.base64);
    // A PNG stores its width at byte 16 and its height at byte 20.
    const displayWidth = png.readUInt32BE(16);
    const displayHeight = png.readUInt32BE(20);

    const output = {
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        updatedToolOutput: {
          ...response,
          file: {
            ...file,
            base64: png.toString('base64'),
            originalSize: png.length,
            dimensions: { ...size, displayWidth, displayHeight },
          },
        },
        additionalContext: `fewer-pixels: this image is shown at ${displayWidth}x${displayHeight}. The file is ${size.originalWidth}x${size.originalHeight}. To judge small text, fine lines or exact pixels, crop that area from the file with ffmpeg, keep the crop at most ${MAX_EDGE} px on each side, and read the crop.`,
      },
    };
    process.stdout.write(JSON.stringify(output));
  }
} catch (error) {
  const reason = error instanceof Error ? error.message : String(error);
  process.stderr.write(`fewer-pixels: kept the full image. ${reason}\n`);
  process.exitCode = 1;
}
