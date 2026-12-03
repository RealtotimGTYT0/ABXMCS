import { AppError } from "./errors.ts";

export type ImageMime = "image/png" | "image/jpeg" | "image/gif" | "image/webp";
export interface ImageInfo { mime: ImageMime; width: number; height: number; animated: boolean }

const bad = (): never => { throw new AppError("VALIDATION", "That picture is damaged or not a PNG, JPG, GIF or WebP"); };
const at = (b: Uint8Array, i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x);
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));

/**
 * Reads the type, size and "does it move?" of a picture straight from its bytes, without decoding it
 * (so a small file can never expand into something huge). The type comes from the bytes, never the file name.
 */
export function inspectImage(b: Uint8Array): ImageInfo {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length >= 8 && at(b, 0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) {
    if (b.length < 33 || ascii(b, 12, 4) !== "IHDR") bad();
    let animated = false;
    for (let p = 8, n = 0; p + 8 <= b.length && n < 2000; n++) {      // walk the chunk list: an animated PNG has an "acTL" chunk
      const len = dv.getUint32(p), type = ascii(b, p + 4, 4);
      if (type === "acTL") animated = true;
      if (type === "IDAT" || type === "IEND") break;
      p += 12 + len;
    }
    return { mime: "image/png", width: dv.getUint32(16), height: dv.getUint32(20), animated };
  }
  if (b.length >= 4 && at(b, 0, 0xff, 0xd8, 0xff)) {
    for (let p = 2; p + 4 <= b.length;) {
      if (b[p] !== 0xff) bad();
      const m = b[p + 1]!;
      if (m === 0xff) { p++; continue; }
      if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { p += 2; continue; }
      const len = dv.getUint16(p + 2);
      if (len < 2) bad();
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        if (p + 9 > b.length) bad();
        return { mime: "image/jpeg", height: dv.getUint16(p + 5), width: dv.getUint16(p + 7), animated: false };
      }
      if (m === 0xda) break;
      p += 2 + len;
    }
    return bad();
  }
  if (b.length >= 10 && (ascii(b, 0, 6) === "GIF87a" || ascii(b, 0, 6) === "GIF89a")) {
    const width = dv.getUint16(6, true), height = dv.getUint16(8, true);
    let p = 13 + ((b[10]! & 0x80) ? 3 * (1 << ((b[10]! & 7) + 1)) : 0), frames = 0;
    while (p < b.length) {
      const t = b[p]!;
      if (t === 0x3b) break;
      if (t === 0x21) { p += 2; while (p < b.length && b[p] !== 0) p += b[p]! + 1; p++; continue; }
      if (t === 0x2c) {
        if (p + 10 > b.length) bad();
        frames++;
        const flags = b[p + 9]!;
        p += 10 + ((flags & 0x80) ? 3 * (1 << ((flags & 7) + 1)) : 0) + 1;
        while (p < b.length && b[p] !== 0) p += b[p]! + 1;
        p++;
        if (frames > 1) break;
        continue;
      }
      bad();
    }
    if (frames === 0) bad();
    return { mime: "image/gif", width, height, animated: frames > 1 };
  }
  if (b.length >= 30 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") {
    const kind = ascii(b, 12, 4);
    if (kind === "VP8X") return { mime: "image/webp", width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)), animated: (b[20]! & 0x02) !== 0 };
    if (kind === "VP8 ") return { mime: "image/webp", width: dv.getUint16(26, true) & 0x3fff, height: dv.getUint16(28, true) & 0x3fff, animated: false };
    if (kind === "VP8L" && b[20] === 0x2f) {
      const bits = dv.getUint32(21, true);
      return { mime: "image/webp", width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1, animated: false };
    }
  }
  return bad();
}

/** Removes camera/location data (EXIF, XMP, comments) from a JPEG; the picture itself is untouched. Other types are returned as they are. */
export function stripJpegMetadata(b: Uint8Array): Uint8Array {
  if (!(b.length >= 4 && at(b, 0, 0xff, 0xd8, 0xff))) return b;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: number[][] = [[0xff, 0xd8]];
  let p = 2, tail = b.length;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) break;
    const m = b[p + 1]!;
    if (m === 0xda) { tail = p; break; }                     // start of the picture data: copy the rest as it is
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { out.push([0xff, m]); p += 2; continue; }
    const len = dv.getUint16(p + 2);
    if (len < 2 || p + 2 + len > b.length) break;
    const drop = m === 0xe1 || m === 0xed || m === 0xfe;      // APP1 (EXIF/XMP), APP13 (Photoshop), comments
    if (!drop) out.push(Array.from(b.subarray(p, p + 2 + len)));
    p += 2 + len;
  }
  const head = Uint8Array.from(out.flat());
  const res = new Uint8Array(head.length + (b.length - tail));
  res.set(head, 0); res.set(b.subarray(tail), head.length);
  return res;
}
