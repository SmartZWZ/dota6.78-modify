// Builds the icon atlas and its index from PNGs already extracted from the map, plus the stock icons in the game's own archives.
// Usage: build-icons.js <extracted icon dir> <game dir>
import { readFileSync, mkdirSync, copyFileSync, writeFileSync, mkdtempSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { deflateSync, crc32 } from "zlib";
import { openMpq } from "../public/core/mpq.js";
import { decode } from "../public/core/tables.js";
import { loadBase, readItems } from "../public/core/model.js";

const [src, game] = process.argv.slice(2);
const dest = join(import.meta.dir, "../public/icons"), tmp = mkdtempSync(join(tmpdir(), "icons-")), out = join(tmp, "png");
mkdirSync(dest, { recursive: true });
mkdirSync(out);
const WANT = /^replaceabletextures\\(commandbuttons|passivebuttons)\\[^\\]+\.(blp|tga)$/i;
const DIS = /^replaceabletextures\\commandbuttonsdisabled\\/i;
const icons = new Map(), disabled = new Set();
const file = (p) => p.toLowerCase().split("\\").pop().replace(/\.\w+$/, "").replace(/[^a-z0-9_-]/g, "_") + ".png";

for (const line of readFileSync(join(src, "图标索引.csv"), "utf8").split(/\r?\n/).slice(1).filter(Boolean)) {
  const r = line.slice(1, -1).split('","'), p = r[2];
  if (DIS.test(p)) disabled.add(p.toLowerCase());
  if (!WANT.test(p)) continue;
  copyFileSync(join(src, r[3]), join(out, file(p)));
  icons.set(p.toLowerCase(), { path: p, png: file(p) });
}

const chunk = (type, data) => {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0); b.write(type, 4, "latin1"); b.set(data, 8);
  b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
  return b;
};
function png(w, h, rgb) {
  const head = Buffer.alloc(13), rows = Buffer.alloc(h * (w * 3 + 1));
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  for (let y = 0; y < h; y++) rows.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

// The patch archive's listfile is incomplete, so the icons the items use are also looked up by name.
const base = await loadBase(new Uint8Array(readFileSync(join(import.meta.dir, "../public/base/base.w3x"))));
const used = [...new Set(readItems(base.view).map((i) => i.icon))].flatMap((p) => [p, p.replace(/\\(CommandButtons|PassiveButtons)\\/i, "\\CommandButtonsDisabled\\DIS")]);
const jpegs = [];
for (const name of ["war3patch.mpq", "War3x.mpq", "war3.mpq"]) {
  const m = openMpq(new Uint8Array(await Bun.file(join(game, name)).arrayBuffer()));
  for (const p of [...decode(await m.read("(listfile)")).split(/\r?\n/), ...used]) {
    if (DIS.test(p) && m.find(p) >= 0) disabled.add(p.toLowerCase());
    if (!WANT.test(p) || icons.has(p.toLowerCase()) || m.find(p) < 0) continue;
    const b = Buffer.from(await m.read(p));
    if (b.toString("latin1", 0, 4) !== "BLP1") continue;
    const w = b.readUInt32LE(12), h = b.readUInt32LE(16), off = b.readUInt32LE(28), size = b.readUInt32LE(92);
    if (b.readUInt32LE(4) === 0) {
      const n = b.readUInt32LE(156), jpg = file(p).replace(".png", ".jpg");
      writeFileSync(join(tmp, jpg), Buffer.concat([b.subarray(160, 160 + n), b.subarray(off, off + size)]));
      jpegs.push([jpg, w, h]);
    } else {
      const rgb = Buffer.alloc(w * h * 3);
      for (let i = 0; i < w * h; i++) { const c = 156 + b[off + i] * 4; rgb[i * 3] = b[c + 2]; rgb[i * 3 + 1] = b[c + 1]; rgb[i * 3 + 2] = b[c]; }
      writeFileSync(join(out, file(p)), png(w, h, rgb));
    }
    icons.set(p.toLowerCase(), { path: p, png: file(p) });
  }
}

// BLP JPEGs hold four raw channels (B, G, R, A) that browsers misread as CMYK, so decode them with WIC.
writeFileSync(join(tmp, "decode.ps1"), `param($dir)
Add-Type -AssemblyName PresentationCore
Get-ChildItem $dir -Filter *.jpg | ForEach-Object {
  $s=[IO.File]::OpenRead($_.FullName)
  $f=(New-Object Windows.Media.Imaging.JpegBitmapDecoder $s,'PreservePixelFormat','OnLoad').Frames[0]
  $n=$f.PixelWidth*4; $a=New-Object byte[] ($n*$f.PixelHeight); $f.CopyPixels($a,$n,0); $s.Close()
  [IO.File]::WriteAllBytes($_.FullName+'.raw',$a); if($script:fmt -ne $f.Format){$script:fmt=$f.Format;"$($f.Format) $($f.PixelWidth)x$($f.PixelHeight)"}
}`);
const ps = Bun.spawnSync(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(tmp, "decode.ps1"), tmp]);
console.log(ps.stdout.toString().trim(), ps.stderr.toString().trim());
for (const [jpg, w, h] of jpegs) {
  const raw = readFileSync(join(tmp, jpg + ".raw")), rgb = Buffer.alloc(w * h * 3);
  if (raw.length !== w * h * 4) throw Error(`${jpg}: ${raw.length} bytes for ${w}x${h}`);
  // WIC returns CMYK inverted.
  for (let i = 0; i < w * h; i++) { rgb[i * 3] = 255 - raw[i * 4 + 2]; rgb[i * 3 + 1] = 255 - raw[i * 4 + 1]; rgb[i * 3 + 2] = 255 - raw[i * 4]; }
  writeFileSync(join(out, jpg.replace(".jpg", ".png")), png(w, h, rgb));
}

const CELL = 64, cols = 40, files = [...new Set([...icons.values()].map((i) => i.png))], rows = Math.ceil(files.length / cols);
writeFileSync(join(tmp, "list.txt"), files.join("\n"));
writeFileSync(join(tmp, "atlas.ps1"), `param($dir,$dest)
Add-Type -AssemblyName System.Drawing
$b=New-Object Drawing.Bitmap ${cols * CELL},${rows * CELL}; $g=[Drawing.Graphics]::FromImage($b); $g.Clear('Black'); $i=0
Get-Content "$dir\\list.txt" | ForEach-Object {
  $p=[Drawing.Image]::FromFile("$dir\\png\\$_"); $g.DrawImage($p,($i%${cols})*${CELL},[Math]::Floor($i/${cols})*${CELL},${CELL},${CELL}); $p.Dispose(); $i++
}
$q=New-Object Drawing.Imaging.EncoderParameters 1; $q.Param[0]=New-Object Drawing.Imaging.EncoderParameter ([Drawing.Imaging.Encoder]::Quality),([long]90)
$b.Save($dest,([Drawing.Imaging.ImageCodecInfo]::GetImageEncoders()|Where-Object MimeType -eq 'image/jpeg'),$q); "$i icons"`);
const ps2 = Bun.spawnSync(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(tmp, "atlas.ps1"), tmp, join(dest, "atlas.jpg")]);
console.log(ps2.stdout.toString().trim(), ps2.stderr.toString().trim());
rmSync(tmp, { recursive: true });

const at = new Map(files.map((f, i) => [f, i]));
const list = [...icons.values()].map((i) => ({ path: i.path, at: at.get(i.png), dis: disabled.has(i.path.toLowerCase().replace(/\\(commandbuttons|passivebuttons)\\/, "\\commandbuttonsdisabled\\dis")) }));
writeFileSync(join(dest, "index.json"), JSON.stringify({ cols, rows, icons: list }));
console.log({ total: list.length, cells: files.length, jpegs: jpegs.length, withDisabled: list.filter((i) => i.dis).length });
