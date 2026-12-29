// What an item can be built from. Every id here exists in the original map.

// scale: UI value * scale = table value.
export const STATS = [
  { key: "str", name: "力量", code: "AIab", col: "DataC1" },
  { key: "agi", name: "敏捷", code: "AIab", col: "DataA1" },
  { key: "int", name: "智力", code: "AIab", col: "DataB1" },
  { key: "dmg", name: "攻击力", code: "AIat", col: "DataA1" },
  { key: "armor", name: "护甲", code: "AIde", col: "DataA1" },
  { key: "as", name: "攻击速度", code: "AIas", col: "DataA1", scale: 0.01, unit: "%" },
  { key: "hp", name: "生命值", code: "AIml", col: "DataA1" },
  { key: "mana", name: "魔法值", code: "AImm", col: "DataA1" },
  { key: "hpr", name: "生命回复/秒", code: "Arel", col: "DataA1" },
  { key: "mpr", name: "魔法回复", code: "AIrm", col: "DataA1", scale: 0.01, unit: "%" },
  { key: "ms", name: "移动速度", code: "AIms", col: "DataA1" },
];
export const STAT_TEMPLATE = {
  AIab: "AIx2", AIat: "AIat", AIde: "AId1", AIas: "AIsx", AIml: "AIl1", AImm: "AImb", Arel: "Arel", AIrm: "AIrm", AIms: "AIms",
};
// Codes the original already ships inside item containers (Aspb).
export const CONTAINABLE = new Set(["AIab", "AIat", "AIde", "AIas", "AIml", "AImm", "Arel", "AIrm", "AUav", "AOac", "AHab", "AHad", "AOae"]);
export const CONTAINER_TEMPLATE = "A0TK";
// A1ZH is toggled by the medallion's script, so its contents must stay together.
export const SCRIPTED_CONTAINERS = new Set(["A1ZH"]);

const pct = { scale: 0.01, unit: "%" };
const dur = { name: "持续时间", cols: ["Dur1", "HeroDur1"], unit: "秒" };
// Editable numbers by ability code. via: the column naming a second ability that holds the value.
export const PASSIVE_CODES = {
  AIva: { orb: true, params: [{ name: "吸血", cols: ["DataA1"], ...pct }] },
  Afbk: { orb: true, params: [{ name: "每次削减魔法", cols: ["DataA1", "DataC1"] }] },
  AIcb: { orb: true, params: [{ name: "减少护甲", cols: ["DataB1"] }, dur] },
  AIob: { orb: true, params: [dur] },
  Afra: { orb: true, params: [dur] },
  AIsb: { orb: true, params: [
    { name: "触发几率", cols: ["DataB1", "DataC1", "DataD1"], unit: "%" },
    { name: "闪电伤害", via: "UnitID1", cols: ["DataA1"] },
    { name: "弹射目标数", via: "UnitID1", cols: ["DataB1"] },
  ] },
  Aven: { orb: true, params: [{ name: "每秒伤害", cols: ["DataA1"] }, { name: "减速", cols: ["DataB1"], ...pct }, dur] },
  ANde: { orb: true, params: [{ name: "对非英雄伤害倍数", cols: ["DataC1"] }] },
  AEev: { params: [{ name: "闪避", cols: ["DataA1"], ...pct }] },
  AOcr: { params: [{ name: "几率", cols: ["DataA1"], unit: "%" }, { name: "伤害倍数", cols: ["DataB1"] }] },
  Assk: { params: [{ name: "几率", cols: ["DataA1"], unit: "%" }, { name: "格挡伤害", cols: ["DataC1"] }] },
  AIsr: { params: [{ name: "魔法抗性", cols: ["DataB1"], ...pct }] },
  ANca: { params: [{ name: "分裂伤害", cols: ["DataA1"], ...pct }, { name: "范围", cols: ["Area1"] }] },
  AHab: { params: [{ name: "每秒魔法回复", cols: ["DataA1"] }] },
  AHad: { params: [{ name: "护甲", cols: ["DataA1"] }] },
  AOae: { params: [{ name: "移动速度", cols: ["DataA1"], ...pct }, { name: "攻击速度", cols: ["DataB1"], ...pct }] },
  AUav: { params: [{ name: "吸血", cols: ["DataA1"], ...pct }] },
  AOac: { params: [{ name: "攻击力", cols: ["DataA1"], ...pct }] },
  AUau: { params: [{ name: "每秒生命回复", cols: ["DataB1"] }] },
  Aoar: { params: [{ name: "每秒回复最大生命", cols: ["DataA1"], ...pct }] },
  AHbh: { params: [{ name: "几率", cols: ["DataA1"], unit: "%" }, { name: "额外伤害", cols: ["DataC1"] }] },
  Atdg: { params: [] },
};

export const ORBS = [
  ["A09P", "吸血"], ["Afbt", "法力燃烧（散失）"], ["AIcb", "腐蚀护甲（黯灭）"],
  ["AIft", "冰冻减速（冰眼，近战用）"], ["Afr2", "冰冻减速（冰眼，远程用）"],
  ["A0FJ", "连环闪电（漩涡）"], ["A0JH", "连环闪电（雷神之锤）"],
  ["A1V7", "淬毒（近战用）"], ["A1V8", "淬毒（远程用）"],
  ["A1AB", "压制（近战用）"], ["A1AD", "压制（远程用）"],
];
export const PASSIVES = [
  ["A1BZ", "闪避"], ["A207", "致命一击"], ["A1BY", "克敌机先（不会落空）"], ["A061", "几率小晕（金箍棒）"],
  ["A0EA", "伤害格挡"], ["A0K8", "魔法抗性"], ["ACce", "分裂攻击"], ["A15Y", "百分比生命回复（龙心）"],
  ["AIae", "自身移速攻速（夜叉）"], ["A20Q", "移速攻速光环"], ["AIba", "魔法回复光环"], ["AIad", "护甲光环"],
  ["A0Q4", "攻速光环（强袭）"], ["A0Q2", "敌方减甲光环（强袭）"], ["A0KA", "吸血光环（祭品）"], ["A0Q0", "攻击力光环（祭品）"],
  ["AIau", "生命回复光环"], ["A0SY", "敌方减攻速光环（希瓦）"], ["A04I", "灼烧光环（辉耀）"],
];

// [ability, donor item, label]. usable, cooldownID and the drop lock come from the donor item.
export const ACTIVES = [
  ["A02W", "I0AJ", "刷新球 - 刷新冷却"],
  ["A02O", "I09M", "红杖 1 级"], ["A08Y", "I09P", "红杖 2 级"], ["A08Z", "I09N", "红杖 3 级"], ["A090", "I09O", "红杖 4 级"], ["A092", "I09L", "红杖 5 级"],
  ["AIbk", "I04H", "跳刀 - 闪烁", "受到伤害时不会像原版跳刀那样进入冷却。"],
  ["AChx", "I0AL", "羊刀 - 变羊"], ["A1T7", "I08Z", "风杖 - 吹风"], ["A0FD", "I012", "紫怨 - 沉默"],
  ["A11F", "I0FZ", "黑皇杖 10 秒"], ["A11E", "I0G0", "黑皇杖 9 秒"], ["A0S3", "I0FY", "黑皇杖 8 秒"], ["A11D", "I0FS", "黑皇杖 7 秒"],
  ["A11G", "I09D", "黑皇杖 6 秒"], ["A11H", "I0G1", "黑皇杖 5 秒"], ["A2LI", "I0P8", "黑皇杖 4 秒"],
  ["A017", "I09H", "隐刀 - 疾风步"], ["A19M", "I0HI", "推推棒"], ["A1FP", "I0AB", "撒旦 - 不洁狂热", "只放大自身已有的吸血，建议搭配吸血法球。"],
  ["AIxk", "I08Y", "疯狂面具 - 狂热"], ["A15W", "I08O", "刃甲 - 反弹"], ["A0B8", "I09F", "幻影斧（近战用）"], ["A1WE", "I0MU", "幻影斧（远程用）"],
  ["A2K7", "I0OX", "深渊之刃 - 眩晕"], ["A2K4", "I0OV", "天堂之戟 - 缴械"], ["A0JL", "I0BE", "雷神之锤 - 静电"],
  ["A0T9", "I00Z", "希瓦 - 冰霜冲击"], ["A28D", "I0O3", "纷争面纱"], ["A2EA", "I0OL", "阿托斯 - 致残"], ["A1QD", "I0LT", "虚灵之刃"],
  ["A1AC", "I0JI", "幽灵权杖"], ["A1ZI", "I0N0", "勇气勋章"], ["A0CK", "I093", "梅肯斯姆"], ["A1EW", "I0K6", "笛子"],
  ["A0K7", "I0MI", "秘法鞋 - 回蓝"], ["A1Q8", "I0LL", "灵魂之戒"], ["AIda", "I066", "玄冥盾牌"], ["ACch", "I08T", "支配头盔 - 支配"],
  ["A28Y", "I06D", "点金手"], ["A0HB", "I09T", "死灵书 1 级"], ["A0D3", "I09X", "死灵书 2 级"], ["A0DF", "I09Y", "死灵书 3 级"],
  ["A2R1", "I0PM", "微光披肩"], ["A12W", "I0GJ", "相位鞋"], ["A2TK", "I0BK", "血精石 - 自杀", "点击后自己立即死亡，冷却 300 秒。"],
];

// Forms one item takes in the inventory (melee/ranged, courier, on cooldown, worn down). The first is the one offered as a component.
export const PART_GROUPS = [
  ["I051", "I0KA"], ["I0M9", "I0ME"], ["I0HR", "I0HP"], ["I0N3", "I0N6"], ["I09F", "I0MU"], ["I0AE", "I0AF"], ["I0BA", "I0LC"], ["I0JF", "I0KF"],
  ["I08K", "I08L"], ["I067", "I06A"], ["I04D", "I0MR"], ["I06D", "I0NN"], ["I08T", "I08V"], ["I04H", "I04I"], ["I0A9", "I0KL"], ["I00Z", "I010"],
  ["I09Z", "I0HJ"], ["I0FZ", "I0G0", "I0FY", "I0FS", "I09D", "I0G1", "I0P8"],
];
// Script-driven items that the original itself consumes in recipes, or whose script only reacts to being used.
export const PART_LOCKED_OK = new Set(["I0GC", "I067", "I0HR", "I0N3", "I0PB"]);
// Placeholder, broken, courier-only and drop-on-death items.
export const PART_EXCLUDED = new Set(["I0FG", "I0OI", "I00N", "I00R", "I0LF", "I0A1", "I0LJ"]);

export const MAX_SPOTS = 8;
// Free ground next to both fountains, for API requests that do not place their shops.
export const SHOP_SPOTS = [
  [[-7168, -7360], [6784, 6656]],
  [[-6912, -7360], [6528, 6656]],
];
// Editable units. pair: the other side's counterpart, used by the copy button.
export const UNIT_GROUPS = [
  { key: "tower", name: "防御塔", units: [
    ["e00R", "近卫 1 级塔", "u00M"], ["e011", "近卫 2 级塔", "u00D"], ["e00S", "近卫 3 级塔", "u00N"], ["e019", "近卫 4 级塔", "u00T"],
    ["u00M", "天灾 1 级塔", "e00R"], ["u00D", "天灾 2 级塔", "e011"], ["u00N", "天灾 3 级塔", "e00S"], ["u00T", "天灾 4 级塔", "e019"],
  ] },
  { key: "roshan", name: "肉山", units: [["n00L", "肉山 Roshan"]] },
  { key: "lane", name: "小兵", units: [
    ["esen", "近卫 近战兵", "ugho"], ["edry", "近卫 远程兵", "unec"], ["ebal", "近卫 攻城车", "umtw"],
    ["e00V", "近卫 超级近战兵", "u001"], ["e00W", "近卫 超级远程兵", "u002"], ["e026", "近卫 超级攻城车", "u00R"],
    ["ugho", "天灾 近战兵", "esen"], ["unec", "天灾 远程兵", "edry"], ["umtw", "天灾 攻城车", "ebal"],
    ["u001", "天灾 超级近战兵", "e00V"], ["u002", "天灾 超级远程兵", "e00W"], ["u00R", "天灾 超级攻城车", "e026"],
  ] },
  { key: "neutral", name: "野怪", units: [
    "nkob", "nkot", "nkol", "ngns", "nftb", "nfsh", "ngh1", "npfl", "n0HW", "n0HX",
    "ncen", "ncnk", "nwlg", "n00S", "nsat", "nstl", "nsth", "nogm", "nomg", "nowb", "nowe", "nfpc", "nfpu", "n026", "ndtr", "ndtw",
    "nbdk", "nbwm", "nbds", "nbdo", "ngst", "nggr", "n0LD", "n0LC", "njg1", "njga", "nmrl", "nmrm", "nmrr",
  ].map((id) => [id]) },
];
const int = { int: true };
export const UNIT_FIELDS = [
  { key: "hp", name: "生命值", ...int, min: 1, max: 1000000 },
  { key: "regen", name: "生命回复/秒", min: 0, max: 100000 },
  { key: "mana", name: "魔法值", ...int, min: 0, max: 100000 },
  { key: "manaRegen", name: "魔法回复/秒", min: 0, max: 10000 },
  { key: "armor", name: "护甲", min: -20, max: 10000 },
  { key: "dmgMin", name: "攻击力（最低）", ...int, min: 1, max: 1000000 },
  { key: "dmgMax", name: "攻击力（最高）", ...int, min: 1, max: 1000000 },
  { key: "dmg2Min", name: "第二攻击（最低）", ...int, min: 1, max: 1000000 },
  { key: "dmg2Max", name: "第二攻击（最高）", ...int, min: 1, max: 1000000 },
  { key: "cool", name: "攻击间隔", unit: "秒", min: 0.1, max: 60 },
  { key: "range", name: "攻击距离", ...int, min: 50, max: 5000 },
  { key: "speed", name: "移动速度", ...int, min: 100, max: 522 },
  { key: "goldMin", name: "击杀金钱（最低）", ...int, min: 0, max: 100000 },
  { key: "goldMax", name: "击杀金钱（最高）", ...int, min: 0, max: 100000 },
  // The map sets MaxUnitLevel=25; the engine clamps anything higher.
  { key: "level", name: "等级（决定经验）", ...int, min: 1, max: 25 },
];
export const DAMAGE_PAIRS = [["dmgMin", "dmgMax", "攻击力"], ["dmg2Min", "dmg2Max", "第二攻击"], ["goldMin", "goldMax", "击杀金钱"]];
export const UPGRADE_FIELDS = [{ key: "hp", name: "每级生命值", effect: "rhpx" }, { key: "atk", name: "每级攻击力", effect: "ratx" }];
export const ATTACK_TYPES = { normal: "普通", pierce: "穿刺", siege: "攻城", magic: "魔法", chaos: "混乱", hero: "英雄", spells: "法术" };
export const ARMOR_TYPES = { none: "无甲", small: "轻甲", medium: "中甲", large: "重甲", fort: "城甲", normal: "普通", hero: "英雄", divine: "神圣" };

export const MAX_ABILITIES = 4;
export const SHOP_SLOTS = 12;
export const SIZE_LIMIT = 8 * 1024 * 1024;
