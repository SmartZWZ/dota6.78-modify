import {
  loadBase, readItems, readShops, readModels, readPassive, passiveDef, abilityName, checkBuild, checkWorkspace, layout, describe,
  emptyBuild, emptyWorkspace, exportMap, readUnits, checkUnit, shopText, newShop, DEFAULT_ICON,
} from "./core/model.js";
import { reopenMap } from "./core/reopen.js";
import { recipeBook, partChoices, RECIPE_SLOTS } from "./core/recipes.js";
import { NAME_FIELDS, checkName, measure } from "./core/names.js";
import { readGround, toPicture, fromPicture, inBounds } from "./core/ground.js";
import { CHARGE_FIELDS, CHARGE_ACTIVE, defaultCharge } from "./core/charges.js";
import {
  STATS, ORBS, PASSIVES, ACTIVES, SHOP_SLOTS, MAX_SPOTS, SIZE_LIMIT, MAX_ABILITIES, UNIT_GROUPS, UNIT_FIELDS, UPGRADE_FIELDS, ATTACK_TYPES, ARMOR_TYPES,
} from "./core/catalog.js";

const KEY = "dota-map-editor";
const $ = (s) => document.querySelector(s);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const copy = (v) => structuredClone(v);
const bare = (s) => s.replace(/\|c[0-9a-f]{8}|\|r/gi, "");
const newKey = () => Math.random().toString(36).slice(2, 10);

let base, t, items, shops, units, models, ground, icons, iconMap, atlas, ws, view = { tab: "items", id: null, unit: null }, query = "";

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value" || k === "checked" || k === "disabled") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}
const iconKey = (p) => p.toLowerCase().replace(/\.\w+$/, "");
function icon(path) {
  const hit = iconMap.get(iconKey(path ?? ""));
  // Percentages keep the right atlas cell at any display size.
  const at = (n, count) => `${(n / (count - 1)) * 100}%`;
  return h("span", { class: "icon", style: hit && `background:url(icons/atlas.jpg) ${at(hit.at % atlas.cols, atlas.cols)} ${at(Math.floor(hit.at / atlas.cols), atlas.rows)} / ${atlas.cols * 100}% ${atlas.rows * 100}%` });
}
const option = (value, text, current) => { const o = h("option", { value }, text); o.selected = value === current; return o; };
const status = (s) => { $("#status").textContent = s; };

const iconList = () => new Map(icons.map((i) => [i.path.toLowerCase(), i]));
// What a workspace changes, or "" when it changes nothing.
function summary(w) {
  const n = Object.keys(w.items).length, m = units.filter((u) => w.units[u.id] || w.upgrades[u.upgrade]).length;
  const named = Object.keys(w.names).length > 0, shopCount = w.shops.length;
  return n + m + w.newItems.length + shopCount || named ? `修改 ${named ? "地图名、" : ""}${n} 件装备、${m} 个单位，新增 ${w.newItems.length} 件装备${shopCount ? `、${shopCount} 个商店` : ""}` : "";
}
function commit() {
  try { localStorage.setItem(KEY, JSON.stringify(ws)); } catch { status("浏览器无法保存工作区，请用“存为文件”"); return; }
  const s = summary(ws);
  status(s ? "已" + s : "还没有修改");
}
function replaceWorkspace(next) {
  ws = { ...emptyWorkspace(), ...next };
  view = { ...view, id: null };
  query = "";
  commit();
  render();
}

// One record per item on screen: current values plus how to store them back.
function record(id) {
  const fresh = ws.newItems.find((n) => n.key === id);
  if (fresh) return { fresh, value: fresh, store: commit };
  const it = items.find((i) => i.id === id);
  if (!it) return null;
  const orig = { name: it.name, en: it.en, desc: it.desc, shopDesc: it.shopDesc, icon: it.icon, price: it.price, build: it.build };
  const value = { ...copy(orig), ...copy(ws.items[id] ?? {}) };
  return { it, orig, value, store() {
    const patch = {};
    for (const k of Object.keys(orig)) if (!same(value[k], orig[k])) patch[k] = copy(value[k]);
    if (Object.keys(patch).length) ws.items[id] = patch; else delete ws.items[id];
    commit();
  } };
}

function render() {
  document.querySelectorAll("nav button").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === view.tab));
  $("#main").className = view.tab === "shops" || view.tab === "map" ? "shops" : "";
  if (view.tab === "map") return renderMap();
  if (view.tab === "shops") return renderShops();
  if (view.tab === "units") return renderUnits();
  const list = h("div", { class: "list" }), pane = h("div", { class: "editor" });
  $("#main").replaceChildren(
    h("aside", null, h("div", { class: "tools" },
      h("input", { type: "search", placeholder: "搜索装备", "aria-label": "搜索装备", value: query, oninput: (e) => { query = e.target.value; renderList(list); } }),
      h("button", { onclick: () => addItem() }, "新增装备")), list),
    pane);
  renderList(list);
  renderEditor(pane);
}

function renderList(list) {
  const q = query.trim().toLowerCase();
  const match = (...s) => !q || s.some((x) => x.toLowerCase().includes(q));
  const row = (id, v, cls) => h("button", {
    class: "row " + cls, "aria-current": view.id === id, "data-id": id,
    onclick: () => { view.id = id; list.querySelectorAll(".row").forEach((r) => r.setAttribute("aria-current", r.dataset.id === id)); renderEditor($(".editor")); $(".editor").scrollTop = 0; },
  }, icon(v.icon), h("span", null, bare(v.name) || "未命名"), h("small", null, String(v.price)));
  const book = recipeBook(t, items, ws);
  const groups = [
    ["新增装备", ws.newItems.filter((n) => match(n.name, n.en)).map((n) => row(n.key, { ...n, price: book.total(n) || 0 }, "edited"))],
    ["原版装备", (i) => !i.scroll && !i.aghanim], ["阿哈利姆神杖（各英雄版本）", (i) => i.aghanim], ["合成卷轴", (i) => i.scroll],
  ];
  list.replaceChildren(...groups.flatMap(([name, f]) => {
    const rows = Array.isArray(f) ? f : items.filter((i) => f(i) && match(i.name, i.en, i.id)).map((i) => row(i.id, { ...i, ...ws.items[i.id] }, ws.items[i.id] ? "edited" : ""));
    return rows.length ? [h("h3", null, `${name}（${rows.length}）`), ...rows] : [];
  }));
  if (!list.children.length) list.append(h("p", { class: "empty" }, "没有匹配的装备"));
}
const refreshList = () => { const l = $(".list"); if (l) { const y = l.scrollTop; renderList(l); l.scrollTop = y; } };

const stocked = (key) => ws.newItems.filter((n) => n.shop === key).length;
const hasShop = (key) => ws.shops.some((s) => s.key === key) || shops.some((s) => s.id === key);
function addItem(shop = ws.shops.find((s) => stocked(s.key) < SHOP_SLOTS)?.key ?? "") {
  const key = newKey();
  const n = { key, name: "新装备", en: "", icon: DEFAULT_ICON, price: 1000, build: emptyBuild(), shop, desc: "", auto: true };
  ws.newItems.push(n);
  commit();
  view = { ...view, tab: "items", id: key };
  render();
}
function addShop() {
  ws.shops.push(newShop(ws.shops.length, newKey()));
  commit();
  render();
}

function number(label, value, set, { unit, step = "any", min, changed } = {}) {
  return h("label", { class: changed ? "changed" : undefined }, label,
    h("span", { class: "unit" }, h("input", { type: "number", step, min, value: value ?? "", placeholder: "0", oninput: (e) => set(e.target.value === "" ? undefined : +e.target.value) }), unit));
}

function renderEditor(pane) {
  const rec = view.id && record(view.id);
  if (!rec) { pane.replaceChildren(h("p", { class: "empty" }, "从左边选一件装备修改，或点“新增装备”。")); return; }
  const { it, orig, fresh, value: v } = rec, b = v.build;
  const errors = h("ul", { class: "errors" }), warnings = h("ul", { class: "warnings" }), tooltip = h("div", { class: "tooltip" }), slots = h("p", { class: "note" }), sum = h("output");
  const book = recipeBook(t, items, ws);
  const synced = it && it.shopDesc === it.desc;
  let descBox, shopBox;

  function touch() {
    if (fresh?.auto) { v.desc = describe(t, b); if (descBox) descBox.value = v.desc.replaceAll("|n", "\n"); }
    rec.store();
    const used = layout(t, b), max = it?.slots ?? MAX_ABILITIES;
    slots.textContent = `技能位 ${used.slots}/${max}${used.pack ? "，属性已合并进一个技能位" : ""}`;
    const made = fresh ? book.check(fresh) : { errors: [], warnings: [] }, cost = fresh ? book.total(fresh) || 0 : v.price ?? 0;
    const unsold = fresh && !hasShop(fresh.shop) ? ["还没有选择出售商店"] : [];
    errors.replaceChildren(...[...checkBuild(t, b, { slots: max, original: it?.build }), ...made.errors, ...unsold].map((e) => h("li", null, e)));
    warnings.replaceChildren(...made.warnings.map((e) => h("li", null, e)));
    sum.textContent = cost;
    tooltip.replaceChildren(h("div", null, colored(v.name + (v.en ? "|n" + v.en : ""))), h("div", { class: "gold" }, `${cost} 金币`), h("div", null, colored(v.desc + (fresh?.recipe ? book.needs(fresh, true) : ""))));
    refreshList();
  }
  const again = () => { touch(); renderEditor(pane); };
  const text = (label, k, cls) => h("label", { class: cls }, label, h("input", { value: v[k], oninput: (e) => { v[k] = e.target.value; touch(); } }));
  const area = (label, k, after) => {
    const box = h("textarea", { oninput: (e) => { v[k] = e.target.value.replace(/\r?\n/g, "|n"); after?.(); touch(); } });
    box.value = v[k].replaceAll("|n", "\n");
    return [h("label", null, label, box), box];
  };

  const passiveRow = (p, i, arr, names) => {
    const def = passiveDef(t, p.base), known = names.some(([id]) => id === p.base);
    return h("div", { class: "part" },
      h("label", { class: "name" }, names === ORBS ? "法球被动" : "被动", h("select", { onchange: (e) => { if (e.target.value) arr[i] = readPassive(t, e.target.value); else arr.splice(i, 1); again(); } },
        names === ORBS && option("", "无", p.base), !known && option(p.base, abilityName(t, p.base) + "（原版）", p.base), names.map(([id, n]) => option(id, n, p.base)))),
      def.params.map((q, k) => number(q.name, p.params[k], (x) => { p.params[k] = x ?? 0; touch(); }, { unit: q.unit })),
      names !== ORBS && h("button", { onclick: () => { arr.splice(i, 1); again(); } }, "移除"));
  };

  const orbPart = b.orbs.length > 1
    ? h("div", { class: "part" }, h("span", { class: "name" }, `原版自带 ${b.orbs.length} 个：${b.orbs.map((o) => abilityName(t, o.base)).join("、")}`), h("button", { onclick: () => { b.orbs.length = 1; again(); } }, "改为只保留一个"))
    : b.orbs.length ? passiveRow(b.orbs[0], 0, b.orbs, ORBS)
      : h("div", { class: "part" }, h("label", { class: "name" }, "法球被动", h("select", { onchange: (e) => { b.orbs.push(readPassive(t, e.target.value)); again(); } }, option("", "无", ""), ORBS.map(([id, n]) => option(id, n, "")))));

  const chargePart = b.charge && h("div", { class: "part", id: "charge" }, h("span", { class: "name wide" }, "能量点数（血精石）"),
    CHARGE_FIELDS.map((f, k) => number(f.name, b.charge[k], (x) => { b.charge[k] = x ?? 0; touch(); }, { unit: f.unit, step: 1, min: 0 })),
    h("button", { onclick: () => { delete b.charge; again(); } }, "移除"),
    h("p", { class: "note wide" }, `1625 范围内敌方英雄死亡时加 1 点，自己死亡时失去约 1/3。死亡瞬间治疗 1700 范围内的友军。带点数的装备和原版血精石一样不能出售，主动只能选“${ACTIVES.find((a) => a[0] === CHARGE_ACTIVE)[2]}”或不选。直接购买时也按“合成时点数”给。`));
  const canCharge = !b.charge && !it?.locked && !(it && t.slk.itemdata.get(it.id, "uses"));

  const act = ACTIVES.find((a) => a[0] === b.active);
  const activePart = it?.locked
    ? h("p", { class: "note" }, `这件装备的主动（${b.others.map((o) => abilityName(t, o)).join("、")}）由原版脚本切换或计数，保留不动。`)
    : h("div", { class: "part" }, h("label", { class: "name" }, "主动技能", h("select", { onchange: (e) => { b.active = e.target.value; again(); } }, option("", "无", b.active), ACTIVES.map(([id, , n]) => option(id, n, b.active)))),
      act && h("p", { class: "note wide" }, `按钮可点击，冷却和魔法消耗与原版相同，并和同类原版装备共用冷却。${act[3] ?? ""}`));

  const recipePart = () => {
    const r = fresh.recipe, name = (ref) => { const i = book.info(ref); return i ? `${i.name || "未命名"} - ${i.price || 0}` : "（已删除）"; };
    const choices = [...ws.newItems.filter((n) => n !== fresh).map((n) => n.key), ...partChoices(t, items).map((i) => i.id)];
    const pick = (ref, set) => h("select", { onchange: (e) => { set(e.target.value); again(); } },
      option("", ref ? "移除" : "选择…", ref), ref && !choices.includes(ref) && option(ref, name(ref), ref), choices.map((c) => option(c, name(c), ref)));
    const parts = r?.parts ?? [], full = parts.length + (r?.scroll ? 1 : 0) >= RECIPE_SLOTS.length;
    return h("section", { id: "recipe" }, h("h3", null, "合成"),
      h("div", { class: "grid" },
        parts.map((p, i) => h("label", null, `配件 ${i + 1}`, h("span", { class: "unit" }, icon(book.info(p)?.icon), pick(p, (x) => { if (x) parts[i] = x; else parts.splice(i, 1); if (!parts.length) delete fresh.recipe; })))),
        !full && h("label", null, "添加配件", pick("", (x) => { if (x) (fresh.recipe ??= { parts: [], scroll: 0 }).parts.push(x); })),
        r && number("卷轴价格", r.scroll, (x) => { r.scroll = x ?? 0; touch(); }, { step: 1, min: 0 })),
      h("p", { class: "note" }, r ? `配件加卷轴最多 ${RECIPE_SLOTS.length} 个，配件可以重复。卷轴价格填 0 表示不需要卷轴，集齐配件就合成，商店里的按钮只显示说明。`
        : "不加配件就是直接购买。加了配件后，商店里卖的是合成卷轴。"));
  };

  const regenerate = () => {
    v.desc = describe(t, b);
    if (it) v.shopDesc = shopText(it, v.desc);
    if (fresh) fresh.auto = true;
    again();
  };
  const [descLabel, dBox] = area("说明", "desc", () => { if (fresh) fresh.auto = false; if (synced) v.shopDesc = v.desc; });
  descBox = dBox;
  const shopLabel = it?.shopDesc && !synced ? area("商店里的说明", "shopDesc")[0] : null;

  pane.replaceChildren(h("div", null,
    h("div", { class: "title" },
      h("button", { class: "pick", title: "更换图标", "aria-label": "更换图标", onclick: () => pickIcon((p) => { v.icon = p; again(); }) }, icon(v.icon)),
      h("div", null, h("h2", null, bare(v.name) || "未命名"), h("span", { class: "dim" }, fresh ? "新增装备" : it.id)),
      fresh ? h("button", { class: "danger", onclick: () => { ws.newItems.splice(ws.newItems.indexOf(fresh), 1); view.id = null; commit(); render(); } }, "删除")
        : h("button", { disabled: !ws.items[it.id], onclick: () => { delete ws.items[it.id]; commit(); render(); } }, "恢复原版")),
    h("section", { class: "grid" }, text("名称", "name"), text("英文名", "en"),
      fresh?.recipe ? h("label", null, "总价（配件加卷轴）", sum)
        : number(it && !it.units.length ? "总价值（决定出售价）" : "价格", v.price, (x) => { v.price = x ?? 0; touch(); }, { step: 1, min: 0 }),
      fresh && h("label", null, "出售商店", h("select", { onchange: (e) => { fresh.shop = e.target.value; again(); } },
        !hasShop(fresh.shop) && option(fresh.shop, "请选择…", fresh.shop),
        ws.shops.map((s) => option(s.key, s.name, fresh.shop)),
        shops.filter((s) => s.sells.length < SHOP_SLOTS).map((s) => option(s.id, `${s.name}（剩 ${SHOP_SLOTS - s.sells.length} 格）`, fresh.shop)))),
      fresh && !ws.shops.length && h("p", { class: "note wide" }, "还没有自定义商店。可以选有空位的原版商店，或者到“商店”页新增一个。")),
    fresh && recipePart(),
    h("section", null, h("h3", null, "属性"), h("div", { class: "grid" }, STATS.map((s) =>
      number(s.name, b.stats[s.key], (x) => { if (x) b.stats[s.key] = x; else delete b.stats[s.key]; touch(); }, { unit: s.unit, changed: orig && orig.build.stats[s.key] !== b.stats[s.key] })))),
    h("section", null, h("h3", null, "技能"), activePart, orbPart, b.passives.map((p, i) => passiveRow(p, i, b.passives, PASSIVES)), chargePart,
      h("div", { class: "part" }, h("label", { class: "name" }, "添加其他被动", h("select", { onchange: (e) => { if (e.target.value === "charge") b.charge = defaultCharge(); else b.passives.push(readPassive(t, e.target.value)); again(); } },
        option("", "选择…", ""), canCharge && option("charge", "能量点数（血精石）", ""), PASSIVES.filter(([id]) => !b.passives.some((p) => p.base === id)).map(([id, n]) => option(id, n, ""))))),
      !it?.locked && b.others.length > 0 && h("p", { class: "note" }, `另保留原版技能：${b.others.map((o) => abilityName(t, o)).join("、")}`),
      h("p", { class: "note" }, "英雄同时带多件法球装备时，物品栏格子靠前的那个法球生效。"),
      slots),
    h("section", null, descLabel, h("p", { class: "bar" }, h("button", { onclick: regenerate }, "按属性重新生成说明")), shopLabel)),
  h("div", { class: "preview" }, tooltip, errors, warnings));
  touch();
}

function renderUnits() {
  const list = h("div", { class: "list" }), pane = h("div", { class: "editor" });
  $("#main").replaceChildren(
    h("aside", null, h("div", { class: "tools" },
      h("input", { type: "search", placeholder: "搜索单位", "aria-label": "搜索单位", value: query, oninput: (e) => { query = e.target.value; renderUnitList(list); } })), list),
    pane);
  renderUnitList(list);
  renderUnit(pane);
}
function renderUnitList(list) {
  const q = query.trim().toLowerCase(), y = list.scrollTop;
  list.replaceChildren(...UNIT_GROUPS.flatMap((g) => {
    const rows = units.filter((u) => u.group === g.key && (!q || u.name.toLowerCase().includes(q) || u.id.toLowerCase().includes(q))).map((u) => h("button", {
      class: "row" + (ws.units[u.id] || ws.upgrades[u.upgrade] ? " edited" : ""), "aria-current": view.unit === u.id, "data-id": u.id,
      onclick: () => { view.unit = u.id; renderUnitList(list); renderUnit($(".editor")); $(".editor").scrollTop = 0; },
    }, icon(u.icon), h("span", null, u.name), h("small", null, String(ws.units[u.id]?.hp ?? u.stats.hp))));
    return rows.length ? [h("h3", null, `${g.name}（${rows.length}）`), ...rows] : [];
  }));
  if (!list.children.length) list.append(h("p", { class: "empty" }, "没有匹配的单位"));
  list.scrollTop = y;
}
function renderUnit(pane) {
  const u = units.find((x) => x.id === view.unit);
  if (!u) { pane.replaceChildren(h("p", { class: "empty" }, "从左边选一个防御塔、肉山、小兵或野怪。")); return; }
  const v = { ...u.stats, ...ws.units[u.id] }, up = { ...u.up, ...ws.upgrades[u.upgrade] };
  const errors = h("ul", { class: "errors" }), full = h("p", { class: "note" }), reset = h("button", { onclick: () => { delete ws.units[u.id]; delete ws.upgrades[u.upgrade]; commit(); renderUnits(); } }, "恢复原版");
  const pair = u.pair && units.find((x) => x.id === u.pair);
  const patchOf = (now, orig) => Object.fromEntries(Object.entries(now).filter(([k, x]) => x !== orig[k]));
  const put = (where, id, patch) => { if (Object.keys(patch).length) ws[where][id] = patch; else delete ws[where][id]; };

  function touch() {
    put("units", u.id, patchOf(v, u.stats));
    if (u.upgrade) {
      put("upgrades", u.upgrade, patchOf(up, u.up));
      full.textContent = `满级（${u.maxLevel} 级）时：生命值 ${v.hp + up.hp * u.maxLevel}，攻击力 ${v.dmgMin + up.atk * u.maxLevel}–${v.dmgMax + up.atk * u.maxLevel}`;
    }
    commit();
    reset.disabled = !ws.units[u.id] && !ws.upgrades[u.upgrade];
    errors.replaceChildren(...checkUnit(u, ws.units[u.id], ws.upgrades[u.upgrade]).map((e) => h("li", null, e)));
    renderUnitList($(".list"));
  }
  const field = (f, target, orig) => {
    const label = number(f.name, target[f.key], (x) => { target[f.key] = x ?? 0; label.className = target[f.key] === orig[f.key] ? "" : "changed"; touch(); }, { unit: f.unit, step: f.int ? 1 : "any", min: f.min, changed: target[f.key] !== orig[f.key] });
    label.append(h("small", { class: "dim" }, `原版 ${orig[f.key]}`));
    return label;
  };
  const choose = (name, key, names) => {
    const label = h("label", { class: v[key] !== u.stats[key] ? "changed" : "" }, name, h("select", { onchange: (e) => { v[key] = e.target.value; label.className = v[key] === u.stats[key] ? "" : "changed"; touch(); } }, Object.entries(names).map(([k, n]) => option(k, n, v[key]))), h("small", { class: "dim" }, `原版 ${names[u.stats[key]]}`));
    return label;
  };
  const upgradeNote = u.group === "roshan" ? "肉山每 5 分钟升一级，死亡期间也计时。每级另有原版自带的护甲加成，这里不能改。地图的单位等级上限是 25，所以原版填的 30 在游戏里也是 25。"
    : `小兵每 7 分 30 秒升一级。${/超级/.test(u.name) ? "三路兵营全破时，超级兵立即升满。" : ""}`;

  pane.replaceChildren(h("div", null,
    h("div", { class: "title" }, icon(u.icon), h("div", null, h("h2", null, u.name), h("span", { class: "dim" }, u.id)),
      pair && h("button", { onclick: () => {
        put("units", pair.id, patchOf(v, pair.stats));
        if (pair.upgrade) put("upgrades", pair.upgrade, patchOf(up, pair.up));
        commit(); renderUnitList($(".list")); status(`已同步到${pair.name}`);
      } }, `同步到${pair.name}`), reset),
    h("section", null, h("div", { class: "grid" }, UNIT_FIELDS.filter((f) => f.key in u.stats).map((f) => field(f, v, u.stats)),
      choose("攻击类型", "attackType", ATTACK_TYPES), choose("护甲类型", "armorType", ARMOR_TYPES)),
      "dmg2Min" in u.stats && h("p", { class: "note" }, "第二攻击：肉山和龙类用来打空中单位，岩石傀儡用于远程。")),
    u.upgrade && h("section", null, h("h3", null, "升级"), h("div", { class: "grid" }, UPGRADE_FIELDS.map((f) => field(f, up, u.up))), full, h("p", { class: "note" }, upgradeNote)),
    u.group === "tower" && h("p", { class: "note" }, "原图有一个特殊模式会让所有塔减少 300 生命值和 30 攻击力，生命值别设到 300 以下。")),
  h("div", { class: "preview" }, errors));
  touch();
}

// Warcraft text: |cAARRGGBB starts a color, |r ends it, |n breaks the line.
function colored(s) {
  const out = [];
  let color = null;
  for (const part of s.split(/(\|c[0-9a-f]{8}|\|r|\|n)/i)) {
    if (/^\|c/i.test(part)) color = "#" + part.slice(4);
    else if (/^\|r$/i.test(part)) color = null;
    else if (/^\|n$/i.test(part)) out.push(h("br"));
    else if (part) out.push(color ? h("span", { style: "color:" + color }, part) : part);
  }
  return out;
}

function renderMap() {
  const field = (f) => {
    const box = h("input", { value: ws.names[f.key] ?? base.names[f.key] }), label = h("label", null, f.name, box);
    const count = h("span", { class: "dim" }), shown = h("div", { class: "tooltip" }), errors = h("ul", { class: "errors" });
    const reset = h("button", { onclick: () => { box.value = base.names[f.key]; touch(); } }, "恢复原版");
    function touch() {
      const v = box.value, edited = v !== base.names[f.key];
      if (edited) ws.names[f.key] = v; else delete ws.names[f.key];
      commit();
      reset.disabled = !edited;
      label.className = edited ? "changed" : "";
      count.textContent = measure(f, v).map((m) => `${m.name} ${m.used}/${m.max}`).join("，");
      shown.replaceChildren(...colored(v));
      errors.replaceChildren(...(edited ? checkName(f, v) : []).map((e) => h("li", null, e)));
    }
    box.addEventListener("input", touch);
    touch();
    return h("section", { class: "custom", "data-name": f.key }, label, h("p", { class: "note" }, f.note), shown, h("div", { class: "bar" }, count, reset), errors);
  };
  $("#main").replaceChildren(h("h2", null, "地图名"),
    h("p", { class: "note" }, "三处名字各改各的。一个汉字占 3 字节、2 格宽，颜色代码（|cffRRGGBB…|r）只占字节，不占宽度。"),
    ...NAME_FIELDS.map(field));
}

function pickIcon(done) {
  const dlg = $("#dialog"), grid = h("div", { class: "icons" });
  const draw = (q) => {
    const list = icons.filter((i) => i.path.toLowerCase().split("\\").pop().includes(q.trim().toLowerCase()));
    grid.replaceChildren(...list.map((i) => h("button", { title: i.path.split("\\").pop(), "aria-label": i.path.split("\\").pop(), onclick: () => { dlg.close(); done(i.path); } }, icon(i.path))));
    if (!list.length) grid.append(h("p", { class: "empty" }, "没有匹配的图标"));
  };
  dlg.replaceChildren(h("div", { class: "bar" }, h("h2", null, "选择图标"), h("button", { onclick: () => dlg.close() }, "关闭")),
    h("input", { type: "search", placeholder: "按文件名搜索，如 sword、orb、boots", "aria-label": "搜索图标", oninput: (e) => draw(e.target.value) }), grid);
  draw("");
  dlg.showModal();
}

// Minimap with this shop's positions. Clicking places or moves the selected one; markers can be dragged.
function spotPicker(s) {
  let sel = 0, dragging = false;
  const box = h("div", { class: "minimap" }), rows = h("div", { class: "spots" }), hint = h("p", { class: "note" }), warnings = h("ul", { class: "warnings" });
  const dot = (cls, spot, props, text) => { const [u, v] = toPicture(spot); return h("span", { class: "dot " + cls, style: `left:${u * 100}%;top:${v * 100}%`, ...props }, text); };
  const others = () => [
    ...shops.flatMap((o) => o.spots.map((p) => ({ name: o.name, p, cls: "old" }))),
    ...ws.shops.filter((o) => o !== s).flatMap((o) => o.spots.map((p) => ({ name: o.name, p, cls: "other" }))),
  ];

  function drawMap() {
    const near = others(), valid = s.spots.map((p, i) => ({ p, i })).filter(({ p }) => inBounds(p));
    box.replaceChildren(...near.map((o) => dot(o.cls, o.p, { title: bare(o.name) })), ...valid.map(({ p, i }) => dot(i === sel ? "mine on" : "mine", p, { "data-spot": i }, String(i + 1))));
    warnings.replaceChildren(...s.spots.flatMap((p, i) => {
      if (!inBounds(p)) return [`位置 ${i + 1} 超出地图范围`];
      const hit = [...near, ...s.spots.slice(0, i).map((q, k) => ({ name: `位置 ${k + 1}`, p: q }))].find((o) => Math.hypot(o.p[0] - p[0], o.p[1] - p[1]) < 128);
      return [!ground.reachable(p) && `位置 ${i + 1} 附近英雄走不到（悬崖、树林或地图边缘）`, hit && `位置 ${i + 1} 和“${bare(hit.name)}”重叠`].filter(Boolean);
    }).map((e) => h("li", null, e)));
    hint.textContent = sel < s.spots.length ? `点击小地图移动位置 ${sel + 1}，也可以直接拖动标记。` : `点击小地图，放置位置 ${sel + 1}。`;
  }
  function drawRows() {
    rows.replaceChildren(...s.spots.map((p, i) => h("div", { class: "spot" },
      h("button", { "aria-pressed": String(i === sel), onclick: () => { sel = i; draw(); } }, `位置 ${i + 1}`),
      ["X", "Y"].map((axis, k) => number(axis, p[k], (x) => { p[k] = x ?? 0; commit(); drawMap(); }, { step: 32 })),
      h("button", { onclick: () => { s.spots.splice(i, 1); sel = Math.min(sel, Math.max(0, s.spots.length - 1)); commit(); draw(); } }, "删除"))),
    h("button", { disabled: !s.spots.length || s.spots.length >= MAX_SPOTS || sel === s.spots.length, onclick: () => { sel = s.spots.length; draw(); } }, "再加一个位置"));
  }
  const draw = () => { drawMap(); drawRows(); };
  const place = (e) => {
    const r = box.getBoundingClientRect();
    s.spots[sel] = fromPicture((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    draw();
  };
  box.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    e.preventDefault();
    box.setPointerCapture(e.pointerId);
    dragging = true;
    const spot = e.target.dataset.spot;
    if (spot === undefined) return place(e);
    sel = +spot;
    draw();
  });
  box.addEventListener("pointermove", (e) => { if (dragging) place(e); });
  for (const end of ["pointerup", "pointercancel"]) box.addEventListener(end, () => { if (dragging) { dragging = false; commit(); } });
  draw();
  return h("div", { class: "picker" }, box, h("div", null, hint, rows, warnings,
    h("p", { class: "note legend" }, h("span", { class: "dot old" }), "原版商店", h("span", { class: "dot other" }), "其他自定义商店")));
}

function renderShops() {
  const slot = (s, id) => h(id ? "button" : "div", { class: "slot", onclick: id && (() => { view = { ...view, tab: "items", id }; query = ""; render(); $(".row[aria-current=true]")?.scrollIntoView({ block: "center" }); }) }, icon(s.icon), bare(s.name), h("small", null, String(s.price)));
  const blank = (n) => Array.from({ length: Math.max(0, n) }, () => h("div", { class: "slot" }));
  const book = recipeBook(t, items, ws);
  const added = (key) => ws.newItems.filter((n) => n.shop === key).map((n) => slot({ ...n, price: n.recipe ? (n.recipe.scroll ? `卷轴 ${n.recipe.scroll}` : "无卷轴") : n.price }, n.key));
  const order = (s) => { const [x, y] = s.pos.split(","); return +y * 4 + +x; };

  const custom = ws.shops.map((s) => {
    const count = stocked(s.key);
    return h("section", { class: "custom" },
      h("div", { class: "bar" }, h("h2", null, s.name || "未命名"), h("button", { disabled: count >= SHOP_SLOTS, onclick: () => addItem(s.key) }, "新增装备"), h("button", { class: "danger", disabled: count > 0, title: count ? "先移走里面的装备" : undefined, onclick: () => { ws.shops.splice(ws.shops.indexOf(s), 1); commit(); render(); } }, "删除")),
      h("div", { class: "grid" },
        h("label", null, "名称", h("input", { value: s.name, onchange: (e) => { s.name = e.target.value; commit(); render(); } })),
        h("label", null, "模型", h("select", { onchange: (e) => { s.model = e.target.value; commit(); } }, models.map((m) => option(m.file, `${m.name} - ${m.file.split("\\").pop()}`, s.model)))),
        number("缩放", s.scale, (x) => { s.scale = x ?? 0; commit(); }, { step: 0.05, min: 0.05 })),
      spotPicker(s),
      h("div", { class: "slots" }, added(s.key), blank(SHOP_SLOTS - count)));
  });
  $("#main").replaceChildren(
    h("div", { class: "bar" }, h("h2", null, "自定义商店"), h("button", { onclick: addShop }, "新增商店")),
    ...(custom.length ? custom : [h("p", { class: "dim" }, "还没有自定义商店。新增后在小地图上点击选位置，一个商店可以放在多处。没有装备的商店不会写进地图。")]),
    h("h2", null, "原版商店"),
    h("div", { class: "shopgrid" }, shops.map((s) => h("section", null, h("h3", null, s.name), h("span", { class: "dim" }, `${s.id}，${s.model.split("\\").pop()}，缩放 ${s.scale}`),
      h("div", { class: "slots" }, [...s.sells].sort((a, b) => order(a) - order(b)).map((x) => {
        const id = x.item && items.some((i) => i.id === x.item && !i.scroll) ? x.item : items.find((i) => i.adverts.includes(x.id))?.id;
        const own = items.find((i) => i.units.includes(x.id)), patch = own && ws.items[own.id];
        return slot({ ...x, ...(patch?.price !== undefined && { price: patch.price }), ...(patch?.icon && { icon: patch.icon }), ...(patch?.name && { name: patch.name }) }, id ?? x.item);
      }), added(s.id), blank(SHOP_SLOTS - s.sells.length - added(s.id).length))))));
}

function save(blob, name) {
  const a = h("a", { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
function showErrors(title, lines) {
  const dlg = $("#dialog");
  dlg.replaceChildren(h("div", { class: "bar" }, h("h2", null, title), h("button", { onclick: () => dlg.close() }, "关闭")), h("ul", { class: "errors" }, lines.map((e) => h("li", null, e))));
  dlg.showModal();
}

$("#open").onclick = () => $("#mapfile").click();
$("#mapfile").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  $("#open").disabled = true;
  status("正在读取地图…");
  try {
    const { ws: next, lost, problems } = await reopenMap(base, new Uint8Array(await f.arrayBuffer()), iconList());
    commit();
    const found = summary(next), current = summary(ws), dlg = $("#dialog");
    const part = (text, lines, cls) => lines.length > 0 && [h("p", null, text), h("ul", { class: cls }, lines.map((x) => h("li", null, x)))];
    dlg.replaceChildren(...[
      h("div", { class: "bar" }, h("h2", null, "打开地图"), h("button", { onclick: () => dlg.close() }, "取消")),
      h("p", null, f.name),
      h("p", null, found ? `读到的内容：${found}。` : "这张图和原版一样，没有读到修改。"),
      part("下面这些和编辑器现在会生成的内容不同，可能是旧版编辑器导出的，也可能是用别的工具改的。重新导出时不会保留：", lost, "warnings"),
      part("这些要改好才能重新导出：", problems, "errors"),
      current && h("p", null, `网页里现有的内容（${current}）会被替换。还要用的话，先取消，再到“工作区”里存为文件。`),
      h("div", { class: "bar" }, h("button", { class: "primary", id: "confirm-open", onclick: () => { dlg.close(); replaceWorkspace(next); } }, current ? "打开并替换" : "打开")),
    ].flat().filter(Boolean));
    dlg.showModal();
  } catch (err) {
    console.warn(err);
    commit();
    showErrors("打开失败", [err.message]);
  } finally { $("#open").disabled = false; }
};
$("#export").onclick = async (e) => {
  const problems = checkWorkspace(base, ws, items, shops);
  if (problems.length) return showErrors("先改好这些再导出", problems);
  e.target.disabled = true;
  status("正在生成地图…");
  try {
    const { bytes } = await exportMap(base, ws, iconList());
    if (bytes.length > SIZE_LIMIT) return showErrors("地图太大", [`${(bytes.length / 1048576).toFixed(2)} MB，超过 1.24e 联机的 8 MB 上限，请减少修改。`]);
    save(new Blob([bytes]), "DotA v6.78c AI 1.4e custom.w3x");
    status(`已导出，${(bytes.length / 1048576).toFixed(2)} MB`);
  } catch (err) {
    console.error(err);
    status("导出失败");
    showErrors("导出失败", String(err.message).split("\n"));
  } finally { e.target.disabled = false; }
};
document.querySelectorAll("nav button").forEach((b) => { b.onclick = () => { view.tab = b.dataset.tab; query = ""; render(); }; });
$("#save").onclick = () => save(new Blob([JSON.stringify(ws, null, 1)], { type: "application/json" }), "dota-workspace.json");
$("#load").onclick = () => $("#file").click();
$("#file").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  try {
    const next = JSON.parse(await f.text());
    if (next.version !== 1 || !next.items || !Array.isArray(next.newItems) || !Array.isArray(next.shops)) throw Error("不是本编辑器的工作区文件");
    replaceWorkspace(next);
  } catch (err) { showErrors("载入失败", [err.message]); }
};
$("#reset").onclick = () => {
  if (!confirm("清空地图名、装备、商店和单位的所有修改？")) return;
  replaceWorkspace();
};

try {
  const get = async (u) => { const r = await fetch(u); if (!r.ok) throw Error(`${u}: ${r.status}`); return r; };
  const [map, index] = await Promise.all([get("base/base.w3x").then((r) => r.arrayBuffer()), get("icons/index.json").then((r) => r.json())]);
  ({ icons, ...atlas } = index);
  iconMap = new Map(icons.map((i) => [iconKey(i.path), i]));
  base = await loadBase(new Uint8Array(map));
  t = base.view;
  ground = await readGround(base.mpq);
  items = readItems(t);
  shops = readShops(t);
  units = readUnits(t);
  models = readModels(t);
  ws = { ...emptyWorkspace(), ...JSON.parse(localStorage.getItem(KEY) ?? "null") };
  commit();
  $("#export").disabled = $("#open").disabled = false;
  render();
} catch (err) {
  console.error(err);
  $("#main").replaceChildren(h("p", { class: "empty" }, "读取原图失败：" + err.message));
}
