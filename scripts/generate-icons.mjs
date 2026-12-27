import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const publicDir = path.resolve(process.cwd(), 'public');
fs.mkdirSync(publicDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function createChurchIconPng(size, maskable = false) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const bg = [30, 58, 95, 255];      // #1E3A5F
  const cross = [250, 248, 244, 255]; // #FAF8F4
  const gold = [197, 157, 95, 255];   // #C59D5F

  const center = size / 2;
  const scale = maskable ? 0.68 : 0.84;
  const ringR = size * 0.36 * scale;
  const ringW = Math.max(2, size * 0.016 * scale);
  const vHalfW = size * 0.045 * scale;
  const vTop = center - size * 0.27 * scale;
  const vBot = center + size * 0.27 * scale;
  const hHalfW = size * 0.19 * scale;
  const hTop = center - size * 0.12 * scale;
  const hBot = hTop + size * 0.09 * scale;
  const gemR = size * 0.03 * scale;
  const gemCy = (hTop + hBot) / 2;

  const cornerR = maskable ? 0 : size * 0.2;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      let color = bg;

      // Transparent rounded corners for non-maskable icons
      if (cornerR > 0) {
        const dx = Math.max(cornerR - x, 0, x - (size - 1 - cornerR));
        const dy = Math.max(cornerR - y, 0, y - (size - 1 - cornerR));
        if (dx * dx + dy * dy > cornerR * cornerR) {
          color = [0, 0, 0, 0];
        }
      }

      if (color[3] > 0) {
        const dist = Math.hypot(x - center, y - center);
        if (Math.abs(dist - ringR) <= ringW / 2) {
          color = gold;
        }
        const inVert = Math.abs(x - center) <= vHalfW && y >= vTop && y <= vBot;
        const inHorz = Math.abs(x - center) <= hHalfW && y >= hTop && y <= hBot;
        if (inVert || inHorz) {
          color = cross;
        }
        if (Math.hypot(x - center, y - gemCy) <= gemR) {
          color = gold;
        }
      }

      const idx = rowStart + 1 + x * 4;
      raw[idx] = color[0];
      raw[idx + 1] = color[1];
      raw[idx + 2] = color[2];
      raw[idx + 3] = color[3];
    }
  }

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

fs.writeFileSync(path.join(publicDir, 'pwa-192x192.png'), createChurchIconPng(192, false));
fs.writeFileSync(path.join(publicDir, 'pwa-512x512.png'), createChurchIconPng(512, false));
fs.writeFileSync(path.join(publicDir, 'pwa-maskable-512x512.png'), createChurchIconPng(512, true));
fs.writeFileSync(path.join(publicDir, 'apple-touch-icon.png'), createChurchIconPng(180, false));
console.log('Generated PWA PNG icons in /public');
