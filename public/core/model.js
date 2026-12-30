import { openMpq } from "./mpq.js";
import { Slk, Txt, decode, encode } from "./tables.js";
import { recipeBook, RECIPE_SLOTS, RECIPE_RESULT } from "./recipes.js";
import { inBounds } from "./ground.js";
import { checkJass } from "./jass.js";
import { MAP_FILES, readNames, checkNames, writeNames, writeListName } from "./names.js";
import { CHARGE_ACTIVE, readCharges, checkCharge, writeCharges, heroStats, dropHeroStats } from "./charges.js";
import {
  STATS, STAT_TEMPLATE, CONTAINABLE, CONTAINER_TEMPLATE, SCRIPTED_CONTAINERS, PASSIVE_CODES, ORBS, PASSIVES, ACTIVES,
  MAX_ABILITIES, SHOP_SLOTS, SHOP_SPOTS, MAX_SPOTS, UNIT_GROUPS, UNIT_FIELDS, DAMAGE_PAIRS, UPGRADE_FIELDS, ATTACK_TYPES, ARMOR_TYPES,
} from "./catalog.js";

const SLKS = ["itemdata", "abilitydata", "unitdata", "unitbalance", "unitui", "unitweapons", "unitabilities", "upgradedata"];
const RACES = ["human", "orc", "undead", "nightelf", "neutral", "campaign", "common", "item"];
const SCRIPT = "scripts\\war3map.j";
const path = (n) => `units\\${n}`;
// Templates used by the tested 1031 map: Mask of Death's four objects and the side-lane shop.
const NEW_ITEM = { shown: "I03G", real: "I04K", locked: "I0CD", unit: "h01M" };
// Headdress recipe scroll, and the shop button of Perseverance, which has no scroll and only shows information.
const SCROLL = { shown: "I05L", real: "I05R", locked: "I0DS" };
const INFO_UNIT = "h02G";
const SHOP_TEMPLATE = "u010";
const SHOP_ANCHOR = /^set \w+=CreateUnit\(p,'nC38',6496\./;

const round = (n) => Math.round(n * 1e4) / 1e4;
const plain = (s) => (s?.startsWith('"') ? s.slice(1, s.endsWith('"') ? -1 : undefined) : s ?? "");
// Commas split profile values into levels unless the value is quoted.
const literal = (s) => {
  const t = s.replaceAll('"', "”").replace(/\r?\n/g, "|n");
  return t.includes(",") ? `"${t}"` : t;
};
const list = (s) => (s && s !== "_" ? s.split(",") : []);
const labels = new Map([...ORBS, ...PASSIVES].map(([id, name]) => [id, name]));
const activeById = new Map(ACTIVES.map(([id, donor, name, note]) => [id, { id, donor, name, note }]));

export async function loadBase(bytes) {
  const mpq = openMpq(bytes), raw = {};
  const names = SLKS.map((n) => n + ".slk");
  for (const r of RACES) for (const t of r === "item" ? ["func", "strings", "abilityfunc", "abilitystrings"] : ["unitfunc", "unitstrings", "abilityfunc", "abilitystrings"])
    if (mpq.find(path(`${r}${t}.txt`)) >= 0) names.push(`${r}${t}.txt`);
  for (const n of names) raw[path(n)] = decode(await mpq.read(path(n)));
  raw[SCRIPT] = decode(await mpq.read(SCRIPT));
  const text = {};
  for (const n of MAP_FILES) text[n] = decode(await mpq.read(n));
  return { mpq, raw, text, names: readNames(bytes, text), view: new Tables(raw) };
}

// Parsed working copy of the data files. The base view is read-only; every export gets a fresh one.
class Tables {
  constructor(raw) {
    this.slk = {};
    this.txt = {};
    for (const [p, text] of Object.entries(raw)) {
      const n = p.slice(6);
      if (n.endsWith(".slk")) this.slk[n.slice(0, -4)] = new Slk(text);
      else if (n.endsWith(".txt")) this.txt[n.slice(0, -4)] = new Txt(text);
    }
    this.script = raw[SCRIPT].split(/\r?\n/);
    this.regs = parseRegistrations(this.script);
    this.charges = readCharges(this.script);
    const files = Object.entries(this.txt);
    this.unitTxt = { func: files.filter(([n]) => /unitfunc$/.test(n)).map((e) => e[1]), strings: files.filter(([n]) => /unitstrings$/.test(n)).map((e) => e[1]) };
    this.abilTxt = files.filter(([n]) => /ability(func|strings)$/.test(n)).map((e) => e[1]);
  }
  unit(kind, id) { return this.unitTxt[kind].find((t) => t.has(id)); }
  unitText(kind, id, key) { return plain(this.unit(kind, id)?.get(id, key)); }
  itemText(id, key) { return plain((key === "Art" ? this.txt.itemfunc : this.txt.itemstrings).get(id, key)); }
}

function parseRegistrations(script) {
  const regs = [];
  let cur = null;
  script.forEach((line, i) => {
    if (line === "set JV=JV+1") regs.push((cur = { line: i, lines: {} }));
    else if (!cur) return;
    else if (line === "endfunction") cur = null;
    else {
      const m = line.match(/^set (AU|BU|CU|LU|DV|EV|FV)\[JV\]=(.*)$/);
      // EV is a number that gets copied into new code; the original writes one as the character literal 'd' (100).
      if (m) { cur[m[1]] = m[1] === "EV" ? m[2] : m[2].replace(/^'|'$/g, ""); cur.lines[m[1]] = i; }
      else if ((cur.var ??= line.match(/^set (\w+)=JV$/)?.[1])) cur = null;
    }
  });
  return regs;
}

const code = (t, id) => t.slk.abilitydata.get(id, "code");
export function abilityName(t, id) {
  if (labels.has(id)) return labels.get(id);
  for (const f of t.abilTxt) if (f.get(id, "Name")) return plain(f.get(id, "Name")).split("|n")[0];
  return id;
}

export const emptyBuild = () => ({ stats: {}, orbs: [], passives: [], active: "", others: [] });

// Splits an item's ability list into editable parts. Anything the editor cannot model stays in others.
export function readBuild(t, id) {
  const b = emptyBuild(), ab = t.slk.abilitydata, usable = t.slk.itemdata.get(id, "usable") === "1";
  const put = (a) => {
    const c = code(t, a), stats = STATS.filter((s) => s.code === c && ab.get(a, s.col) !== undefined);
    if (stats.length) for (const s of stats) b.stats[s.key] = round((b.stats[s.key] ?? 0) + +ab.get(a, s.col) / (s.scale ?? 1));
    else if (usable && activeById.has(a)) b.active = a;
    else if (PASSIVE_CODES[c]) (PASSIVE_CODES[c].orb ? b.orbs : b.passives).push(readPassive(t, a));
    else b.others.push(a);
  };
  for (const a of [...list(t.slk.itemdata.get(id, "abilList")), ...heroStats(t.script, id)]) {
    if (code(t, a) === "Aspb" && !SCRIPTED_CONTAINERS.has(a)) list(ab.get(a, "DataA1")).forEach(put);
    else put(a);
  }
  if (t.charges.has(id)) b.charge = [...t.charges.get(id)];
  return b;
}
export function readPassive(t, base) {
  const ab = t.slk.abilitydata, def = PASSIVE_CODES[code(t, base)];
  return { base, params: def.params.map((p) => round(+(ab.get(p.via ? ab.get(base, p.via) : base, p.cols[0]) ?? 0) / (p.scale ?? 1))) };
}
export const passiveDef = (t, base) => PASSIVE_CODES[code(t, base)];
// A clickable item whose active is swapped or counted by the original script.
export const lockedActive = (t, id, build) => t.slk.itemdata.get(id, "usable") === "1" && !build.active;

const english = (name) => (name.split("|n")[1] ?? "").replace(/\s*(\(|Level|- ).*$/i, "").trim().toLowerCase();
const chinese = (name) => name.split("|n")[0].replace(/^\|c\w{8}/, "").split(/[（(|\s]/)[0];

export function readItems(t) {
  // Recipe results are advertised by a unit that is not registered to them. The first item with a
  // matching name owns that text; courier, ranged and level variants do not.
  const seen = new Map(), units = new Map();
  const scrolls = new Set(t.regs.filter((r) => /卷轴\|n|卷轴$/.test(t.itemText(r.BU, "Name")) && r.CU !== "0").map((r) => r.CU));
  for (const r of t.regs) if (r.CU && r.CU !== "0" && t.unit("strings", r.CU) && (r.BU === "0" || scrolls.has(r.CU))) units.set(r.CU, t.unitText("strings", r.CU, "Name"));
  for (const r of t.regs) {
    if (!r.BU || r.BU === "0" || !t.slk.itemdata.has(r.BU)) continue;
    let it = seen.get(r.BU);
    if (!it) seen.set(r.BU, (it = { id: r.BU, regs: [], units: [] }));
    it.regs.push(r);
    if (r.CU && r.CU !== "0" && t.slk.unitbalance.has(r.CU)) it.units.push(r.CU);
  }
  for (const it of seen.values()) {
    const [name, en = ""] = t.itemText(it.id, "Name").split("|n");
    Object.assign(it, { name, en, desc: t.itemText(it.id, "Ubertip"), icon: t.itemText(it.id, "Art"), price: +(t.slk.itemdata.get(it.id, "goldcost") ?? 0) });
    it.build = readBuild(t, it.id);
    it.locked = lockedActive(t, it.id, it.build);
    it.scroll = /卷轴$/.test(name) && !it.build.others.length;
    it.slots = Math.max(MAX_ABILITIES, list(t.slk.itemdata.get(it.id, "abilList")).length);
    it.adverts = [];
    if (!it.units.length && !it.scroll) {
      const full = t.itemText(it.id, "Name"), en = english(full), zh = chinese(full);
      for (const [u, n] of units) if ((en && english(n) === en) || chinese(n) === zh) { it.adverts.push(u); units.delete(u); }
    }
    it.shopDesc = t.unitText("strings", it.units[0] ?? it.adverts[0], "Ubertip");
    it.aghanim = /^阿哈利姆神杖（/.test(name);
  }
  return [...seen.values()];
}

export function readShops(t) {
  const out = [], created = new Map();
  for (const l of t.script) for (const [, id, x, y] of l.matchAll(/CreateUnit\(p,'(\w{4})',(-?[\d.]+),(-?[\d.]+)/g)) created.set(id, [...(created.get(id) ?? []), [+x, +y]]);
  for (const [id, spots] of created) {
    const sells = list(t.unitText("func", id, "Sellunits"));
    if (!sells.length || !t.slk.unitabilities.get(id, "abilList")?.includes("Apit")) continue;
    out.push({
      id, name: t.unitText("strings", id, "Name").split("|n")[0], model: t.slk.unitui.get(id, "file"), scale: +t.slk.unitui.get(id, "modelScale"), spots,
      sells: sells.map((u) => ({
        id: u, name: t.unitText("strings", u, "Name").split("|n")[0], icon: t.unitText("func", u, "Art"),
        price: +(t.slk.unitbalance.get(u, "goldcost") ?? 0), pos: t.unitText("func", u, "Buttonpos"),
        item: t.regs.find((r) => r.CU === u && r.BU && r.BU !== "0")?.BU,
      })),
    });
  }
  return out;
}

export function readModels(t) {
  const out = new Map();
  for (const id of t.slk.unitui.ids()) {
    const file = t.slk.unitui.get(id, "file"), name = t.unitText("strings", id, "Name").split("|n")[0];
    if (/^(units|buildings)\\/i.test(file ?? "") && /[\u4e00-\u9fff]/.test(name) && !out.has(file.toLowerCase())) out.set(file.toLowerCase(), { file, name });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, "zh"));
}

const statCodes = (stats) => [...new Set(STATS.filter((s) => stats[s.key]).map((s) => s.code))];

// Ability slots a build needs. Containable parts collapse into one slot when they do not fit directly.
export function layout(t, build) {
  const inner = statCodes(build.stats).filter((c) => CONTAINABLE.has(c)), aura = [], outer = [];
  for (const p of build.passives) (CONTAINABLE.has(code(t, p.base)) ? aura : outer).push(p);
  const fixed = (build.active ? 1 : 0) + build.others.length + build.orbs.length + outer.length + (build.stats.ms ? 1 : 0);
  const loose = inner.length + aura.length;
  const pack = fixed + loose > MAX_ABILITIES && loose > 1;
  return { pack, slots: fixed + (pack ? 1 : loose), aura, outer };
}

export function checkBuild(t, build, { slots = MAX_ABILITIES, original } = {}) {
  const errors = [], same = (k) => original && JSON.stringify(build[k]) === JSON.stringify(original[k]);
  if (build.orbs.length > 1 && !same("orbs")) errors.push("法球被动最多一个");
  if (build.active && !activeById.has(build.active)) errors.push("不支持的主动技能 " + build.active);
  for (const s of STATS) if (build.stats[s.key] !== undefined && !Number.isFinite(build.stats[s.key])) errors.push(s.name + " 不是数字");
  for (const p of [...build.orbs, ...build.passives]) if (p.params.some((v) => !Number.isFinite(v))) errors.push(abilityName(t, p.base) + " 的数值无效");
  const bases = build.passives.map((p) => p.base);
  if (new Set(bases).size !== bases.length && !same("passives")) errors.push("同一个被动不能重复添加");
  if (build.charge) {
    errors.push(...checkCharge(build.charge));
    if (build.active && build.active !== CHARGE_ACTIVE) errors.push("能量点数会被其他主动消耗，只能配“血精石 - 自杀”，或者不带主动");
  }
  const n = layout(t, build).slots;
  if (n > slots) errors.push(`技能位占用 ${n}/${slots}，请去掉 ${n - slots} 个被动`);
  return errors;
}

export function describe(t, build) {
  const lines = ["|cffffcc00属性：|r"], blocks = [];
  const ori = (n) => String(round(Math.abs(n)));
  for (const s of STATS) {
    const v = build.stats[s.key];
    if (v) lines.push(`${v < 0 ? "减少" : "增加"}${ori(v)}${s.unit === "%" ? "%的" : "点"}${s.name}`);
  }
  if (lines.length > 1) blocks.push(lines.join("|n"));
  for (const p of [...build.orbs, ...build.passives]) {
    const def = passiveDef(t, p.base);
    blocks.push([`|cffff8000${abilityName(t, p.base).replace(/（.*/, "")}（被动）|r`, ...def.params.map((q, i) => `|cff99ccff${q.name}：|r${p.params[i]}${q.unit ?? ""}`)].join("|n"));
  }
  if (build.charge) {
    const [start, mana, heal, more, time, gold] = build.charge, line = (k, v) => `|cff99ccff${k}：|r${v}`;
    blocks.push(["|cffff8000能量点数（被动）|r", line("初始点数", start), line("每点魔法回复", `${mana}点/秒`), line("死亡时治疗周围友军", `${heal}+${more}*点数`),
      line("每点减少复活时间", `${time}秒`), line("每点减少金钱损失", gold), "周围敌方英雄死亡时获得1点，自身死亡失去1/3"].join("|n"));
  }
  if (build.active) {
    const paras = t.itemText(activeById.get(build.active).donor, "Ubertip").split("|n|n");
    const own = paras.filter((s) => /^\|cffff8000/i.test(s));
    blocks.push(own.length ? own.join("|n|n") : `|cffff8000${activeById.get(build.active).name}（主动）|r`);
  }
  if (build.orbs.length) blocks.push("|cffff0303法球效果不能叠加|r");
  return blocks.join("|n|n");
}

// The shop's version of a new description. Items sold by recipe list their components after it.
export function shopText(it, desc) {
  if (it.shopDesc === it.desc || !it.shopDesc) return it.shopDesc && desc;
  const k = it.shopDesc.indexOf("|cffffcc00需要");
  return desc + (k > 0 ? "|n|n" + it.shopDesc.slice(k) : "");
}

export const DEFAULT_ICON = "ReplaceableTextures\\CommandButtons\\BTNINV_Weapon_Crossbow_10.blp";
export const newShop = (n, key) => ({ key, name: n ? "自定义商店 " + (n + 1) : "自定义商店", model: "buildings\\other\\Merchant\\Merchant", scale: 0.65, spots: [] });
export const fountainSpots = (n) => structuredClone(SHOP_SPOTS[n] ?? SHOP_SPOTS[1].map(([x, y]) => [x + 256 * (n - 1), y]));

// weapsOn is a bit mask: towers attack with weapon 2 only, Roshan has a second weapon against air.
const weaponSlots = (t, id) => { const on = +t.slk.unitweapons.get(id, "weapsOn"); return [1, 2].filter((n) => on & n); };
const num = (slk, id, col) => +(slk.get(id, col) ?? 0);
const dice = (slk, id, plus, count, sides) => {
  const p = num(slk, id, plus), n = num(slk, id, count);
  return [p + n, p + n * num(slk, id, sides)];
};

// Fields a unit does not have are left out, so the editor does not offer them.
export function readUnit(t, id, group) {
  const b = t.slk.unitbalance, w = t.slk.unitweapons, [main, second] = weaponSlots(t, id), s = {};
  s.hp = num(b, id, "HP");
  // regenType "none" makes the engine ignore regenHP.
  s.regen = b.get(id, "regenType") === "always" ? num(b, id, "regenHP") : 0;
  if (num(b, id, "manaN")) { s.mana = num(b, id, "manaN"); s.manaRegen = num(b, id, "regenMana"); }
  s.armor = num(b, id, "def");
  s.armorType = b.get(id, "defType");
  [s.dmgMin, s.dmgMax] = dice(w, id, "dmgplus" + main, "dice" + main, "sides" + main);
  if (second) [s.dmg2Min, s.dmg2Max] = dice(w, id, "dmgplus" + second, "dice" + second, "sides" + second);
  s.attackType = w.get(id, "atkType" + main);
  s.cool = num(w, id, "cool" + main);
  s.range = num(w, id, "rangeN" + main);
  if (group !== "tower") s.speed = num(b, id, "spd");
  [s.goldMin, s.goldMax] = dice(b, id, "bountyplus", "bountydice", "bountysides");
  s.level = num(b, id, "level");
  return s;
}
const ROSHAN_UPGRADE = "R00F", ROSHAN_TIP = "B0A9";
const effectSlot = (t, id, effect) => [1, 2, 3, 4].find((n) => t.slk.upgradedata.get(id, "effect" + n) === effect);
export function readUpgrade(t, id) {
  return Object.fromEntries(UPGRADE_FIELDS.map((f) => [f.key, num(t.slk.upgradedata, id, "base" + effectSlot(t, id, f.effect))]));
}
export function readUnits(t) {
  return UNIT_GROUPS.flatMap((g) => g.units.map(([id, label, pair]) => {
    const up = t.slk.unitbalance.get(id, "upgrades"), upgrade = (g.key === "lane" || g.key === "roshan") && up !== "_" ? up : undefined;
    return {
      id, pair, group: g.key, name: label ?? t.unitText("strings", id, "Name").split("|n")[0], icon: t.unitText("func", id, "Art"), stats: readUnit(t, id, g.key),
      upgrade, ...(upgrade && { up: readUpgrade(t, upgrade), maxLevel: num(t.slk.upgradedata, upgrade, "maxlevel") }),
    };
  }));
}

export function checkUnit(unit, patch = {}, upPatch = {}) {
  const s = { ...unit.stats, ...patch }, out = [];
  for (const k of Object.keys(patch)) if (!(k in unit.stats)) out.push("不支持修改 " + k);
  for (const f of UNIT_FIELDS) {
    const v = patch[f.key];
    if (v === undefined || !(f.key in unit.stats)) continue;
    if (!Number.isFinite(v) || v < f.min || v > f.max || (f.int && !Number.isInteger(v))) out.push(`${f.name}要是 ${f.min} 到 ${f.max} 的${f.int ? "整数" : "数字"}`);
  }
  for (const [lo, hi, name] of DAMAGE_PAIRS) if (s[lo] > s[hi]) out.push(name + "的最低值大于最高值");
  if (s.goldMin === 0 && s.goldMax > 0) out.push("击杀金钱的最低值为 0 时，最高值也要是 0");
  if (!(s.attackType in ATTACK_TYPES)) out.push("攻击类型无效");
  if (!(s.armorType in ARMOR_TYPES)) out.push("护甲类型无效");
  for (const f of UPGRADE_FIELDS) { const v = upPatch[f.key]; if (v !== undefined && (!Number.isInteger(v) || v < 0 || v > 100000)) out.push(f.name + "要是 0 到 100000 的整数"); }
  return out;
}

export const emptyWorkspace = () => ({ version: 1, names: {}, items: {}, newItems: [], shops: [], units: {}, upgrades: {} });

export function checkWorkspace(base, ws, items, shops) {
  const t = base.view, out = checkNames(ws.names), byId = new Map(items.map((i) => [i.id, i]));
  const priced = (who, v) => { if (!Number.isInteger(v) || v < 0 || v > 999999) out.push(who + "：价格要是 0 到 999999 的整数"); };
  for (const [id, p] of Object.entries(ws.items)) {
    const it = byId.get(id);
    if (!it) { out.push("原图没有物品 " + id); continue; }
    if (p.price !== undefined) priced(it.name, p.price);
    if (p.build) {
      for (const e of checkBuild(t, p.build, { slots: it.slots, original: it.build })) out.push(`${p.name ?? it.name}：${e}`);
      if (it.locked && p.build.active) out.push(`${it.name}：原版主动由脚本切换，不能替换`);
      if (p.build.charge && (it.locked || t.slk.itemdata.get(id, "uses"))) out.push(`${it.name}：原版自带使用次数或由脚本切换，不能加能量点数`);
    }
  }
  const fill = new Map(), book = recipeBook(t, items, ws);
  for (const n of ws.newItems) {
    if (!n.name.trim()) out.push("有新装备没填名称");
    const bad = book.check(n).errors;
    for (const e of bad) out.push(`${n.name}：${e}`);
    if (!bad.length) priced(n.name, book.total(n));
    for (const e of checkBuild(t, n.build)) out.push(`${n.name}：${e}`);
    if (!ws.shops.some((s) => s.key === n.shop) && !shops.some((s) => s.id === n.shop)) out.push(`${n.name}：没有选择出售商店`);
    fill.set(n.shop, (fill.get(n.shop) ?? 0) + 1);
  }
  for (const s of shops) if (s.sells.length + (fill.get(s.id) ?? 0) > SHOP_SLOTS) out.push(`${s.name}：超过 ${SHOP_SLOTS} 格`);
  for (const s of ws.shops) {
    if ((fill.get(s.key) ?? 0) > SHOP_SLOTS) out.push(`${s.name}：超过 ${SHOP_SLOTS} 格`);
    if (!s.model) out.push(`${s.name}：没有选择模型`);
    if (!(s.scale > 0 && s.scale <= 10)) out.push(`${s.name}：缩放要在 0 到 10 之间`);
    // Empty shops are left out of the map, so they may stay unplaced.
    if (!s.spots.length && fill.get(s.key)) out.push(`${s.name}：还没有在小地图上选位置`);
    if (s.spots.length > MAX_SPOTS) out.push(`${s.name}：最多 ${MAX_SPOTS} 个位置`);
    if (!s.spots.every(inBounds)) out.push(`${s.name}：坐标超出地图范围`);
  }
  const units = readUnits(t);
  for (const id of Object.keys(ws.units)) if (!units.some((u) => u.id === id)) out.push("不支持修改单位 " + id);
  for (const id of Object.keys(ws.upgrades)) if (!units.some((u) => u.upgrade === id)) out.push("不支持修改升级 " + id);
  for (const u of units) for (const e of checkUnit(u, ws.units[u.id], ws.upgrades[u.upgrade])) out.push(`${u.name}：${e}`);
  return out;
}

// Generates every file that differs from the original: path -> bytes.
// icons: Map of lower-case path -> { dis } telling whether a DISBTN version exists.
export function buildFiles(base, ws, icons = new Map()) {
  const items = readItems(base.view), shops = readShops(base.view);
  const errors = checkWorkspace(base, ws, items, shops);
  if (errors.length) throw Error(errors.join("\n"));

  const t = new Tables(base.raw), js = t.script, { slk } = t, ifunc = t.txt.itemfunc, istr = t.txt.itemstrings;
  const inserts = new Map();
  const insertAfter = (i, lines) => inserts.set(i, [...(inserts.get(i) ?? []), ...lines]);

  const taken = new Set([...slk.abilitydata.ids(), ...slk.itemdata.ids(), ...slk.unitdata.ids()]);
  for (const l of js) for (const m of l.matchAll(/'(\w{4})'/g)) taken.add(m[1]);
  const nextId = (prefix) => {
    for (let i = 0; i < 1296; i++) {
      const id = prefix + i.toString(36).toUpperCase().padStart(2, "0");
      if (!taken.has(id)) { taken.add(id); return id; }
    }
    throw Error("ID 用完了 " + prefix);
  };

  const charges = new Map(base.view.charges);
  const clones = new Map();
  function ability(from, sets) {
    const diff = Object.entries(sets).filter(([c, v]) => (slk.abilitydata.get(from, c) ?? "") !== String(v ?? ""));
    if (!diff.length) return from;
    const key = from + JSON.stringify(diff);
    if (!clones.has(key)) {
      const id = nextId("A8");
      slk.abilitydata.clone(from, id);
      for (const [c, v] of diff) slk.abilitydata.set(id, c, v);
      for (const f of t.abilTxt) f.clone(from, id);
      clones.set(key, id);
    }
    return clones.get(key);
  }
  function passive(p) {
    const def = passiveDef(base.view, p.base), before = readPassive(base.view, p.base).params, sets = {}, via = {};
    def.params.forEach((q, i) => {
      if (p.params[i] === before[i]) return;
      for (const c of q.cols) (q.via ? (via[q.via] ??= {}) : sets)[c] = round(p.params[i] * (q.scale ?? 1));
    });
    for (const [c, s] of Object.entries(via)) sets[c] = ability(slk.abilitydata.get(p.base, c), s);
    return ability(p.base, sets);
  }
  function statAbility(c, stats) {
    const sets = {};
    for (const s of STATS) if (s.code === c) sets[s.col] = stats[s.key] ? round(stats[s.key] * (s.scale ?? 1)) : null;
    return ability(STAT_TEMPLATE[c], sets);
  }
  function writeBuild(id, build) {
    const plan = layout(t, build), codes = statCodes(build.stats);
    const loose = [...codes.filter((c) => CONTAINABLE.has(c)).map((c) => statAbility(c, build.stats)), ...plan.aura.map(passive)];
    const abil = [...(build.active ? [build.active] : []), ...build.others, ...build.orbs.map(passive), ...plan.outer.map(passive)];
    if (build.stats.ms) abil.push(statAbility("AIms", build.stats));
    if (plan.pack) abil.push(ability(CONTAINER_TEMPLATE, { DataA1: loose.join(","), DataC1: loose.length, DataD1: loose.length }));
    else abil.push(...loose);
    slk.itemdata.set(id, "abilList", abil.join(",") || "_");
    if (heroStats(js, id).length) dropHeroStats(js);
    if (build.charge) { charges.set(id, build.charge); slk.itemdata.set(id, "pawnable", null); }
    else charges.delete(id);
  }
  // Without usable=1 and the donor's cooldown group the engine shows the item but ignores clicks.
  function writeActive(id, active) {
    const donor = active && activeById.get(active).donor;
    slk.itemdata.set(id, "usable", active ? 1 : null);
    slk.itemdata.set(id, "cooldownID", active ? base.view.slk.itemdata.get(donor, "cooldownID") : "AIms");
    return active ? items.find((i) => i.id === donor).regs[0].EV : "0";
  }
  const disabledIcon = (art) => (icons.get(art.toLowerCase())?.dis ? art.replace(/\\(CommandButtons|PassiveButtons)\\/i, "\\CommandButtonsDisabled\\DIS") : art);
  const jassPath = (p) => `"${p.replaceAll("\\", "\\\\")}"`;
  const fullName = (n, en) => literal(en ? `${n}|n${en}` : n);
  const tip = (n, en, key) => literal(`${n}${key ? `(|cffffcc00${key}|r)` : ""}${en ? "|n" + en : ""}`);
  const setUnit = (kind, id, key, value) => t.unit(kind, id).set(id, key, value);

  for (const [id, p] of Object.entries(ws.items)) {
    const it = items.find((i) => i.id === id), adverts = [...it.units, ...it.adverts];
    const name = p.name ?? it.name, en = p.en ?? it.en, was = base.view.itemText(id, "Name");
    if (name !== it.name || en !== it.en) {
      for (const x of new Set(it.regs.flatMap((r) => [r.AU, r.BU, r.LU]))) if (istr.has(x) && base.view.itemText(x, "Name") === was) istr.set(x, "Name", fullName(name, en));
      for (const u of adverts) {
        if (!it.units.includes(u) && base.view.unitText("strings", u, "Name") !== was) continue;
        setUnit("strings", u, "Name", fullName(name, en));
        setUnit("strings", u, "Tip", tip(name, en, base.view.unitText("strings", u, "Hotkey")));
      }
    }
    if (p.desc !== undefined && p.desc !== it.desc) istr.set(id, "Ubertip", literal(p.desc));
    if (p.shopDesc !== undefined && p.shopDesc !== it.shopDesc) for (const u of adverts) setUnit("strings", u, "Ubertip", literal(p.shopDesc));
    if (p.icon && p.icon !== it.icon) {
      ifunc.set(id, "Art", p.icon);
      for (const r of it.regs) {
        if (base.view.itemText(r.AU, "Art") === it.icon) ifunc.set(r.AU, "Art", p.icon);
        if (ifunc.has(r.LU)) ifunc.set(r.LU, "Art", disabledIcon(p.icon));
        js[r.lines.DV] = `set DV[JV]=${jassPath(p.icon)}`;
      }
      for (const u of adverts) if (base.view.unitText("func", u, "Art") === it.icon) setUnit("func", u, "Art", p.icon);
    }
    if (p.price !== undefined && p.price !== it.price) {
      slk.itemdata.set(id, "goldcost", p.price);
      for (const u of it.units) slk.unitbalance.set(u, "goldcost", p.price);
      const start = js.indexOf("function E5 takes nothing returns nothing"), end = js.indexOf("endfunction", start);
      for (const r of it.regs) for (let i = start; i < end; i++) if (r.var && js[i].startsWith(`set G14[${r.var}]=`)) js[i] = `set G14[${r.var}]=${p.price}`;
    }
    if (p.build && JSON.stringify(p.build) !== JSON.stringify(it.build)) {
      writeBuild(id, p.build);
      if (p.build.active !== it.build.active) {
        const ev = writeActive(id, p.build.active);
        for (const r of it.regs) js[r.lines.EV] = `set EV[JV]=${ev}`;
      }
    }
  }

  for (const u of readUnits(base.view)) {
    const p = Object.fromEntries(Object.entries(ws.units[u.id] ?? {}).filter(([k, v]) => v !== u.stats[k]));
    const has = (...k) => k.some((x) => p[x] !== undefined), s = { ...u.stats, ...p }, { unitbalance: b, unitweapons: w } = slk;
    const slots = weaponSlots(base.view, u.id), [main, second] = slots;
    // One die with (max - min + 1) sides covers any whole-number range.
    const roll = (table, plus, count, sides, lo, hi) => {
      table.set(u.id, plus, hi ? lo - 1 : 0);
      table.set(u.id, count, hi ? 1 : 0);
      table.set(u.id, sides, hi ? hi - lo + 1 : 0);
    };
    if (has("hp")) b.set(u.id, "HP", p.hp);
    if (has("regen")) { b.set(u.id, "regenHP", p.regen); b.set(u.id, "regenType", "always"); }
    if (has("mana")) { b.set(u.id, "manaN", p.mana); const start = num(b, u.id, "mana0"); if (start === u.stats.mana || start > p.mana) b.set(u.id, "mana0", p.mana); }
    if (has("manaRegen")) b.set(u.id, "regenMana", p.manaRegen);
    if (has("armor")) b.set(u.id, "def", p.armor);
    if (has("armorType")) b.set(u.id, "defType", p.armorType);
    if (has("dmgMin", "dmgMax")) roll(w, "dmgplus" + main, "dice" + main, "sides" + main, s.dmgMin, s.dmgMax);
    if (has("dmg2Min", "dmg2Max")) roll(w, "dmgplus" + second, "dice" + second, "sides" + second, s.dmg2Min, s.dmg2Max);
    if (has("attackType")) for (const n of slots) w.set(u.id, "atkType" + n, p.attackType);
    if (has("cool")) for (const n of slots) w.set(u.id, "cool" + n, p.cool);
    if (has("range")) { w.set(u.id, "rangeN" + main, p.range); if (num(w, u.id, "acquire") < p.range) w.set(u.id, "acquire", p.range); }
    if (has("speed")) b.set(u.id, "spd", p.speed);
    if (has("goldMin", "goldMax")) roll(b, "bountyplus", "bountydice", "bountysides", s.goldMin, s.goldMax);
    if (has("level")) b.set(u.id, "level", p.level);
    for (const f of UPGRADE_FIELDS) {
      const v = ws.upgrades[u.upgrade]?.[f.key];
      if (v === undefined || v === u.up[f.key]) continue;
      const n = effectSlot(base.view, u.upgrade, f.effect);
      slk.upgradedata.set(u.upgrade, "base" + n, v);
      slk.upgradedata.set(u.upgrade, "mod" + n, v);
    }
  }

  // Roshan's in-game status text spells out the per-level numbers.
  const roshan = ws.upgrades[ROSHAN_UPGRADE];
  if (roshan) {
    const now = { ...readUpgrade(base.view, ROSHAN_UPGRADE), ...roshan }, strings = t.abilTxt.find((f) => f.get(ROSHAN_TIP, "Buffubertip") !== undefined);
    strings.set(ROSHAN_TIP, "Buffubertip", strings.get(ROSHAN_TIP, "Buffubertip").replace(/\d+(?=点生命值)/, now.hp).replace(/\d+(?=点对地攻击力)/, now.atk));
  }

  const stock = new Map();
  const last = t.regs.findLast((r) => r.var === "UG7");
  const lastLine = js.indexOf("set UG7=JV", last.line), prices = js.indexOf("call E5()", lastLine);
  if (!last || lastLine < 0 || prices < 0) throw Error("脚本里找不到物品登记位置");
  const book = recipeBook(base.view, items, ws), index = new Map();
  let registered = 0;
  const cloneItem = (from) => {
    const ids = {};
    for (const k of ["shown", "real", "locked"]) {
      ids[k] = nextId("I8");
      slk.itemdata.clone(from[k], ids[k]);
      ifunc.clone(from[k], ids[k]);
      istr.clone(from[k], ids[k]);
    }
    return ids;
  };
  // Registers one entry and returns the script expression for its index. Without ids it is a shop button that sells nothing.
  const register = (ids, unit, art, ev, price) => {
    const at = `UG7+${++registered}`, raw = (id) => (id ? `'${id}'` : "0");
    insertAfter(lastLine, [
      "set JV=JV+1", `set AU[JV]=${raw(ids?.shown)}`, `set BU[JV]=${raw(ids?.real)}`, `set CU[JV]=${raw(unit)}`, ...(ids ? [`set LU[JV]='${ids.locked}'`] : []),
      `set DV[JV]=${art ? jassPath(art) : '""'}`, `set EV[JV]=${ev}`,
    ]);
    if (ids) insertAfter(prices, [`set G14[${at}]=${price}`]);
    return at;
  };
  for (const n of ws.newItems) {
    const ids = cloneItem(NEW_ITEM), { real } = ids, unit = nextId("h8"), price = book.total(n), scroll = n.recipe?.scroll;
    for (const id of Object.values(ids)) {
      istr.set(id, "Name", fullName(n.name, n.en));
      ifunc.set(id, "Art", id === ids.locked ? disabledIcon(n.icon) : n.icon);
    }
    istr.set(real, "Ubertip", literal(n.desc + (n.recipe ? book.needs(n) : "")));
    slk.itemdata.set(real, "goldcost", price);
    writeBuild(real, n.build);
    index.set("#" + n.key, register(ids, n.recipe ? null : unit, n.icon, writeActive(real, n.build.active), price));
    if (scroll) {
      const paper = cloneItem(SCROLL);
      for (const id of Object.values(paper)) istr.set(id, "Name", fullName(n.name + "卷轴", n.en && n.en + " Recipe"));
      istr.set(paper.real, "Ubertip", literal(n.desc + book.needs(n)));
      slk.itemdata.set(paper.real, "goldcost", scroll);
      index.set("$" + n.key, register(paper, unit, base.view.itemText(SCROLL.real, "Art"), 0, scroll));
    } else if (n.recipe) register(null, unit, null, 0);

    const button = n.recipe && !scroll ? INFO_UNIT : NEW_ITEM.unit;
    for (const s of ["unitdata", "unitbalance", "unitui", "unitweapons", "unitabilities"]) slk[s].clone(button, unit);
    for (const k of ["func", "strings"]) t.unit(k, button).clone(button, unit);
    slk.unitui.set(unit, "name", "custom_" + unit);
    if (button === NEW_ITEM.unit) slk.unitbalance.set(unit, "goldcost", scroll || price);
    setUnit("func", unit, "Art", n.icon);
    setUnit("strings", unit, "Name", fullName(n.name, n.en));
    setUnit("strings", unit, "Tip", tip(n.name, n.en));
    setUnit("strings", unit, "Hotkey", "");
    setUnit("strings", unit, "Ubertip", literal(n.desc + (n.recipe ? book.needs(n, true) : "")));
    stock.set(n.shop, [...(stock.get(n.shop) ?? []), unit]);
  }
  if (JSON.stringify([...charges]) !== JSON.stringify([...base.view.charges])) insertAfter(...writeCharges(js, charges));

  // The first matching row wins, so longer recipes go first.
  const rows = ws.newItems.filter((n) => n.recipe).flatMap((n) => book.rows(n).map((parts) => ({ parts, result: "#" + n.key }))).sort((a, b) => b.parts.length - a.parts.length);
  for (const r of rows) insertAfter(lastLine, ["set E54=E54+1", ...r.parts.map((p, i) => `set ${RECIPE_SLOTS[i]}[E54]=${index.get(p) ?? p}`), `set ${RECIPE_RESULT}[E54]=${index.get(r.result)}`]);

  const cell = (i) => `${i % 4},${i >> 2}`;
  for (const [key, units] of stock) {
    const shop = shops.find((s) => s.id === key);
    if (!shop) { units.forEach((u, i) => setUnit("func", u, "Buttonpos", cell(i))); continue; }
    const used = new Set(shop.sells.map((s) => s.pos)), free = Array.from({ length: SHOP_SLOTS }, (_, i) => cell(i)).filter((c) => !used.has(c));
    units.forEach((u, i) => setUnit("func", u, "Buttonpos", free[i] ?? cell(shop.sells.length + i)));
    const before = base.view.unitText("func", key, "Sellunits");
    // Both sides' versions of a shop share one stock list.
    for (const s of shops) if (base.view.unitText("func", s.id, "Sellunits") === before) setUnit("func", s.id, "Sellunits", [before, ...units].join(","));
  }

  const anchor = js.findIndex((l) => SHOP_ANCHOR.test(l));
  if (ws.shops.length && anchor < 0) throw Error("脚本里找不到商店创建位置");
  for (const s of ws.shops) {
    const units = stock.get(s.key);
    if (!units) continue;
    const id = nextId("u8");
    for (const k of ["unitdata", "unitbalance", "unitui", "unitweapons", "unitabilities"]) slk[k].clone(SHOP_TEMPLATE, id);
    for (const k of ["func", "strings"]) t.unit(k, SHOP_TEMPLATE).clone(SHOP_TEMPLATE, id);
    slk.unitui.set(id, "name", "custom_" + id);
    slk.unitui.set(id, "file", s.model);
    slk.unitui.set(id, "modelScale", s.scale);
    setUnit("strings", id, "Name", literal(s.name));
    setUnit("func", id, "Sellunits", units.join(","));
    insertAfter(anchor + 1, s.spots.map(([x, y]) => `call SetUnitColor(CreateUnit(p,'${id}',${x.toFixed(1)},${y.toFixed(1)},270.),ConvertPlayerColor(12))`));
  }

  const script = [];
  js.forEach((l, i) => { script.push(l); if (inserts.has(i)) script.push(...inserts.get(i)); });
  const files = new Map(), changed = (p, text, before) => { if (text !== before) files.set(p, encode(text)); };
  for (const [n, s] of Object.entries(slk)) changed(path(n + ".slk"), s.toString(), base.view.slk[n].toString());
  for (const [n, s] of Object.entries(t.txt)) changed(path(n + ".txt"), s.toString(), base.raw[path(n + ".txt")]);
  changed(SCRIPT, script.join("\r\n"), base.raw[SCRIPT]);
  if (files.has(SCRIPT)) {
    const broken = checkJass(script);
    if (broken.length) throw Error(["地图脚本有错误，游戏会打不开这张图，所以没有导出。这是编辑器的问题，不是你的设置有误；请用“工作区”存为文件，连同下面的内容一起反馈。",
      ...broken.map((e) => `第 ${e.line} 行：${e.message}　${e.code}`)].join("\n"));
  }
  for (const [p, s] of Object.entries(writeNames(base.text, ws.names))) changed(p, s, base.text[p]);
  return files;
}

export async function exportMap(base, ws, icons) {
  const files = buildFiles(base, ws, icons);
  let bytes = files.size ? await base.mpq.rebuild(files) : base.mpq.buf;
  if (ws.names.list !== undefined) bytes = writeListName(bytes, ws.names.list);
  const again = openMpq(bytes);
  for (const [p, data] of files) if (decode(await again.read(p)) !== decode(data)) throw Error("回读校验失败 " + p);
  return { bytes, files: [...files.keys()] };
}
