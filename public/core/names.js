import { decode, encode } from "./tables.js";

const STRINGS = "war3map.wts", SKIN = "war3mapSkin.txt";
export const MAP_FILES = [STRINGS, SKIN];

// The map list reads the 512-byte header in front of the archive, the details panel reads string 50000
// and the in-game corner reuses the upkeep label.
// No official length limit is documented. The list limit is a cautious choice; the other two are what the original already shows.
export const NAME_FIELDS = [
  { key: "list", name: "地图列表里的名字", note: "选图时左边列表显示的名字。太长的名字可能不显示，所以限制在 42 字节以内。", bytes: 42 },
  { key: "title", name: "选图后右侧的名字", note: "选中地图后，预览图上方显示的名字。", bytes: 64, width: 37 },
  { key: "corner", name: "游戏内右上角的名字", note: "进入游戏后右上角显示的名字，空间很小，太长会自动换行。", width: 26 },
];
const AT = {
  title: [STRINGS, /(\r\nSTRING 50000\r\n\{\r\n)([^\r\n]*)/],
  corner: [SKIN, /(\r\nUPKEEP_NONE=)([^\r\n]*)/],
};
const NAME_START = 8, FLAGS_SIZE = 8, SIGNATURE = 496;

const visible = (s) => s.replace(/\|c[0-9a-f]{8}|\|r/gi, "");
const width = (s) => [...visible(s)].reduce((n, c) => n + (c.codePointAt(0) > 0x2e7f ? 2 : 1), 0);
export const measure = (f, s) => [
  ...(f.bytes ? [{ name: "字节", used: encode(s).length, max: f.bytes }] : []),
  ...(f.width ? [{ name: "宽度", used: width(s), max: f.width }] : []),
];

export function checkName(f, s) {
  if (!visible(s).trim()) return ["名字不能为空"];
  const out = measure(f, s).filter((m) => m.used > m.max).map((m) => `太长：${m.name} ${m.used}，最多 ${m.max}`);
  if (/[\x00-\x1f]/.test(s)) out.push("不能换行或包含控制字符");
  if (/\|c(?![0-9a-f]{8})/i.test(s)) out.push("颜色代码不完整，格式是 |cffRRGGBB文字|r");
  // This file splits values at commas and strips quotes around a value.
  if (f.key === "corner" && /,|^"/.test(s)) out.push("不能用英文逗号，也不能以英文引号开头");
  return out;
}
export const checkNames = (names) => NAME_FIELDS.flatMap((f) => (names[f.key] === undefined ? [] : checkName(f, names[f.key]).map((e) => `${f.name}：${e}`)));

export function readNames(bytes, text) {
  const out = { list: decode(bytes.subarray(NAME_START, bytes.indexOf(0, NAME_START))) };
  for (const [k, [file, at]] of Object.entries(AT)) {
    const m = text[file].match(at);
    if (!m) throw Error("地图里找不到名字的位置 " + file);
    out[k] = m[2];
  }
  return out;
}
export function writeNames(text, names) {
  const out = { ...text };
  for (const [k, [file, at]] of Object.entries(AT)) if (names[k] !== undefined) out[file] = out[file].replace(at, (_, head) => head + names[k]);
  return out;
}
// Flags and player count follow the name directly, so they move with it. The signature at the end stays put.
export function writeListName(bytes, name) {
  const out = bytes.slice(), end = bytes.indexOf(0, NAME_START) + 1, data = encode(name);
  out.fill(0, NAME_START, SIGNATURE);
  out.set(data, NAME_START);
  out.set(bytes.subarray(end, end + FLAGS_SIZE), NAME_START + data.length + 1);
  return out;
}
