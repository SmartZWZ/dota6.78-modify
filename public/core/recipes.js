import { PART_GROUPS, PART_LOCKED_OK, PART_EXCLUDED } from "./catalog.js";

// The script stores a recipe as five component slots plus a result, all indices into the item registration arrays.
export const RECIPE_SLOTS = ["EC4", "E34", "E64", "EL4", "E14"];
export const RECIPE_RESULT = "E04";
// Every combination of component variants becomes its own row.
const MAX_ROWS = 48;

const groupOf = new Map(PART_GROUPS.flatMap((g) => g.map((id) => [id, g])));
const bare = (s) => s.replace(/\|c[0-9a-f]{8}|\|r/gi, "");
const label = (id, name) => (groupOf.has(id) ? bare(name).replace(/\s*[（(][^（(]*[）)]\s*$/, "") : bare(name));
// Duplicate registrations carry FV; the engine resolves an item to its first registration.
const itemVar = (it) => it.regs.find((r) => r.var && !r.FV)?.var;

// Script variable -> the id that item has as a component.
export const partByVar = (items) => new Map(items.filter(itemVar).map((i) => [itemVar(i), groupOf.get(i.id)?.[0] ?? i.id]));

const cache = new WeakMap();
export function readRecipes(t) {
  if (!cache.has(t)) {
    const out = [];
    let cur;
    for (const line of t.script) {
      if (line === "set E54=E54+1") out.push((cur = { parts: [] }));
      const m = cur && line.match(/^set (\w+)\[E54\]=(.+)$/);
      if (m?.[1] === RECIPE_RESULT) cur.result = m[2];
      else if (m && RECIPE_SLOTS.includes(m[1])) cur.parts.push(m[2]);
    }
    cache.set(t, out);
  }
  return cache.get(t);
}

// Original items usable as components: one entry per item, whatever form it can take in the inventory.
export function partChoices(t, items) {
  const d = t.slk.itemdata;
  return items.filter((i) => !i.scroll && !i.aghanim && i.price > 0 && itemVar(i) && !d.get(i.id, "perishable") && !d.get(i.id, "uses")
    && (!i.locked || PART_LOCKED_OK.has(i.id)) && !PART_EXCLUDED.has(i.id) && (groupOf.get(i.id)?.[0] ?? i.id) === i.id);
}

const subset = (a, b) => {
  const left = [...b];
  return a.every((x) => { const i = left.indexOf(x); if (i >= 0) left.splice(i, 1); return i >= 0; });
};

// Resolves component references: an original item id, or the key of a new item.
export function recipeBook(t, items, ws) {
  const byId = new Map(items.map((i) => [i.id, i])), allowed = new Set(partChoices(t, items).map((i) => i.id));
  const byVar = new Map(items.map((i) => [itemVar(i), i]));
  const fresh = (ref) => ws.newItems.find((n) => n.key === ref);

  // The value of a combined item is its components plus the scroll; NaN when recipes form a loop.
  function total(n, above = []) {
    if (!n.recipe) return n.price;
    if (above.includes(n.key)) return NaN;
    return n.recipe.parts.reduce((s, p) => s + (info(p, [...above, n.key])?.price ?? 0), n.recipe.scroll);
  }
  function info(ref, above) {
    const n = fresh(ref);
    if (n) return { name: bare(n.name), price: total(n, above), icon: n.icon };
    if (!allowed.has(ref)) return null;
    const it = byId.get(ref), p = ws.items[ref] ?? {};
    return { name: label(ref, p.name ?? it.name), price: p.price ?? it.price, icon: p.icon ?? it.icon };
  }
  // Component rows as script variables; new items appear as "#key" and scrolls as "$key".
  function rows(n) {
    let out = [[]];
    for (const ref of n.recipe.parts) {
      const forms = fresh(ref) ? ["#" + ref] : (groupOf.get(ref) ?? [ref]).map((id) => itemVar(byId.get(id)));
      out = out.flatMap((r) => forms.map((f) => [...r, f]));
      if (out.length > 1e4) break;
    }
    const seen = new Set();
    return out.filter((r) => { const k = [...r].sort().join(); return !seen.has(k) && seen.add(k); }).map((r) => (n.recipe.scroll ? [...r, "$" + n.key] : r));
  }

  function check(n) {
    const errors = [], warnings = [];
    if (!n.recipe) return { errors, warnings };
    const { parts, scroll } = n.recipe;
    if (!Number.isInteger(scroll) || scroll < 0 || scroll > 999999) errors.push("卷轴价格要是 0 到 999999 的整数");
    if (!parts.length) errors.push("合成至少要一个配件");
    if (parts.length + (scroll ? 1 : 0) > RECIPE_SLOTS.length) errors.push(`配件加卷轴最多 ${RECIPE_SLOTS.length} 个`);
    if (parts.length === 1 && !scroll) errors.push("只有一个配件时必须有卷轴");
    if (parts.some((p) => !info(p))) errors.push("有配件已经不存在，请重新选择");
    else if (Number.isNaN(total(n))) errors.push("配方互相循环");
    if (errors.length) return { errors, warnings };

    const mine = rows(n);
    if (mine.length > MAX_ROWS) errors.push("多形态的配件太多，请换掉一个");
    const nameOf = (v) => { const it = byVar.get(v); return it ? label(groupOf.get(it.id)?.[0] ?? it.id, it.name) : v; };
    const first = new Set(), steals = new Set();
    for (const r of readRecipes(t)) {
      if (mine.some((m) => subset(r.parts, m))) first.add(nameOf(r.result));
      else if (mine.some((m) => subset(m, r.parts))) steals.add(nameOf(r.result));
    }
    for (const o of first) errors.push(`这些配件会先合成“${o}”，请换掉配件，或直接用“${o}”当配件`);
    for (const o of ws.newItems) {
      if (o === n || !o.recipe) continue;
      const theirs = o.recipe.parts.every((p) => info(p)) ? rows(o) : [];
      if (theirs.some((r) => mine.some((m) => m.length === r.length && subset(r, m)))) errors.push(`和“${bare(o.name)}”的配方相同，至少一个要加卷轴`);
      else if (theirs.some((r) => mine.some((m) => subset(r, m)))) warnings.push(`配件凑到一半时可能先合成“${bare(o.name)}”`);
    }
    if (steals.size) warnings.push(`没有卷轴，会抢先合成，导致原版装备难以合出：${[...steals].join("、")}`);
    return { errors, warnings };
  }

  // Appended to descriptions the way the original does it: prices only in the shop.
  function needs(n, prices) {
    const count = new Map();
    for (const p of n.recipe.parts) count.set(p, (count.get(p) ?? 0) + 1);
    const lines = [...count].map(([p, c]) => { const i = info(p); return `${i?.name ?? "（已删除）"}${c > 1 ? " x" + c : ""}${prices ? " - " + (i?.price ?? 0) * c : ""}`; });
    if (n.recipe.scroll) lines.push("卷轴" + (prices ? " - " + n.recipe.scroll : ""));
    return `|n|n|cffffcc00需要：|r|n${lines.join("|n")}${prices ? `|n|n|c00838B8B总价：${total(n)}|r` : ""}`;
  }
  return { total, info, rows, check, needs };
}
