// Bloodstone's charges. The original script asks "is this item a Bloodstone" in every handler; on export those
// checks become a lookup by item type, so any item can carry charges with its own numbers.
export const BLOODSTONE = "I0BK";
// The engine takes one charge per click and only this active's handler gives it back.
export const CHARGE_ACTIVE = "A2TK";
export const CHARGE_FIELDS = [
  { name: "合成时点数", value: 8, max: 999 },
  { name: "每点每秒回蓝", value: 1, max: 1000 },
  { name: "死亡治疗基础值", value: 400, max: 100000 },
  { name: "每点增加治疗", value: 30, max: 10000 },
  { name: "每点减少复活时间", value: 4, max: 100, unit: "秒" },
  { name: "每点减少金钱损失", value: 25, max: 10000 },
];
export const defaultCharge = () => CHARGE_FIELDS.map((f) => f.value);

const DATA = "Ed_Charge", HOLDER = "Ed_ChargeItem";
const HEAD = `function ${DATA} takes integer id,integer k returns integer`;

// Item type -> numbers.
export function readCharges(script) {
  const at = script.indexOf(HEAD), out = new Map();
  if (at < 0) return out.set(BLOODSTONE, defaultCharge());
  let cur;
  for (let i = at + 1; script[i] !== "endfunction"; i++) {
    const id = script[i].match(/^if id=='(\w{4})' then$/)?.[1], n = script[i].match(/^return (\d+)$/)?.[1];
    if (id) out.set(id, (cur = []));
    else if (n && cur && script[i - 1] !== "endif") cur.push(+n);
  }
  for (const v of out.values()) v.shift();
  return out;
}
export function checkCharge(charge) {
  return CHARGE_FIELDS.flatMap((f, i) => (Number.isInteger(charge[i]) && charge[i] >= 0 && charge[i] <= f.max ? [] : [`${f.name}要是 0 到 ${f.max} 的整数`]));
}

// Bloodstone's four stat abilities are given to the hero by the pickup trigger, not by the item.
const heroStatLines = (script) => {
  const at = script.indexOf("call O68(AM7,'A0G3')");
  if (at < 0) return [];
  let end = at;
  while (script[end].startsWith("call O68(AM7,")) end++;
  return Array.from({ length: end - at }, (_, i) => at + i);
};
export const heroStats = (script, id) => (id === BLOODSTONE ? heroStatLines(script).map((i) => script[i].slice(-6, -2)) : []);
export const dropHeroStats = (script) => { for (const i of heroStatLines(script)) script[i] = ""; };

const data = (item, k) => `${DATA}(GetItemTypeId(${item}),${k})`;
const held = (unit, k) => data(`${HOLDER}(${unit})`, k);
// [original line, times it occurs, replacement]
const LINES = [
  ["if ZU7(Y98)==E2 then", 2, `if ${data("Y98", 0)}==1 then`],
  ["call SetItemCharges(Y98,8)", 2, `call SetItemCharges(Y98,${data("Y98", 1)})`],
  ["elseif GetItemTypeId(GetManipulatedItem())==BU[E2]then", 2, `elseif ${data("GetManipulatedItem()", 0)}==1 then`],
  // Bought directly from a shop.
  ["call YHG(p,u,GetSellingUnit(),TJ9(TS9),x,y,0,0)", 1, `call YHG(p,u,GetSellingUnit(),TJ9(TS9),x,y,${DATA}(BU[TJ9(TS9)],1),0)`],
  // Items that keep their charges when dropped or handed over, and items a courier trip must not make sellable.
  ["return TS9==DE4 or TS9==YZ or TS9==C3 or TS9==E6 or TS9==E2 or TS9==F1 or TS9==HZ or TS9==D44 or TS9==BZ", 1,
    `return TS9==DE4 or TS9==YZ or TS9==C3 or TS9==E6 or TS9==E2 or TS9==F1 or TS9==HZ or TS9==D44 or TS9==BZ or(TS9>0 and ${DATA}(BU[TS9],0)==1)`],
  ["return TK9!=J0 and TK9!=E2 and TK9!=NW and TK9!=F1", 1, `return TK9!=J0 and TK9!=E2 and TK9!=NW and TK9!=F1 and(TK9<1 or ${DATA}(BU[TK9],0)==0)`],
  ["call SetUnitState(u,UNIT_STATE_MANA,GetUnitState(u,UNIT_STATE_MANA)+ZN9)", 1, `call SetUnitState(u,UNIT_STATE_MANA,GetUnitState(u,UNIT_STATE_MANA)+ZN9*${held("u", 2)})`],
  ["set Y8=400+30*GetItemCharges(AV7(GetTriggerUnit(),BU[E2]))", 1, `set Y8=${held("GetTriggerUnit()", 3)}+${held("GetTriggerUnit()", 4)}*GetItemCharges(${HOLDER}(GetTriggerUnit()))`],
  ["set RP9=-1*(4*GetItemCharges(AV7(PQ9,BU[E2])))", 1, `set RP9=-1*(${held("PQ9", 5)}*GetItemCharges(${HOLDER}(PQ9)))`],
  ["set R89=IMaxBJ(R2I(R89-25*GetItemCharges(AV7(PQ9,BU[E2]))),0)", 1, `set R89=IMaxBJ(R2I(R89-${held("PQ9", 6)}*GetItemCharges(${HOLDER}(PQ9))),0)`],
];

// Rewrites the handlers in place. Returns the helper functions and the line they go after.
export function writeCharges(script, charges) {
  for (const [from, times, to] of LINES) {
    const hits = script.flatMap((l, i) => (l === from ? [i] : []));
    if (hits.length !== times) throw Error("脚本里找不到血精石的代码：" + from);
    for (const i of hits) script[i] = to;
  }
  script.forEach((l, i) => { if (l.includes("BU[E2]")) script[i] = l.replace(/AV7\(([^,]+?),BU\[E2\]\)/g, `${HOLDER}($1)`); });
  const at = script.indexOf("endfunction", script.indexOf("function AV7 takes unit S4,integer n5 returns item"));
  return [at, [
    HEAD,
    ...[...charges].flatMap(([id, values]) => [
      `if id=='${id}' then`, ...[1, ...values].flatMap((v, k) => [`${k ? "elseif" : "if"} k==${k} then`, `return ${v}`]), "endif", "endif",
    ]),
    "return 0", "endfunction",
    `function ${HOLDER} takes unit u returns item`, "local integer i=0", "loop", "exitwhen i>5",
    `if ${data("UnitItemInSlot(u,i)", 0)}==1 then`, "return UnitItemInSlot(u,i)", "endif", "set i=i+1", "endloop", "return null", "endfunction",
  ]];
}
