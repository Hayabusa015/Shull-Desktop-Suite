/* Just enough PNG for the picture tests: write an RGBA image, and read an 8-bit RGB or RGBA one back. */
import { deflateSync, inflateSync, crc32 } from 'node:zlib';

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const len = Buffer.alloc(4), crc = Buffer.alloc(4);
  len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

/** @param {(x: number, y: number) => number[]} at  [r, g, b, a] of a pixel */
export function writePng(w, h, at) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(at(x, y), y * (w * 4 + 1) + 1 + x * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** @returns {{w: number, h: number, at: (x: number, y: number) => number[]}} */
export function readPng(buf) {
  let w, h, n; const idat = [];
  for (let i = 8; i < buf.length;) {
    const len = buf.readUInt32BE(i), type = buf.toString('latin1', i + 4, i + 8), d = buf.subarray(i + 8, i + 8 + len);
    if (type === 'IHDR') {
      w = d.readUInt32BE(0); h = d.readUInt32BE(4); n = { 2: 3, 6: 4 }[d[9]];
      if (d[8] !== 8 || !n || d[12]) throw new Error(`Not a PNG this reads: depth ${d[8]}, colour ${d[9]}, interlace ${d[12]}`);
    } else if (type === 'IDAT') idat.push(d);
    i += len + 12;
  }
  const raw = inflateSync(Buffer.concat(idat)), row = w * n, out = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const a = x >= n ? out[y * row + x - n] : 0, b = y ? out[(y - 1) * row + x] : 0, c = x >= n && y ? out[(y - 1) * row + x - n] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const add = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      out[y * row + x] = raw[y * (row + 1) + 1 + x] + add;
    }
  }
  return { w, h, at: (x, y) => [...out.subarray((y * w + x) * n, (y * w + x) * n + n)] };
}
