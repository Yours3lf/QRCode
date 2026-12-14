"use strict";

// QR Code encoder (ISO/IEC 18004), byte mode only. No dependencies.
//
// encode(text, options) returns a symbol: { version, ecc, mask, size,
// isDark(x, y) }. x is the column and y the row, both from the top-left,
// without the quiet zone. toPathData, toSvgElement and drawToCanvas draw it.

export const Ecc = Object.freeze({
  L: "L",
  M: "M",
  Q: "Q",
  H: "H",
});

const kEccOrder = ["L", "M", "Q", "H"];

// Format information encodes the level with these two bits.
const kEccFormatBits = { L: 1, M: 0, Q: 3, H: 2 };

export const kMinVersion = 1;
export const kMaxVersion = 40;
export const kQuietZone = 4;

// Error correction codewords per block, by level then version (index 0
// unused). ISO/IEC 18004:2015 table 9.
const kEccCodewordsPerBlock = {
  L: [
    -1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30,
    28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
    30, 30, 30,
  ],
  M: [
    -1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26,
    26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
    28, 28, 28,
  ],
  Q: [
    -1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28,
    26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
    30, 30, 30,
  ],
  H: [
    -1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28,
    26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
    30, 30, 30,
  ],
};

// Error correction blocks, by level then version (index 0 unused).
const kEccBlocks = {
  L: [
    -1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10,
    12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25,
  ],
  M: [
    -1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17,
    17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
  ],
  Q: [
    -1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23,
    23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68,
  ],
  H: [
    -1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25,
    25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77,
    81,
  ],
};

const kPenaltyN1 = 3;
const kPenaltyN2 = 3;
const kPenaltyN3 = 40;
const kPenaltyN4 = 10;

function checkVersion(version) {
  if (
    !Number.isInteger(version) ||
    version < kMinVersion ||
    version > kMaxVersion
  ) {
    throw new RangeError("QR version must be an integer from 1 to 40");
  }
}

function checkEcc(ecc) {
  if (!kEccOrder.includes(ecc)) {
    throw new RangeError('QR error correction must be "L", "M", "Q" or "H"');
  }
}

export function symbolSize(version) {
  checkVersion(version);
  return version * 4 + 17;
}

// Modules left for data and error correction once every function pattern
// and the format and version information are placed, remainder bits
// included.
export function rawDataModules(version) {
  checkVersion(version);
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const alignCount = Math.floor(version / 7) + 2;
    result -= (25 * alignCount - 10) * alignCount - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}

export function dataCodewords(version, ecc) {
  checkEcc(ecc);
  return (
    Math.floor(rawDataModules(version) / 8) -
    kEccCodewordsPerBlock[ecc][version] * kEccBlocks[ecc][version]
  );
}

function countBits(version) {
  return version <= 9 ? 8 : 16;
}

// Bytes one symbol of this version and level holds in byte mode.
export function byteCapacity(version, ecc) {
  return Math.floor(
    (dataCodewords(version, ecc) * 8 - 4 - countBits(version)) / 8,
  );
}

// Centre coordinates of the alignment patterns, in ascending order.
export function alignmentPositions(version) {
  checkVersion(version);
  if (version == 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step =
    Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  const result = [6];
  for (let pos = symbolSize(version) - 7; result.length < count; pos -= step) {
    result.splice(1, 0, pos);
  }
  return result;
}

// GF(2^8) with the QR field polynomial x^8 + x^4 + x^3 + x^2 + 1.
function gfMultiply(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

// Coefficients of the generator polynomial of this degree, highest power
// first, leading 1 left out.
export function reedSolomonDivisor(degree) {
  if (!Number.isInteger(degree) || degree < 1 || degree > 255) {
    throw new RangeError("Reed-Solomon degree must be from 1 to 255");
  }
  const result = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < degree) result[j] ^= result[j + 1];
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

// Error correction codewords for one block of data codewords.
export function reedSolomonRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift();
    result.push(0);
    for (let i = 0; i < divisor.length; i++) {
      result[i] ^= gfMultiply(divisor[i], factor);
    }
  }
  return result;
}

// 15 format bits for a level and mask, BCH code and mask pattern applied.
export function formatBits(ecc, mask) {
  checkEcc(ecc);
  if (!Number.isInteger(mask) || mask < 0 || mask > 7) {
    throw new RangeError("QR mask must be an integer from 0 to 7");
  }
  const data = (kEccFormatBits[ecc] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

// 18 version bits (versions 7 and up), BCH code applied.
export function versionBits(version) {
  checkVersion(version);
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | rem;
}

function bit(value, i) {
  return ((value >>> i) & 1) != 0;
}

// Data codewords: mode, count, bytes, terminator, padding.
function buildDataCodewords(bytes, version, ecc) {
  const capacityBits = dataCodewords(version, ecc) * 8;
  const bits = [];
  const push = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, countBits(version));
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, capacityBits - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  const result = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    result.push(b);
  }
  for (let pad = 0xec; result.length < capacityBits / 8; pad ^= 0xec ^ 0x11) {
    result.push(pad);
  }
  return result;
}

// Splits data into blocks, appends each block's error correction, and
// interleaves them in the order they are placed.
function interleave(data, version, ecc) {
  const blockCount = kEccBlocks[ecc][version];
  const eccLength = kEccCodewordsPerBlock[ecc][version];
  const rawCodewords = Math.floor(rawDataModules(version) / 8);
  const shortBlockCount = blockCount - (rawCodewords % blockCount);
  const shortBlockLength = Math.floor(rawCodewords / blockCount);
  const divisor = reedSolomonDivisor(eccLength);

  const blocks = [];
  for (let i = 0, k = 0; i < blockCount; i++) {
    const length =
      shortBlockLength - eccLength + (i < shortBlockCount ? 0 : 1);
    const block = data.slice(k, k + length);
    k += length;
    const eccWords = reedSolomonRemainder(block, divisor);
    // A placeholder keeps short and long blocks the same length.
    if (i < shortBlockCount) block.push(0);
    blocks.push(block.concat(eccWords));
  }

  const result = [];
  for (let i = 0; i < blocks[0].length; i++) {
    for (let j = 0; j < blocks.length; j++) {
      if (i != shortBlockLength - eccLength || j >= shortBlockCount) {
        result.push(blocks[j][i]);
      }
    }
  }
  return result;
}

class Grid {
  constructor(size) {
    this.size = size;
    this.dark = new Uint8Array(size * size);
    this.isFunction = new Uint8Array(size * size);
  }

  get(x, y) {
    return this.dark[y * this.size + x] != 0;
  }

  set(x, y, dark) {
    this.dark[y * this.size + x] = dark ? 1 : 0;
  }

  setFunction(x, y, dark) {
    this.set(x, y, dark);
    this.isFunction[y * this.size + x] = 1;
  }

  isFunctionModule(x, y) {
    return this.isFunction[y * this.size + x] != 0;
  }
}

function drawFinder(grid, cx, cy) {
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || y < 0 || x >= grid.size || y >= grid.size) continue;
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      grid.setFunction(x, y, dist != 2 && dist != 4);
    }
  }
}

function drawAlignment(grid, cx, cy) {
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      grid.setFunction(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) != 1);
    }
  }
}

function drawFormat(grid, ecc, mask) {
  const bits = formatBits(ecc, mask);
  const size = grid.size;
  // Copy beside the top-left finder.
  for (let i = 0; i <= 5; i++) grid.setFunction(8, i, bit(bits, i));
  grid.setFunction(8, 7, bit(bits, 6));
  grid.setFunction(8, 8, bit(bits, 7));
  grid.setFunction(7, 8, bit(bits, 8));
  for (let i = 9; i < 15; i++) grid.setFunction(14 - i, 8, bit(bits, i));
  // Copy split between the top-right and bottom-left finders.
  for (let i = 0; i < 8; i++) grid.setFunction(size - 1 - i, 8, bit(bits, i));
  for (let i = 8; i < 15; i++) grid.setFunction(8, size - 15 + i, bit(bits, i));
  // The module that is always dark.
  grid.setFunction(8, size - 8, true);
}

function drawVersion(grid, version) {
  if (version < 7) return;
  const bits = versionBits(version);
  for (let i = 0; i < 18; i++) {
    const a = grid.size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    grid.setFunction(a, b, bit(bits, i));
    grid.setFunction(b, a, bit(bits, i));
  }
}

function drawFunctionPatterns(grid, version, ecc) {
  const size = grid.size;
  for (let i = 0; i < size; i++) {
    grid.setFunction(6, i, i % 2 == 0);
    grid.setFunction(i, 6, i % 2 == 0);
  }
  drawFinder(grid, 3, 3);
  drawFinder(grid, size - 4, 3);
  drawFinder(grid, 3, size - 4);

  const positions = alignmentPositions(version);
  const last = positions.length - 1;
  for (let i = 0; i <= last; i++) {
    for (let j = 0; j <= last; j++) {
      // The three corners a finder already holds.
      if (
        (i == 0 && j == 0) ||
        (i == 0 && j == last) ||
        (i == last && j == 0)
      ) {
        continue;
      }
      drawAlignment(grid, positions[i], positions[j]);
    }
  }
  // Reserve the format areas; the real bits go in once the mask is known.
  drawFormat(grid, ecc, 0);
  drawVersion(grid, version);
}

// Places codewords in the two-column zigzag from the bottom-right corner.
function drawCodewords(grid, codewords) {
  const size = grid.size;
  const totalBits = codewords.length * 8;
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    // The vertical timing pattern takes column 6.
    if (right == 6) right = 5;
    const upward = ((right + 1) & 2) == 0;
    for (let vert = 0; vert < size; vert++) {
      const y = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        if (grid.isFunctionModule(x, y)) continue;
        // Remainder bits past the last codeword stay light.
        if (i < totalBits) {
          grid.set(x, y, bit(codewords[i >>> 3], 7 - (i & 7)));
          i++;
        }
      }
    }
  }
  if (i != totalBits) throw new Error("QR codeword placement overran");
}

function maskApplies(mask, x, y) {
  switch (mask) {
    case 0:
      return (x + y) % 2 == 0;
    case 1:
      return y % 2 == 0;
    case 2:
      return x % 3 == 0;
    case 3:
      return (x + y) % 3 == 0;
    case 4:
      return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 == 0;
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) == 0;
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 == 0;
    case 7:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 == 0;
    default:
      throw new RangeError("QR mask must be an integer from 0 to 7");
  }
}

// XOR is its own inverse, so applying a mask twice removes it.
function applyMask(grid, mask) {
  for (let y = 0; y < grid.size; y++) {
    for (let x = 0; x < grid.size; x++) {
      if (!grid.isFunctionModule(x, y) && maskApplies(mask, x, y)) {
        grid.set(x, y, !grid.get(x, y));
      }
    }
  }
}

// Penalty score for one line of modules (rules 1 and 3).
function linePenalty(line) {
  let result = 0;
  let run = 1;
  for (let i = 1; i <= line.length; i++) {
    if (i < line.length && line[i] == line[i - 1]) {
      run++;
      continue;
    }
    if (run >= 5) result += kPenaltyN1 + (run - 5);
    run = 1;
  }
  // 1:1:3:1:1 dark-light-dark-light-dark with four light modules on one
  // side, counted where it lies inside the symbol.
  for (let i = 0; i + 11 <= line.length; i++) {
    const core =
      line[i + 4] &&
      !line[i + 5] &&
      line[i + 6] &&
      line[i + 7] &&
      line[i + 8] &&
      !line[i + 9] &&
      line[i + 10];
    const lightBefore =
      !line[i] && !line[i + 1] && !line[i + 2] && !line[i + 3];
    if (core && lightBefore) result += kPenaltyN3;
    const core2 =
      line[i] &&
      !line[i + 1] &&
      line[i + 2] &&
      line[i + 3] &&
      line[i + 4] &&
      !line[i + 5] &&
      line[i + 6];
    const lightAfter =
      !line[i + 7] && !line[i + 8] && !line[i + 9] && !line[i + 10];
    if (core2 && lightAfter) result += kPenaltyN3;
  }
  return result;
}

export function penaltyScore(grid) {
  const size = grid.size;
  let result = 0;
  const row = new Array(size);
  const column = new Array(size);
  for (let a = 0; a < size; a++) {
    for (let b = 0; b < size; b++) {
      row[b] = grid.get(b, a);
      column[b] = grid.get(a, b);
    }
    result += linePenalty(row) + linePenalty(column);
  }
  for (let y = 0; y + 1 < size; y++) {
    for (let x = 0; x + 1 < size; x++) {
      const c = grid.get(x, y);
      if (
        c == grid.get(x + 1, y) &&
        c == grid.get(x, y + 1) &&
        c == grid.get(x + 1, y + 1)
      ) {
        result += kPenaltyN2;
      }
    }
  }
  let dark = 0;
  for (let i = 0; i < grid.dark.length; i++) dark += grid.dark[i];
  const total = size * size;
  // Each full 5% step away from half dark costs N4.
  const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
  result += Math.max(0, k) * kPenaltyN4;
  return result;
}

// A UTF-16 surrogate without its pair.
const kLoneSurrogate =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function toBytes(data) {
  if (typeof data === "string") {
    // TextEncoder would put U+FFFD in place of a lone surrogate, and the
    // symbol would then hold other text than the caller's.
    if (kLoneSurrogate.test(data)) {
      throw new TypeError("QR text holds a lone UTF-16 surrogate");
    }
    return new TextEncoder().encode(data);
  }
  if (data instanceof Uint8Array) return data;
  if (Array.isArray(data)) {
    for (const b of data) {
      if (!Number.isInteger(b) || b < 0 || b > 255) {
        throw new RangeError("QR byte data must hold integers from 0 to 255");
      }
    }
    return Uint8Array.from(data);
  }
  throw new TypeError("QR data must be a string, a Uint8Array or a byte array");
}

// Encodes text (as UTF-8; a lone surrogate throws TypeError) or bytes in
// byte mode, in the smallest version
// from minVersion to maxVersion that holds it at the given level.
//   ecc: "L", "M" (default), "Q" or "H"
//   minVersion, maxVersion: 1 .. 40
//   mask: 0 .. 7, or leave out to pick the lowest penalty
export function encode(data, options = {}) {
  const bytes = toBytes(data);
  const ecc = options.ecc ?? Ecc.M;
  checkEcc(ecc);
  const minVersion = options.minVersion ?? kMinVersion;
  const maxVersion = options.maxVersion ?? kMaxVersion;
  checkVersion(minVersion);
  checkVersion(maxVersion);
  if (minVersion > maxVersion) {
    throw new RangeError("QR minVersion is above maxVersion");
  }
  const forcedMask = options.mask;
  if (forcedMask != null) formatBits(ecc, forcedMask);

  let version = minVersion;
  while (byteCapacity(version, ecc) < bytes.length) {
    if (version >= maxVersion) {
      throw new RangeError(
        "QR data of " +
          bytes.length +
          " bytes does not fit version " +
          maxVersion +
          "-" +
          ecc +
          " (" +
          byteCapacity(maxVersion, ecc) +
          " bytes)",
      );
    }
    version++;
  }

  const grid = new Grid(symbolSize(version));
  drawFunctionPatterns(grid, version, ecc);
  drawCodewords(
    grid,
    interleave(buildDataCodewords(bytes, version, ecc), version, ecc),
  );

  let mask = forcedMask;
  if (mask == null) {
    let best = Infinity;
    for (let m = 0; m < 8; m++) {
      applyMask(grid, m);
      drawFormat(grid, ecc, m);
      const score = penaltyScore(grid);
      if (score < best) {
        best = score;
        mask = m;
      }
      applyMask(grid, m);
    }
  }
  applyMask(grid, mask);
  drawFormat(grid, ecc, mask);

  const size = grid.size;
  const dark = grid.dark;
  return Object.freeze({
    version,
    ecc,
    mask,
    size,
    isDark(x, y) {
      if (!Number.isInteger(x) || !Number.isInteger(y)) return false;
      if (x < 0 || y < 0 || x >= size || y >= size) return false;
      return dark[y * size + x] != 0;
    },
  });
}

function checkMargin(margin) {
  if (!Number.isInteger(margin) || margin < 0) {
    throw new RangeError("QR margin must be a non-negative integer");
  }
}

// SVG path data for the dark modules, one subpath per horizontal run, in
// a coordinate space of one unit per module with the quiet zone included.
export function toPathData(qr, margin = kQuietZone) {
  checkMargin(margin);
  let d = "";
  for (let y = 0; y < qr.size; y++) {
    let x = 0;
    while (x < qr.size) {
      if (!qr.isDark(x, y)) {
        x++;
        continue;
      }
      const start = x;
      while (x < qr.size && qr.isDark(x, y)) x++;
      d +=
        "M" +
        (start + margin) +
        " " +
        (y + margin) +
        "h" +
        (x - start) +
        "v1h-" +
        (x - start) +
        "z";
    }
  }
  return d;
}

// An <svg> element made with doc.createElementNS, so it needs no inline
// style or innerHTML. Size it with CSS; it scales without blurring.
//   margin: quiet zone in modules (default 4)
//   dark, light: fill colours (default "#000" and "#fff")
//   label: accessible name; without one the image is hidden from readers
export function toSvgElement(qr, doc = globalThis.document, options = {}) {
  const margin = options.margin ?? kQuietZone;
  checkMargin(margin);
  const ns = "http://www.w3.org/2000/svg";
  const total = qr.size + margin * 2;
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 " + total + " " + total);
  svg.setAttribute("shape-rendering", "crispEdges");
  if (options.label != null) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", options.label);
  } else {
    svg.setAttribute("aria-hidden", "true");
  }
  const background = doc.createElementNS(ns, "rect");
  background.setAttribute("width", String(total));
  background.setAttribute("height", String(total));
  background.setAttribute("fill", options.light ?? "#fff");
  svg.appendChild(background);
  const path = doc.createElementNS(ns, "path");
  path.setAttribute("d", toPathData(qr, margin));
  path.setAttribute("fill", options.dark ?? "#000");
  svg.appendChild(path);
  return svg;
}

// Draws the symbol on a canvas, resizing it to fit.
//   scale: pixels per module (default 8)
//   margin, dark, light: as for toSvgElement
export function drawToCanvas(qr, canvas, options = {}) {
  const margin = options.margin ?? kQuietZone;
  checkMargin(margin);
  const scale = options.scale ?? 8;
  if (!Number.isInteger(scale) || scale < 1) {
    throw new RangeError("QR scale must be a positive integer");
  }
  const total = (qr.size + margin * 2) * scale;
  canvas.width = total;
  canvas.height = total;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = options.light ?? "#fff";
  ctx.fillRect(0, 0, total, total);
  ctx.fillStyle = options.dark ?? "#000";
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) {
      if (qr.isDark(x, y)) {
        ctx.fillRect((x + margin) * scale, (y + margin) * scale, scale, scale);
      }
    }
  }
}

export default {
  Ecc,
  encode,
  toPathData,
  toSvgElement,
  drawToCanvas,
  byteCapacity,
};
