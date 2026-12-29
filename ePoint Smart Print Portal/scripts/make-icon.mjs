import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

const root = process.cwd();
const srcLogo = path.join(root, 'assets', 'logo.png');
const outIco = path.join(root, 'assets', 'icon.ico');

const sizes = [16, 24, 32, 48, 64, 128, 256];

async function buildIco() {
  if (!fs.existsSync(srcLogo)) {
    throw new Error(`Logo not found at ${srcLogo}`);
  }

  const images = [];
  for (const size of sizes) {
    const buf = await sharp(srcLogo)
      .resize(size, size, {
        fit: 'contain',
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      })
      .png({ compressionLevel: 9 })
      .toBuffer();
    images.push({ size, buf });
  }

  // ICONDIR header (6 bytes)
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: 1 = ICO
  header.writeUInt16LE(images.length, 4); // count

  let offset = 6 + images.length * 16;
  const entries = [];
  for (const img of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(img.size >= 256 ? 0 : img.size, 0); // width (0 means 256)
    entry.writeUInt8(img.size >= 256 ? 0 : img.size, 1); // height
    entry.writeUInt8(0, 2); // palette
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(img.buf.length, 8); // byte length
    entry.writeUInt32LE(offset, 12); // offset
    offset += img.buf.length;
    entries.push(entry);
  }

  const icoBuffer = Buffer.concat([header, ...entries, ...images.map((i) => i.buf)]);
  fs.writeFileSync(outIco, icoBuffer);
  console.log(`Generated ${outIco} (${icoBuffer.length} bytes, sizes: ${sizes.join(',')})`);
}

buildIco().catch((err) => {
  console.error(err);
  process.exit(1);
});
