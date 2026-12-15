/** Minimális, tömörítés nélküli (store) ZIP-író folyamhoz: a fájlok darabonként, memóriakímélően kerülnek a kimenetre. */

const TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 (a ZIP ellenőrzőösszege); a `seed` a korábbi darabok eredménye, így darabonként is számolható. */
export function crc32(buffer: Uint8Array, seed = 0) {
  let crc = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buffer.length; i++) crc = TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export type ZipEntry = { name: string; size: number; crc: number; modified: Date; chunks: () => AsyncIterable<Uint8Array> };

function dosTime(date: Date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((Math.max(1980, date.getFullYear()) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

/** A ZIP bájtjai folyamként. A fájlnevek UTF-8-ban vannak (ékezetek), az azonos nevek sorszámot kapnak. */
export async function* zipStream(entries: ZipEntry[]): AsyncGenerator<Uint8Array> {
  const central: Buffer[] = [];
  const used = new Map<string, number>();
  let offset = 0;

  for (const entry of entries) {
    const clean = entry.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 180) || "fajl";
    const seen = used.get(clean.toLowerCase()) ?? 0;
    used.set(clean.toLowerCase(), seen + 1);
    const dot = clean.lastIndexOf(".");
    const unique = seen === 0 ? clean : dot > 0 ? `${clean.slice(0, dot)} (${seen + 1})${clean.slice(dot)}` : `${clean} (${seen + 1})`;
    const name = Buffer.from(unique, "utf8");
    const { time, day } = dosTime(entry.modified);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // szükséges verzió
    local.writeUInt16LE(0x0800, 6); // UTF-8 fájlnév
    local.writeUInt16LE(0, 8); // tömörítés nélkül
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(entry.crc, 14);
    local.writeUInt32LE(entry.size, 18);
    local.writeUInt32LE(entry.size, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    yield local;
    yield name;
    for await (const chunk of entry.chunks()) yield chunk;

    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0800, 8);
    header.writeUInt16LE(0, 10);
    header.writeUInt16LE(time, 12);
    header.writeUInt16LE(day, 14);
    header.writeUInt32LE(entry.crc, 16);
    header.writeUInt32LE(entry.size, 20);
    header.writeUInt32LE(entry.size, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([header, name]));
    offset += 30 + name.length + entry.size;
  }

  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  yield directory;
  yield end;
}

/** Aszinkron bájtfolyam → webes `ReadableStream` (a válasz törzséhez). */
export function toWebStream(source: AsyncIterable<Uint8Array>) {
  const iterator = source[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await iterator.next();
        if (done) controller.close();
        else controller.enqueue(new Uint8Array(value));
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      await iterator.return?.();
    },
  });
}
