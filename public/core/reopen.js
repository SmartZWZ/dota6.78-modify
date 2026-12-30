// Turns a map exported by this editor back into a workspace by comparing it with the original map.
// The result is proven by generating the files again: whatever comes out different is reported.
import { Slk, Txt, decode } from "./tables.js";
import { loadBase, readItems, readShops, readUnits, readBuild, describe, passiveDef, checkWorkspace, buildFiles, emptyWorkspace } from "./model.js";
import { readRecipes, partByVar } from "./recipes.js";
import { ORBS, PASSIVES } from "./catalog.js";

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const differing = (now, orig) => Object.fromEntries(Object.entries(now).filter(([k, v]) => !same(v, orig[k])));
// Names are stored as "name|nenglish"; a name may itself contain |n.
const splitName = (s) => { const i = s.lastIndexOf("|n"); return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + 2)]; };
const NEEDS = "|n|n|cffffcc00需要：|r|n";
const FOREIGN = "打不开：只支持本编辑器导出的地图，这张图是用别的工具做的，或者文件不完整";

// Changed abilities are exported as clones. The source is the original ability that matches in everything but the editable numbers.
function cloneSource(t, m, id, prefer) {
  const a = t.slk.abilitydata, b = m.slk.abilitydata;
  if (a.has(id)) return id;
  if (!b.has(id)) return null;
  const code = b.get(id, "code"), def = passiveDef(m, id), editable = new Set(def?.params.flatMap((p) => (p.via ? [p.via] : p.cols)));
  const cols = [...a.cols.keys()].filter((c, i) => i && !editable.has(c));
  const fits = (from) => a.get(from, "code") === code && cols.every((c) => a.get(from, c) === b.get(id, c))
    && t.abilTxt.every((f, i) => f.get(from, "Name") === m.abilTxt[i].get(id, "Name"));
  return [...prefer, ...ORBS.map((o) => o[0]), ...PASSIVES.map((p) => p[0]), ...a.ids()].find((x) => a.has(x) && fits(x)) ?? null;
}

// Clones are numbered in the order items were edited; restoring that order gives them the same numbers again.
function editOrder(t, m, ids) {
  const ab = m.slk.abilitydata, clones = (list) => (list ?? "").split(",").flatMap((a) => (!a || a === "_" || t.slk.abilitydata.has(a) || !ab.has(a) ? [] : [a, ...clones(ab.get(a, "DataA1")), ...clones(ab.get(a, "UnitID1"))]));
  const left = new Map(ids.map((id) => [id, new Set(clones(m.slk.itemdata.get(id, "abilList")))])), seen = new Set(), out = [];
  while (left.size) {
    const unseen = [...left].map(([id, set]) => [id, [...set].filter((a) => !seen.has(a)).sort()]);
    const next = unseen.map(([, l]) => l[0]).filter(Boolean).sort()[0];
    const [id, fresh] = unseen.filter(([, l]) => l[0] === next).sort((x, y) => ((x[1].at(-1) ?? "") < (y[1].at(-1) ?? "") ? -1 : 1))[0];
    fresh.forEach((a) => seen.add(a));
    left.delete(id);
    out.push(id);
  }
  return out;
}

function recover(base, map) {
  const t = base.view, m = map.view, ws = emptyWorkspace(), lost = [];
  const items = readItems(t), shops = readShops(t);
  ws.names = differing(map.names, base.names);

  function build(id, who, before) {
    const b = readBuild(m, id);
    for (const [k, prefer] of [["orbs", before?.orbs ?? []], ["passives", before?.passives ?? []]]) b[k] = b[k].flatMap((p) => {
      const from = cloneSource(t, m, p.base, prefer.map((x) => x.base));
      if (!from) lost.push(`${who}：技能 ${p.base}`);
      return from ? [{ ...p, base: from }] : [];
    });
    b.others = b.others.filter((a) => {
      const known = before ? before.others.includes(a) : false;
      if (!known) lost.push(`${who}：技能 ${a}`);
      return known;
    });
    return b;
  }

  const edits = new Map();
  for (const it of items) {
    const full = m.itemText(it.id, "Name"), advert = it.units[0] ?? it.adverts[0];
    const [name, en] = full === t.itemText(it.id, "Name") ? [it.name, it.en] : splitName(full);
    const now = {
      name, en, desc: m.itemText(it.id, "Ubertip"), shopDesc: m.unitText("strings", advert, "Ubertip"), icon: m.itemText(it.id, "Art"),
      price: +(m.slk.itemdata.get(it.id, "goldcost") ?? 0), build: build(it.id, it.name, it.build),
    };
    const patch = differing(now, it);
    if (Object.keys(patch).length) edits.set(it.id, patch);
  }
  for (const id of editOrder(t, m, [...edits.keys()])) ws.items[id] = edits.get(id);

  const before = readUnits(t), after = readUnits(m);
  before.forEach((u, i) => {
    const stats = differing(after[i].stats, u.stats), up = u.upgrade ? differing(after[i].up, u.up) : {};
    if (Object.keys(stats).length) ws.units[u.id] = stats;
    if (Object.keys(up).length) ws.upgrades[u.upgrade] = up;
  });

  const sold = (id) => m.unitText("func", id, "Sellunits").split(","), placed = new Map(readShops(m).map((s) => [s.id, s]));
  for (const id of m.slk.unitdata.ids()) {
    const s = !t.slk.unitdata.has(id) && placed.get(id);
    if (s) ws.shops.push({ key: id, name: m.unitText("strings", id, "Name"), model: s.model, scale: s.scale, spots: s.spots });
  }

  // New registrations follow the original's last one: the item, then its scroll or its information button if it has a recipe.
  const last = m.regs.findLastIndex((r) => r.var === "UG7"), added = m.regs.slice(last + 1), refs = partByVar(items);
  const isItem = (r) => r?.BU && r.BU !== "0";
  for (let i = 0; i < added.length; i++) {
    const r = added[i], at = i + 1;
    if (!isItem(r) || t.slk.itemdata.has(r.BU) || !m.slk.itemdata.has(r.BU)) continue;
    const combined = r.CU === "0", unit = combined ? added[++i]?.CU : r.CU, scroll = combined && isItem(added[i]) ? added[i].BU : null;
    const [name, en] = splitName(m.itemText(r.BU, "Name")), price = +(m.slk.itemdata.get(r.BU, "goldcost") ?? 0);
    const n = { key: r.BU, name, en, icon: m.itemText(r.BU, "Art"), price, build: build(r.BU, name), desc: m.itemText(r.BU, "Ubertip"), auto: false };
    n.shop = [...ws.shops.map((s) => s.key), ...shops.map((s) => s.id)].find((id) => sold(id).includes(unit)) ?? "";
    refs.set("UG7+" + at, r.BU);
    if (combined) {
      const cut = n.desc.lastIndexOf(NEEDS);
      if (cut >= 0) n.desc = n.desc.slice(0, cut);
      n.recipe = { result: "UG7+" + at, paper: scroll && `UG7+${at + 1}`, scroll: scroll ? +(m.slk.itemdata.get(scroll, "goldcost") ?? 0) : 0 };
    }
    n.auto = n.desc === describe(t, n.build);
    ws.newItems.push(n);
  }
  // Rows of one recipe differ only in item forms, so the first one names all components.
  for (const n of ws.newItems) {
    if (!n.recipe) continue;
    const { result, paper, scroll } = n.recipe, row = readRecipes(m).find((r) => r.result === result)?.parts.filter((p) => p !== paper) ?? [];
    const parts = row.map((p) => refs.get(p)).filter(Boolean);
    if (!row.length || parts.length < row.length) lost.push(n.name + "：合成配件");
    n.recipe = { parts, scroll };
  }
  return { ws, lost, items, shops };
}

const TABLES = [
  [/^units\\item/, "装备"], [/ability|unitabilities/, "技能"], [/upgrade/, "升级"], [/^units\\/, "单位"], [/^scripts\\/, "脚本"], [/^war3map/, "地图文字"],
];
function rowsOf(path, text) {
  if (path.endsWith(".slk")) { const s = new Slk(text), cols = [...s.cols.keys()]; return new Map(s.ids().map((id) => [id, cols.map((c) => s.get(id, c) ?? "").join("\0")])); }
  if (path.startsWith("units\\")) { const s = new Txt(text); return new Map([...s.sections].map(([id, keys]) => [id, [...keys.keys()].filter((k) => k !== "last").sort().map((k) => `${k}=${s.get(id, k)}`).join("\n")])); }
  const count = new Map();
  for (const l of text.split(/\r?\n/)) count.set(l, (count.get(l) ?? 0) + 1);
  return count;
}

// What the map contains that generating it again from the workspace would not reproduce.
function leftovers(base, map, files) {
  const groups = new Map();
  for (const [p, now] of Object.entries({ ...map.raw, ...map.text })) {
    const want = files.has(p) ? decode(files.get(p)) : base.raw[p] ?? base.text[p];
    if (want === now) continue;
    const a = rowsOf(p, want), b = rowsOf(p, now), name = TABLES.find(([re]) => re.test(p))[1];
    const lines = !p.startsWith("units\\");
    let ids = [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k));
    // A changed line shows up as one missing and one extra; count it once.
    if (lines && ids.some((k) => b.has(k))) ids = ids.filter((k) => b.has(k));
    if (ids.length) groups.set(name, new Set([...(groups.get(name) ?? []), ...ids]));
  }
  const out = [...groups].map(([name, ids]) => (name === "脚本" || name === "地图文字" ? `${name}：${ids.size} 行` : `${name}：${[...ids].slice(0, 8).join("、")}${ids.size > 8 ? ` 等 ${ids.size} 项` : ""}`));

  const known = new Set(Object.keys({ ...base.raw, ...base.text }).map((p) => base.mpq.find(p))), A = base.mpq, B = map.mpq;
  let other = Math.abs(A.blockCount - B.blockCount);
  for (let k = 0; k < Math.min(A.blockCount, B.blockCount); k++) {
    if (known.has(k)) continue;
    const [p, n, ...a] = A.blocks.subarray(k * 4, k * 4 + 4), [q, l, ...b] = B.blocks.subarray(k * 4, k * 4 + 4);
    let equal = n === l && same(a, b);
    for (let i = 0; equal && i < n; i++) equal = A.buf[A.base + p + i] === B.buf[B.base + q + i];
    if (!equal) other++;
  }
  if (other) out.push(`模型、贴图等其他文件：${other} 个`);
  return out;
}

export async function reopenMap(base, bytes, icons) {
  let map;
  try { map = await loadBase(bytes); } catch (e) { console.warn(e); throw Error(FOREIGN); }
  const t = base.view, m = map.view;
  if (!m.regs.some((r) => r.var === "UG7") || !["itemdata", "unitdata", "abilitydata"].every((n) => t.slk[n].ids().every((id) => m.slk[n].has(id)))) throw Error(FOREIGN);
  const { ws, lost, items, shops } = recover(base, map), problems = checkWorkspace(base, ws, items, shops);
  // An invalid workspace cannot be generated; the user has to repair it first.
  if (!problems.length) lost.push(...leftovers(base, map, buildFiles(base, ws, icons)));
  return { ws, lost, problems };
}
