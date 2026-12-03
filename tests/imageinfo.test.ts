import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { inspectImage, stripJpegMetadata } from "../src/lib/imageinfo.ts";

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const png = (w: number, h: number) => new Uint8Array(PNG.sync.write(new PNG({ width: w, height: h })));
function apng(w: number, h: number): Uint8Array {
  const base = png(w, h), ihdrEnd = 8 + 8 + 13 + 4;
  const actl = [...be32(8), ...Buffer.from("acTL"), 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0];
  return Uint8Array.from([...base.subarray(0, ihdrEnd), ...actl, ...base.subarray(ihdrEnd)]);
}
function gif(frames: number): Uint8Array {
  const out: number[] = [...Buffer.from("GIF89a"), 4, 0, 3, 0, 0x00, 0, 0];
  for (let i = 0; i < frames; i++) out.push(0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 4, 0, 3, 0, 0x80, 0, 0, 0, 255, 255, 255, 2, 3, 0x4c, 0x01, 0x00, 0x00);
  out.push(0x3b);
  return Uint8Array.from(out);
}
const jpeg = (withExif: boolean) => Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0, 16, ...Buffer.from("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0,
  ...(withExif ? [0xff, 0xe1, 0, 10, ...Buffer.from("Exif\0GPS")] : []),
  0xff, 0xc0, 0, 17, 8, 0, 90, 1, 44, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1,
  0xff, 0xda, 0, 12, 3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0, 1, 2, 3, 4, 0xff, 0xd9]);
const webpX = (animated: boolean, w: number, h: number) => Uint8Array.from([
  ...Buffer.from("RIFF"), 22, 0, 0, 0, ...Buffer.from("WEBP"), ...Buffer.from("VP8X"), 10, 0, 0, 0,
  animated ? 0x02 : 0, 0, 0, 0, (w - 1) & 255, ((w - 1) >> 8) & 255, ((w - 1) >> 16) & 255, (h - 1) & 255, ((h - 1) >> 8) & 255, ((h - 1) >> 16) & 255]);

describe("inspectImage", () => {
  it("reads PNG size and spots animated PNGs", () => {
    expect(inspectImage(png(40, 20))).toEqual({ mime: "image/png", width: 40, height: 20, animated: false });
    expect(inspectImage(apng(40, 20))).toMatchObject({ mime: "image/png", animated: true });
  });
  it("reads GIF size and counts frames", () => {
    expect(inspectImage(gif(1))).toEqual({ mime: "image/gif", width: 4, height: 3, animated: false });
    expect(inspectImage(gif(3))).toMatchObject({ animated: true });
  });
  it("reads JPEG size", () => { expect(inspectImage(jpeg(true))).toEqual({ mime: "image/jpeg", width: 300, height: 90, animated: false }); });
  it("reads WebP size and the animation flag", () => {
    expect(inspectImage(webpX(false, 800, 200))).toEqual({ mime: "image/webp", width: 800, height: 200, animated: false });
    expect(inspectImage(webpX(true, 800, 200))).toMatchObject({ animated: true });
  });
  it("refuses everything else without crashing", () => {
    for (const junk of [new Uint8Array(0), new Uint8Array([1, 2, 3]), Buffer.from("<svg onload=alert(1)>"), Buffer.from("GIF89a"), Buffer.from("RIFF....WEBP"), new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1])]) {
      expect(() => inspectImage(junk)).toThrow();
    }
    const cut = png(10, 10).subarray(0, 20); expect(() => inspectImage(cut)).toThrow();
  });
});

describe("stripJpegMetadata", () => {
  it("removes EXIF but keeps the picture readable", () => {
    const clean = stripJpegMetadata(jpeg(true));
    expect(Buffer.from(clean).includes(Buffer.from("Exif"))).toBe(false);
    expect(inspectImage(clean)).toMatchObject({ width: 300, height: 90 });
    expect(clean.length).toBeLessThan(jpeg(true).length);
    expect(Buffer.from(clean).equals(Buffer.from(jpeg(false)))).toBe(true);
  });
  it("leaves other types alone", () => { const p = png(4, 4); expect(stripJpegMetadata(p)).toBe(p); });
});
