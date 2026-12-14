# QRCode

A QR Code encoder (ISO/IEC 18004) in one ES module, `QRCode.js`, with no dependencies. It runs in browsers and Node and needs no build step.

```js
import { encode, toSvgElement } from "./QRCode/QRCode.js";

const qr = encode("bc1qexampleaddress", { ecc: "M" });
document.body.appendChild(toSvgElement(qr, document, { label: "Bitcoin address" }));
```

## What it encodes

- Byte mode only. A string is encoded as UTF-8 (one holding a lone UTF-16 surrogate throws `TypeError`, since it has no exact UTF-8 form); a `Uint8Array` or an array of bytes is encoded as is. No ECI header is written, so readers that assume ISO-8859-1 can show non-ASCII text wrongly; ASCII (addresses, URLs) reads the same everywhere.
- Versions 1 to 40, error correction levels L, M, Q and H.
- The smallest version from `minVersion` to `maxVersion` that holds the data at the chosen level. The level is never raised on its own.
- The mask with the lowest penalty score (rules N1 to N4), unless one is given.

It does not decode, and it has no numeric, alphanumeric, kanji or structured-append modes.

## API

| Export | Does |
| --- | --- |
| `encode(data, { ecc, minVersion, maxVersion, mask })` | Returns a frozen symbol `{ version, ecc, mask, size, isDark(x, y) }`. `x` is the column, `y` the row, from the top-left corner, quiet zone not included. `ecc` defaults to `"M"`. Throws `RangeError` when the data does not fit or an option is out of range. |
| `toPathData(qr, margin = 4)` | SVG path data for the dark modules, one unit per module, quiet zone included. |
| `toSvgElement(qr, doc = document, { margin, dark, light, label })` | An `<svg>` built with `createElementNS` and attributes only: no `innerHTML`, no `style`, so it works under a strict Content-Security-Policy. Size it with CSS. Without `label` it is `aria-hidden`. |
| `drawToCanvas(qr, canvas, { scale = 8, margin, dark, light })` | Resizes the canvas and draws the symbol on it. |
| `byteCapacity(version, ecc)` | Bytes a symbol of that version and level holds. |
| `Ecc` | `{ L, M, Q, H }`. |

The table helpers (`symbolSize`, `rawDataModules`, `dataCodewords`, `alignmentPositions`, `formatBits`, `versionBits`, `reedSolomonDivisor`, `reedSolomonRemainder`, `penaltyScore`) are exported for tests.

Keep the default 4-module quiet zone and dark modules on a light background: many readers need both.

## Tests

```bash
npm install
npm test
```

Vitest. `test/QRCode.test.js` decodes every case with two independent decoders, zxing-cpp (`zxing-wasm`) and jsQR. `test/adversarial.test.js`, written separately, decodes realistic Bitcoin, EVM, Solana and XRP addresses, every version and level at and past capacity, every forced mask, stress patterns and several pixel scales with zbar (`@undecaf/zbar-wasm`) and zxing-cpp, and checks every module of every version, level and mask with an exact reader that uses no error correction. All decoders are test-only dependencies. The suite covers every version and level at full capacity, one byte past capacity, all eight masks, UTF-8 text, all 256 byte values, the standard's Reed-Solomon worked example, and the format, version and alignment tables.

jsQR's own table puts version 23's alignment centres at 6, 30, 54, 74, 102 where the standard has 78, so it misreads correct version 23 symbols; the suite checks version 23 with zxing-cpp only.

## Licence

MIT, see `LICENSE`.
