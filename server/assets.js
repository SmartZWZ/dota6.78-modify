import { readFileSync } from "node:fs";

// The working directory is the project root locally and the function's own folder once deployed,
// where EdgeOne's build puts includeFiles under included_files/.
// tools/build-upload.js swaps this module for one with the files embedded.
export function asset(name) {
  for (const dir of ["", "included_files/", "../../"]) {
    try { return readFileSync(dir + name); } catch (e) { if (e.code !== "ENOENT") throw e; }
  }
  throw Error("找不到文件 " + name);
}
