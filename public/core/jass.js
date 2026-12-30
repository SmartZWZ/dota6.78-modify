// Checks a whole map script the way the game does when a map is selected. One error anywhere makes the game drop
// the script, which leaves the map without player slots, so an export with errors must never reach the user.
import { GAME } from "./jass-game.js";

const TOKEN = /[ \t]+|\/\/.*|"(?:[^"\\]|\\["\\bfnrt])*"|'(?:[^'\\]|\\.)+'|0[xX][0-9a-fA-F]+|\$[0-9a-fA-F]+|\d+\.\d*|\.\d+|\d+|[A-Za-z]\w*|[=!<>]=|[-+*/=<>(),[\]]/y;
const KEYWORDS = new Set("function takes returns return nothing endfunction if then else elseif endif loop endloop exitwhen local set call constant native type extends array globals endglobals and or not null true false debug".split(" "));
const COMPARE = new Set(["==", "!=", "<", ">", "<=", ">="]);
const PLAIN = new Set(["integer", "real", "boolean", "string", "code"]);
const MAX_ERRORS = 20, MAX_STRING_LINES = 20;

class JassError extends Error {}
const fail = (message) => { throw new JassError(message); };

class Scope {
  constructor() {
    this.parents = new Map(); // handle type -> the type it extends
    this.vars = new Map();
    this.funcs = new Map();
  }
  isType(t) { return PLAIN.has(t) || t === "handle" || this.parents.has(t); }
  fits(from, to) {
    if (from === to || (from === "integer" && to === "real")) return true;
    if (from === "null") return to !== "integer" && to !== "real" && to !== "boolean";
    for (let t = this.parents.get(from); t; t = this.parents.get(t)) if (t === to) return true;
    return false;
  }
}

class Reader {
  constructor(scope) { this.scope = scope; this.toks = []; this.at = 0; this.locals = null; }
  // Every statement is one line, except that a string may run on over line breaks. Returns the statement's last line.
  load(lines, i) {
    const toks = this.toks = [], first = i;
    let line = lines[i];
    this.at = TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < line.length) {
      const from = TOKEN.lastIndex, m = TOKEN.exec(line);
      if (!m) {
        if (line[from] !== '"' || i + 1 >= lines.length || i - first >= MAX_STRING_LINES) fail("无法识别 " + line.slice(from, from + 20));
        line += "\n" + lines[++i];
        TOKEN.lastIndex = from;
        continue;
      }
      const c = m[0].charCodeAt(0);
      if (c !== 32 && c !== 9 && !m[0].startsWith("//")) toks.push(m[0]);
    }
    return i;
  }
  peek() { return this.toks[this.at]; }
  next() { return this.toks[this.at++]; }
  take(t) { if (this.toks[this.at] !== t) return false; this.at++; return true; }
  need(t) { if (!this.take(t)) fail(`${this.peek() ?? "行尾"} 处缺少 ${t}`); }
  end() { if (this.at < this.toks.length) fail("多余的内容 " + this.peek()); }
  name() {
    const t = this.next();
    if (!t || !/^[A-Za-z]/.test(t) || KEYWORDS.has(t)) fail("这里要是名字：" + (t ?? "行尾"));
    return t;
  }
  type() {
    const t = this.next();
    if (!this.scope.isType(t)) fail("未知类型 " + (t ?? "行尾"));
    return t;
  }
  header() {
    const name = this.name(), params = [];
    this.need("takes");
    if (!this.take("nothing")) do params.push({ type: this.type(), name: this.name() }); while (this.take(","));
    this.need("returns");
    const ret = this.take("nothing") ? "nothing" : this.type();
    this.end();
    return { name, params, ret };
  }
  want(type, what) {
    const got = this.expr();
    if (!this.scope.fits(got, type)) fail(`${what}要是 ${type}，实际是 ${got}`);
  }
  expr() {
    let t = this.compare();
    while (this.peek() === "and" || this.peek() === "or") {
      const op = this.next(), u = this.compare();
      if (t !== "boolean" || u !== "boolean") fail(op + " 两边要是 boolean");
    }
    return t;
  }
  compare() {
    if (this.take("not")) {
      if (this.compare() !== "boolean") fail("not 后面要是 boolean");
      return "boolean";
    }
    let t = this.sum();
    while (COMPARE.has(this.peek())) {
      const op = this.next(), u = this.peek() === "not" ? this.compare() : this.sum(), numeric = isNumber(t) && isNumber(u);
      const equality = op === "==" || op === "!=";
      if (!numeric && !(equality && this.comparable(t, u))) fail(`${t} 和 ${u} 不能用 ${op} 比较`);
      t = "boolean";
    }
    return t;
  }
  comparable(a, b) {
    if (a === "nothing" || b === "nothing") return false;
    // The game lets null be compared with anything, and the original script does so with real and boolean.
    if (a === "null" || b === "null") return true;
    return this.scope.fits(a, b) || this.scope.fits(b, a) || (this.scope.fits(a, "handle") && this.scope.fits(b, "handle"));
  }
  sum() {
    let t = this.product();
    while (this.peek() === "+" || this.peek() === "-") {
      const op = this.next(), u = this.product(), text = (x) => x === "string" || x === "null";
      if (op === "+" && text(t) && text(u)) t = "string";
      else t = arithmetic(op, t, u);
    }
    return t;
  }
  product() {
    let t = this.unary();
    while (this.peek() === "*" || this.peek() === "/") t = arithmetic(this.next(), t, this.unary());
    return t;
  }
  unary() {
    if (this.peek() !== "-" && this.peek() !== "+") return this.primary();
    const op = this.next(), t = this.unary();
    if (!isNumber(t)) fail(op + " 后面要是数字");
    return t;
  }
  primary() {
    const t = this.next() ?? fail("表达式不完整"), c = t[0];
    if (t === "(") { const x = this.expr(); this.need(")"); return x; }
    if (c === '"') return "string";
    if (c === "'") {
      const n = t.slice(1, -1).replace(/\\(.)/g, "$1").length;
      return n === 1 || n === 4 ? "integer" : fail("ID 要是 1 或 4 个字符：" + t);
    }
    if (c === "$" || c === "." || (c >= "0" && c <= "9")) return t.includes(".") ? "real" : "integer";
    if (t === "null") return "null";
    if (t === "true" || t === "false") return "boolean";
    if (t === "function") {
      const f = this.func(this.name());
      return f.params.length ? fail("function 引用的函数不能有参数") : "code";
    }
    if (KEYWORDS.has(t) || !/^[A-Za-z]/.test(t)) fail("这里不能是 " + t);
    return this.peek() === "(" ? this.args(t) : this.value(t);
  }
  func(name) { return this.scope.funcs.get(name) ?? fail("没有这个函数，或在定义之前就使用：" + name); }
  variable(name) { return this.locals?.get(name) ?? this.scope.vars.get(name) ?? fail("未定义的变量 " + name); }
  value(name) {
    const v = this.variable(name);
    if (this.take("[")) {
      if (!v.array) fail(name + " 不是数组");
      this.want("integer", "数组下标");
      this.need("]");
    } else if (v.array) fail(`数组 ${name} 缺少下标`);
    return v.type;
  }
  args(name) {
    const f = this.func(name), n = f.params.length;
    this.need("(");
    for (let i = 0; i < n; i++) {
      if (i) this.need(",");
      this.want(f.params[i].type, `${name} 的第 ${i + 1} 个参数`);
    }
    this.need(")");
    return f.ret;
  }
}
const isNumber = (t) => t === "integer" || t === "real";
const arithmetic = (op, a, b) => {
  if (!isNumber(a) || !isNumber(b)) fail(`${a} 和 ${b} 不能用 ${op} 计算`);
  return a === "real" || b === "real" ? "real" : "integer";
};

// Compact form of common.j and Blizzard.j made by tools/build-jass.js: "type parent", "name type", "name return params".
let game;
function gameScope() {
  if (game) return game;
  game = new Scope();
  const rows = (s) => s.split("\n").map((l) => l.split(" "));
  for (const [t, parent] of rows(GAME.types)) game.parents.set(t, parent);
  for (const [name, type, kind] of rows(GAME.vars)) game.vars.set(name, { type, array: kind === "array", constant: kind === "constant" });
  for (const [name, ret, params] of rows(GAME.funcs)) game.funcs.set(name, { ret, params: params ? params.split(",").map((type) => ({ type })) : [] });
  return game;
}

// Returns [{ line, code, message }], empty when the script compiles.
export function checkJass(lines) {
  const scope = new Scope(), known = gameScope(), errors = [];
  scope.parents = known.parents;
  scope.vars = new Map(known.vars);
  scope.funcs = new Map(known.funcs);
  const r = new Reader(scope);
  let inGlobals = false, seenFunction = false, fn = null, blocks = null, body = false;

  // Each block remembers whether its last statement returned; an if returns when every branch does and there is an else.
  const top = () => blocks[blocks.length - 1];
  const open = (kind) => { top().returned = false; blocks.push({ kind, returned: false, all: true, last: false }); };
  const branch = (last) => {
    const b = top();
    if (b.kind !== "if" || b.last) fail("没有对应的 if");
    b.all &&= b.returned;
    b.returned = false;
    b.last = last;
  };
  const close = (kind) => {
    const b = top();
    if (b.kind !== kind) fail(b.kind === "function" ? "没有对应的 " + kind : `前面的 ${b.kind} 还没结束`);
    blocks.pop();
    top().returned = kind === "if" && b.last && b.all && b.returned;
  };
  const condition = () => { r.want("boolean", "条件"); r.need("then"); };

  function outside(t) {
    if (inGlobals) {
      if (t === "endglobals") { inGlobals = false; return; }
      const constant = t === "constant";
      if (!constant) r.at--;
      const type = r.type(), array = r.take("array"), name = r.name();
      if (scope.vars.has(name) || scope.funcs.has(name)) fail("重复的名字 " + name);
      if (r.take("=")) { if (array) fail("数组不能直接赋值"); r.want(type, "初始值"); }
      scope.vars.set(name, { type, array, constant });
      return;
    }
    if (t === "globals") { if (seenFunction) fail("globals 要在所有函数之前"); inGlobals = true; return; }
    if (t === "constant") t = r.next();
    if (t !== "function") fail("函数外面不能有这一行");
    const f = r.header();
    if (scope.funcs.has(f.name) || scope.vars.has(f.name)) fail("重复的名字 " + f.name);
    seenFunction = true;
    fn = f;
    body = false;
    blocks = [{ kind: "function", returned: false }];
    r.locals = new Map();
    for (const p of f.params) {
      if (r.locals.has(p.name)) fail("重复的参数 " + p.name);
      r.locals.set(p.name, { type: p.type });
    }
    scope.funcs.set(f.name, f);
  }

  function statement(t) {
    if (t === "endfunction") {
      const { kind, returned } = top(), { name, ret } = fn;
      fn = r.locals = null;
      if (kind !== "function") fail(`函数 ${name} 里的 ${kind} 没有结束`);
      if (ret !== "nothing" && !returned) fail(`函数 ${name} 结尾没有返回值`);
      return;
    }
    if (t === "local") {
      if (body) fail("local 要放在函数最前面");
      const type = r.type(), array = r.take("array"), name = r.name();
      if (r.locals.has(name)) fail("重复的局部变量 " + name);
      if (r.take("=")) { if (array) fail("数组不能直接赋值"); r.want(type, "初始值"); }
      r.locals.set(name, { type, array });
      return;
    }
    body = true;
    if (t === "debug") t = r.next();
    switch (t) {
      case "set": {
        const name = r.name(), v = r.variable(name);
        if (v.constant) fail("常量不能修改：" + name);
        r.value(name);
        r.need("=");
        r.want(v.type, name + " 的值");
        break;
      }
      case "call": r.args(r.name()); break;
      case "if": open("if"); condition(); return;
      case "elseif": branch(false); condition(); return;
      case "else": branch(true); return;
      case "endif": close("if"); return;
      case "loop": open("loop"); return;
      case "endloop": close("loop"); return;
      case "exitwhen":
        if (!blocks.some((b) => b.kind === "loop")) fail("exitwhen 不在循环里");
        r.want("boolean", "条件");
        break;
      case "return":
        if (r.at < r.toks.length) { if (fn.ret === "nothing") fail("这个函数不能有返回值"); r.want(fn.ret, "返回值"); }
        else if (fn.ret !== "nothing") fail("缺少返回值");
        top().returned = true;
        return;
      default: fail("不认识的语句 " + t);
    }
    top().returned = false;
  }

  const add = (i, message) => errors.push({ line: i + 1, code: (lines[i] ?? "").slice(0, 200), message });
  for (let i = 0; i < lines.length && errors.length < MAX_ERRORS; i++) {
    const first = i;
    try {
      i = r.load(lines, i);
      if (!r.toks.length) continue;
      const t = r.next();
      fn ? statement(t) : outside(t);
      r.end();
    } catch (e) {
      if (!(e instanceof JassError)) throw e;
      add(first, e.message);
    }
  }
  if (errors.length < MAX_ERRORS) {
    if (fn || inGlobals) add(lines.length - 1, fn ? `函数 ${fn.name} 没有结束` : "globals 没有结束");
    for (const name of ["config", "main"]) if (scope.funcs.get(name)?.params.length !== 0) add(lines.length - 1, "缺少函数 " + name);
  }
  return errors;
}
