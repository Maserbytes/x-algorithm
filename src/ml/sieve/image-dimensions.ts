// Read dimensions before passing an untrusted compressed image to the decoder.
export function imageDimensions(bytes: Uint8Array) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number, name: string) => [...name].every((c, i) => bytes[offset + i] === c.charCodeAt(0));
  if (bytes.length >= 24 && data.getBigUint64(0) === 0x89504e470d0a1a0an &&
      data.getUint32(8) === 13 && tag(12, 'IHDR')) {
    return { width: data.getUint32(16), height: data.getUint32(20), type: 'image/png' };
  }
  if (bytes.length >= 30 && tag(0, 'RIFF') && tag(8, 'WEBP')) {
    if (tag(12, 'VP8X') && data.getUint32(16, true) === 10) {
      const u24 = (i: number) => bytes[i]! + 256 * bytes[i + 1]! + 65536 * bytes[i + 2]!;
      return { width: 1 + u24(24), height: 1 + u24(27), type: 'image/webp' };
    }
    if (tag(12, 'VP8L') && bytes[20] === 0x2f) {
      const bits = data.getUint32(21, true);
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff), type: 'image/webp' };
    }
    if (tag(12, 'VP8 ') && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a) {
      return { width: data.getUint16(26, true) & 0x3fff, height: data.getUint16(28, true) & 0x3fff, type: 'image/webp' };
    }
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 3 < bytes.length && bytes[i++] === 0xff) {
      while (bytes[i] === 0xff) i++;
      const marker = bytes[i++]!;
      if (marker === 0xda || marker === 0xd9 || i + 2 > bytes.length) break;
      const length = data.getUint16(i);
      if (length < 2 || i + length > bytes.length) break;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc && length >= 8) {
        return { width: data.getUint16(i + 5), height: data.getUint16(i + 3), type: 'image/jpeg' };
      }
      i += length;
    }
  }
  throw new Error('Unsupported or invalid Sieve image format');
}
