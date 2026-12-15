import "server-only";
import { Binary, ObjectId } from "mongodb";
import mammoth from "mammoth";
import WordExtractor from "word-extractor";
import { getDb } from "@/lib/mongodb";
import { extensionOf, kindOf, type FileKind, type ProjectFileView } from "@/lib/project-files-meta";
import { findUsersByIds } from "@/lib/users";

/**
 * Projekt-dokumentumok: a projekt bármelyik közreműködője feltölthet bármilyen fájlt. A tartalom darabokban
 * (`project_file_chunks`) tárolódik, így a fájl mérete nem ütközik sem a kérésenkénti, sem a dokumentumonkénti
 * (16 MB) korlátba; a letöltés a darabokat folyamként adja vissza.
 */
export type ProjectFileDocument = {
  _id: ObjectId;
  projectId: ObjectId;
  name: string;
  size: number;
  kind: FileKind;
  contentType: string;
  chunks: number;
  /** A tartalom CRC-32 ellenőrzőösszege (a ZIP-be csomagoláshoz). */
  crc32: number;
  /** Szöveges és Word-fájlnál a kiolvasott szöveg (az olvasóhoz és a kereséshez). */
  text?: string;
  uploadedBy: ObjectId;
  uploadedAt: Date;
};

export type ProjectFileChunk = {
  _id: ObjectId;
  fileId: ObjectId;
  projectId: ObjectId;
  uploaderId: ObjectId;
  index: number;
  data: Binary;
  /** A még be nem fejezett feltöltés darabjai maguktól törlődnek (TTL), ha a feltöltés félbemarad. */
  expiresAt?: Date;
};

export const projectFilesCol = async () => (await getDb()).collection<ProjectFileDocument>("project_files");
export const projectFileChunksCol = async () => (await getDb()).collection<ProjectFileChunk>("project_file_chunks");

let indexed: Promise<unknown> | undefined;
/** Az indexek egyszer, az első használatkor jönnek létre (hibájuk nem végzetes). */
export function ensureFileIndexes() {
  indexed ??= (async () => {
    const db = await getDb();
    await Promise.all([
      db.collection("project_files").createIndex({ projectId: 1, uploadedAt: -1 }),
      db.collection("project_file_chunks").createIndex({ fileId: 1, index: 1 }, { unique: true }),
      db.collection("project_file_chunks").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ]);
  })().catch((error) => {
    indexed = undefined;
    console.error("Dokumentum-indexek:", (error as Error).name);
  });
  return indexed;
}

/** A böngészőben biztonságosan, beágyazva megjeleníthető típusok; minden más csak letölthető. */
const INLINE: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  avif: "image/avif",
};
/** Letöltéshez használt ismert típusok (a többi általános bináris fájlként megy). */
const DOWNLOAD: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ppt: "application/vnd.ms-powerpoint",
  zip: "application/zip",
  csv: "text/csv; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  mp4: "video/mp4",
  mp3: "audio/mpeg",
};
export const inlineTypeOf = (name: string) => INLINE[extensionOf(name)] ?? null;
export const contentTypeOf = (name: string) => INLINE[extensionOf(name)] ?? DOWNLOAD[extensionOf(name)] ?? "application/octet-stream";

export const MAX_STORED_TEXT = 400_000;

/** UTF-16 (BOM), UTF-8, vagy ha az érvénytelen, a magyar Windows (Windows-1250) kódolása. */
export function decodeText(buffer: Buffer) {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder("utf-16le").decode(buffer.subarray(2));
  if (buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder("utf-16be").decode(buffer.subarray(2));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer).replace(/^\uFEFF/, "");
  } catch {
    return new TextDecoder("windows-1250").decode(buffer);
  }
}

/** A szöveges és Word-fájlok szövege az olvasóhoz; más típusnál (vagy hibánál) `undefined`. */
export async function extractPreviewText(buffer: Buffer, kind: FileKind): Promise<string | undefined> {
  try {
    if (kind === "text") return decodeText(buffer).replace(/\r\n?/g, "\n").slice(0, MAX_STORED_TEXT);
    if (kind === "docx") return (await mammoth.extractRawText({ buffer })).value.trim().slice(0, MAX_STORED_TEXT);
    if (kind === "doc") {
      const document = await new WordExtractor().extract(buffer);
      return [document.getHeaders({ includeFooters: false }), document.getBody(), document.getFootnotes()]
        .map((part) => part.trim())
        .filter(Boolean)
        .join("\n\n")
        .slice(0, MAX_STORED_TEXT);
    }
  } catch (error) {
    console.error("Szövegkinyerés:", (error as Error).name);
  }
  return undefined;
}

/** Word (.docx) formázott előnézete HTML-ként; szkriptek nélküli, sandboxolt keretben jelenik meg. */
export async function docxHtml(buffer: Buffer) {
  return (await mammoth.convertToHtml({ buffer })).value;
}

export async function listProjectFiles(projectId: ObjectId): Promise<ProjectFileView[]> {
  const docs = await (await projectFilesCol()).find({ projectId }, { projection: { text: 0 } }).sort({ uploadedAt: -1 }).limit(500).toArray();
  const people = await findUsersByIds([...new Map(docs.map((doc) => [String(doc.uploadedBy), doc.uploadedBy])).values()]);
  const nameOf = new Map(people.map((person) => [String(person._id), person.name]));
  return docs.map((doc) => ({
    id: String(doc._id),
    name: doc.name,
    size: doc.size,
    kind: doc.kind ?? kindOf(doc.name),
    uploadedBy: nameOf.get(String(doc.uploadedBy)) ?? "Ismeretlen",
    uploaderId: String(doc.uploadedBy),
    uploadedAt: doc.uploadedAt.toISOString(),
  }));
}

export async function getProjectFile(projectId: ObjectId, fileId: string) {
  if (!/^[0-9a-f]{24}$/i.test(fileId)) return null;
  return (await projectFilesCol()).findOne({ _id: new ObjectId(fileId), projectId });
}

/** A fájl teljes tartalma a memóriában (előnézethez, e-mail-csatoláshoz). */
export async function readFileBuffer(fileId: ObjectId) {
  const chunks = await (await projectFileChunksCol()).find({ fileId }, { projection: { data: 1, index: 1 } }).sort({ index: 1 }).toArray();
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk.data.buffer)));
}

/** A fájl darabjai sorban, egyenként betöltve (a nagy fájl sem kerül egyben a memóriába). */
export async function* fileChunks(fileId: ObjectId, count: number) {
  const collection = await projectFileChunksCol();
  for (let index = 0; index < count; index++) {
    const chunk = await collection.findOne({ fileId, index }, { projection: { data: 1 } });
    if (!chunk) throw new Error("Hiányzó fájldarab.");
    yield Buffer.from(chunk.data.buffer);
  }
}

export async function deleteProjectFiles(projectId: ObjectId, fileIds?: ObjectId[]) {
  const filter = fileIds ? { projectId, _id: { $in: fileIds } } : { projectId };
  const ids = (await (await projectFilesCol()).find(filter, { projection: { _id: 1 } }).toArray()).map((doc) => doc._id);
  if (!ids.length) return 0;
  await (await projectFileChunksCol()).deleteMany({ fileId: { $in: ids } });
  await (await projectFilesCol()).deleteMany({ _id: { $in: ids } });
  return ids.length;
}

/** `Content-Disposition` fejléc ékezetes fájlnévvel (RFC 5987), ASCII tartalékkal a régi kliensekhez. */
export function contentDisposition(name: string, inline: boolean) {
  const ascii = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
