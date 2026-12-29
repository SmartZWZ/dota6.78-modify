const dec = new TextDecoder("utf-8", { ignoreBOM: true });
const enc = new TextEncoder();
export const decode = (b) => dec.decode(b);
export const encode = (s) => enc.encode(s);

// SLK as rows of raw cell literals (strings keep their quotes), so untouched cells round-trip exactly.
export class Slk {
  constructor(text) {
    this.rows = [];
    let x = 1, y = 1;
    for (const line of text.split(/\r?\n/)) {
      if (!/^[CF];/.test(line)) continue;
      const k = line.indexOf(";K"), head = k < 0 ? line : line.slice(0, k);
      for (const m of head.matchAll(/;([XY])(\d+)/g)) m[1] === "X" ? (x = +m[2]) : (y = +m[2]);
      if (k >= 0 && line[0] === "C") (this.rows[y] ??= [])[x] = line.slice(k + 2);
    }
    this.cols = new Map();
    this.rows[1].forEach((v, i) => this.cols.set(unquote(v), i));
    this.index = new Map();
    this.rows.forEach((r, i) => { if (i > 1 && r[1] !== undefined) this.index.set(unquote(r[1]), i); });
  }
  has(id) { return this.index.has(id); }
  ids() { return [...this.index.keys()]; }
  get(id, col) {
    const v = this.rows[this.index.get(id)]?.[this.col(col)];
    return v === undefined ? undefined : unquote(v);
  }
  col(name) {
    const c = this.cols.get(name);
    if (!c) throw Error("SLK 没有列 " + name);
    return c;
  }
  // Numbers are written bare, everything else quoted; null removes the cell.
  set(id, col, value) {
    const r = this.rows[this.index.get(id)], c = this.col(col);
    if (!r) throw Error("SLK 没有行 " + id);
    if (value === null || value === undefined) delete r[c];
    else r[c] = typeof value === "number" ? String(value) : `"${value}"`;
  }
  clone(from, to) {
    if (this.has(to)) throw Error("ID 已存在 " + to);
    const src = this.rows[this.index.get(from)];
    if (!src) throw Error("SLK 没有行 " + from);
    const row = src.slice();
    row[1] = `"${to}"`;
    this.index.set(to, this.rows.push(row) - 1);
  }
  toString() {
    const out = ["ID;PWXL;N;E", `B;X${this.rows[1].length - 1};Y${this.rows.length - 1};D0`];
    this.rows.forEach((r, y) => {
      let first = true;
      r.forEach((v, x) => {
        out.push(first ? `C;X${x};Y${y};K${v}` : `C;X${x};K${v}`);
        first = false;
      });
    });
    out.push("E", "");
    return out.join("\r\n");
  }
}
const unquote = (v) => (v[0] === '"' ? v.slice(1, v.endsWith('"') ? -1 : undefined) : v);

// Profile text ([id] sections of key=value). Untouched lines are preserved.
export class Txt {
  constructor(text) {
    this.lines = text.split(/\r?\n/);
    this.sections = new Map();
    let cur = null;
    for (let i = 0; i < this.lines.length; i++) {
      const m = this.lines[i].match(/^\[(.+)\]/);
      if (m) {
        cur = this.sections.get(m[1]) ?? new Map();
        this.sections.set(m[1], cur);
        cur.last = i;
      } else if (cur) {
        const q = this.lines[i].indexOf("=");
        if (q > 0) { cur.set(this.lines[i].slice(0, q), i); cur.last = i; }
      }
    }
    this.extra = new Map();
  }
  has(id) { return this.sections.has(id) || this.extra.has(id); }
  get(id, key) {
    const added = this.extra.get(id)?.get(key);
    if (added !== undefined) return added;
    const i = this.sections.get(id)?.get(key);
    return i === undefined ? undefined : this.lines[i].slice(key.length + 1);
  }
  set(id, key, value) {
    const i = this.sections.get(id)?.get(key);
    if (i !== undefined) this.lines[i] = `${key}=${value}`;
    else {
      if (!this.extra.has(id)) this.extra.set(id, new Map());
      this.extra.get(id).set(key, value);
    }
  }
  clone(from, to) {
    if (this.has(to)) throw Error("ID 已存在 " + to);
    const src = this.sections.get(from);
    if (!src) return false;
    this.extra.set(to, new Map([...src.keys()].map((k) => [k, this.get(from, k)])));
    return true;
  }
  toString() {
    const inserts = new Map(), tail = [];
    for (const [id, keys] of this.extra) {
      const body = [...keys].map(([k, v]) => `${k}=${v}`), sec = this.sections.get(id);
      if (sec) inserts.set(sec.last, body);
      else tail.push(`[${id}]`, ...body);
    }
    const out = [];
    this.lines.forEach((l, i) => { out.push(l); if (inserts.has(i)) out.push(...inserts.get(i)); });
    if (tail.length) {
      while (out.length && out[out.length - 1] === "") out.pop();
      out.push(...tail, "");
    }
    return out.join("\r\n");
  }
}
