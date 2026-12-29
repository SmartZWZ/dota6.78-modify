// Packs dist/edgeone-upload.zip for EdgeOne's direct upload. That mode ignores includeFiles in edgeone.json,
// so the files the API reads are embedded in its code.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

const root = join(import.meta.dir, ".."), dir = mkdtempSync(join(tmpdir(), "upload-")), zip = join(root, "dist/edgeone-upload.zip");
const EMBED = ["public/base/base.w3x", "public/icons/index.json"];
cpSync(join(root, "public"), dir, { recursive: true });
mkdirSync(join(dir, "cloud-functions/api"), { recursive: true });
mkdirSync(join(dir, "cloud-functions/lib"));

const result = await Bun.build({
  entrypoints: [join(root, "server/api.js")], target: "node", format: "esm",
  plugins: [{ name: "embed", setup(b) {
    b.onLoad({ filter: /[\\/]server[\\/]assets\.js$/ }, () => ({ loader: "js", contents:
      `const files = ${JSON.stringify(Object.fromEntries(EMBED.map((f) => [f, readFileSync(join(root, f)).toString("base64")])))};\nexport const asset = (name) => Buffer.from(files[name], "base64");` }));
  } }],
});
if (!result.success) throw Error(result.logs.join("\n"));
writeFileSync(join(dir, "cloud-functions/lib/api.js"), await result.outputs[0].text());
const entry = readFileSync(join(root, "cloud-functions/api/[[default]].js"), "utf8");
writeFileSync(join(dir, "cloud-functions/api/[[default]].js"), entry.replace("../../server/api.js", "../lib/api.js"));
writeFileSync(join(dir, "package.json"), readFileSync(join(root, "package.json")));

mkdirSync(join(root, "dist"), { recursive: true });
rmSync(zip, { force: true });
const tar = Bun.spawnSync([join(process.env.SystemRoot, "System32/tar.exe"), "-a", "-c", "-f", zip, ...readdirSync(dir)], { cwd: dir });
rmSync(dir, { recursive: true });
if (tar.exitCode) throw Error(tar.stderr.toString());
console.log(zip, Bun.file(zip).size);
