import { Binary, ObjectId } from "mongodb";
import { revalidatePath } from "next/cache";
import { ensureFileIndexes, contentTypeOf, extractPreviewText, projectFileChunksCol, projectFilesCol, readFileBuffer } from "@/lib/project-files";
import { MAX_PROJECT_FILE_BYTES, UPLOAD_CHUNK_BYTES, kindOf } from "@/lib/project-files-meta";
import { can, logActivity, projectAccess } from "@/lib/projects";
import { requireUser } from "@/lib/session";
import { crc32 } from "@/lib/zip";

export const maxDuration = 60;

const fail = (message: string, status = 400) => Response.json({ error: message }, { status });

/**
 * Darabolt feltöltés: a böngésző a fájlt legfeljebb 3 MB-os darabokban küldi (`?fajl=<azonosító>&resz=<i>&ossz=<n>`),
 * az utolsó darabbal a fájl véglegesül. Így a fájl mérete nem ütközik a kérésenkénti 4,5 MB-os korlátba.
 * Bármilyen formátum feltölthető; a szerver semmit nem futtat belőle, és beágyazva csak a biztonságos típusokat mutatja.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  // Csak a saját oldalunkról érkező kérés fogadható el.
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== (request.headers.get("x-forwarded-host") ?? request.headers.get("host"))) return fail("Tiltott kérés.", 403);

  const { id } = await params;
  const access = await projectAccess(user, id);
  if (!access) return fail("A projekt nem található.", 404);
  if (!can.contribute(access.role)) return fail("Megtekintőként nem tölthetsz fel dokumentumot.", 403);
  if (access.project.status === "lezart") return fail("Lezárt projekthez már nem tölthető fel dokumentum.", 403);

  const query = new URL(request.url).searchParams;
  const fileKey = query.get("fajl") ?? "";
  const index = Number(query.get("resz"));
  const total = Number(query.get("ossz"));
  const size = Number(request.headers.get("x-file-size"));
  let name = "";
  try {
    name = decodeURIComponent(request.headers.get("x-file-name") ?? "").replace(/[\u0000-\u001f\\/]/g, "_").trim().slice(0, 180);
  } catch {
    return fail("Hibás fájlnév.");
  }
  if (!/^[0-9a-f]{24}$/.test(fileKey) || !name) return fail("Hibás kérés.");
  if (!Number.isInteger(size) || size <= 0) return fail("Üres fájl nem tölthető fel.");
  if (size > MAX_PROJECT_FILE_BYTES) return fail(`A fájl túl nagy; legfeljebb ${MAX_PROJECT_FILE_BYTES / 1024 / 1024} MB lehet.`);
  const expected = Math.ceil(size / UPLOAD_CHUNK_BYTES);
  if (!Number.isInteger(total) || total !== expected || !Number.isInteger(index) || index < 0 || index >= total) return fail("Hibás darabszám.");

  const data = Buffer.from(await request.arrayBuffer());
  const wanted = index === total - 1 ? size - UPLOAD_CHUNK_BYTES * (total - 1) : UPLOAD_CHUNK_BYTES;
  if (data.length !== wanted) return fail("A feltöltés megszakadt (hiányos darab). Próbáld újra.");

  await ensureFileIndexes();
  const fileId = new ObjectId(fileKey);
  const files = await projectFilesCol();
  const chunks = await projectFileChunksCol();
  if (await files.findOne({ _id: fileId }, { projection: { _id: 1 } })) return fail("Ez a fájl már fel van töltve.", 409);
  // Más felhasználó vagy más projekt félkész feltöltésébe nem lehet beleírni.
  if (await chunks.findOne({ fileId, $or: [{ uploaderId: { $ne: user.oid } }, { projectId: { $ne: access.project._id } }] }, { projection: { _id: 1 } })) return fail("Tiltott kérés.", 403);

  await chunks.updateOne(
    { fileId, index },
    { $set: { projectId: access.project._id, uploaderId: user.oid, data: new Binary(data), expiresAt: new Date(Date.now() + 6 * 3_600_000) }, $setOnInsert: { _id: new ObjectId() } },
    { upsert: true },
  );
  if (index < total - 1) return Response.json({ ok: true });

  // Utolsó darab: ellenőrzés és véglegesítés.
  if ((await chunks.countDocuments({ fileId })) !== total) return fail("Hiányzik a fájl egy része. Töltsd fel újra.");
  const whole = await readFileBuffer(fileId);
  if (whole.length !== size) {
    await chunks.deleteMany({ fileId });
    return fail("A feltöltött fájl mérete nem egyezik. Töltsd fel újra.");
  }
  const kind = kindOf(name);
  const text = await extractPreviewText(whole, kind);
  await files.insertOne({
    _id: fileId,
    projectId: access.project._id,
    name,
    size,
    kind,
    contentType: contentTypeOf(name),
    chunks: total,
    crc32: crc32(whole),
    ...(text !== undefined && { text }),
    uploadedBy: user.oid,
    uploadedAt: new Date(),
  });
  await chunks.updateMany({ fileId }, { $unset: { expiresAt: "" } });
  await logActivity(access.project._id, user.oid, `${user.name} feltöltötte: „${name}”`);
  revalidatePath(`/projektek/${id}`);
  return Response.json({ ok: true, id: fileKey });
}
