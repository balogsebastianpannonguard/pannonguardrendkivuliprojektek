import { contentDisposition, fileChunks, getProjectFile, inlineTypeOf } from "@/lib/project-files";
import { projectAccess } from "@/lib/projects";
import { requireUser } from "@/lib/session";
import { toWebStream } from "@/lib/zip";

/**
 * Egy projekt-dokumentum eredetije – csak a projekt tagjainak. Beágyazva (előnézetként) csak PDF és kép jelenik meg;
 * minden más, illetve `?letoltes=1` esetén letöltésként érkezik, így feltöltött fájl nem futhat az oldalunk nevében.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const user = await requireUser();
  const { id, fileId } = await params;
  const access = await projectAccess(user, id);
  if (!access) return new Response("Nem található.", { status: 404 });
  const file = await getProjectFile(access.project._id, fileId);
  if (!file) return new Response("Nem található.", { status: 404 });

  const inlineType = new URL(request.url).searchParams.has("letoltes") ? null : inlineTypeOf(file.name);
  return new Response(toWebStream(fileChunks(file._id, file.chunks)), {
    headers: {
      "Content-Type": inlineType ?? (file.contentType.startsWith("text/") ? "application/octet-stream" : file.contentType),
      "Content-Length": String(file.size),
      "Content-Disposition": contentDisposition(file.name, Boolean(inlineType)),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
