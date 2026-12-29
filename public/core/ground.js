// Where things are on the ground: the minimap picture's scale and which places heroes can walk to.
// Playable area, from the camera bounds and margins in war3map.w3i.
export const BOUNDS = { left: -7552, right: 7552, bottom: -7936, top: 7424 };
// The minimap picture is square, so the slightly narrower playable width is centered in it.
const SIDE = BOUNDS.top - BOUNDS.bottom, LEFT = (BOUNDS.left + BOUNDS.right - SIDE) / 2;
const STEP = 32, CELLS = 512, ORIGIN = -8192;
const TREES = new Set(["ATtr", "NTtw", "NTtc", "ATtc", "YTlb", "YTpb"]);
const REACH = 200;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// Picture coordinates run from 0 to 1, starting at the top left.
export const toPicture = ([x, y]) => [(x - LEFT) / SIDE, (BOUNDS.top - y) / SIDE];
export const fromPicture = (u, v) => [
  clamp(Math.round((LEFT + u * SIDE) / STEP) * STEP, BOUNDS.left, BOUNDS.right),
  clamp(Math.round((BOUNDS.top - v * SIDE) / STEP) * STEP, BOUNDS.bottom, BOUNDS.top),
];
export const inBounds = ([x, y]) => x >= BOUNDS.left && x <= BOUNDS.right && y >= BOUNDS.bottom && y <= BOUNDS.top;

export async function readGround(mpq) {
  const wpm = await mpq.read("war3map.wpm"), doo = await mpq.read("war3map.doo");
  const open = new Uint8Array(CELLS * CELLS), cell = (v) => Math.floor((v - ORIGIN) / STEP);
  for (let i = 0; i < open.length; i++) open[i] = wpm[16 + i] & 2 ? 0 : 1;

  const view = new DataView(doo.buffer, doo.byteOffset, doo.byteLength), trees = [];
  for (let i = 0, n = view.getUint32(12, true); i < n; i++) {
    const o = 16 + i * 42;
    if (!TREES.has(String.fromCharCode(...doo.subarray(o, o + 4)))) continue;
    const x = view.getFloat32(o + 8, true), y = view.getFloat32(o + 12, true), cx = cell(x), cy = cell(y);
    trees.push([x, y]);
    // A tree blocks 128 by 128 units.
    for (let b = Math.max(0, cy - 2); b < Math.min(CELLS, cy + 2); b++) for (let a = Math.max(0, cx - 2); a < Math.min(CELLS, cx + 2); a++) open[b * CELLS + a] = 0;
  }

  // Spread out from the middle of the river: 2 marks cells a hero can walk to.
  const todo = [nearestOpen(open, cell(-448), cell(-320))];
  open[todo[0]] = 2;
  while (todo.length) {
    const i = todo.pop(), x = i % CELLS;
    for (const j of [x > 0 ? i - 1 : -1, x < CELLS - 1 ? i + 1 : -1, i - CELLS, i + CELLS]) if (open[j] === 1) { open[j] = 2; todo.push(j); }
  }
  const reachable = ([x, y]) => {
    const r = Math.floor(REACH / STEP), cx = cell(x), cy = cell(y);
    for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) {
      const p = cx + a, q = cy + b;
      if (a * a + b * b <= r * r && p >= 0 && p < CELLS && q >= 0 && q < CELLS && open[q * CELLS + p] === 2) return true;
    }
    return false;
  };
  return { trees, reachable };
}
function nearestOpen(open, cx, cy) {
  for (let r = 0; r < CELLS; r++) for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) if (open[(cy + b) * CELLS + cx + a]) return (cy + b) * CELLS + cx + a;
}
