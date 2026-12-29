import { test, expect, beforeAll } from "bun:test";
import { createHash } from "node:crypto";
import { join } from "path";
import { onRequest } from "../cloud-functions/api/[[default]].js";
import { loadBase, readItems, readUnits } from "../public/core/model.js";

beforeAll(() => process.chdir(join(import.meta.dir, "..")));
const call = (path, body, { env, headers, method = body === undefined ? "GET" : "POST" } = {}) =>
  onRequest({ request: new Request("https://x.test" + path, { method, headers, body: typeof body === "string" ? body : JSON.stringify(body) }), env });
async function download(ws) {
  const info = await (await call("/api/export", ws)).json(), chunks = [];
  expect(info.errors).toBeUndefined();
  for (let i = 1; i <= info.parts; i++) {
    const r = await call("/api/export?part=" + i, ws), b = Buffer.from(await r.arrayBuffer());
    expect(r.headers.get("X-Map-Sha256")).toBe(info.sha256);
    // EdgeOne truncates a response after 30 s at about 140 KB/s; stay well inside that, cold start included.
    expect(b.length).toBeLessThan(2 * 1024 * 1024);
    chunks.push(b);
  }
  const bytes = Buffer.concat(chunks);
  expect([bytes.length, createHash("sha256").update(bytes).digest("hex")]).toEqual([info.size, info.sha256]);
  return loadBase(new Uint8Array(bytes));
}
const errors = async (body) => { const r = await call("/api/check", body); const j = await r.json(); expect([r.status, j.ok]).toEqual([400, false]); return j.errors.join("\n"); };

test("API 目录：列出装备、技能、单位，能当请求的素材", async () => {
  const c = await (await call("/api/catalog")).json();
  expect(c.actives.length).toBe(46);
  expect(c.units.length).toBe(60);
  expect(c.items.find((i) => i.id === "I0BK").build.charge).toEqual([8, 1, 400, 30, 4, 25]);
  expect(c.orbs.find((o) => o.id === "A09P").params[0]).toMatchObject({ name: "吸血", default: 15 });
  // Sending back every original build changes nothing and is accepted.
  const r = await (await call("/api/check", { items: Object.fromEntries(c.items.map((i) => [i.id, { build: i.build }])) })).json();
  expect(r.errors).toBeUndefined();
});

test("API 导出：只写必要字段，分段拼回后就是完整地图", async () => {
  const out = await download({
    names: { list: "API 图" }, units: { n00L: { hp: 9000 } }, items: { I04K: { price: 150, build: { orbs: [{ base: "A09P", params: [30] }], active: "AIbk" }, desc: "auto" } },
    newItems: [{ name: "甲", price: 100, build: { stats: { dmg: 50 }, orbs: ["AIcb"], active: "A02W" } }, { key: "b", name: "乙", recipe: { parts: ["I04K", "item1"], scroll: 200 } }],
  });
  const items = readItems(out.view), by = (n) => items.find((i) => i.name === n);
  expect(out.names.list).toBe("API 图");
  expect(readUnits(out.view).find((u) => u.id === "n00L").stats.hp).toBe(9000);
  expect(by("甲").build).toMatchObject({ stats: { dmg: 50 }, active: "A02W", orbs: [{ base: "AIcb", params: [7, 15] }] });
  expect(by("乙").price).toBe(450);
  expect(items.find((i) => i.id === "I04K").desc).toContain("吸血：|r30%");
  expect(out.view.script.filter((l) => /CreateUnit\(p,'u8/.test(l)).length).toBe(2);
});

test("API 导出：13 件没指定商店的装备分到两座商店，空请求得到原图", async () => {
  const r = await (await call("/api/check", { newItems: Array.from({ length: 13 }, (_, i) => ({ name: "件" + i, price: 1 })) })).json();
  expect(r.workspace.shops.map((s) => r.workspace.newItems.filter((n) => n.shop === s.key).length)).toEqual([12, 1]);
  const out = await download({});
  expect(Buffer.compare(out.mpq.buf, Buffer.from(await Bun.file("public/base/base.w3x").arrayBuffer()))).toBe(0);
});

test("API 校验：写错的请求返回 400 和原因", async () => {
  expect(await errors("{oops")).toContain("JSON");
  for (const x of [[], null, 5]) expect(await errors(x)).toContain("要是对象");
  expect(await errors({ item: {} })).toContain("不认识的字段 item");
  expect(await errors({ items: { nope: {} } })).toContain("没有这件装备");
  expect(await errors({ items: { I04K: { build: { stats: { attack: 1 } } } } })).toContain("不认识的字段 attack");
  expect(await errors({ items: { I04K: { icon: 'x" + evil' } } })).toContain("没有这个图标");
  expect(await errors({ items: { I04K: { build: { others: ["A2TK"] } } } })).toContain("others 不能修改");
  expect(await errors({ newItems: [{ name: "x", price: 1, build: { orbs: ["A09P", "AIcb"] } }] })).toContain("法球被动最多一个");
  expect(await errors({ newItems: [{ name: "x", price: 1, build: { orbs: ["A02W"] } }] })).toContain("不支持的技能 A02W");
  expect(await errors({ newItems: [{ name: "x", price: 1, build: { orbs: [{ base: "A09P", params: ["9"] }] } }] })).toContain("数值无效");
  expect(await errors({ newItems: [{ name: "x" }] })).toContain("价格");
  expect(await errors({ newItems: [{ price: 5 }] })).toContain("没填名称");
  expect(await errors({ newItems: [{ key: "a", name: "x", price: 1 }, { key: "a", name: "y", price: 1 }] })).toContain("不重复");
  expect(await errors({ newItems: [{ name: "x", recipe: { parts: "I04K" } }] })).toContain("要是数组");
  expect(await errors({ shops: [{ model: "nope" }] })).toContain("没有这个模型");
  for (const spots of [5, [5], [[1]], [["1", 2]]]) expect(await errors({ shops: [{ spots }] })).toContain("spots 要是坐标数组");
  expect((await (await call("/api/check", { shops: [{ spots: [[0, 0]] }, {}] })).json()).workspace.shops.map((s) => s.spots.length)).toEqual([1, 2]);
  expect(await errors({ units: { n00L: 5 } })).toContain("要是对象");
  expect(await errors({ names: { list: 5 } })).toContain("要是文字");
  expect((await call("/api/export?part=99", {})).status).toBe(400);
  expect((await call("/api/nope")).status).toBe(404);
});

test("API 密钥：设置后必须带上，跨域预检不受影响", async () => {
  const env = { API_KEY: "k" };
  expect((await call("/api/check", {}, { env })).status).toBe(401);
  expect((await call("/api/check", {}, { env, headers: { Authorization: "Bearer k" } })).status).toBe(200);
  expect((await call("/api/check", undefined, { env, method: "OPTIONS" })).status).toBe(204);
});
