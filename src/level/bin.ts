// Tiny binary writer/reader — exact port of 3dcraft's BinW/BinR (Scripts/Core/Bin.cs):
// little-endian floats, LEB128 varints, zig-zag signed varints, length-prefixed UTF-8 strings.
// Byte-identical output, so level.bin / project zips written here open in the Godot editor.

export class BinW {
  private buf: number[] = [];

  u8(v: number): void { this.buf.push(v & 0xff); }
  bool(v: boolean): void { this.buf.push(v ? 1 : 0); }
  f32(v: number): void {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setFloat32(0, v, true);
    for (let i = 0; i < 4; i++) this.buf.push(b[i]);
  }
  raw(b: Uint8Array): void { for (let i = 0; i < b.length; i++) this.buf.push(b[i]); }
  varU(v: number): void { v = Math.max(0, Math.floor(v)); while (v >= 0x80) { this.buf.push((v & 0x7f) | 0x80); v = Math.floor(v / 128); } this.buf.push(v); }
  varI(v: number): void { const z = v < 0 ? (-v << 1) - 1 : (v << 1); this.varU(z); }
  str(s: string): void {
    const b = new TextEncoder().encode(s ?? '');
    this.varU(b.length);
    this.raw(b);
  }
  toUint8Array(): Uint8Array { return new Uint8Array(this.buf); }
}

export class BinR {
  data: Uint8Array;
  p = 0;
  constructor(data: Uint8Array) { this.data = data; }
  get end(): boolean { return this.p >= this.data.length; }
  u8(): number { return this.data[this.p++]; }
  bool(): boolean { return this.data[this.p++] !== 0; }
  f32(): number { const v = new DataView(this.data.buffer, this.data.byteOffset, this.data.byteLength).getFloat32(this.p, true); this.p += 4; return v; }
  raw(n: number): Uint8Array { const r = this.data.subarray(this.p, this.p + n); this.p += n; return r; }
  varU(): number {
    let v = 0, s = 0;
    for (;;) { const x = this.data[this.p++]; v += (x & 0x7f) * Math.pow(2, s); if (x < 0x80) return v; s += 7; }
  }
  varI(): number { const u = this.varU(); return (u & 1) ? -((u + 1) / 2) : u / 2; }
  int(): number { return this.varU(); }
  str(): string { const n = this.int(); return new TextDecoder().decode(this.raw(n)); }
}
