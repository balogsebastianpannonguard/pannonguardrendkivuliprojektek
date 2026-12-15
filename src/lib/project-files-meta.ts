/** A projekt-dokumentumok közös (böngészőben is használt) állandói és segédfüggvényei. */

/** Egy fájl legnagyobb mérete. A feltöltés darabokban megy, ezért ez jóval a kérésenkénti 4,5 MB-os korlát fölött lehet. */
export const MAX_PROJECT_FILE_BYTES = 40 * 1024 * 1024;
/** Egy feltöltési darab mérete (a platform kérésenként legfeljebb 4,5 MB-ot enged). */
export const UPLOAD_CHUNK_BYTES = 3 * 1024 * 1024;
/** Egy e-mailben csatolható összméret (a levelezőrendszerek jellemző korlátja alatt). */
export const MAX_MAIL_ATTACH_BYTES = 15 * 1024 * 1024;

export type FileKind = "pdf" | "image" | "text" | "docx" | "doc" | "sheet" | "slides" | "archive" | "audio" | "video" | "other";

const KINDS: Record<string, FileKind> = {
  pdf: "pdf",
  png: "image", jpg: "image", jpeg: "image", webp: "image", gif: "image", bmp: "image", avif: "image",
  txt: "text", md: "text", csv: "text", log: "text", json: "text", xml: "text", ini: "text", yml: "text", yaml: "text",
  docx: "docx",
  doc: "doc",
  xlsx: "sheet", xls: "sheet", ods: "sheet",
  pptx: "slides", ppt: "slides", odp: "slides",
  zip: "archive", rar: "archive", "7z": "archive", tar: "archive", gz: "archive",
  mp3: "audio", wav: "audio", m4a: "audio", ogg: "audio",
  mp4: "video", mov: "video", avi: "video", mkv: "video", webm: "video",
};

export const extensionOf = (name: string) => (name.includes(".") ? (name.split(".").pop() ?? "").toLowerCase() : "");
export const kindOf = (name: string): FileKind => KINDS[extensionOf(name)] ?? "other";

export const KIND_LABEL: Record<FileKind, string> = {
  pdf: "PDF",
  image: "Kép",
  text: "Szöveg",
  docx: "Word",
  doc: "Word",
  sheet: "Táblázat",
  slides: "Bemutató",
  archive: "Tömörített",
  audio: "Hang",
  video: "Videó",
  other: "Fájl",
};

/** Van-e beépített előnézet (PDF-olvasó, kép, szöveg- és Word-olvasó). */
export const hasPreview = (kind: FileKind) => kind === "pdf" || kind === "image" || kind === "text" || kind === "docx" || kind === "doc";

export const sizeLabel = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export type ProjectFileView = {
  id: string;
  name: string;
  size: number;
  kind: FileKind;
  uploadedBy: string;
  uploaderId: string;
  uploadedAt: string;
  note?: string;
};
