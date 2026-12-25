// Claude runs this to see one area of a large image at full size.
import { writeFileSync } from 'node:fs';

import sharp from 'sharp';

const [file, left, top, width, height, output] = process.argv.slice(2);

try {
  const area = {
    left: Number(left),
    top: Number(top),
    width: Number(width),
    height: Number(height),
  };
  const png = await sharp(file).autoOrient().extract(area).png().toBuffer();
  writeFileSync(output, png, { flag: 'wx' }); // wx: fail when the file exists, never replace it
} catch (error) {
  process.stderr.write(`fewer-pixels: no crop. ${error}\n`);
  process.exitCode = 1;
}
