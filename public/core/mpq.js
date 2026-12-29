// Minimal MPQ v0 reader/writer: zlib and stored sectors only, which is all this map's data files use.
const CT = new Uint32Array(1280);
{
  let seed = 0x00100001;
  for (let i = 0; i < 256; i++)
    for (let j = i, k = 0; k < 5; k++, j += 256) {
      seed = (seed * 125 + 3) % 0x2aaaab;
      const hi = (seed & 0xffff) << 16;
      seed = (seed * 125 + 3) % 0x2aaaab;
      CT[j] = (hi | (seed & 0xffff)) >>> 0;
    }
}

const EXISTS = 0x80000000, SINGLE = 0x1000000, FIX_KEY = 0x20000, ENCRYPTED = 0x10000, COMPRESSED = 0x200;

function hash(name, type) {
  let a = 0x7fed7fed, b = 0xeeeeeeee;
  const s = name.toUpperCase().replaceAll("/", "\\");
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = (CT[type * 256 + c] ^ (a + b)) >>> 0;
    b = (c + a + b + (b << 5) + 3) >>> 0;
  }
  return a;
}

function crypt(words, key, encrypting) {
  let s = 0xeeeeeeee;
  const out = new Uint32Array(words.length);
  for (let i = 0; i < words.length; i++) {
    s = (s + CT[0x400 + (key & 255)]) >>> 0;
    const x = words[i], y = (x ^ (key + s)) >>> 0;
    out[i] = y;
    key = (((~key << 21) + 0x11111111) | (key >>> 11)) >>> 0;
    s = ((encrypting ? x : y) + s + (s << 5) + 3) >>> 0;
  }
  return out;
}

function words(bytes, offset, count) {
  const v = new DataView(bytes.buffer, bytes.byteOffset + offset, count * 4);
  return Uint32Array.from({ length: count }, (_, i) => v.getUint32(i * 4, true));
}
function putWords(bytes, offset, arr) {
  const v = new DataView(bytes.buffer, bytes.byteOffset + offset, arr.length * 4);
  arr.forEach((w, i) => v.setUint32(i * 4, w, true));
}
function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

export function openMpq(buf) {
  let base = 0;
  while (words(buf, base, 1)[0] !== 0x1a51504d) base += 512;
  const headerSize = words(buf, base + 4, 1)[0];
  const shift = words(buf, base + 12, 1)[0] >>> 16;
  const [hp, bp, hc, bc] = words(buf, base + 16, 4);
  const ht = crypt(words(buf, base + hp, hc * 4), hash("(hash table)", 3));
  const bt = crypt(words(buf, base + bp, bc * 4), hash("(block table)", 3));
  const sector = 512 << shift;

  function find(name) {
    const a = hash(name, 1), b = hash(name, 2);
    for (let c = 0, i = hash(name, 0) & (hc - 1); c < hc; c++, i = (i + 1) & (hc - 1)) {
      if (ht[i * 4 + 3] === 0xffffffff) return -1;
      if (ht[i * 4] === a && ht[i * 4 + 1] === b && ht[i * 4 + 3] < bc) return ht[i * 4 + 3];
    }
    return -1;
  }

  async function read(name) {
    const k = find(name);
    if (k < 0) throw Error("地图里没有文件 " + name);
    const [pos, csize, size, flags] = bt.subarray(k * 4, k * 4 + 4);
    let key = 0;
    if (flags & ENCRYPTED) {
      key = hash(name.split("\\").pop(), 3);
      if (flags & FIX_KEY) key = ((key + pos) ^ size) >>> 0;
    }
    const decrypt = (b, kk) => {
      if (!(flags & ENCRYPTED)) return b;
      const c = b.slice();
      putWords(c, 0, crypt(words(c, 0, c.length >> 2), kk));
      return c;
    };
    const inflate = async (b, want) => {
      if (b.length >= want) return b;
      if (b[0] !== 2) throw Error(`不支持的压缩格式 ${b[0]}: ${name}`);
      return pipe(b.subarray(1), new DecompressionStream("deflate"));
    };
    const raw = buf.subarray(base + pos, base + pos + csize);
    if (flags & SINGLE) return inflate(decrypt(raw, key), size);
    const count = Math.ceil(size / sector), out = [];
    if (!(flags & COMPRESSED)) {
      for (let i = 0; i < count; i++) out.push(decrypt(raw.subarray(i * sector, Math.min((i + 1) * sector, size)), (key + i) >>> 0));
      return concat(out);
    }
    let table = words(raw, 0, count + 1);
    if (flags & ENCRYPTED) table = crypt(table, (key - 1) >>> 0);
    for (let i = 0; i < count; i++)
      out.push(await inflate(decrypt(raw.subarray(table[i], table[i + 1]), (key + i) >>> 0), Math.min(sector, size - i * sector)));
    return concat(out);
  }

  async function pack(data) {
    const count = Math.ceil(data.length / sector), parts = [], table = [(count + 1) * 4];
    for (let i = 0; i < count; i++) {
      const plain = data.subarray(i * sector, (i + 1) * sector);
      const z = await pipe(plain, new CompressionStream("deflate"));
      const chunk = z.length + 1 < plain.length ? concat([Uint8Array.of(2), z]) : plain;
      parts.push(chunk);
      table.push(table[i] + chunk.length);
    }
    const head = new Uint8Array(table.length * 4);
    putWords(head, 0, table);
    return concat([head, ...parts]);
  }

  // Replaces existing files. Other blocks are copied byte for byte. Blocks whose key depends on
  // their position keep it; everything else goes into the first hole that fits.
  async function rebuild(files) {
    const changed = new Map();
    for (const [name, data] of files) {
      const k = find(name);
      if (k < 0) throw Error("地图里没有文件 " + name);
      changed.set(k, { packed: await pack(data), size: data.length });
    }
    const blocks = bt.slice(), pinned = [], movable = [];
    for (let k = 0; k < bc; k++) {
      const [pos, csize, , flags] = bt.subarray(k * 4, k * 4 + 4), hit = changed.get(k);
      if (!hit && (!(flags & EXISTS) || !csize)) continue;
      const data = hit ? hit.packed : buf.subarray(base + pos, base + pos + csize);
      (!hit && flags & FIX_KEY ? pinned : movable).push({ k, pos, data });
      if (hit) {
        blocks[k * 4 + 1] = data.length;
        blocks[k * 4 + 2] = hit.size;
        blocks[k * 4 + 3] = (EXISTS | COMPRESSED) >>> 0;
      }
    }
    pinned.sort((a, b) => a.pos - b.pos);
    const holes = [];
    let end = headerSize;
    for (const p of pinned) {
      if (p.pos > end) holes.push([end, p.pos]);
      end = p.pos + p.data.length;
    }
    holes.push([end, Infinity]);
    movable.sort((a, b) => b.data.length - a.data.length);
    for (const f of movable) {
      const hole = holes.find(([s, e]) => e - s >= f.data.length);
      f.pos = blocks[f.k * 4] = hole[0];
      hole[0] += f.data.length;
    }
    const cursor = holes[holes.length - 1][0], size = cursor + hc * 16 + bc * 16;
    const out = new Uint8Array(base + size);
    out.set(buf.subarray(0, base + headerSize));
    for (const f of [...pinned, ...movable]) out.set(f.data, base + f.pos);
    putWords(out, base + 8, [size]);
    putWords(out, base + 16, [cursor, cursor + hc * 16]);
    putWords(out, base + cursor, crypt(ht, hash("(hash table)", 3), true));
    putWords(out, base + cursor + hc * 16, crypt(blocks, hash("(block table)", 3), true));
    return out;
  }

  return { find, read, rebuild, blocks: bt, blockCount: bc, base, buf };
}
