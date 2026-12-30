import { test, expect, beforeAll } from "bun:test";
import { openMpq } from "../public/core/mpq.js";
import { Slk, decode } from "../public/core/tables.js";
import { loadBase, readItems, readShops, readUnits, readPassive, exportMap, checkWorkspace, emptyWorkspace, emptyBuild } from "../public/core/model.js";
import { recipeBook, partChoices, readRecipes } from "../public/core/recipes.js";
import { NAME_FIELDS, checkName } from "../public/core/names.js";
import { BOUNDS, readGround, toPicture, fromPicture } from "../public/core/ground.js";
import { checkJass } from "../public/core/jass.js";
const J = "scripts\\war3map.j";
let base, items, shops, icons;
beforeAll(async () => {
  base = await loadBase(new Uint8Array(await Bun.file(import.meta.dir + "/../public/base/base.w3x").arrayBuffer()));
  items = readItems(base.view);
  shops = readShops(base.view);
  icons = new Map((await Bun.file(import.meta.dir + "/../public/icons/index.json").json()).icons.map((i) => [i.path.toLowerCase(), i]));
});
const item = (id) => items.find((i) => i.id === id);
const edit = (id, f) => { const build = structuredClone(item(id).build); f(build); return { build }; };
const orb = (id, i, v) => { const p = readPassive(base.view, id); if (i !== undefined) p.params[i] = v; return p; };
const shop = { key: "s1", name: "测试商店", model: "units\\human\\Jaina\\Jaina", scale: 1.5, spots: [[-7168, -7360], [6784, 6656]] };
const fresh = (name, build, more) => ({ key: name, name, en: "", icon: item("I0AB").icon, price: 1234, desc: "a,b", shop: "s1", build: { ...emptyBuild(), ...build }, ...more });
async function run(ws) {
  const { bytes, files } = await exportMap(base, { ...emptyWorkspace(), ...ws }, icons);
  const out = await loadBase(bytes);
  return { bytes, files, out, items: readItems(out.view), script: out.raw[J].split("\r\n") };
}

test("SLK 重写后所有单元格不变", () => {
  for (const [p, text] of Object.entries(base.raw)) {
    if (!p.endsWith(".slk")) continue;
    const a = new Slk(text), b = new Slk(a.toString());
    expect(b.rows).toEqual(a.rows);
  }
});

test("没有修改时导出原图", async () => {
  const r = await run({});
  expect(Buffer.compare(r.bytes, base.mpq.buf)).toBe(0);
});

test("地图名：三处各自生效，文件头其余字节和其他文字不变", async () => {
  const names = { list: "我的刀塔 v1", title: "我的刀塔 |cffff0000$& v1|r", corner: "我的刀塔 |cff00ff00v1|r" };
  for (const pick of [["list"], ["title"], ["corner"], ["list", "title", "corner"]]) {
    const part = Object.fromEntries(pick.map((k) => [k, names[k]])), r = await run({ names: part });
    expect(r.out.names).toEqual({ ...base.names, ...part });
  }
  const { bytes, out } = await run({ names }), old = base.mpq.buf, a = bytes.indexOf(0, 8), b = old.indexOf(0, 8);
  expect([...bytes.subarray(a, a + 9)]).toEqual([...old.subarray(b, b + 9)]);
  expect([...bytes.subarray(496, 516)]).toEqual([...old.subarray(496, 516)]);
  expect(bytes.subarray(a + 9, 496).every((x) => x === 0)).toBe(true);
  for (const [k, s] of Object.entries(base.text)) {
    const x = s.split("\r\n"), y = out.text[k].split("\r\n");
    expect(y.length).toBe(x.length);
    expect(y.filter((l, i) => l !== x[i]).length).toBe(1);
  }
});

test("地图名：原版三处都合格，过长、空白和写坏的名字被拒绝", () => {
  const f = Object.fromEntries(NAME_FIELDS.map((x) => [x.key, x]));
  for (const x of NAME_FIELDS) {
    expect(checkName(x, base.names[x.key])).toEqual([]);
    expect(checkName(x, " ").length).toBe(1);
    expect(checkName(x, "|cffff00红").length).toBe(1);
  }
  expect(checkName(f.list, "字".repeat(14))).toEqual([]);
  expect(checkName(f.list, "字".repeat(14) + "a").length).toBe(1);
  expect(checkName(f.title, "a".repeat(37))).toEqual([]);
  expect(checkName(f.title, "a".repeat(38)).length).toBe(1);
  expect(checkName(f.corner, "字".repeat(13))).toEqual([]);
  expect(checkName(f.corner, "字".repeat(14)).length).toBe(1);
  expect(checkName(f.corner, "a,b").length).toBe(1);
  expect(checkWorkspace(base, { ...emptyWorkspace(), names: { list: "a".repeat(43) } }, items, shops).length).toBe(1);
});

test("只有主动：按钮可点击，脚本登记和冷却组来自原装备", async () => {
  const r = await run({ newItems: [fresh("甲", { active: "A02W" })], shops: [shop] });
  const n = r.items.find((i) => i.name === "甲"), slk = r.out.view.slk.itemdata;
  expect(n.build.active).toBe("A02W");
  expect([slk.get(n.id, "usable"), slk.get(n.id, "cooldownID"), slk.get(n.id, "abilList")]).toEqual(["1", "A02W", "A02W"]);
  expect(n.regs[0].EV).toBe("210");
  expect(n.desc).toBe("a,b");
});

test("只有法球：改数值会克隆，原技能不变", async () => {
  const r = await run({ items: { I04K: edit("I04K", (b) => { b.orbs = [orb("A09P", 0, 40)]; }) } });
  expect(r.items.find((i) => i.id === "I04K").build.orbs[0].params).toEqual([40]);
  expect(r.items.find((i) => i.id === "I08T").build.orbs[0].params).toEqual([15]);
  expect(r.out.view.slk.itemdata.get("I04K", "usable")).toBeUndefined();
});

test("法球加主动加全部属性：属性合并进容器且数值一致", async () => {
  const stats = { str: 30, agi: 20, int: 10, dmg: 75, armor: 5, as: 35, hp: 300, mana: 200, hpr: 6, mpr: 150 };
  const r = await run({ newItems: [fresh("乙", { stats, active: "A02O", orbs: [orb("A0FJ", 1, 200)], passives: [orb("A207", 0, 30)] })], shops: [shop] });
  const n = r.items.find((i) => i.name === "乙"), abil = r.out.view.slk.itemdata.get(n.id, "abilList").split(",");
  expect(n.build.stats).toEqual(stats);
  expect(n.build.active).toBe("A02O");
  expect(n.build.orbs.map((o) => o.params)).toEqual([[25, 200, 4]]);
  expect(n.build.passives.map((o) => o.params)).toEqual([[30, 1.75]]);
  expect(abil.length).toBe(4);
  expect(abil[0]).toBe("A02O");
});

test("去掉主动后按钮恢复成被动装备", async () => {
  const r = await run({ items: { I0AJ: edit("I0AJ", (b) => { b.active = ""; }) } });
  const slk = r.out.view.slk.itemdata, n = r.items.find((i) => i.id === "I0AJ");
  expect([slk.get("I0AJ", "usable"), slk.get("I0AJ", "cooldownID"), n.build.active, n.regs[0].EV]).toEqual([undefined, "AIms", "", "0"]);
  expect(n.build.stats).toEqual(item("I0AJ").build.stats);
});

test("原版被动装备加上主动后可点击", async () => {
  const r = await run({ items: { I097: edit("I097", (b) => { b.active = "A092"; }) } });
  const slk = r.out.view.slk.itemdata, n = r.items.find((i) => i.id === "I097");
  expect([slk.get("I097", "usable"), slk.get("I097", "cooldownID"), n.build.active, n.regs[0].EV]).toEqual(["1", "A02O", "A092", "24"]);
  expect(n.build.orbs).toEqual(item("I097").build.orbs);
});

test("改价格会同步真实物品、所有商店和脚本价格", async () => {
  const r = await run({ items: { I04K: { price: 777, name: "测试面具", icon: item("I0AB").icon } } });
  const n = r.items.find((i) => i.id === "I04K");
  expect(n.price).toBe(777);
  expect(n.units.length).toBe(2);
  for (const u of n.units) {
    expect(r.out.view.slk.unitbalance.get(u, "goldcost")).toBe("777");
    expect(r.out.view.unitText("strings", u, "Name")).toBe("测试面具|nMask of Death");
  }
  expect(r.script.filter((l) => l === `set G14[${n.regs[0].var}]=777`).length).toBe(1);
  expect(r.out.view.itemText(n.regs[0].LU, "Art")).toContain("DISBTNHornOfDoom");
});

test("新商店和现有商店空位都能卖新装备", async () => {
  const r = await run({ newItems: [fresh("甲", {}), fresh("丙", {}, { shop: "u00Q" })], shops: [shop] });
  const [a, c] = ["甲", "丙"].map((x) => r.items.find((i) => i.name === x)), v = r.out.view;
  const made = r.script.filter((l) => /CreateUnit\(p,'u8/.test(l)), id = made[0].match(/'(u8..)'/)[1];
  expect(made.length).toBe(2);
  expect(v.unitText("func", id, "Sellunits")).toBe(a.units[0]);
  expect([v.slk.unitui.get(id, "file"), v.slk.unitui.get(id, "modelScale")]).toEqual([shop.model, "1.5"]);
  for (const s of ["u00Q", "e025"]) expect(v.unitText("func", s, "Sellunits").split(",").at(-1)).toBe(c.units[0]);
  const taken = shops.find((s) => s.id === "u00Q").sells.map((x) => x.pos);
  expect(taken).not.toContain(v.unitText("func", c.units[0], "Buttonpos"));
  const e5 = r.script.lastIndexOf("call E5()");
  expect(r.script.slice(e5 + 1, e5 + 3)).toEqual(["set G14[UG7+1]=1234", "set G14[UG7+2]=1234"]);
  expect(r.script.lastIndexOf(`set BU[JV]='${c.id}'`)).toBeLessThan(e5);
});

test("自定义商店：按选的位置逐个创建，没选位置、太多或出界被拒绝，空商店不写进地图", async () => {
  const at = (n) => Array.from({ length: n }, (_, i) => [-7552 + i * 320, 7424]);
  for (const n of [1, 3, 8]) {
    const r = await run({ newItems: [fresh("甲", {})], shops: [{ ...shop, spots: at(n) }, { ...shop, key: "空", spots: [] }] });
    const id = r.script.join("\n").match(/CreateUnit\(p,'(u8..)'/)[1];
    expect(readShops(r.out.view).find((s) => s.id === id).spots).toEqual(at(n));
    expect(r.script.filter((l) => /CreateUnit\(p,'u8/.test(l)).length).toBe(n);
  }
  const check = (spots) => checkWorkspace(base, { ...emptyWorkspace(), newItems: [fresh("甲", {})], shops: [{ ...shop, spots }] }, items, shops).join();
  expect(check([])).toContain("还没有在小地图上选位置");
  expect(check(at(9))).toContain("最多 8 个位置");
  for (const p of [[7553, 0], [0, -7937], [NaN, 0]]) expect(check([p])).toContain("超出地图范围");
  expect(checkWorkspace(base, { ...emptyWorkspace(), newItems: [fresh("甲", {}, { shop: "" })] }, items, shops).join()).toContain("没有选择出售商店");
});

test("小地图：点击换算成坐标且不出界，原版商店都走得到，封死的地方走不到", async () => {
  for (const p of [[0, 0], [-7296, 4416], [7360, -4224]]) expect(fromPicture(...toPicture(p))).toEqual(p);
  expect(fromPicture(0, 0)).toEqual([BOUNDS.left, BOUNDS.top]);
  expect(fromPicture(1, 1)).toEqual([BOUNDS.right, BOUNDS.bottom]);
  const { reachable } = await readGround(base.mpq);
  for (const s of shops) for (const p of s.spots) if (!reachable(p)) throw Error(`${s.name} ${p}`);
  expect(reachable([-8100, 8100])).toBe(false);
});

test("单位：每个可编辑单位的每一项都能改，读回一致，其他单位不变", async () => {
  const before = readUnits(base.view), units = {}, upgrades = {};
  for (const u of before) {
    units[u.id] = Object.fromEntries(Object.entries(u.stats).map(([k, v]) => [k, typeof v === "number" ? (k === "cool" ? 0.8 : k === "level" ? (v === 7 ? 8 : 7) : v + (/Max$/.test(k) ? 9 : 3)) : k === "attackType" ? "magic" : "divine"]));
    if (u.upgrade) upgrades[u.upgrade] = { hp: u.up.hp + 7, atk: u.up.atk + 5 };
  }
  const r = await run({ units, upgrades }), after = readUnits(r.out.view);
  expect(before.length).toBe(60);
  for (const u of after) {
    expect(u.stats).toEqual(units[u.id]);
    if (u.upgrade) expect(u.up).toEqual(upgrades[u.upgrade]);
  }
  for (const n of ["unitbalance", "unitweapons"]) for (const id of base.view.slk[n].ids()) {
    if (units[id]) continue;
    const a = base.view.slk[n], b = r.out.view.slk[n];
    expect(b.rows[b.index.get(id)]).toEqual(a.rows[a.index.get(id)]);
  }
});

test("单位：塔改的是实际使用的武器，回血和索敌范围一起生效，没改的格子不动", async () => {
  const r = await run({ units: { e00S: { dmgMin: 200, dmgMax: 200, regen: 5, range: 900 }, nbwm: { hp: 2500 }, nkob: { goldMin: 0, goldMax: 0 } }, upgrades: { R00F: { hp: 800 } } });
  const w = r.out.view.slk.unitweapons, b = r.out.view.slk.unitbalance, up = r.out.view.slk.upgradedata;
  expect(["dmgplus2", "dice2", "sides2", "rangeN2", "acquire", "dmgplus1", "rangeN1"].map((c) => w.get("e00S", c))).toEqual(["199", "1", "1", "900", "900", "119", "700"]);
  expect([b.get("e00S", "regenHP"), b.get("e00S", "regenType"), b.get("nbwm", "HP")]).toEqual(["5", "always", "2500"]);
  expect(w.rows[w.index.get("nbwm")]).toEqual(base.view.slk.unitweapons.rows[base.view.slk.unitweapons.index.get("nbwm")]);
  expect(["bountyplus", "bountydice", "bountysides"].map((c) => b.get("nkob", c))).toEqual(["0", "0", "0"]);
  expect(["base2", "mod2", "base3", "mod3"].map((c) => up.get("R00F", c))).toEqual(["800", "800", "10", "10"]);
  const tip = (v) => v.abilTxt.map((f) => f.get("B0A9", "Buffubertip")).find(Boolean);
  expect(tip(r.out.view)).toBe("每过5分钟，Roshan会增加800点生命值，并提高10点对地攻击力和0.5点护甲。最高升到10级");
  const both = await run({ upgrades: { R00F: { hp: 1000, atk: 50 } } });
  expect(tip(both.out.view)).toBe("每过5分钟，Roshan会增加1000点生命值，并提高50点对地攻击力和0.5点护甲。最高升到10级");
});

// Runs main's registration and recipe assignments, then answers purchases the way Y4G does:
// first matching recipe wins, the bought item counts as an extra slot, and results chain.
function engine(script) {
  const env = { JV: 0, E54: 0 }, arr = {}, val = (s) => (/^'/.test(s) ? s.slice(1, 5) : s.split("+").reduce((n, x) => n + (/^\d+$/.test(x) ? +x : env[x] ?? NaN), 0));
  const start = script.findIndex((l) => l.startsWith("function main "));
  for (const l of script.slice(start)) {
    let m;
    if ((m = l.match(/^set (JV|E54)=\1\+1$/))) env[m[1]]++;
    else if ((m = l.match(/^set (\w+)=JV$/))) env[m[1]] = env.JV;
    else if ((m = l.match(/^set (AU|BU|CU|LU|FV|EC4|E34|E64|EL4|E14|E04|G14)\[(.+?)\]=(.+)$/))) (arr[m[1]] ??= [])[val(m[2])] = val(m[3]);
  }
  const find = (id) => { for (let i = 1; i <= env.JV; i++) if ([arr.AU[i], arr.BU[i], arr.LU[i]].includes(id)) return i; return -1; };
  const combine = (inv, bought) => {
    for (let r = 1; r <= env.E54; r++) {
      const need = ["EC4", "E34", "E64", "EL4", "E14"].map((a) => arr[a][r]).filter(Boolean);
      const pool = [...(bought ? [bought] : []), ...inv.map(find)], used = [];
      if (!need.length || !need.every((n) => { const i = pool.findIndex((p, k) => p === n && !used.includes(k)); if (i >= 0) used.push(i); return i >= 0; })) continue;
      const left = inv.filter((_, i) => !used.includes(i + (bought ? 1 : 0)));
      if (bought && !used.includes(0)) left.push(arr.BU[bought]);
      return combine([...left, arr.BU[arr.E04[r]]], 0);
    }
    return bought ? [...inv, arr.BU[bought]] : inv;
  };
  return { find, arr, buy: (inv, unit) => { const i = arr.CU.indexOf(unit); return arr.BU[i] ? combine(inv, arr.FV[i] || i) : inv; }, hold: (inv) => combine(inv, 0) };
}
const recipe = (scroll, ...parts) => ({ recipe: { parts, scroll } });

test("合成：买卷轴合成、没有卷轴时集齐就合成、多级合成", async () => {
  const r = await run({ shops: [shop], items: { I04K: { price: 1000 } }, newItems: [
    fresh("甲剑", { stats: { dmg: 9 } }, { en: "Alpha", ...recipe(300, "I04K", "I04G", "I04G") }),
    fresh("乙剑", {}, recipe(0, "I04K", "I04M")),
    fresh("丙剑", { active: "A02W" }, recipe(500, "甲剑", "乙剑")),
  ] });
  const v = r.out.view, e = engine(r.script), by = (n) => r.items.find((i) => i.name === n), units = v.unitText("func", r.script.join().match(/CreateUnit\(p,'(u8..)'/)[1], "Sellunits").split(",");
  const [a, b, c] = ["甲剑", "乙剑", "丙剑"].map(by);
  expect([a.price, b.price, c.price]).toEqual([1406, 2600, 4506]);
  expect(units.map((u) => +(v.slk.unitbalance.get(u, "goldcost") ?? 0))).toEqual([300, 0, 500]);
  expect([a, b, c].map((i) => e.arr.G14[e.find(i.id)])).toEqual([1406, 2600, 4506]);
  expect(e.buy(["I04K", "I04G", "I04G"], units[0])).toEqual([a.id]);
  expect(e.buy(["I04K", "I04G"], units[0]).map((i) => v.itemText(i, "Name"))).toEqual(["死亡面具|nMask of Death", "铁树枝干|nIronwood Branch", "甲剑卷轴|nAlpha Recipe"]);
  expect(e.buy(["I04K"], units[1])).toEqual(["I04K"]);
  expect(e.buy(["I04K"], v.regs.find((x) => x.BU === "I04M").CU)).toEqual([b.id]);
  const paper = e.buy([], units[2]);
  expect(e.hold([a.id, b.id, ...paper])).toEqual([c.id]);
  expect(e.hold(["I04K", "I04G", "I04G", ...e.buy([], units[0]), b.id, ...paper])).toEqual([c.id]);
  expect(c.build.active).toBe("A02W");
  expect(a.desc).toBe("a,b|n|n|cffffcc00需要：|r|n死亡面具|n铁树枝干 x2|n卷轴");
  expect(v.unitText("strings", units[0], "Ubertip")).toContain("死亡面具 - 1000|n铁树枝干 x2 - 106|n卷轴 - 300|n|n|c00838B8B总价：1406|r");
  const ids = r.items.filter((i) => /^[甲乙丙]剑卷轴$/.test(i.name)).flatMap((i) => i.regs);
  expect(ids.length).toBe(2);
});

test("合成：近战和远程形态都能当配件，原版配方不受影响", async () => {
  const r = await run({ shops: [shop], newItems: [fresh("甲剑", {}, recipe(100, "I051", "I0FZ"))] }), e = engine(r.script), n = r.items.find((i) => i.name === "甲剑").id;
  const unit = r.items.find((i) => i.name === "甲剑卷轴").units[0];
  for (const shield of ["I051", "I0KA"]) for (const bkb of ["I0FZ", "I09D", "I0P8"]) expect(e.buy([shield, bkb], unit)).toEqual([n]);
  const old = engine(base.view.script);
  let checked = 0;
  for (let k = 1; k <= 200; k++) {
    if (!old.arr.E04[k]) continue;
    const inv = ["EC4", "E34", "E64", "EL4", "E14"].map((x) => old.arr[x][k]).filter(Boolean).map((i) => old.arr.BU[i]);
    expect(e.hold(inv)).toEqual(old.hold(inv));
    checked++;
  }
  // Aghanim's recipes are registered outside main.
  const js = base.view.script, main = js.findIndex((l) => l.startsWith("function main "));
  expect(checked).toBe(js.filter((l, i) => i > main && l.startsWith("set E04[E54]=")).length);
  expect(readRecipes(base.view).length).toBe(106);
});

test("合成：每个可选配件都能合成新装备", async () => {
  const parts = partChoices(base.view, items), four = Array.from({ length: Math.ceil(parts.length / 12) }, (_, i) => ({ ...shop, key: "s" + i, name: "店" + i }));
  const r = await run({ shops: four, newItems: parts.map((p, i) => fresh("件" + p.id, {}, { shop: "s" + Math.floor(i / 12), ...recipe(50, p.id) })) }), e = engine(r.script);
  for (const p of parts) expect(e.buy([p.id], r.items.find((i) => i.name === `件${p.id}卷轴`).units[0])).toEqual([r.items.find((i) => i.name === "件" + p.id).id]);
  expect(parts.length).toBeGreaterThan(100);
});

test("合成：做不成的配方被拒绝，抢配件的给出提示", () => {
  const book = (...list) => { const newItems = list.map(([name, r]) => fresh(name, {}, r)); return newItems.map((n) => recipeBook(base.view, items, { ...emptyWorkspace(), newItems }).check(n)); };
  const err = (r) => book(["x", r])[0].errors.join();
  expect(err(recipe(0, "I04K"))).toContain("必须有卷轴");
  expect(err(recipe(0))).toContain("至少要一个配件");
  expect(err(recipe(10, "I04G", "I04G", "I04G", "I04G", "I04G"))).toContain("最多 5 个");
  expect(err(recipe(0, "I04G", "I04G", "I04G", "I04G", "I04G"))).toBe("");
  expect(err(recipe(-1, "I04K"))).toContain("卷轴价格");
  expect(err(recipe(10, "nope"))).toContain("已经不存在");
  expect(err(recipe(10, "I0A1"))).toContain("已经不存在");
  expect(err(recipe(10, "I04T", "I054", "I04G"))).toContain("先合成“坚韧球”");
  expect(err(recipe(10, "I0FZ", "I0FZ", "I0FZ"))).toContain("多形态");
  expect(book(["x", recipe(1, "y")], ["y", recipe(1, "x")])[0].errors.join()).toContain("循环");
  expect(book(["x", recipe(0, "I04K", "I04M")], ["y", recipe(0, "I04M", "I04K")])[0].errors.join()).toContain("配方相同");
  expect(book(["x", recipe(9, "I04K", "I04M", "I04G")], ["y", recipe(0, "I04M", "I04K")])[0].warnings.join()).toContain("先合成“y”");
  expect(book(["x", recipe(0, "I04U", "I04G")])[0]).toEqual({ errors: [], warnings: [] });
  expect(book(["x", recipe(0, "I047", "I04G")])[0].warnings.join()).toContain("玄冥盾牌");
  expect(checkWorkspace(base, { ...emptyWorkspace(), shops: [shop], newItems: [fresh("x", {}, recipe(0, "I04K"))] }, items, shops).join()).toContain("必须有卷轴");
});

test("脚本检查：原版没有误报，各种会让地图打不开的错误都能抓到", async () => {
  const r = await run({ newItems: [fresh("甲", { active: "A28Y", charge: undefined }), fresh("乙", { active: "A2TK", charge: [8, 1, 400, 30, 4, 25] })], shops: [shop] });
  expect(checkJass(base.view.script)).toEqual([]);
  expect(checkJass(r.script)).toEqual([]);
  const broken = (from, to) => {
    const i = r.script.findIndex((l) => l === from || (from instanceof RegExp && from.test(l))), s = [...r.script];
    if (i < 0) throw Error("no line " + from);
    s.splice(i, 1, ...[to].flat());
    const e = checkJass(s);
    if (!e.length) throw Error(`not caught: ${from} -> ${to}`);
    return [e[0].line - 1 - i, e[0].message];
  };
  const last = r.script.findLastIndex((l) => l === "set EV[JV]='d'"), midas = [...r.script];
  expect(last).toBeGreaterThan(r.script.indexOf("set UG7=JV"));
  midas[last] = "set EV[JV]=d";
  expect(checkJass(midas)).toEqual([{ line: last + 1, code: "set EV[JV]=d", message: "未定义的变量 d" }]);

  const EV = "set EV[JV]='d'";
  expect(broken(EV, "set EV[JV]=undefined")[1]).toBe("未定义的变量 undefined");
  expect(broken(EV, "set EV[JV]=")[1]).toBe("表达式不完整");
  expect(broken(EV, "set EV[JV]=1.5")[1]).toContain("要是 integer");
  expect(broken(EV, "set EV[JV]=\"1\"")[1]).toContain("要是 integer");
  expect(broken(EV, "set EV[JV]=1 2")[1]).toContain("多余的内容");
  expect(broken(EV, "set EV[JV]=NaN")[1]).toBe("未定义的变量 NaN");
  expect(broken(EV, "set EV=1")[1]).toContain("缺少下标");
  expect(broken(EV, "set JV[1]=1")[1]).toContain("不是数组");
  expect(broken(EV, "set EV[JV]='abc'")[1]).toContain("1 或 4 个字符");
  expect(broken(EV, "set EV[JV]=GetItemTypeId()")[1]).toBe("这里不能是 )");
  expect(broken(EV, "set EV[JV]=Ed_Missing(1)")[1]).toContain("没有这个函数");
  expect(broken(/^set DV\[JV\]="/, 'set DV[JV]="a\\w.blp"')[1]).toContain("无法识别");
  expect(broken(/^set DV\[JV\]="/, 'set DV[JV]="a')[0]).toBe(0);
  expect(broken(/^call SetUnitColor\(CreateUnit\(p,'u8/, "call SetUnitColor(CreateUnit(p,'u800',1.0,270.),ConvertPlayerColor(12))")[1]).toBe(") 处缺少 ,");
  const head = "function Ed_Charge takes integer id,integer k returns integer";
  expect(broken(head, [])[1]).toBe("函数外面不能有这一行");
  expect(broken(head, "function AV7 takes integer id,integer k returns integer")[1]).toBe("重复的名字 AV7");
  expect(broken(/^function Ed_ChargeItem/, "function Ed_Other takes unit u returns item")[1]).toBe("没有这个函数，或在定义之前就使用：Ed_ChargeItem");
  const at = r.script.indexOf(head), end = r.script.indexOf("endfunction", at);
  const without = (i, ...put) => checkJass(r.script.toSpliced(i, 1, ...put))[0]?.message;
  expect(without(end)).toBe("不认识的语句 function");
  expect(without(end - 1)).toBe("函数 Ed_Charge 结尾没有返回值");
  expect(without(r.script.indexOf("endif", at))).toContain("没有结束");
  expect(without(r.script.indexOf("endloop", end))).toContain("没有结束");
  expect(without(r.script.indexOf("local integer i=0", end), "call DoNothing()", "local integer i=0")).toBe("local 要放在函数最前面");
  expect(without(r.script.length - 1, r.script.at(-1), "function main takes nothing returns nothing", "endfunction")).toBe("重复的名字 main");
}, 60000);

test("脚本检查：脚本有错时拒绝导出，不给出地图", async () => {
  const bad = { ...base, raw: { ...base.raw, [J]: base.raw[J].replace("\nfunction config takes", "\nfunction konfig takes") } };
  await expect(exportMap(bad, { ...emptyWorkspace(), items: { I04K: { price: 777 } } }, icons)).rejects.toThrow("缺少函数 config");
});

test("脚本检查：所有原版装备同时改价、换图标、换主动、加点数，再加满多级合成，导出的脚本都没有错误", async () => {
  const { ACTIVES } = await import("../public/core/catalog.js");
  const art = [...icons.values()], edits = {};
  let k = 0;
  for (const it of items) {
    const b = structuredClone(it.build), p = (edits[it.id] = { price: k * 7, icon: art[(k * 37) % art.length].path, name: `"名\\字"${k}`, build: b });
    if (!it.locked && !it.scroll) b.active = k % 5 ? ACTIVES[k % ACTIVES.length][0] : "";
    if (!it.locked && !it.scroll && !base.view.slk.itemdata.get(it.id, "uses") && (b.active === "" || b.active === "A2TK")) b.charge = [k, 1, 2, 3, 4, 5]; else delete b.charge;
    if (checkWorkspace(base, { ...emptyWorkspace(), items: { [it.id]: p } }, items, shops).length) { b.active = it.build.active; b.charge = it.build.charge; if (!b.charge) delete b.charge; }
    if (checkWorkspace(base, { ...emptyWorkspace(), items: { [it.id]: p } }, items, shops).length) delete p.build;
    k++;
  }
  expect(Object.values(edits).filter((p) => p.build).length).toBeGreaterThan(200);
  const four = [0, 1, 2, 3].map((i) => ({ ...shop, key: "s" + i, name: "店" + i, spots: [[-7168.4, -7360.6], [0, 0]] }));
  const newItems = Array.from({ length: 48 }, (_, i) => fresh("新" + i, { active: ACTIVES[i % ACTIVES.length][0] }, { shop: "s" + Math.floor(i / 12), icon: art[(i * 53) % art.length].path, ...(i > 1 && { price: 0, recipe: { parts: ["新" + (i - 2), "新" + (i - 1)].slice(i % 2), scroll: 100 } }) }));
  for (const n of newItems.slice(12)) if (n.recipe) n.recipe.parts = ["新" + (newItems.indexOf(n) % 12)];
  const r = await run({ items: edits, newItems, shops: four });
  expect(checkJass(r.script)).toEqual([]);
  expect(r.script.filter((l) => /^set BU\[JV\]='I8/.test(l)).length).toBe(48 + 46);
}, 60000);

test("血精石：原版属性、主动和点数都读得到，不改点数时脚本逻辑不动", async () => {
  const b = item("I0BK").build;
  expect(b.stats).toEqual({ hp: 500, mana: 400, mpr: 200, hpr: 9 });
  expect([b.active, b.charge, b.others, item("I0BK").locked]).toEqual(["A2TK", [8, 1, 400, 30, 4, 25], [], false]);
  const r = await run({ items: { I0BK: edit("I0BK", (x) => { x.stats.hp = 900; }) } }), n = r.items.find((i) => i.id === "I0BK");
  expect(n.build).toEqual({ ...b, stats: { ...b.stats, hp: 900 } });
  const old = base.raw[J].split("\r\n");
  expect(r.script.length).toBe(old.length);
  expect(old.filter((l, i) => l !== r.script[i])).toEqual(["A0G3", "A09M", "A0UX", "A2KL"].map((a) => `call O68(AM7,'${a}')`));
});

test("血精石：每件装备用自己的点数数值，其他写死的判断全部改到", async () => {
  const mine = [20, 3, 500, 40, 2, 10];
  const r = await run({ shops: [shop], items: { I0BK: edit("I0BK", (b) => { b.charge[0] = 12; }), I097: edit("I097", (b) => { b.charge = mine; }) },
    newItems: [fresh("甲", { active: "A2TK", charge: mine, stats: { dmg: 5 } }), fresh("乙", { charge: [0, 0, 0, 0, 0, 0] }), fresh("丙", {})] });
  const by = (n) => r.items.find((i) => i.name === n), slk = r.out.view.slk.itemdata;
  expect(by("甲").build).toMatchObject({ active: "A2TK", charge: mine, stats: { dmg: 5 } });
  expect(by("乙").build.charge).toEqual([0, 0, 0, 0, 0, 0]);
  expect(by("丙").build.charge).toBeUndefined();
  expect(r.items.find((i) => i.id === "I0BK").build.charge).toEqual([12, 1, 400, 30, 4, 25]);
  expect(r.items.find((i) => i.id === "I097").build.charge).toEqual(mine);
  expect(["甲", "乙", "丙"].map((n) => slk.get(by(n).id, "pawnable"))).toEqual([undefined, undefined, "1"]);
  // Left over: AI item values, the price, and recipes.
  const left = r.script.filter((l) => /\bBU\[E2\]|AV7\([^,]+,BU\[E2\]/.test(l));
  expect(left.length).toBe(1);
  expect(left[0]).toContain("Iz==BU[H1]");
});

test("血精石：去掉点数后不再登记，配别的主动或加到次数装备上被拒绝", async () => {
  const r = await run({ items: { I0BK: edit("I0BK", (b) => { delete b.charge; }) } });
  expect(r.items.find((i) => i.id === "I0BK").build.charge).toBeUndefined();
  const check = (ws) => checkWorkspace(base, { ...emptyWorkspace(), ...ws }, items, shops).join(), nums = [8, 1, 400, 30, 4, 25];
  expect(check({ newItems: [fresh("x", { active: "A02W", charge: nums })], shops: [shop] })).toContain("只能配");
  expect(check({ newItems: [fresh("x", { active: "A2TK", charge: nums })], shops: [shop] })).toBe("");
  expect(check({ newItems: [fresh("x", { charge: [1.5, 1, 1, 1, 1, 1] })], shops: [shop] })).toContain("合成时点数要是");
  expect(check({ items: { I08R: edit("I08R", (b) => { b.charge = nums; }) } })).toContain("不能加能量点数");
});

test("单位：无效数值被拒绝", () => {
  const check = (units, upgrades = {}) => checkWorkspace(base, { ...emptyWorkspace(), units, upgrades }, items, shops).join();
  expect(check({ e00R: { hp: 0 } })).toContain("生命值要是");
  expect(check({ n00L: { level: 26 } })).toContain("1 到 25");
  expect(check({ e00R: { dmgMin: 500 } })).toContain("最低值大于最高值");
  expect(check({ ugho: { speed: 600 } })).toContain("移动速度要是");
  expect(check({ nkob: { goldMin: 0 } })).toContain("击杀金钱的最低值为 0");
  expect(check({ hfoo: { hp: 5 } })).toContain("不支持修改单位");
  expect(check({}, { R00F: { hp: 1.5 } })).toContain("每级生命值");
  expect(check({ n00L: { hp: 9000 } }, { R00F: { atk: 20 } })).toBe("");
});

test("限制：两个法球、过多技能位、替换脚本主动都被拒绝", () => {
  const check = (ws) => checkWorkspace(base, { ...emptyWorkspace(), ...ws }, items, shops).join();
  expect(check({ newItems: [fresh("x", { orbs: [orb("A09P"), orb("AIcb")] })], shops: [shop] })).toContain("法球被动最多一个");
  expect(check({ items: { I097: edit("I097", (b) => { b.orbs.push(orb("A09P")); }) } })).toContain("法球被动最多一个");
  expect(check({ newItems: [fresh("x", { active: "A02W", orbs: [orb("A09P")], passives: ["A1BZ", "A207", "A0EA"].map((p) => orb(p)) })], shops: [shop] })).toContain("技能位占用 5/4");
  expect(check({ items: { I08R: edit("I08R", (b) => { b.active = "A02W"; }) } })).toContain("不能替换");
  expect(check({ items: { I0N3: edit("I0N3", (b) => { b.stats.dmg = 10; }) } })).toBe("");
});

test("每个主动都能装到新装备上，未改动的文件逐字节不变，且小于 8 MB", async () => {
  const { ACTIVES } = await import("../public/core/catalog.js");
  const four = [0, 1, 2, 3].map((i) => ({ ...shop, key: "s" + i, name: "店" + i }));
  const newItems = ACTIVES.map(([id], i) => fresh("主动" + id, { active: id, stats: { dmg: 10 + i } }, { shop: "s" + Math.floor(i / 12) }));
  const r = await run({ newItems, shops: four });
  for (const [id, donor] of ACTIVES) {
    const n = r.items.find((i) => i.name === "主动" + id), slk = r.out.view.slk.itemdata;
    expect(slk.get(donor, "abilList").split(",")).toContain(id);
    expect([n.build.active, slk.get(n.id, "usable"), slk.get(n.id, "cooldownID")]).toEqual([id, "1", slk.get(donor, "cooldownID")]);
    // Anything but a literal here is an undefined variable, and the game then refuses to run the whole script.
    const ev = r.script[n.regs[0].lines.EV];
    expect(ev).toMatch(/^set EV\[JV\]=(\d+|'.')$/);
    expect(ev).toBe(base.view.script[item(donor).regs[0].lines.EV]);
  }
  const m = openMpq(r.bytes), names = decode(await m.read("war3map.wts")).length;
  expect(names).toBeGreaterThan(0);
  const touched = new Set(r.files.map((f) => m.find(f))), raw = (q, k) => q.buf.subarray(q.base + q.blocks[k * 4], q.base + q.blocks[k * 4] + q.blocks[k * 4 + 1]);
  for (let k = 0; k < m.blockCount; k++) {
    if (touched.has(k)) continue;
    expect(m.blocks.subarray(k * 4 + 1, k * 4 + 4)).toEqual(base.mpq.blocks.subarray(k * 4 + 1, k * 4 + 4));
    if (m.blocks[k * 4 + 3] & 0x20000) expect(m.blocks[k * 4]).toBe(base.mpq.blocks[k * 4]);
    if (Buffer.compare(raw(m, k), raw(base.mpq, k))) throw Error("block changed " + k);
  }
  expect(r.bytes.length).toBeLessThan(8 * 1024 * 1024);
  console.log("size", r.bytes.length);
});
