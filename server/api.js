import { createHash } from "node:crypto";
import { loadBase, readItems, readShops, readUnits, readModels, readPassive, passiveDef, checkWorkspace, exportMap } from "../public/core/model.js";
import { recipeBook, partChoices, RECIPE_SLOTS } from "../public/core/recipes.js";
import { NAME_FIELDS } from "../public/core/names.js";
import { CHARGE_FIELDS } from "../public/core/charges.js";
import { STATS, ORBS, PASSIVES, ACTIVES, UNIT_FIELDS, UPGRADE_FIELDS, ATTACK_TYPES, ARMOR_TYPES, MAX_ABILITIES, SHOP_SLOTS, MAX_SPOTS, SIZE_LIMIT } from "../public/core/catalog.js";
import { BOUNDS } from "../public/core/ground.js";
import { asset } from "./assets.js";
import { completeWorkspace } from "./workspace.js";

// EdgeOne sends about 140 KB/s per response and silently cuts it off 30 s after the request, still with status 200.
const PART_SIZE = 1024 * 1024;
const CORS = {
  "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Expose-Headers": "X-Map-Sha256, X-Map-Parts",
};
const json = (body, status = 200) => Response.json(body, { status, headers: CORS });
const fail = (status, ...errors) => json({ ok: false, errors }, status);

let loading;
const load = () => (loading ??= (async () => {
  const base = await loadBase(new Uint8Array(asset("public/base/base.w3x"))), t = base.view;
  const icons = new Map(JSON.parse(asset("public/icons/index.json").toString("utf8")).icons.map((i) => [i.path.toLowerCase(), i]));
  return { base, t, icons, items: readItems(t), shops: readShops(t), units: readUnits(t), models: readModels(t) };
})());

function catalog({ base, t, icons, items, shops, units, models }) {
  const ability = ([id, name]) => ({ id, name, params: passiveDef(t, id).params.map((p, i) => ({ name: p.name, unit: p.unit, default: readPassive(t, id).params[i] })) });
  const parts = new Set(partChoices(t, items).map((i) => i.id));
  return {
    limits: { abilitySlots: MAX_ABILITIES, shopSlots: SHOP_SLOTS, shopSpots: MAX_SPOTS, bounds: BOUNDS, recipeParts: RECIPE_SLOTS.length, mapBytes: SIZE_LIMIT },
    names: NAME_FIELDS.map((f) => ({ key: f.key, name: f.name, maxBytes: f.bytes, maxWidth: f.width, value: base.names[f.key] })),
    stats: STATS.map(({ key, name, unit }) => ({ key, name, unit })),
    orbs: ORBS.map(ability), passives: PASSIVES.map(ability), actives: ACTIVES.map(([id, , name, note]) => ({ id, name, note })),
    charge: CHARGE_FIELDS.map((f) => ({ name: f.name, unit: f.unit, default: f.value, max: f.max })),
    items: items.map((i) => ({ id: i.id, name: i.name, en: i.en, price: i.price, icon: i.icon, desc: i.desc, build: i.build, slots: i.slots, activeLocked: i.locked, usableAsPart: parts.has(i.id) })),
    shops, units: units.map(({ id, group, name, stats, upgrade, up, maxLevel }) => ({ id, group, name, stats, upgrade, up, maxLevel })),
    unitFields: UNIT_FIELDS, upgradeFields: UPGRADE_FIELDS.map(({ key, name }) => ({ key, name })), attackTypes: ATTACK_TYPES, armorTypes: ARMOR_TYPES,
    models, icons: [...icons.values()].map((i) => i.path),
  };
}

// Parts of one map are fetched by repeating the same request, so keep the last result.
// The promise is kept, not the bytes, so that simultaneous requests share one build.
let last = {};
function build(data, ws) {
  const key = createHash("sha256").update(JSON.stringify(ws)).digest("hex");
  if (last.key !== key) {
    const entry = { key, map: exportMap(data.base, ws, data.icons).then(({ bytes }) => ({ bytes, sha256: createHash("sha256").update(bytes).digest("hex") })) };
    entry.map.catch(() => { if (last === entry) last = {}; });
    last = entry;
  }
  return last.map;
}

export async function handle(request, env = {}) {
  const url = new URL(request.url), route = `${request.method} ${url.pathname.replace(/\/+$/, "")}`;
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (!["GET /api/catalog", "POST /api/check", "POST /api/export"].includes(route)) return fail(404, "没有这个接口，可用：GET /api/catalog、POST /api/check、POST /api/export");
  if (env.API_KEY && request.headers.get("Authorization") !== "Bearer " + env.API_KEY) return fail(401, "缺少或错误的 API 密钥");
  const data = await load();
  if (route === "GET /api/catalog") return json(catalog(data));

  let input;
  try { input = JSON.parse(await request.text()); } catch { return fail(400, "请求内容不是有效的 JSON"); }
  const { ws, errors } = completeWorkspace(data, input);
  if (!errors.length) errors.push(...checkWorkspace(data.base, ws, data.items, data.shops));
  if (errors.length) return fail(400, ...errors);
  const book = recipeBook(data.t, data.items, ws), warnings = ws.newItems.flatMap((n) => book.check(n).warnings.map((w) => `${n.name}：${w}`));
  if (route === "POST /api/check") return json({ ok: true, warnings, workspace: ws });

  let map;
  try { map = await build(data, ws); } catch (e) { return fail(500, ...e.message.split("\n")); }
  const { bytes, sha256 } = map, parts = Math.ceil(bytes.length / PART_SIZE);
  if (bytes.length > SIZE_LIMIT) return fail(400, `地图 ${bytes.length} 字节，超过 ${SIZE_LIMIT} 字节上限`);
  if (!url.searchParams.has("part")) return json({ ok: true, warnings, size: bytes.length, sha256, parts, partSize: PART_SIZE });
  const part = Number(url.searchParams.get("part"));
  if (!Number.isInteger(part) || part < 1 || part > parts) return fail(400, `part 要是 1 到 ${parts}`);
  return new Response(bytes.slice((part - 1) * PART_SIZE, part * PART_SIZE), { headers: { ...CORS, "Content-Type": "application/octet-stream", "X-Map-Sha256": sha256, "X-Map-Parts": String(parts) } });
}
