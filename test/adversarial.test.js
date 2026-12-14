// Adversarial tests for QRCode.js, written independently of QRCode.test.js.
//
// Primary decoder:   zbar (@undecaf/zbar-wasm), a C library of a different
//                    lineage from zxing-cpp and jsQR. It exposes the raw bytes
//                    but not the version, so the version is checked from the
//                    symbol size (17 + 4 * version).
// Second opinion:    zxing-wasm (zxing-cpp). Used on every symbol as well,
//                    because it reports Version, ECLevel and DataMask, which
//                    checks the format and version information the encoder
//                    wrote. A failure by one decoder alone is reported as a
//                    decoder disagreement, not silently ignored.
//
// All randomness is seeded; a failure prints the exact input and options.

import { afterAll, describe, expect, it } from "vitest";
import * as zbar from "@undecaf/zbar-wasm";
import { readBarcodes } from "zxing-wasm/reader";
import {
  byteCapacity,
  dataCodewords,
  rawDataModules,
  encode,
  toPathData,
  toSvgElement,
  drawToCanvas,
} from "../QRCode.js";

const LEVELS = ["L", "M", "Q", "H"];
const SLOW = 120_000;

// ---------------------------------------------------------------- helpers

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomBytes(n, seed) {
  const r = mulberry32(seed);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.floor(r() * 256);
  return out;
}

const enc = new TextEncoder();
const toBytes = (d) => (typeof d === "string" ? enc.encode(d) : Uint8Array.from(d));
const hex = (b) => Buffer.from(b).toString("hex");
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

// Grayscale-as-RGBA image from a boolean module getter.
function rasterise(size, isDarkFn, scale, margin) {
  const n = (size + 2 * margin) * scale;
  const data = new Uint8ClampedArray(n * n * 4).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!isDarkFn(x, y)) continue;
      for (let dy = 0; dy < scale; dy++) {
        const row = ((y + margin) * scale + dy) * n + (x + margin) * scale;
        for (let dx = 0; dx < scale; dx++) {
          const i = (row + dx) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
      }
    }
  }
  return { data, width: n, height: n, colorSpace: "srgb" };
}

async function decodeZbar(img) {
  const syms = await zbar.scanImageData(img);
  return syms
    .filter((s) => s.typeName === "ZBAR_QRCODE")
    .map((s) => Uint8Array.from(s.data, (v) => v & 255));
}

async function decodeZxing(img) {
  const res = await readBarcodes(img, { formats: ["QRCode"], tryHarder: true });
  return res
    .filter((r) => r.isValid)
    .map((r) => {
      let extra = {};
      try {
        extra = JSON.parse(r.extra);
      } catch {}
      return { bytes: r.bytes, extra };
    });
}


// ------------------------------------------------- independent exact checker
// A reference reader written for this suite. It reads the symbol with NO error
// correction: format and version words, finder/timing/alignment patterns,
// de-masking, zig-zag codeword order, de-interleaving, Reed-Solomon syndromes
// (all must be zero), the byte-mode header, the payload, the terminator and
// the 0xEC/0x11 pad bytes. A decoder's ECC can hide a wrong module; this cannot.
// Block counts per version/level are typed from the standard's table; the
// per-block ECC length is derived from the library's dataCodewords().
const NB={L:[1,1,1,1,1,2,2,2,2,4,4,4,4,4,6,6,6,6,7,8,8,9,9,10,12,12,12,13,14,15,16,17,18,19,19,20,21,22,24,25],
M:[1,1,1,2,2,4,4,4,5,5,5,8,9,9,10,10,11,13,14,16,17,17,18,20,21,23,25,26,28,29,31,33,35,37,38,40,43,45,47,49],
Q:[1,1,2,2,4,4,6,6,8,8,8,10,12,16,12,17,16,18,21,20,23,23,25,27,29,34,34,35,38,40,43,45,48,51,53,56,59,62,65,68],
H:[1,1,2,4,4,4,5,6,8,8,11,11,16,16,18,16,19,21,25,25,25,34,30,32,35,37,40,42,45,48,51,54,57,60,63,66,70,74,77,81]};
const EXP=new Uint8Array(512),LOG=new Uint8Array(256);
{let x=1;for(let i=0;i<255;i++){EXP[i]=x;LOG[x]=i;x<<=1;if(x&256)x^=0x11d}for(let i=255;i<512;i++)EXP[i]=EXP[i-255]}
const mul=(a,b)=>a&&b?EXP[LOG[a]+LOG[b]]:0;
const maskFns=[(r,c)=>(r+c)%2===0,(r,c)=>r%2===0,(r,c)=>c%3===0,(r,c)=>(r+c)%3===0,(r,c)=>(Math.floor(r/2)+Math.floor(c/3))%2===0,(r,c)=>(r*c)%2+(r*c)%3===0,(r,c)=>((r*c)%2+(r*c)%3)%2===0,(r,c)=>((r+c)%2+(r*c)%3)%2===0];
// function-module map derived from my own reading of the standard
function functionMap(v){
 const n=17+4*v;const f=Array.from({length:n},()=>new Uint8Array(n));f.centers=[];
 const rect=(x0,y0,w,h)=>{for(let y=y0;y<y0+h;y++)for(let x=x0;x<x0+w;x++)if(x>=0&&y>=0&&x<n&&y<n)f[y][x]=1};
 rect(0,0,9,9);rect(n-8,0,8,9);rect(0,n-8,9,8);
 for(let i=0;i<n;i++){f[6][i]=1;f[i][6]=1}
 if(v>=2){const cnt=Math.floor(v/7)+2;const first=6,last=n-7;
  let step=v===32?26:Math.ceil((last-first)/(cnt-1)/2)*2; if(cnt===2)step=last-first;
  const cs=[first];for(let i=cnt-1;i>=1;i--)cs[i]=last-(cnt-1-i)*step;cs[0]=6;
  for(const cy of cs)for(const cx of cs){if((cx===6&&cy===6)||(cx===6&&cy===last)||(cx===last&&cy===6))continue;rect(cx-2,cy-2,5,5);f.centers.push([cx,cy])}}
 if(v>=7){rect(n-11,0,3,6);rect(0,n-11,6,3)}
 return f}
function check(qr,expectData){
 const v=qr.version,n=qr.size,ecc=qr.ecc;
 const f=functionMap(v);
 let count=0;for(const r of f)for(const x of r)if(!x)count++;
 if(count!==rawDataModules(v)) return "function map size "+count+" != raw "+rawDataModules(v);
 const mf=maskFns[qr.mask];
 // read zigzag
 const bits=[];let up=true;
 for(let right=n-1;right>=1;right-=2){if(right===6)right=5;
  for(let k=0;k<n;k++){const y=up?n-1-k:k;for(let j=0;j<2;j++){const x=right-j;if(f[y][x])continue;let b=qr.isDark(x,y);if(mf(y,x))b=!b;bits.push(b?1:0)}}
  up=!up}
 const T=Math.floor(bits.length/8);const cw=[];for(let i=0;i<T;i++){let b=0;for(let j=0;j<8;j++)b=b*2+bits[i*8+j];cw.push(b)}
 const nb=NB[ecc][v-1];const eT=T-dataCodewords(v,ecc);if(eT%nb)return 'nb table mismatch';const epb=eT/nb;
 const nShort=nb-T%nb, shortLen=Math.floor(T/nb);
 // deinterleave
 const blocks=Array.from({length:nb},()=>[]);let idx=0;
 const dlen=i=>(i<nShort?shortLen-epb:shortLen+1-epb);
 const maxd=shortLen-epb+1;
 for(let j=0;j<maxd;j++)for(let i=0;i<nb;i++)if(j<dlen(i))blocks[i].push(cw[idx++]);
 for(let j=0;j<epb;j++)for(let i=0;i<nb;i++)blocks[i].push(cw[idx++]);
 // RS syndromes all zero?
 for(let i=0;i<nb;i++){for(let s=0;s<epb;s++){let acc=0;for(const c of blocks[i])acc=mul(acc,EXP[s])^c;if(acc)return `block ${i} syndrome ${s} nonzero`}}
 // data stream
 const data=[];for(const b of blocks)data.push(...b.slice(0,b.length-epb));
 let bs="";for(const c of data)bs+=c.toString(2).padStart(8,"0");
 if(bs.slice(0,4)!=="0100")return "mode "+bs.slice(0,4);
 const cb=v<=9?8:16;const len=parseInt(bs.slice(4,4+cb),2);let p=4+cb;
 const out=[];for(let i=0;i<len;i++){out.push(parseInt(bs.slice(p,p+8),2));p+=8}
 if(out.length!==expectData.length||out.some((x,i)=>x!==expectData[i]))return "payload mismatch";
 if(bs.slice(p,p+4)!=="0000"&&p+4<=bs.length)return "terminator "+bs.slice(p,p+4);
 p+=Math.min(4,bs.length-p);p=Math.ceil(p/8)*8;
 let pad=0xec;while(p<bs.length){const g=parseInt(bs.slice(p,p+8),2);if(g!==pad)return `pad byte at ${p/8} is ${g} want ${pad}`;pad=pad===0xec?0x11:0xec;p+=8}
 return null}
function bch(data,gen,genBits,dataBits){let r=data<<genBits;for(let i=dataBits+genBits-1;i>=genBits;i--)if((r>>i)&1)r^=gen<<(i-genBits);return (data<<genBits)|r}
function checkInfo(qr){
 const n=qr.size,v=qr.version;const E={L:1,M:0,Q:3,H:2}[qr.ecc];
 const fmt=bch((E<<3)|qr.mask,0x537,10,5)^0x5412;
 const bit=(w,i)=>(w>>i)&1;
 const g=(x,y)=>qr.isDark(x,y)?1:0;
 for(let i=0;i<=5;i++)if(g(8,i)!==bit(fmt,i))return "fmt1 bit "+i;
 if(g(8,7)!==bit(fmt,6))return "fmt1 6";if(g(8,8)!==bit(fmt,7))return "fmt1 7";if(g(7,8)!==bit(fmt,8))return "fmt1 8";
 for(let i=9;i<15;i++)if(g(14-i,8)!==bit(fmt,i))return "fmt1 bit "+i;
 for(let i=0;i<8;i++)if(g(n-1-i,8)!==bit(fmt,i))return "fmt2 bit "+i;
 for(let i=8;i<15;i++)if(g(8,n-15+i)!==bit(fmt,i))return "fmt2 bit "+i;
 if(g(8,n-8)!==1)return "dark module";
 if(v>=7){const w=bch(v,0x1f25,12,6);for(let i=0;i<18;i++){const a=n-11+i%3,b=Math.floor(i/3);if(g(a,b)!==bit(w,i)||g(b,a)!==bit(w,i))return "version bit "+i}}
 // finder / timing / alignment check
 for(let i=8;i<n-8;i++){if(g(i,6)!==(i%2===0?1:0)||g(6,i)!==(i%2===0?1:0))return "timing "+i}
 for(const [ox,oy] of [[0,0],[n-7,0],[0,n-7]])for(let dy=0;dy<7;dy++)for(let dx=0;dx<7;dx++){const ring=Math.max(Math.abs(dx-3),Math.abs(dy-3));const want=ring===2?0:1;if(g(ox+dx,oy+dy)!==want)return "finder"}
 for(const [cx,cy] of functionMap(v).centers)for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){const ring=Math.max(Math.abs(dx),Math.abs(dy));if(g(cx+dx,cy+dy)!==(ring===1?0:1))return "alignment "+cx+","+cy}
 // separators
 for(let i=0;i<8;i++){if(g(7,i)||g(i,7)||g(n-8,i)||g(n-8+i,7)||g(7,n-8+i)||g(i,n-8))return "separator"}
 return null}

function exactCheck(qr, want) {
  return checkInfo(qr) || check(qr, want);
}

// ---------------------------------------------------------------- bookkeeping

const stats = new Map(); // group -> { total, pass, zbarOnlyFail, zxingOnlyFail }
const failures = [];

function stat(group) {
  if (!stats.has(group)) {
    stats.set(group, { total: 0, pass: 0, zbarFail: 0, zxingFail: 0 });
  }
  return stats.get(group);
}

function describeInput(d) {
  const b = toBytes(d);
  if (typeof d === "string" && d.length <= 120) return JSON.stringify(d);
  return `${b.length} bytes, hex ${hex(b.subarray(0, 48))}${b.length > 48 ? "..." : ""}`;
}

// Encode, render, decode with both decoders, compare. Records stats/failures.
//   expect.version: asserted on qr.version, on size, and on zxing's Version
async function roundTrip(group, data, opts = {}, view = {}) {
  const s = stat(group);
  s.total++;
  const scale = view.scale ?? 3;
  const margin = view.margin ?? 4;
  const label = `[${group}] ${describeInput(data)} opts=${JSON.stringify(opts)} view=${JSON.stringify({ scale, margin })}`;
  const want = toBytes(data);
  let qr;
  try {
    qr = encode(data, opts);
  } catch (e) {
    failures.push(`${label}: encode threw ${e.message}`);
    return null;
  }
  const problems = [];
  if (view.version != null && qr.version !== view.version) {
    problems.push(`version ${qr.version}, expected ${view.version}`);
  }
  if (qr.size !== 17 + 4 * qr.version) problems.push(`size ${qr.size} != 17+4*${qr.version}`);
  if (opts.ecc && qr.ecc !== opts.ecc) problems.push(`ecc ${qr.ecc} != ${opts.ecc}`);
  if (opts.mask != null && qr.mask !== opts.mask) problems.push(`mask ${qr.mask} != ${opts.mask}`);

  const exact = exactCheck(qr, want);
  if (exact) problems.push(`exact reference check: ${exact}`);

  const img = rasterise(qr.size, (x, y) => qr.isDark(x, y), scale, margin);
  let zbarOk = null;
  if (!view.skipZbar) {
    const r = await decodeZbar(img);
    zbarOk = r.length === 1 && eq(r[0], want);
    if (!zbarOk) {
      s.zbarFail++;
      problems.push(
        `zbar: ${r.length} symbols${r.length ? ", got hex " + hex(r[0].subarray(0, 48)) + " len " + r[0].length : ""}`,
      );
    }
  }
  const z = await decodeZxing(img);
  const zxOk = z.length === 1 && eq(z[0].bytes, want);
  if (!zxOk) {
    s.zxingFail++;
    problems.push(
      `zxing: ${z.length} symbols${z.length ? ", got len " + z[0].bytes.length : ""}`,
    );
  } else {
    const ex = z[0].extra;
    if (String(ex.Version) !== String(qr.version)) problems.push(`zxing Version ${ex.Version} != ${qr.version}`);
    if (ex.ECLevel !== qr.ecc) problems.push(`zxing ECLevel ${ex.ECLevel} != ${qr.ecc}`);
    if (Number(ex.DataMask) !== qr.mask) problems.push(`zxing DataMask ${ex.DataMask} != ${qr.mask}`);
    // UEC = share of error correction left unused. Below 1 means zxing had to
    // repair modules. exactCheck() above proves the symbol itself is exact, so
    // a dip is the decoder's sampling (seen on tiny symbols at some pixel
    // scales); it is counted, not failed.
    if (ex.UEC !== undefined && Number(ex.UEC) !== 1) s.uecDip = (s.uecDip ?? 0) + 1;
  }
  if (problems.length) {
    failures.push(`${label} -> v${qr.version} mask ${qr.mask}: ${problems.join("; ")}`);
  } else {
    s.pass++;
  }
  return qr;
}

afterAll(() => {
  const lines = ["", "group summary (total / pass / zbar failures / zxing failures)"];
  for (const [g, s] of stats) {
    lines.push(`  ${g.padEnd(28)} ${s.total} / ${s.pass} / ${s.zbarFail} / ${s.zxingFail}` + (s.uecDip ? `  (zxing UEC<1 on ${s.uecDip}, symbol exact)` : ""));
  }
  console.log(lines.join("\n"));
});

function expectNoFailures(prefix) {
  const mine = failures.filter((f) => f.startsWith(`[${prefix}`));
  expect(mine.slice(0, 20).join("\n")).toBe("");
}

// ---------------------------------------------------------------- 1. addresses

// Bech32 / bech32m vectors from BIP-173 and BIP-350 (valid addresses only).
const BITCOIN = [
  "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa",
  "1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2",
  "12c6DSiU4Rq3P4ZxziKxzrL5LmMBrzjrJX",
  "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy",
  "3FZbgi29cpjq2GjdwV8eyHuJJnkLtktZc5",
  "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
  "BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4",
  "tb1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3q0sl5k7",
  "bc1pw508d6qejxtdg4y5r3zarvary0c5xw7kw508d6qejxtdg4y5r3zarvary0c5xw7k7grplx",
  "bc1zw508d6qejxtdg4y5r3zarvaryvaxxpcs",
  "tb1qqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvsesrxh6hy",
  "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0",
  "BC1P0XLXVLHEMJA6C4DQV22UAPCTQUPFHLXM9H8Z3K2E72Q4K9HCZ7VQZK5JJ0",
  "tb1pqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvsesf3hn0c",
  "bc1pw508d6qejxtdg4y5r3zarvary0c5xw7kw508d6qejxtdg4y5r3zarvary0c5xw7kt5nd6y",
  "BC1SW50QGDZ25J",
  "bc1sw50qgdz25j",
  "bc1zw508d6qejxtdg4y5r3zarvaryvaxxpcs",
];

// EIP-55 spec vectors (mixed case), plus its all-caps and all-lowercase ones.
const EVM = [
  "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
  "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
  "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB",
  "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb",
  "0x52908400098527886E0F7030069857D2E4169EE7",
  "0x8617E340B3D01FA5F11F306F4090FD50E238070D",
  "0xde709f2102306220921060314715629080e2fb77",
  "0x27b1fdb04752bbc536007a920d24acb045561c26",
];

const SOLANA = [
  "11111111111111111111111111111111", // 32
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", // 43
  "TokenkegQfeZyiNwAJbNbGKPxGkZsK1oD7vX9ekRoT3A", // 44, user-style
  "So11111111111111111111111111111111111111112", // 43
  "9n4nbM75f5Ui33ZbPYXn59EwSgE8CGsHtAeTH5YFeJ9E", // 44
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // 44
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", // 44
  "4Nd1mYQzvvbcXgH6qQ1m8sVq8ETsyJ1FpRrVQwPWwJ7K", // 44
  "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz", // 44, case/shape extreme
];

const XRP = [
  "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh",
  "rPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY",
  "rf1BiGeXwwQoi8Z2ueFYTEXSwuJYfV2Jpn",
  "rrrrrrrrrrrrrrrrrrrrrhoLvTp",
  "X7AcgcsBL6XDcUb289X4mJ8djcdyKaB5hJDWMArnXr61cqZ", // X-address
  "T7YChPFWifjCAXLEtg5N74c7fSAYsvSokwcmBPBUZWhxH5P", // test-net X-address
];

describe("1. realistic addresses", () => {
  const groups = { bitcoin: BITCOIN, evm: EVM, solana: SOLANA, xrp: XRP };
  for (const [name, list] of Object.entries(groups)) {
    it(
      `${name} at L/M/Q/H`,
      async () => {
        for (const addr of list) {
          for (const ecc of LEVELS) {
            await roundTrip(`1-${name}`, addr, { ecc });
            // case must survive: the decoded string is compared byte for byte
            // above; also try a donation URI wrapper that wallets use.
            await roundTrip(`1-${name}`, `${{ bitcoin: "bitcoin", evm: "ethereum", solana: "solana", xrp: "xrpl" }[name]}:${addr}?amount=0.001&label=Donation`, { ecc });
          }
        }
        expectNoFailures(`1-${name}`);
      },
      SLOW,
    );
  }
  it("EVM case is not folded (decoded text differs from lowercased input)", async () => {
    for (const a of EVM.slice(0, 4)) {
      const qr = encode(a, { ecc: "M" });
      const img = rasterise(qr.size, (x, y) => qr.isDark(x, y), 3, 4);
      const [r] = await decodeZbar(img);
      expect(Buffer.from(r).toString("utf8")).toBe(a);
      expect(Buffer.from(r).toString("utf8")).not.toBe(a.toLowerCase());
    }
  });
});

// ---------------------------------------------------------------- 2. boundaries

describe("2. version boundaries", () => {
  it("published capacities for versions 1, 10 and 40 (byte mode)", () => {
    const known = {
      1: { L: 17, M: 14, Q: 11, H: 7 },
      10: { L: 271, M: 213, Q: 151, H: 119 },
      40: { L: 2953, M: 2331, Q: 1663, H: 1273 },
    };
    for (const [v, row] of Object.entries(known)) {
      for (const [e, cap] of Object.entries(row)) {
        expect(byteCapacity(Number(v), e), `v${v}-${e}`).toBe(cap);
      }
    }
  });

  it(
    "capacity bytes -> version v, capacity+1 -> v+1, all 40 x 4 (decoded)",
    async () => {
      for (let v = 1; v <= 40; v++) {
        for (const ecc of LEVELS) {
          const cap = byteCapacity(v, ecc);
          const seed = v * 100 + LEVELS.indexOf(ecc);
          // exactly at capacity (random bytes)
          await roundTrip("2-capacity", randomBytes(cap, seed), { ecc }, { version: v, scale: 2 });
          // capacity + 1 (random bytes)
          if (v < 40) {
            await roundTrip("2-capacity+1", randomBytes(cap + 1, seed + 1), { ecc }, { version: v + 1, scale: 2 });
          } else {
            expect(() => encode(randomBytes(cap + 1, seed), { ecc })).toThrow(RangeError);
          }
          // capacity as a string of ASCII, so the string path is covered
          const ascii = "A".repeat(cap - 1) + "z";
          await roundTrip("2-capacity-str", ascii, { ecc }, { version: v, scale: 2 });
          if (v < 40) {
            await roundTrip("2-capacity+1-str", ascii + "~", { ecc }, { version: v + 1, scale: 2 });
          }
        }
      }
      for (const g of ["2-capacity", "2-capacity+1", "2-capacity-str", "2-capacity+1-str"]) {
        expectNoFailures(g);
      }
    },
    SLOW,
  );

  it("capacity is monotone in version and in the L>M>Q>H order", () => {
    for (let v = 1; v <= 40; v++) {
      const c = LEVELS.map((e) => byteCapacity(v, e));
      expect(c[0] > c[1] && c[1] > c[2] && c[2] > c[3], `v${v} ${c}`).toBe(true);
      if (v > 1) for (const e of LEVELS) expect(byteCapacity(v, e)).toBeGreaterThan(byteCapacity(v - 1, e));
    }
  });

  it("minVersion/maxVersion are honoured; out-of-range throws", () => {
    expect(encode("a", { ecc: "L", minVersion: 7 }).version).toBe(7);
    expect(encode("a", { ecc: "L", minVersion: 40 }).version).toBe(40);
    expect(() => encode("a".repeat(100), { ecc: "L", maxVersion: 2 })).toThrow(RangeError);
    expect(() => encode("a", { minVersion: 5, maxVersion: 4 })).toThrow(RangeError);
    expect(() => encode("a", { minVersion: 0 })).toThrow(RangeError);
    expect(() => encode("a", { maxVersion: 41 })).toThrow(RangeError);
    expect(() => encode("a", { minVersion: 1.5 })).toThrow(RangeError);
    expect(() => encode("a", { ecc: "X" })).toThrow(RangeError);
    expect(() => encode("a", { ecc: "l" })).toThrow(RangeError); // lowercase level
    expect(() => encode("a", { mask: 8 })).toThrow(RangeError);
    expect(() => encode("a", { mask: -1 })).toThrow(RangeError);
    expect(() => encode("a", { mask: 1.5 })).toThrow(RangeError);
    expect(() => encode("a", { mask: NaN })).toThrow(RangeError);
    expect(() => encode("a", { mask: "3" })).toThrow();
    expect(() => encode(42)).toThrow(TypeError);
    expect(() => encode(null)).toThrow(TypeError);
    expect(() => encode([1, 2, 256])).toThrow(RangeError);
    expect(() => encode([1, 2, -1])).toThrow(RangeError);
    expect(() => encode([1, 2, 1.5])).toThrow(RangeError);
  });

  it(
    "pinned minVersion with short data pads correctly (every version, every level)",
    async () => {
      for (let v = 1; v <= 40; v += v < 12 ? 1 : 3) {
        for (const ecc of LEVELS) {
          // "bc1qshort" (9 bytes) fits version 1 at every level except H (cap 7 -> v2)
          const need = byteCapacity(1, ecc) >= 9 ? 1 : 2;
          await roundTrip("2-pinned-short", "bc1qshort", { ecc, minVersion: v }, { version: Math.max(v, need), scale: 2 });
        }
      }
      expectNoFailures("2-pinned-short");
    },
    SLOW,
  );
});

// ---------------------------------------------------------------- 3. masks

describe("3. every mask forced", () => {
  const VERSIONS = [1, 2, 6, 7, 10, 14, 23, 27, 32, 40];
  it(
    "masks 0..7 x versions x levels at full capacity",
    async () => {
      for (const v of VERSIONS) {
        for (const ecc of LEVELS) {
          const cap = byteCapacity(v, ecc);
          const data = randomBytes(cap, 7000 + v * 10 + LEVELS.indexOf(ecc));
          for (let mask = 0; mask < 8; mask++) {
            await roundTrip("3-masks-full", data, { ecc, mask }, { version: v, scale: v > 20 ? 2 : 3 });
          }
        }
      }
      expectNoFailures("3-masks-full");
    },
    SLOW,
  );
  it(
    "masks 0..7 with short text pinned to a large version (padding bytes)",
    async () => {
      for (const v of [1, 7, 23, 40]) {
        for (const ecc of LEVELS) {
          for (let mask = 0; mask < 8; mask++) {
            const addr = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed"; // 42 bytes
            let need = 1;
            while (byteCapacity(need, ecc) < 42) need++;
            await roundTrip("3-masks-short", addr, { ecc, mask, minVersion: v }, { version: Math.max(v, need), scale: 2 });
          }
        }
      }
      expectNoFailures("3-masks-short");
    },
    SLOW,
  );
});

// ---------------------------------------------------------------- 4. text and binary

describe("4. UTF-8 text and binary", () => {
  const TEXTS = [
    "café über ñandú Ångström ß",
    "日本語のテキスト 中文 한국어",
    "🚀💰🍕 emoji 🏳️‍🌈 👨‍👩‍👧‍👦",
    "\u0000 embedded NUL \u0000",
    "line1\r\nline2\nline3\ttab",
    "   ﻿", // NBSP, line/para separators, BOM
    "é".repeat(200),
    "中".repeat(300),
  ];
  it(
    "UTF-8 strings at all levels",
    async () => {
      for (const t of TEXTS) {
        for (const ecc of LEVELS) await roundTrip("4-utf8", t, { ecc });
      }
      expectNoFailures("4-utf8");
    },
    SLOW,
  );

  it(
    "all 256 byte values (ordered, reversed, and shuffled) at all levels",
    async () => {
      const asc = Uint8Array.from({ length: 256 }, (_, i) => i);
      const desc = Uint8Array.from(asc).reverse();
      const r = mulberry32(99);
      const shuf = Uint8Array.from(asc);
      for (let i = 255; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        [shuf[i], shuf[j]] = [shuf[j], shuf[i]];
      }
      for (const data of [asc, desc, shuf]) {
        for (const ecc of LEVELS) await roundTrip("4-all256", data, { ecc });
      }
      expectNoFailures("4-all256");
    },
    SLOW,
  );

  it(
    "random bytes of assorted lengths at all levels",
    async () => {
      const lens = [1, 2, 3, 7, 8, 9, 14, 15, 16, 17, 18, 31, 32, 33, 64, 100, 255, 256, 500, 1000];
      let seed = 1;
      for (const n of lens) {
        for (const ecc of LEVELS) {
          await roundTrip("4-random", randomBytes(n, seed++), { ecc });
        }
      }
      expectNoFailures("4-random");
    },
    SLOW,
  );

  it("empty input encodes; decoders' handling is informational", async () => {
    for (const ecc of LEVELS) {
      const qr = encode("", { ecc });
      expect(qr.version).toBe(1);
      const img = rasterise(qr.size, (x, y) => qr.isDark(x, y), 3, 4);
      const zb = await decodeZbar(img);
      const zx = await decodeZxing(img);
      console.log(`empty payload ${ecc}: zbar symbols=${zb.length}, zxing symbols=${zx.length}`);
    }
  });

  it("Uint8Array views, plain arrays and Buffers encode the same bytes as a string", () => {
    const s = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
    const bytes = enc.encode(s);
    const padded = new Uint8Array(bytes.length + 10);
    padded.set(bytes, 5);
    const view = padded.subarray(5, 5 + bytes.length); // non-zero byteOffset
    const sig = (q) => {
      let o = "";
      for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) o += q.isDark(x, y) ? "1" : "0";
      return o;
    };
    const base = sig(encode(s));
    expect(sig(encode(bytes))).toBe(base);
    expect(sig(encode(view))).toBe(base);
    expect(sig(encode(Array.from(bytes)))).toBe(base);
    expect(sig(encode(Buffer.from(s)))).toBe(base);
  });

  it("input is not retained or mutated", () => {
    const b = randomBytes(50, 5);
    const copy = Uint8Array.from(b);
    const qr = encode(b);
    b.fill(0);
    const q2 = encode(copy);
    let same = true;
    for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) if (qr.isDark(x, y) !== q2.isDark(x, y)) same = false;
    expect(same).toBe(true);
  });
});

// ---------------------------------------------------------------- 5. mask-selection stress

describe("5. inputs that stress mask selection", () => {
  const masksSeen = new Set();
  it(
    "runs, repeats, all-0x00 and all-0xFF at assorted sizes and all levels",
    async () => {
      const gens = {
        zeros: (n) => new Uint8Array(n),
        ones: (n) => new Uint8Array(n).fill(0xff),
        sameA: (n) => new Uint8Array(n).fill(0x41),
        alt55: (n) => Uint8Array.from({ length: n }, (_, i) => (i & 1 ? 0xaa : 0x55)),
        rep3: (n) => Uint8Array.from({ length: n }, (_, i) => [0x00, 0xff, 0x0f][i % 3]),
        rep16: (n) => Uint8Array.from({ length: n }, (_, i) => i % 16),
        run: (n) => Uint8Array.from({ length: n }, (_, i) => (Math.floor(i / 20) & 1 ? 0xff : 0x00)),
        ramp: (n) => Uint8Array.from({ length: n }, (_, i) => i & 255),
      };
      for (const [name, g] of Object.entries(gens)) {
        for (const ecc of LEVELS) {
          for (const n of [1, 7, 20, 50, 150, 400]) {
            const qr = await roundTrip(`5-${name}`, g(n), { ecc });
            if (qr) masksSeen.add(qr.mask);
          }
          // at exact capacity of a few versions
          for (const v of [1, 5, 7, 12, 23, 40]) {
            const qr = await roundTrip(`5-${name}-cap`, g(byteCapacity(v, ecc)), { ecc }, { version: v, scale: 2 });
            if (qr) masksSeen.add(qr.mask);
          }
        }
      }
      for (const name of Object.keys(gens)) {
        expectNoFailures(`5-${name}`);
      }
      console.log("auto-selected masks seen in group 5:", [...masksSeen].sort().join(","));
    },
    SLOW,
  );

  it(
    "all-zero / all-FF at EVERY forced mask on a mid version (each mask must also decode on degenerate data)",
    async () => {
      for (const fill of [0x00, 0xff]) {
        for (const ecc of LEVELS) {
          for (let mask = 0; mask < 8; mask++) {
            await roundTrip("5-degenerate-forced", new Uint8Array(100).fill(fill), { ecc, mask });
          }
        }
      }
      expectNoFailures("5-degenerate-forced");
    },
    SLOW,
  );
});

// ---------------------------------------------------------------- 6. rendering

// A minimal document stand-in: records createElementNS / setAttribute only.
function fakeDocument() {
  const mk = (tag) => ({
    tag,
    attrs: {},
    children: [],
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    },
    appendChild(c) {
      this.children.push(c);
      return c;
    },
  });
  return { createElementNS: (ns, tag) => ({ ns, ...mk(tag) }) };
}

// Parses path data made of M/m/L/l/H/h/V/v/Z/z into polygons (one per subpath).
function parsePath(d) {
  const toks = d.match(/[MmLlHhVvZz]|-?\d+(?:\.\d+)?/g) ?? [];
  const polys = [];
  let cur = null;
  let x = 0, y = 0, sx = 0, sy = 0, i = 0, cmd = null;
  const num = () => {
    const t = toks[i++];
    if (t === undefined || /[A-Za-z]/.test(t)) throw new Error("bad path near " + t);
    return Number(t);
  };
  const isNum = () => i < toks.length && !/[A-Za-z]/.test(toks[i]);
  while (i < toks.length) {
    if (/[A-Za-z]/.test(toks[i])) cmd = toks[i++];
    switch (cmd) {
      case "M": case "m": {
        const nx = num(), ny = num();
        x = cmd === "m" ? x + nx : nx;
        y = cmd === "m" ? y + ny : ny;
        sx = x; sy = y;
        cur = [[x, y]];
        polys.push(cur);
        cmd = cmd === "m" ? "l" : "L";
        break;
      }
      case "L": case "l": {
        const nx = num(), ny = num();
        x = cmd === "l" ? x + nx : nx;
        y = cmd === "l" ? y + ny : ny;
        cur.push([x, y]);
        break;
      }
      case "H": case "h": {
        const nx = num();
        x = cmd === "h" ? x + nx : nx;
        cur.push([x, y]);
        break;
      }
      case "V": case "v": {
        const ny = num();
        y = cmd === "v" ? y + ny : ny;
        cur.push([x, y]);
        break;
      }
      case "Z": case "z":
        x = sx; y = sy;
        cmd = null;
        break;
      default:
        throw new Error("unsupported path command " + cmd);
    }
    if (cmd === null && isNum()) throw new Error("stray numbers after z");
  }
  return polys;
}

// Winding number of polygon around point (px, py); axis-aligned rectangles here.
function winding(poly, px, py) {
  let w = 0;
  for (let k = 0; k < poly.length; k++) {
    const [x1, y1] = poly[k];
    const [x2, y2] = poly[(k + 1) % poly.length];
    if (y1 <= py) {
      if (y2 > py && (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1) > 0) w++;
    } else if (y2 <= py && (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1) < 0) w--;
  }
  return w;
}

// Module grid recovered from path data ONLY (centres of cells in path units).
// Returns { grid, maxCover } where maxCover > 1 means overlapping subpaths.
function gridFromPath(d, size, margin) {
  const polys = parsePath(d);
  const grid = new Uint8Array(size * size);
  let maxCover = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + margin + 0.5, py = y + margin + 0.5;
      let cover = 0;
      let wsum = 0;
      for (const p of polys) {
        const w = winding(p, px, py);
        if (w !== 0) cover++;
        wsum += w;
      }
      if (wsum !== 0) grid[y * size + x] = 1;
      if (cover > maxCover) maxCover = cover;
    }
  }
  return { grid, maxCover, polys };
}

describe("6. rendering", () => {
  it(
    "module scales 1, 2, 3, 7 with the 4-module quiet zone, several symbols",
    async () => {
      const subjects = [
        ["bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", "M"],
        ["0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", "H"],
        ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "Q"],
        ["rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh", "L"],
        [randomBytes(300, 61), "M"], // v>=10
        [randomBytes(1200, 62), "L"], // v>=7 and large
      ];
      for (const [data, ecc] of subjects) {
        for (const scale of [1, 2, 3, 7]) {
          // zbar is not required to read 1 px/module raster; zxing must.
          await roundTrip(`6-scale${scale}`, data, { ecc }, { scale, margin: 4, skipZbar: scale === 1 });
        }
      }
      for (const scale of [1, 2, 3, 7]) expectNoFailures(`6-scale${scale}`);
    },
    SLOW,
  );

  it("informational: does zbar read 1 px/module symbols at all?", async () => {
    let ok = 0, total = 0;
    for (const addr of [...BITCOIN.slice(0, 4), ...EVM.slice(0, 2)]) {
      const qr = encode(addr, { ecc: "M" });
      const r = await decodeZbar(rasterise(qr.size, (x, y) => qr.isDark(x, y), 1, 4));
      total++;
      if (r.length === 1 && eq(r[0], enc.encode(addr))) ok++;
    }
    console.log(`zbar at 1 px/module: ${ok}/${total} decoded`);
  });

  it(
    "toPathData: rasterised from the path only, equals isDark and decodes (margins 0, 2, 4, 10)",
    async () => {
      const subjects = [
        ["bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0", "M", {}],
        ["0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359", "Q", { mask: 5 }],
        ["X7AcgcsBL6XDcUb289X4mJ8djcdyKaB5hJDWMArnXr61cqZ", "H", {}],
        [randomBytes(500, 70), "M", {}], // v>=7
        [new Uint8Array(40).fill(0xff), "L", {}],
        [new Uint8Array(40), "L", { minVersion: 23 }],
      ];
      for (const [data, ecc, extra] of subjects) {
        const qr = encode(data, { ecc, ...extra });
        for (const margin of [0, 2, 4, 10]) {
          const d = toPathData(qr, margin);
          const { grid, maxCover, polys } = gridFromPath(d, qr.size, margin);
          let mismatch = 0;
          let dark = 0;
          for (let y = 0; y < qr.size; y++) {
            for (let x = 0; x < qr.size; x++) {
              const want = qr.isDark(x, y) ? 1 : 0;
              dark += want;
              if (grid[y * qr.size + x] !== want) mismatch++;
            }
          }
          expect(mismatch, `path/isDark mismatches, margin ${margin}`).toBe(0);
          expect(maxCover, "no module covered twice").toBeLessThanOrEqual(1);
          // every subpath lies in the viewBox, and total area equals dark count
          const total = qr.size + 2 * margin;
          let area = 0;
          for (const p of polys) {
            for (const [x, y] of p) {
              expect(x >= 0 && y >= 0 && x <= total && y <= total).toBe(true);
            }
            let a = 0;
            for (let k = 0; k < p.length; k++) {
              const [x1, y1] = p[k], [x2, y2] = p[(k + 1) % p.length];
              a += x1 * y2 - x2 * y1;
            }
            area += Math.abs(a) / 2;
          }
          expect(area, "path area == dark module count").toBe(dark);
          // decode the raster made from the path
          if (margin >= 4) {
            const img = rasterise(qr.size, (x, y) => grid[y * qr.size + x] === 1, 4, margin);
            const want = toBytes(data);
            const [zb] = await decodeZbar(img);
            expect(zb && eq(zb, want), "zbar decode of path raster").toBe(true);
            const [zx] = await decodeZxing(img);
            expect(zx && eq(zx.bytes, want), "zxing decode of path raster").toBe(true);
          }
        }
      }
    },
    SLOW,
  );

  it("toPathData rejects bad margins", () => {
    const qr = encode("a");
    expect(() => toPathData(qr, -1)).toThrow(RangeError);
    expect(() => toPathData(qr, 1.5)).toThrow(RangeError);
    expect(() => toPathData(qr, NaN)).toThrow(RangeError);
  });

  it(
    "toSvgElement: attributes only, viewBox, background, path equals isDark; decodes",
    async () => {
      for (const [data, ecc] of [
        ["bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", "M"],
        [randomBytes(400, 80), "Q"],
      ]) {
        const qr = encode(data, { ecc });
        const doc = fakeDocument();
        const svg = toSvgElement(qr, doc, { label: "Donate <b>&\"'" });
        const total = qr.size + 8;
        expect(svg.attrs.viewBox).toBe(`0 0 ${total} ${total}`);
        expect(svg.attrs.role).toBe("img");
        expect(svg.attrs["aria-label"]).toBe("Donate <b>&\"'");
        expect(svg.children.length).toBe(2);
        const [bg, path] = svg.children;
        expect(bg.tag).toBe("rect");
        expect(bg.attrs.width).toBe(String(total));
        expect(bg.attrs.fill).toBe("#fff");
        expect(path.attrs.fill).toBe("#000");
        // no style attribute anywhere (CSP)
        for (const el of [svg, bg, path]) expect("style" in el.attrs).toBe(false);
        expect(path.attrs.d).toBe(toPathData(qr, 4));
        const { grid } = gridFromPath(path.attrs.d, qr.size, 4);
        const img = rasterise(qr.size, (x, y) => grid[y * qr.size + x] === 1, 3, 4);
        const want = toBytes(data);
        const [zb] = await decodeZbar(img);
        expect(zb && eq(zb, want)).toBe(true);
        const [zx] = await decodeZxing(img);
        expect(zx && eq(zx.bytes, want)).toBe(true);
        // without a label: hidden from readers
        expect(toSvgElement(qr, fakeDocument()).attrs["aria-hidden"]).toBe("true");
        // custom margin and colours
        const s2 = toSvgElement(qr, fakeDocument(), { margin: 0, dark: "#123", light: "#fed" });
        expect(s2.attrs.viewBox).toBe(`0 0 ${qr.size} ${qr.size}`);
        expect(s2.children[1].attrs.fill).toBe("#123");
        expect(s2.children[0].attrs.fill).toBe("#fed");
        expect(() => toSvgElement(qr, fakeDocument(), { margin: -3 })).toThrow(RangeError);
      }
    },
    SLOW,
  );

  it("drawToCanvas paints exactly the dark modules at the given scale and margin", () => {
    const qr = encode("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", { ecc: "H" });
    for (const [scale, margin] of [[1, 4], [3, 4], [7, 0], [2, 9]]) {
      const rects = [];
      const fills = [];
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          set fillStyle(v) {
            fills.push(v);
          },
          fillRect: (x, y, w, h) => rects.push([x, y, w, h]),
        }),
      };
      drawToCanvas(qr, canvas, { scale, margin });
      const total = (qr.size + 2 * margin) * scale;
      expect([canvas.width, canvas.height]).toEqual([total, total]);
      expect(rects[0]).toEqual([0, 0, total, total]);
      const img = new Uint8Array(total * total).fill(0); // 0 = light
      for (const [x, y, w, h] of rects.slice(1)) {
        expect([w, h]).toEqual([scale, scale]);
        expect(x % scale === 0 && y % scale === 0).toBe(true);
        for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) img[(y + dy) * total + x + dx]++;
      }
      let bad = 0;
      for (let my = 0; my < qr.size; my++) {
        for (let mx = 0; mx < qr.size; mx++) {
          const v = img[((my + margin) * scale) * total + (mx + margin) * scale];
          if (v !== (qr.isDark(mx, my) ? 1 : 0)) bad++;
        }
      }
      expect(bad).toBe(0);
      expect(fills).toEqual(["#fff", "#000"]);
    }
    const c = { getContext: () => ({ fillRect() {} }) };
    expect(() => drawToCanvas(qr, c, { scale: 0 })).toThrow(RangeError);
    expect(() => drawToCanvas(qr, c, { scale: 1.5 })).toThrow(RangeError);
  });
});

// ---------------------------------------------------------------- 8. exact structure

describe("8. exact structural check (no error correction)", () => {
  it("checker is sensitive: one flipped module in any region is caught while a decoder would still read it", async () => {
    const addr = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
    const want = enc.encode(addr);
    const qr = encode(addr, { ecc: "H" });
    expect(exactCheck(qr, want)).toBe(null);
    for (const [fx, fy] of [[qr.size - 3, qr.size - 3], [10, 10], [8, 2], [qr.size - 3, 8], [2, 2], [6, 12]]) {
      const bad = { ...qr, isDark: (x, y) => qr.isDark(x, y) !== (x === fx && y === fy) };
      expect(exactCheck(bad, want), `flip ${fx},${fy}`).not.toBe(null);
    }
    // a decoder reads the data-area flip anyway (ECC hides it)
    const img = rasterise(qr.size, (x, y) => qr.isDark(x, y) !== (x === qr.size - 3 && y === qr.size - 3), 3, 4);
    const [z] = await decodeZxing(img);
    expect(z && eq(z.bytes, want)).toBe(true);
  });

  it("every version x level x mask 0..7 at full capacity is exact", () => {
    const bad = [];
    for (let v = 1; v <= 40; v++) {
      for (const ecc of LEVELS) {
        const data = randomBytes(byteCapacity(v, ecc), 9000 + v);
        for (let mask = 0; mask < 8; mask++) {
          const r = exactCheck(encode(data, { ecc, mask }), data);
          if (r) bad.push(`v${v}-${ecc} mask ${mask}: ${r}`);
        }
      }
    }
    expect(bad.slice(0, 10).join("\n")).toBe("");
  });

  it("short data in every version x level (padding bytes) and the automatic mask are exact", () => {
    const bad = [];
    const data = enc.encode("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed");
    for (let v = 1; v <= 40; v++) {
      for (const ecc of LEVELS) {
        const r = exactCheck(encode(data, { ecc, minVersion: v }), data);
        if (r) bad.push(`v${v}-${ecc}: ${r}`);
        // data lengths around every byte-count boundary near capacity
        for (const d of [-9, -2, -1]) {
          const n = byteCapacity(v, ecc) + d;
          if (n < 1) continue;
          const b = randomBytes(n, v * 31 + d + 500);
          const q = encode(b, { ecc, minVersion: v, maxVersion: v });
          const r2 = exactCheck(q, b);
          if (r2) bad.push(`v${v}-${ecc} len ${n}: ${r2}`);
        }
      }
    }
    expect(bad.slice(0, 10).join("\n")).toBe("");
  });

  it("dataCodewords/rawDataModules agree with the standard's total of 26..3706 codewords", () => {
    const totals = { 1: 26, 2: 44, 7: 196, 10: 346, 20: 1085, 40: 3706 };
    for (const [v, t] of Object.entries(totals)) {
      expect(Math.floor(rawDataModules(Number(v)) / 8), `v${v}`).toBe(t);
    }
  });
});

// ---------------------------------------------------------------- 7. API hazards

describe("7. API behaviour that matters for donations", () => {
  it("result is frozen; isDark outside the symbol is false", () => {
    const qr = encode("a");
    expect(Object.isFrozen(qr)).toBe(true);
    expect(qr.isDark(-1, 0)).toBe(false);
    expect(qr.isDark(0, qr.size)).toBe(false);
    expect(qr.isDark(qr.size, 0)).toBe(false);
  });

  // Both were it.fails markers in the first review; the library now behaves.
  it("isDark with a fractional or non-numeric coordinate returns false (not true)", () => {
    const qr = encode("a");
    // A typed-array lookup with a fractional index yields undefined; a naive
    // `undefined != 0` check would report dark. Callers pass integers, so this
    // is a robustness finding rather than a correctness one.
    const out = { frac: qr.isDark(0.5, 0), nan: qr.isDark(NaN, 0), str: qr.isDark("a", 0) };
    expect(out.frac).toBe(false);
    expect(out.nan).toBe(false);
    expect(out.str).toBe(false);
  });

  it("lone surrogates are not silently altered", () => {
    // TextEncoder maps a lone surrogate to U+FFFD, so the symbol would encode a
    // different string from the one passed in. Flag it if the encoder accepts it.
    let threw = false;
    try {
      encode("addr\ud800x");
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    expect(() => encode("\udc00")).toThrow(TypeError);
    expect(() => encode("x\ud800")).toThrow(TypeError);
    // A proper pair still encodes.
    expect(encode("\ud83d\ude4f").version).toBe(1);
  });
});
