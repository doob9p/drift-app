/**
 * Rewrite some entries of a zip and copy every other one byte for byte, so
 * parts of a workbook we do not touch stay exactly as they were.
 */
import { deflateRawSync, inflateRawSync } from "node:zlib";

type Entry = { name: string; central: Buffer; offset: number; method: number; size: number };

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (const b of data) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Larger than any sheet Drift opens; stops a zip bomb from filling memory. */
const MAX_PART = 300 * 1024 * 1024;

export function openZip(buf: Buffer) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("unsupported");
  const count = buf.readUInt16LE(end + 10);
  const dirStart = buf.readUInt32LE(end + 16);
  // Zip64 is for files far beyond the size limit of the card.
  if (count === 0xffff || dirStart === 0xffffffff) throw new Error("unsupported");

  const entries: Entry[] = [];
  let at = dirStart;
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error("unsupported");
    const nameLen = buf.readUInt16LE(at + 28);
    const len = 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    const entry = {
      name: buf.toString("utf8", at + 46, at + 46 + nameLen),
      central: buf.subarray(at, at + len),
      method: buf.readUInt16LE(at + 10),
      size: buf.readUInt32LE(at + 20),
      offset: buf.readUInt32LE(at + 42),
    };
    if (entry.size === 0xffffffff || entry.offset === 0xffffffff) throw new Error("unsupported");
    entries.push(entry);
    at += len;
  }
  // An entry runs up to the next one (data descriptor included).
  const starts = entries.map((e) => e.offset).sort((a, b) => a - b);
  const nextStart = (offset: number) => starts.find((s) => s > offset) ?? dirStart;
  const byName = new Map(entries.map((e) => [e.name, e]));

  return {
    names: entries.map((e) => e.name),
    read(name: string): Buffer | null {
      const e = byName.get(name);
      if (!e) return null;
      const data = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
      const raw = buf.subarray(data, data + e.size);
      if (e.method === 0) return raw;
      if (e.method !== 8) throw new Error("unsupported");
      return inflateRawSync(raw, { maxOutputLength: MAX_PART });
    },
    /** `null` removes the entry. Only existing entries can be changed. */
    write(changes: Map<string, Buffer | null>): Buffer {
      const local: Buffer[] = [];
      const central: Buffer[] = [];
      let offset = 0;
      for (const e of [...entries].sort((a, b) => a.offset - b.offset)) {
        const next = changes.get(e.name);
        if (next === null) continue;
        const head = Buffer.from(e.central);
        head.writeUInt32LE(offset, 42);
        let block: Buffer;
        if (next === undefined) {
          block = buf.subarray(e.offset, nextStart(e.offset));
        } else {
          const data = deflateRawSync(next);
          const nameLen = e.central.readUInt16LE(28);
          const h = Buffer.alloc(30);
          h.writeUInt32LE(0x04034b50, 0);
          h.writeUInt16LE(20, 4);
          h.writeUInt16LE(e.central.readUInt16LE(8) & 0x0800, 6);
          h.writeUInt16LE(8, 8);
          h.writeUInt32LE(e.central.readUInt32LE(12), 10);
          h.writeUInt32LE(crc32(next), 14);
          h.writeUInt32LE(data.length, 18);
          h.writeUInt32LE(next.length, 22);
          h.writeUInt16LE(nameLen, 26);
          block = Buffer.concat([h, e.central.subarray(46, 46 + nameLen), data]);
          h.copy(head, 8, 6, 10);
          h.copy(head, 16, 14, 26);
        }
        local.push(block);
        central.push(head);
        offset += block.length;
      }
      const dir = Buffer.concat(central);
      const tail = Buffer.from(buf.subarray(end));
      tail.writeUInt16LE(central.length, 8);
      tail.writeUInt16LE(central.length, 10);
      tail.writeUInt32LE(dir.length, 12);
      tail.writeUInt32LE(offset, 16);
      return Buffer.concat([...local, dir, tail]);
    },
  };
}
