// Builds public/minimap.png from the map's own minimap picture, brightened and with trees drawn in.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { deflateSync, crc32 } from "zlib";
import { openMpq } from "../public/core/mpq.js";
import { readGround, toPicture } from "../public/core/ground.js";

const root = join(import.meta.dir, "../public"), tmp = mkdtempSync(join(tmpdir(), "minimap-")), SRC = 256, SIZE = 512;
const mpq = openMpq(new Uint8Array(readFileSync(join(root, "base/base.w3x")))), { trees } = await readGround(mpq);
const blp = Buffer.from(await mpq.read("war3mapMap.blp")), head = blp.readUInt32LE(156), off = blp.readUInt32LE(28);
writeFileSync(join(tmp, "a.jpg"), Buffer.concat([blp.subarray(160, 160 + head), blp.subarray(off, off + blp.readUInt32LE(92))]));
// Same trick as build-icons.js: the JPEG holds raw B, G, R, A channels, which WIC returns inverted as CMYK.
writeFileSync(join(tmp, "a.ps1"), `param($p)
Add-Type -AssemblyName PresentationCore
$s=[IO.File]::OpenRead($p); $f=(New-Object Windows.Media.Imaging.JpegBitmapDecoder $s,'PreservePixelFormat','OnLoad').Frames[0]
$n=$f.PixelWidth*4; $a=New-Object byte[] ($n*$f.PixelHeight); $f.CopyPixels($a,$n,0); $s.Close(); [IO.File]::WriteAllBytes($p+'.raw',$a)`);
const ps = Bun.spawnSync(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(tmp, "a.ps1"), join(tmp, "a.jpg")]);
if (ps.exitCode) throw Error(ps.stderr.toString());
const raw = readFileSync(join(tmp, "a.jpg.raw"));
rmSync(tmp, { recursive: true });

const at = (x, y, c) => 255 - raw[(Math.min(SRC - 1, Math.max(0, y)) * SRC + Math.min(SRC - 1, Math.max(0, x))) * 4 + 2 - c];
const px = Buffer.alloc(SIZE * SIZE * 3);
for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
  const u = (x + 0.5) * SRC / SIZE - 0.5, v = (y + 0.5) * SRC / SIZE - 0.5, a = Math.floor(u), b = Math.floor(v), p = u - a, q = v - b;
  for (let c = 0; c < 3; c++) {
    const n = (at(a, b, c) * (1 - p) + at(a + 1, b, c) * p) * (1 - q) + (at(a, b + 1, c) * (1 - p) + at(a + 1, b + 1, c) * p) * q;
    px[(y * SIZE + x) * 3 + c] = Math.min(255, n * 2 + 14);
  }
}
for (const t of trees) {
  const [u, v] = toPicture(t).map((n) => Math.round(n * SIZE));
  for (let y = v - 1; y <= v + 1; y++) for (let x = u - 1; x <= u + 1; x++) if (x >= 0 && y >= 0 && x < SIZE && y < SIZE) px.set([22, 62, 30], (y * SIZE + x) * 3);
}

const chunk = (type, data) => {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0); b.write(type, 4, "latin1"); b.set(data, 8);
  b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
  return b;
};
const ihdr = Buffer.alloc(13), rows = Buffer.alloc(SIZE * (SIZE * 3 + 1));
ihdr.writeUInt32BE(SIZE, 0); ihdr.writeUInt32BE(SIZE, 4); ihdr[8] = 8; ihdr[9] = 2;
for (let y = 0; y < SIZE; y++) rows.set(px.subarray(y * SIZE * 3, (y + 1) * SIZE * 3), y * (SIZE * 3 + 1) + 1);
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
writeFileSync(join(root, "minimap.png"), png);
console.log("minimap.png", png.length, "trees", trees.length);
