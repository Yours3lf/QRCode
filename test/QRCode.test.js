"use strict";

import { describe, expect, it } from "vitest";
import jsQR from "jsqr";
import { readBarcodes } from "zxing-wasm/reader";
import QR, {
  alignmentPositions,
  byteCapacity,
  dataCodewords,
  drawToCanvas,
  encode,
  formatBits,
  rawDataModules,
  reedSolomonDivisor,
  reedSolomonRemainder,
  symbolSize,
  toPathData,
  toSvgElement,
  versionBits,
} from "../QRCode.js";

const kLevels = ["L", "M", "Q", "H"];

// Pixels for a symbol, quiet zone included, as a decoder reads a photo.
function rasterize(qr, scale = 3, margin = 4) {
  const width = (qr.size + margin * 2) * scale;
  const pixels = new Uint8ClampedArray(width * width * 4).fill(255);
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) {
      if (!qr.isDark(x, y)) continue;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const px = (x + margin) * scale + dx;
          const py = (y + margin) * scale + dy;
          const i = (py * width + px) * 4;
          pixels[i] = pixels[i + 1] = pixels[i + 2] = 0;
        }
      }
    }
  }
  return { pixels, width };
}

function decodeJsQR(qr) {
  const { pixels, width } = rasterize(qr);
  return jsQR(pixels, width, width, { inversionAttempts: "dontInvert" });
}

async function decodeZXing(qr) {
  const { pixels, width } = rasterize(qr);
  const found = await readBarcodes(
    { data: pixels, width, height: width, colorSpace: "srgb" },
    { formats: ["QRCode"], tryHarder: true, textMode: "Plain" },
  );
  return found.length == 1 ? found[0] : null;
}

// Both decoders must give back exactly these bytes, and report the version.
// jsQR lists version 23's alignment centres as 6, 30, 54, 74, 102 where the
// standard has 78, so it misreads correct version 23 symbols (23-L fails;
// M, Q and H recover by error correction). zxing-cpp alone checks those.
async function expectDecodes(qr, bytes, what) {
  const zx = await decodeZXing(qr);
  expect(zx, "zxing " + what).not.toBeNull();
  expect(zx.version, "zxing version " + what).toBe(String(qr.version));
  expect(Array.from(zx.bytes), "zxing bytes " + what).toEqual(
    Array.from(bytes),
  );
  if (qr.version == 23) return;
  const js = decodeJsQR(qr);
  expect(js, "jsQR " + what).not.toBeNull();
  expect(js.version, "jsQR version " + what).toBe(qr.version);
  expect(js.binaryData, "jsQR bytes " + what).toEqual(Array.from(bytes));
}

const utf8 = (text) => new TextEncoder().encode(text);

// Deterministic printable ASCII, so a failure names the same input again.
function asciiText(length, seed) {
  let state = seed >>> 0 || 1;
  let s = "";
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    s += String.fromCharCode(33 + ((state >>> 16) % 94));
  }
  return s;
}

describe("tables", () => {
  it("has the byte capacities the standard lists", () => {
    const expected = {
      1: [17, 14, 11, 7],
      2: [32, 26, 20, 14],
      7: [154, 122, 86, 64],
      10: [271, 213, 151, 119],
      27: [1465, 1125, 805, 625],
      40: [2953, 2331, 1663, 1273],
    };
    for (const [version, capacities] of Object.entries(expected)) {
      kLevels.forEach((ecc, i) => {
        expect(byteCapacity(Number(version), ecc), version + "-" + ecc).toBe(
          capacities[i],
        );
      });
    }
  });

  it("splits every version and level into whole blocks", () => {
    for (let v = 1; v <= 40; v++) {
      expect(symbolSize(v)).toBe(17 + 4 * v);
      for (const ecc of kLevels) {
        expect(dataCodewords(v, ecc)).toBeGreaterThan(0);
        expect(byteCapacity(v, ecc)).toBeGreaterThan(0);
      }
    }
    expect(rawDataModules(1)).toBe(208);
    expect(rawDataModules(40)).toBe(29648);
  });

  it("places alignment patterns where the standard lists them", () => {
    expect(alignmentPositions(1)).toEqual([]);
    expect(alignmentPositions(2)).toEqual([6, 18]);
    expect(alignmentPositions(7)).toEqual([6, 22, 38]);
    expect(alignmentPositions(14)).toEqual([6, 26, 46, 66]);
    expect(alignmentPositions(32)).toEqual([6, 34, 60, 86, 112, 138]);
    expect(alignmentPositions(36)).toEqual([6, 24, 50, 76, 102, 128, 154]);
    expect(alignmentPositions(40)).toEqual([6, 30, 58, 86, 114, 142, 170]);
  });
});

describe("Reed-Solomon", () => {
  it("matches the standard's worked example (01234567, 1-M)", () => {
    const data = [
      0x10, 0x20, 0x0c, 0x56, 0x61, 0x80, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11,
      0xec, 0x11, 0xec, 0x11,
    ];
    expect(reedSolomonRemainder(data, reedSolomonDivisor(10))).toEqual([
      0xa5, 0x24, 0xd4, 0xc1, 0xed, 0x36, 0xc7, 0x87, 0x2c, 0x55,
    ]);
  });

  it("matches the HELLO WORLD 1-M example", () => {
    const data = [
      32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17,
    ];
    expect(reedSolomonRemainder(data, reedSolomonDivisor(10))).toEqual([
      196, 35, 39, 119, 235, 215, 231, 226, 93, 23,
    ]);
  });
});

describe("format and version information", () => {
  it("has the standard's format bit strings", () => {
    expect(formatBits("L", 0)).toBe(0b111011111000100);
    expect(formatBits("M", 0)).toBe(0b101010000010010);
    expect(formatBits("Q", 0)).toBe(0b011010101011111);
    expect(formatBits("H", 0)).toBe(0b001011010001001);
    expect(formatBits("M", 5)).toBe(0b100000011001110);
  });

  it("has the standard's version bit strings", () => {
    expect(versionBits(7)).toBe(0x07c94);
    expect(versionBits(8)).toBe(0x085bc);
    expect(versionBits(40)).toBe(0x28c69);
  });
});

describe("decodes with independent decoders (zxing-cpp and jsQR)", () => {
  for (const ecc of kLevels) {
    it("every version at capacity, level " + ecc, async () => {
      for (let v = 1; v <= 40; v++) {
        const text = asciiText(byteCapacity(v, ecc), v * 31 + ecc.charCodeAt(0));
        const qr = encode(text, { ecc });
        expect(qr.version, "version " + v + "-" + ecc).toBe(v);
        await expectDecodes(qr, utf8(text), v + "-" + ecc);
      }
    }, 120000);
  }

  it("goes up a version one byte past capacity", async () => {
    for (const ecc of kLevels) {
      for (const v of [1, 6, 9, 26, 39]) {
        const text = asciiText(byteCapacity(v, ecc) + 1, v);
        const qr = encode(text, { ecc });
        expect(qr.version).toBe(v + 1);
        await expectDecodes(qr, utf8(text), v + 1 + "-" + ecc);
      }
    }
  });

  it("every mask pattern", async () => {
    for (const v of [1, 7, 21, 23]) {
      for (const ecc of kLevels) {
        for (let mask = 0; mask < 8; mask++) {
          const text = asciiText(byteCapacity(v, ecc), mask + v);
          const qr = encode(text, { ecc, mask, minVersion: v });
          expect(qr.mask).toBe(mask);
          await expectDecodes(qr, utf8(text), v + "-" + ecc + " mask " + mask);
        }
      }
    }
  }, 60000);

  it("UTF-8 text and raw bytes", async () => {
    const text = "Köszönöm 🙏 — ありがとう";
    await expectDecodes(encode(text, { ecc: "Q" }), utf8(text), "utf-8");

    const bytes = new Uint8Array(256);
    for (let i = 0; i < 256; i++) bytes[i] = i;
    await expectDecodes(encode(bytes, { ecc: "L" }), bytes, "all bytes");
  });

  it("empty input", async () => {
    const qr = encode("");
    expect(qr.version).toBe(1);
    expect(decodeJsQR(qr).binaryData).toEqual([]);
  });

  it("respects minVersion", async () => {
    const qr = encode("bc1q", { minVersion: 5 });
    expect(qr.version).toBe(5);
    await expectDecodes(qr, utf8("bc1q"), "minVersion");
  });
});

describe("argument checks", () => {
  it("refuses data past maxVersion", () => {
    expect(() => encode("x".repeat(2954), { ecc: "L" })).toThrow(RangeError);
    expect(() => encode("x".repeat(15), { maxVersion: 1 })).toThrow(
      /does not fit version 1-M/,
    );
  });

  it("refuses bad options", () => {
    expect(() => encode("a", { ecc: "X" })).toThrow(RangeError);
    expect(() => encode("a", { mask: 8 })).toThrow(RangeError);
    expect(() => encode("a", { minVersion: 0 })).toThrow(RangeError);
    expect(() => encode("a", { minVersion: 5, maxVersion: 4 })).toThrow(
      RangeError,
    );
    expect(() => encode([256])).toThrow(RangeError);
    expect(() => encode(12)).toThrow(TypeError);
  });

  it("isDark is false outside the symbol", () => {
    const qr = encode("a");
    expect(qr.isDark(-1, 0)).toBe(false);
    expect(qr.isDark(0, qr.size)).toBe(false);
    // Finder corner.
    expect(qr.isDark(0, 0)).toBe(true);
  });
});

describe("drawing", () => {
  it("path data covers exactly the dark modules", () => {
    const qr = encode("path check", { ecc: "H" });
    const margin = 2;
    const d = toPathData(qr, margin);
    const seen = new Set();
    for (const m of d.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)) {
      const [x, y, w, back] = m.slice(1).map(Number);
      expect(back).toBe(w);
      for (let i = 0; i < w; i++) seen.add(x - margin + i + "," + (y - margin));
    }
    expect(d.replace(/M\d+ \d+h\d+v1h-\d+z/g, "")).toBe("");
    for (let y = 0; y < qr.size; y++) {
      for (let x = 0; x < qr.size; x++) {
        expect(seen.has(x + "," + y)).toBe(qr.isDark(x, y));
      }
    }
  });

  it("builds an svg element with attributes only", () => {
    const made = [];
    const doc = {
      createElementNS(ns, tag) {
        const el = {
          ns,
          tag,
          attrs: {},
          children: [],
          setAttribute(k, v) {
            this.attrs[k] = v;
          },
          appendChild(c) {
            this.children.push(c);
          },
        };
        made.push(el);
        return el;
      },
    };
    const qr = encode("svg");
    const svg = toSvgElement(qr, doc, { label: "Bitcoin address" });
    expect(svg.tag).toBe("svg");
    expect(svg.ns).toBe("http://www.w3.org/2000/svg");
    const total = qr.size + 8;
    expect(svg.attrs.viewBox).toBe("0 0 " + total + " " + total);
    expect(svg.attrs["aria-label"]).toBe("Bitcoin address");
    expect(svg.children.map((c) => c.tag)).toEqual(["rect", "path"]);
    expect(svg.children[1].attrs.d).toBe(toPathData(qr));
    expect(made.every((el) => !("style" in el.attrs))).toBe(true);

    const hidden = toSvgElement(qr, doc);
    expect(hidden.attrs["aria-hidden"]).toBe("true");
  });

  it("draws on a canvas", () => {
    const qr = encode("canvas");
    const rects = [];
    const ctx = {
      fillStyle: "",
      fillRect(x, y, w, h) {
        rects.push([this.fillStyle, x, y, w, h]);
      },
    };
    const canvas = { width: 0, height: 0, getContext: () => ctx };
    drawToCanvas(qr, canvas, { scale: 2, margin: 1 });
    expect(canvas.width).toBe((qr.size + 2) * 2);
    let dark = 0;
    for (let y = 0; y < qr.size; y++) {
      for (let x = 0; x < qr.size; x++) dark += qr.isDark(x, y) ? 1 : 0;
    }
    expect(rects.length).toBe(1 + dark);
    expect(rects[0]).toEqual(["#fff", 0, 0, canvas.width, canvas.width]);
  });

  it("default export carries the API", () => {
    expect(QR.encode).toBe(encode);
    expect(QR.Ecc.H).toBe("H");
  });
});
