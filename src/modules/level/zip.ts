// Minimal ZIP reader (stored + deflate) using the browser's DecompressionStream.
// Only what opening a 3dcraft project zip needs: entry names -> bytes.

export async function readZip(data: ArrayBuffer): Promise<Map<string, Uint8Array>> {
  const u8 = new Uint8Array(data);
  const dv = new DataView(data);

  // End of Central Directory (scan backwards; comment is tiny in practice)
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip (no end of central directory)');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);

  const entries: Array<{ name: string; method: number; csize: number; localOff: number }> = [];
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('bad central directory');
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localOff = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nameLen));
    entries.push({ name, method, csize, localOff });
    p += 46 + nameLen + extraLen + commentLen;
  }

  const out = new Map<string, Uint8Array>();
  for (const e of entries) {
    // local header: name + extra lengths differ from the central directory; entry data follows.
    // Local headers sit anywhere in the file (real zips — incl. .NET's ZipArchive, which writes
    // 3dcraft projects — put them BEFORE the central directory), so jump to each one's offset.
    if (dv.getUint32(e.localOff, true) !== 0x04034b50) throw new Error('bad local header');
    const nameLen = dv.getUint16(e.localOff + 26, true);
    const extraLen = dv.getUint16(e.localOff + 28, true);
    const start = e.localOff + 30 + nameLen + extraLen;
    const raw = u8.subarray(start, start + e.csize);
    out.set(e.name, e.method === 0 ? raw.slice() : await inflateRaw(raw));
  }
  return out;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([data as unknown as BlobPart]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
