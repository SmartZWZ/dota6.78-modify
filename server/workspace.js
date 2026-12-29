import { emptyWorkspace, emptyBuild, readPassive, passiveDef, describe, shopText, newShop, fountainSpots, DEFAULT_ICON } from "../public/core/model.js";
import { STATS, ORBS, PASSIVES, UPGRADE_FIELDS, SHOP_SLOTS } from "../public/core/catalog.js";
import { CHARGE_FIELDS } from "../public/core/charges.js";
import { NAME_FIELDS } from "../public/core/names.js";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const sameList = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Turns an API request into the same workspace the web page saves: checks shapes, fills in defaults.
// Value rules (ranges, slot limits, recipes) stay in checkWorkspace.
export function completeWorkspace({ t, items, icons, models }, input) {
  const errors = [], ws = emptyWorkspace(), bad = (who, what) => { errors.push(`${who}：${what}`); };
  const object = (who, v, keys) => {
    if (!isObject(v)) { bad(who, "要是对象"); return false; }
    if (keys) for (const k of Object.keys(v)) if (!keys.includes(k)) bad(who, "不认识的字段 " + k);
    return true;
  };
  const strings = (who, v, keys) => { for (const k of keys) if (v[k] !== undefined && typeof v[k] !== "string") bad(who, k + " 要是文字"); };
  const array = (who, v) => Array.isArray(v) || (bad(who, "要是数组"), false);
  const icon = (who, v) => { if (v !== undefined && !(typeof v === "string" && icons.has(v.toLowerCase()))) bad(who, "没有这个图标 " + v); };

  function passives(who, raw, allowed, before) {
    if (!array(who, raw)) return [];
    return raw.flatMap((p) => {
      const { base, params } = typeof p === "string" ? { base: p } : isObject(p) ? p : {};
      if (!allowed.some(([id]) => id === base) && !before.some((o) => o.base === base)) { bad(who, "不支持的技能 " + base); return []; }
      if (params === undefined) return [readPassive(t, base)];
      if (!Array.isArray(params) || params.length !== passiveDef(t, base).params.length) { bad(who, `${base} 的 params 要有 ${passiveDef(t, base).params.length} 个数字`); return []; }
      return [{ base, params }];
    });
  }
  function build(who, raw, orig = emptyBuild()) {
    if (!object(who, raw, ["stats", "orbs", "passives", "active", "others", "charge"])) return orig;
    const out = { ...emptyBuild(), others: orig.others };
    if (raw.stats !== undefined && object(who + " stats", raw.stats, STATS.map((s) => s.key))) out.stats = raw.stats;
    if (raw.orbs !== undefined) out.orbs = passives(who + " orbs", raw.orbs, ORBS, orig.orbs);
    if (raw.passives !== undefined) out.passives = passives(who + " passives", raw.passives, PASSIVES, orig.passives);
    strings(who, raw, ["active"]);
    out.active = raw.active ?? "";
    if (raw.others !== undefined && !sameList(raw.others, orig.others)) bad(who, "others 不能修改");
    if (raw.charge !== undefined) {
      if (!Array.isArray(raw.charge) || raw.charge.length !== CHARGE_FIELDS.length) bad(who, `charge 要有 ${CHARGE_FIELDS.length} 个整数`);
      else out.charge = raw.charge;
    }
    return out;
  }

  if (!object("请求", input, Object.keys(ws))) return { ws, errors };
  if (input.version !== undefined && input.version !== ws.version) bad("version", "只支持 " + ws.version);
  const { names = {}, items: edits = {}, units = {}, upgrades = {}, shops = [], newItems = [] } = input;

  if (object("names", names, NAME_FIELDS.map((f) => f.key))) { strings("names", names, Object.keys(names)); ws.names = names; }
  if (object("units", units)) for (const [id, p] of Object.entries(units)) if (object("units." + id, p)) ws.units[id] = p;
  if (object("upgrades", upgrades)) for (const [id, p] of Object.entries(upgrades)) if (object("upgrades." + id, p, UPGRADE_FIELDS.map((f) => f.key))) ws.upgrades[id] = p;

  if (object("items", edits)) for (const [id, p] of Object.entries(edits)) {
    const who = "items." + id, it = items.find((i) => i.id === id);
    if (!it) { bad(who, "原图没有这件装备"); continue; }
    if (!object(who, p, ["name", "en", "desc", "shopDesc", "icon", "price", "build"])) continue;
    strings(who, p, ["name", "en", "desc", "shopDesc"]);
    icon(who, p.icon);
    const out = (ws.items[id] = { ...p });
    if (p.build !== undefined) out.build = build(who, p.build, it.build);
    if (p.desc === "auto" && !errors.length) {
      out.desc = describe(t, out.build ?? it.build);
      out.shopDesc = shopText(it, out.desc);
    }
  }

  const unique = (who, key, used) => { if (typeof key !== "string" || !key || used.has(key)) bad(who, "key 要是不重复的文字"); used.add(key); };
  const keys = new Set(items.map((i) => i.id));
  if (array("shops", shops)) shops.forEach((s, i) => {
    const who = `shops[${i}]`;
    if (!object(who, s, ["key", "name", "model", "scale", "spots"])) return;
    const fallback = newShop(i, "shop" + (i + 1)), out = { ...fallback, spots: fountainSpots(i), ...s };
    unique(who, out.key, keys);
    strings(who, out, ["name", "model"]);
    if (out.model !== fallback.model && !models.some((m) => m.file === out.model)) bad(who, "没有这个模型 " + out.model);
    if (typeof out.scale !== "number") bad(who, "scale 要是数字");
    if (!Array.isArray(out.spots) || !out.spots.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) { bad(who, "spots 要是坐标数组，如 [[x,y],[x,y]]"); out.spots = []; }
    ws.shops.push(out);
  });

  if (array("newItems", newItems)) {
    newItems.forEach((n, i) => {
      const who = `newItems[${i}]`;
      if (!object(who, n, ["key", "name", "en", "icon", "price", "build", "shop", "desc", "auto", "recipe"])) return;
      strings(who, n, ["name", "en", "desc", "shop"]);
      icon(who, n.icon);
      const out = { key: "item" + (i + 1), name: "", en: "", icon: DEFAULT_ICON, price: n.recipe ? 0 : undefined, ...n, build: build(who, n.build ?? {}) };
      unique(who, out.key, keys);
      if (n.recipe !== undefined) {
        if (object(who + " recipe", n.recipe, ["parts", "scroll"]) && array(who + " recipe.parts", n.recipe.parts)) out.recipe = { scroll: 0, ...n.recipe };
        else delete out.recipe;
      }
      if ((n.desc === undefined || n.desc === "auto") && !errors.length) out.desc = describe(t, out.build);
      ws.newItems.push(out);
    });
    // Items without a shop share custom shops, opening another when one is full.
    const count = (key) => ws.newItems.filter((n) => n.shop === key).length;
    for (const n of ws.newItems) {
      if (n.shop !== undefined) continue;
      let shop = ws.shops.find((s) => count(s.key) < SHOP_SLOTS);
      if (!shop) {
        let k = ws.shops.length + 1;
        while (keys.has("shop" + k)) k++;
        keys.add("shop" + k);
        ws.shops.push((shop = { ...newShop(ws.shops.length, "shop" + k), spots: fountainSpots(ws.shops.length) }));
      }
      n.shop = shop.key;
    }
  }
  return { ws, errors };
}
