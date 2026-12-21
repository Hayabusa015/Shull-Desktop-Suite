/* A small, real Word file for tests: one paragraph, in the house font. The document check opens what a job made,
 * so a stand-in can't be a line of text with a .docx name. */
import { crc32 } from 'node:zlib';

/** A zip with one stored (uncompressed) file. */
function zipOne(name, text) {
  const n = Buffer.from(name), d = Buffer.from(text);
  const head = Buffer.alloc(26);
  head.writeUInt16LE(20, 0); head.writeUInt32LE(crc32(d), 10); head.writeUInt32LE(d.length, 14); head.writeUInt32LE(d.length, 18); head.writeUInt16LE(n.length, 22);
  const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), head, n, d]);
  const central = Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), head, Buffer.alloc(14), n]);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1'); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(central.length, 12); end.writeUInt32LE(local.length, 16);
  return Buffer.concat([local, central, end]);
}

export const makeDocx = (text) => zipOne('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:rFonts w:ascii="Trade Gothic Next"/></w:rPr><w:t>${text.replace(/[&<]/g, (c) => (c === '&' ? '&amp;' : '&lt;'))}</w:t></w:r></w:p></w:body></w:document>`);
