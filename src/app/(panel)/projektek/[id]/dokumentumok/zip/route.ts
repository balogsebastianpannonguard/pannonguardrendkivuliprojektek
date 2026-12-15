import { ObjectId } from "mongodb";
import { contentDisposition, fileChunks, projectFilesCol } from "@/lib/project-files";
import { logActivity, projectAccess } from "@/lib/projects";
import { requireUser } from "@/lib/session";
import { toWebStream, zipStream } from "@/lib/zip";

export const maxDuration = 120;

/** A projekt összes (vagy a `?ids=a,b` szerint kijelölt) dokumentuma egyetlen ZIP-fájlban – egyben továbbküldhető. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const access = await projectAccess(user, id);
  if (!access) return new Response("Nem található.", { status: 404 });

  const picked = (new URL(request.url).searchParams.get("ids") ?? "").split(",").filter((value) => /^[0-9a-f]{24}$/i.test(value));
  const files = await (await projectFilesCol())
    .find({ projectId: access.project._id, ...(picked.length && { _id: { $in: picked.map((value) => new ObjectId(value)) } }) }, { projection: { text: 0 } })
    .sort({ uploadedAt: 1 })
    .toArray();
  if (!files.length) return new Response("Nincs letölthető dokumentum.", { status: 404 });
  if (files.reduce((sum, file) => sum + file.size, 0) > 3.5 * 1024 ** 3) return new Response("A kijelölés túl nagy egy ZIP-hez; jelölj ki kevesebbet.", { status: 413 });

  await logActivity(access.project._id, user.oid, `${user.name} letöltött ${files.length} dokumentumot egy ZIP-ben`);
  const entries = files.map((file) => ({ name: file.name, size: file.size, crc: file.crc32, modified: file.uploadedAt, chunks: () => fileChunks(file._id, file.chunks) }));
  const base = access.project.name.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60) || "projekt";
  const stamp = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Budapest" });
  return new Response(toWebStream(zipStream(entries)), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": contentDisposition(`${base}-dokumentumok-${stamp}.zip`, false),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
