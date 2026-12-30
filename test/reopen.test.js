import { test, expect, beforeAll } from "bun:test";
import { encode } from "../public/core/tables.js";
import { loadBase, readItems, readShops, readUnits, readPassive, exportMap, checkWorkspace, emptyWorkspace, emptyBuild, describe as itemText } from "../public/core/model.js";
import { reopenMap } from "../public/core/reopen.js";
import { partChoices } from "../public/core/recipes.js";
import { ACTIVES, ORBS, PASSIVES } from "../public/core/catalog.js";

const J = "scripts\\war3map.j";
let base, items, shops, icons;
beforeAll(async () => {
  base = await loadBase(new Uint8Array(await Bun.file(import.meta.dir + "/../public/base/base.w3x").arrayBuffer()));
  items = readItems(base.view);
  shops = readShops(base.view);
  icons = new Map((await Bun.file(import.meta.dir + "/../public/icons/index.json").json()).icons.map((i) => [i.path.toLowerCase(), i]));
});
const shop = (i) => ({ key: "s" + i, name: "店" + i, model: "units\\human\\Jaina\\Jaina", scale: 1.5, spots: [[-7168, -7360], [i * 32, 6656]] });
const fresh = (name, build, more) => ({ key: name, name, en: "", icon: items[3].icon, price: 1234, desc: "a,b", shop: "s0", build: { ...emptyBuild(), ...build }, ...more });
const item = (id) => items.find((i) => i.id === id);

// Exporting the reopened workspace must give the same map, byte for byte.
async function roundTrip(part) {
  const ws = { ...emptyWorkspace(), ...part }, { bytes } = await exportMap(base, ws, icons), back = await reopenMap(base, bytes, icons);
  expect([back.lost, back.problems]).toEqual([[], []]);
  expect(Buffer.compare((await exportMap(base, back.ws, icons)).bytes, bytes)).toBe(0);
  return back.ws;
}

test("打开原图：没有修改", async () => {
  expect(await roundTrip({})).toEqual(emptyWorkspace());
});

test("打开导出的图：每种法球和被动的数值、名称、价格、说明、图标都读得回来", async () => {
  const all = [...ORBS.map(([id]) => ["orbs", id]), ...PASSIVES.map(([id]) => ["passives", id])], edits = {}, newItems = [];
  const hosts = items.filter((i) => !i.locked && !i.scroll && !i.aghanim && i.id !== "I0BK").slice(0, all.length);
  // Edited in reverse, so clone numbers do not follow the table order.
  all.map((x, i) => [...x, i]).reverse().forEach(([kind, id, i]) => {
    const p = readPassive(base.view, id), moved = { base: id, params: p.params.map((v) => +(v + 1).toFixed(2)) };
    edits[hosts[i].id] = { price: 5000 + i, build: { ...emptyBuild(), stats: { dmg: 40 + i }, [kind]: [moved] } };
    newItems.push(fresh("新" + i, { [kind]: [i % 2 ? moved : p], stats: { str: i + 1 } }, { shop: "s" + Math.floor(newItems.length / 12), icon: [...icons.values()][i * 31].path }));
  });
  newItems[0].desc = itemText(base.view, newItems[0].build);
  Object.assign(newItems[1], { name: "名,\\字|n第二行", en: "Alpha, Beta", desc: "第一行|n|n第二行, 完" });
  const back = await roundTrip({ items: edits, newItems, shops: [0, 1, 2].map(shop), names: { list: "我的刀塔 v1", corner: "刀塔 v1" } });
  // Once its number is changed, the ranged Quelling effect is identical to the melee one.
  const merge = (v) => JSON.parse(JSON.stringify(v).replaceAll('"A1AD"', '"A1AB"'));
  for (const [id, p] of Object.entries(edits)) expect(merge(back.items[id])).toMatchObject(merge(p));
  expect(Object.keys(back.items).length).toBe(all.length);
  expect(back.names).toEqual({ list: "我的刀塔 v1", corner: "刀塔 v1" });
  expect(back.shops.map(({ key, ...s }) => s)).toEqual([0, 1, 2].map((i) => { const { key, ...s } = shop(i); return s; }));
  back.newItems.forEach((n, i) => {
    const { key, shop: s, ...want } = newItems[i];
    expect(merge(n)).toMatchObject(merge(want));
    expect(back.shops.findIndex((x) => x.key === n.shop)).toBe(+s[1]);
    expect(n.auto).toBe(i === 0);
  });
});

test("打开导出的图：所有主动、所有配件、多级合成、点数和原版商店里的新装备", async () => {
  const parts = partChoices(base.view, items).map((i) => i.id);
  const newItems = ACTIVES.map(([id], i) => fresh("主动" + i, { active: id, ...(id === "A2TK" && { charge: [20, 3, 500, 40, 2, 10] }) }, {
    shop: "s" + Math.floor(i / 12), recipe: { parts: [parts[i], parts[i + 50]], scroll: 50 + i },
  }));
  newItems.push(fresh("无卷轴", {}, { shop: "s3", recipe: { parts: ["主动0", "主动1", "主动1"], scroll: 0 } }), fresh("最后", {}, { shop: "u00Q", recipe: { parts: ["无卷轴"], scroll: 7 } }), fresh("直接买", {}, { shop: "u00Q" }));
  const edits = { I0BK: { build: { ...item("I0BK").build, charge: [1, 2, 3, 4, 5, 6] } } };
  const ws = { items: edits, newItems, shops: [0, 1, 2, 3].map(shop) }, bad = checkWorkspace(base, { ...emptyWorkspace(), ...ws }, items, shops);
  // A few pairs already make an original item; give those a different second component.
  for (const n of newItems) if (bad.some((e) => e.startsWith(n.name + "："))) n.recipe.parts = [n.recipe.parts[0]];
  const back = await roundTrip(ws), name = (list, ref) => list.find((n) => n.key === ref)?.name ?? ref;
  back.newItems.forEach((n, i) => {
    expect(n.build).toEqual(newItems[i].build);
    expect([n.recipe?.scroll, n.recipe?.parts.map((p) => name(back.newItems, p)), n.desc]).toEqual([newItems[i].recipe?.scroll, newItems[i].recipe?.parts.map((p) => name(newItems, p)), "a,b"]);
  });
  // Both sides' versions of this shop share one stock list.
  for (const n of back.newItems.slice(-2)) expect(["u00Q", "e025"]).toContain(n.shop);
  expect(back.items.I0BK.build.charge).toEqual([1, 2, 3, 4, 5, 6]);
});

test("打开导出的图：每个单位的每一项都读得回来", async () => {
  const units = {}, upgrades = {};
  for (const u of readUnits(base.view)) {
    units[u.id] = Object.fromEntries(Object.entries(u.stats).map(([k, v]) => [k, typeof v === "number" ? (k === "cool" ? 0.8 : k === "level" ? (v === 7 ? 8 : 7) : v + (/Max$/.test(k) ? 9 : 3)) : k === "attackType" ? "magic" : "divine"]));
    if (u.upgrade) upgrades[u.upgrade] = { hp: u.up.hp + 7, atk: u.up.atk + 5 };
  }
  const back = await roundTrip({ units, upgrades });
  expect(back.upgrades).toEqual(upgrades);
  for (const u of readUnits(base.view)) for (const [k, v] of Object.entries(units[u.id])) if (v !== u.stats[k]) expect(back.units[u.id][k]).toBe(v);
});

test("用别的工具改过的内容会列出来，不会悄悄丢掉", async () => {
  const { bytes } = await exportMap(base, { ...emptyWorkspace(), items: { I04K: { price: 777 } } }, icons), map = await loadBase(bytes);
  const table = map.view.slk.unitbalance, skill = map.view.slk.itemdata;
  table.set("Hpal", "HP", 9999);
  skill.set("I04K", "abilList", "A017");
  const files = new Map([["units\\unitbalance.slk", table.toString()], ["units\\itemdata.slk", skill.toString()], [J, map.raw[J].replace("set MaxUnitLevel=25", "set MaxUnitLevel=99") + "\r\n// other tool"]]);
  const { ws, lost, problems } = await reopenMap(base, await map.mpq.rebuild(new Map([...files].map(([p, s]) => [p, encode(s)]))), icons);
  expect(problems).toEqual([]);
  expect(ws.items.I04K.price).toBe(777);
  expect(lost.join("\n")).toContain("技能 A017");
  expect(lost.join("\n")).toContain("单位：Hpal");
  expect(lost.join("\n")).toContain("脚本：");
});

test("不相关的文件打不开，给出原因", async () => {
  for (const b of [new Uint8Array(0), encode("not a map"), new Uint8Array(5000), base.mpq.buf.slice(0, 100000)]) await expect(reopenMap(base, b, icons)).rejects.toThrow("打不开");
});
