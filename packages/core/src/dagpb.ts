// Just enough protobuf to read a dag-pb node holding a UnixFS file (what Nosana pins).

export interface PbNode {
  /** UnixFS data bytes in this node, if any. */
  data: Uint8Array;
  /** Child block hashes (multihash bytes), in order. */
  links: Uint8Array[];
  /** UnixFS type: 0 raw, 1 directory, 2 file, … */
  type: number | null;
}

function varint(buf: Uint8Array, pos: number): [number, number] {
  let x = 0;
  let mul = 1;
  for (let i = 0; i < 8; i++) {
    if (pos >= buf.length) throw new Error('truncated varint');
    const b = buf[pos++]!;
    x += (b & 0x7f) * mul;
    if (!(b & 0x80)) {
      if (!Number.isSafeInteger(x)) throw new Error('varint too big');
      return [x, pos];
    }
    mul *= 128;
  }
  throw new Error('varint too long');
}

type Field = [number, number | Uint8Array];

function fields(buf: Uint8Array): Field[] {
  const out: Field[] = [];
  let pos = 0;
  while (pos < buf.length) {
    let key: number;
    [key, pos] = varint(buf, pos);
    const field = Math.floor(key / 8);
    const wire = key % 8;
    if (wire === 0) {
      let v: number;
      [v, pos] = varint(buf, pos);
      out.push([field, v]);
    } else if (wire === 2) {
      let len: number;
      [len, pos] = varint(buf, pos);
      const end = pos + len;
      if (end > buf.length) throw new Error('truncated field');
      out.push([field, buf.subarray(pos, end)]);
      pos = end;
    } else {
      throw new Error(`unsupported wire type ${wire}`);
    }
    if (out.length > 10_000) throw new Error('too many fields');
  }
  return out;
}

export function parseDagPb(block: Uint8Array): PbNode {
  const node = fields(block);
  const links: Uint8Array[] = [];
  let pbData: Uint8Array | null = null;
  for (const [f, v] of node) {
    if (f === 2 && v instanceof Uint8Array) {
      const hash = fields(v).find(([lf]) => lf === 1)?.[1];
      if (!(hash instanceof Uint8Array)) throw new Error('link without hash');
      links.push(hash);
    } else if (f === 1 && v instanceof Uint8Array) {
      pbData = v;
    }
  }
  let data: Uint8Array = new Uint8Array();
  let type: number | null = null;
  if (pbData) {
    for (const [f, v] of fields(pbData)) {
      if (f === 1 && typeof v === 'number') type = v;
      if (f === 2 && v instanceof Uint8Array) data = v;
    }
  }
  return { data, links, type };
}
