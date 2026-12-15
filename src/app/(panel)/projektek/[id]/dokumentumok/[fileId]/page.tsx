import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft, Download, FileWarning } from "lucide-react";
import { KindIcon } from "@/components/project-docs";
import { Panel, Skeleton, buttonClass } from "@/components/ui";
import { formatStamp } from "@/lib/dates";
import { docxHtml, getProjectFile, readFileBuffer } from "@/lib/project-files";
import { KIND_LABEL, sizeLabel } from "@/lib/project-files-meta";
import { projectAccess } from "@/lib/projects";
import { requireUser } from "@/lib/session";
import { findUsersByIds } from "@/lib/users";

export const metadata: Metadata = { title: "Dokumentum" };

export default function ProjectFilePage({ params }: PageProps<"/projektek/[id]/dokumentumok/[fileId]">) {
  return (
    <Suspense fallback={<Skeleton className="h-[40rem]" />}>
      <Viewer params={params} />
    </Suspense>
  );
}

/** A Word-előnézet keretének saját, világos stílusa (a keret szkriptet nem futtat). */
const DOCX_STYLE =
  "<style>body{font-family:Georgia,'Times New Roman',serif;font-size:15px;line-height:1.6;color:#14182b;margin:0;padding:28px 34px;background:#fff}h1,h2,h3{font-family:Arial,sans-serif;line-height:1.25}table{border-collapse:collapse;width:100%}td,th{border:1px solid #c9ccd4;padding:4px 8px;vertical-align:top}img{max-width:100%;height:auto}a{color:#0f766e}</style>";

async function Viewer({ params }: Pick<PageProps<"/projektek/[id]/dokumentumok/[fileId]">, "params">) {
  const [{ id, fileId }, user] = await Promise.all([params, requireUser()]);
  const access = await projectAccess(user, id);
  if (!access) notFound();
  const file = await getProjectFile(access.project._id, fileId);
  if (!file) notFound();
  const [uploader] = await findUsersByIds([file.uploadedBy]);
  const source = `/projektek/${id}/dokumentumok/fajl/${fileId}`;

  let wordHtml: string | undefined;
  if (file.kind === "docx" && file.size <= 12 * 1024 * 1024) {
    try {
      wordHtml = await docxHtml(await readFileBuffer(file._id));
    } catch {
      wordHtml = undefined;
    }
  }

  return (
    <div className="space-y-6">
      <Link href={`/projektek/${id}?nezet=dokumentumok`} className="inline-flex items-center gap-1.5 text-sm text-white/55 hover:text-white">
        <ArrowLeft size={15} aria-hidden /> {access.project.emoji} {access.project.name} · Dokumentumok
      </Link>

      <header className="pg-panel pg-rise flex flex-wrap items-center gap-4 rounded-3xl p-5 sm:p-6">
        <KindIcon kind={file.kind} size={56} />
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-2xl leading-tight font-semibold [overflow-wrap:anywhere]">{file.name}</h1>
          <p className="mt-1 text-sm text-white/55">
            {KIND_LABEL[file.kind] ?? "Fájl"} · {sizeLabel(file.size)} · feltöltötte {uploader?.name ?? "ismeretlen"}, {formatStamp(file.uploadedAt)}
          </p>
        </div>
        <a href={`${source}?letoltes=1`} className={buttonClass("primary")}>
          <Download size={17} aria-hidden /> Letöltés
        </a>
      </header>

      {file.kind === "pdf" && (
        <div className="overflow-hidden rounded-3xl border border-white/10 bg-white shadow-[0_30px_80px_-30px_rgb(0_0_0/0.8)]">
          <iframe src={source} title={file.name} className="h-[80dvh] min-h-[32rem] w-full" />
        </div>
      )}

      {file.kind === "image" && (
        <div className="pg-panel grid place-items-center rounded-3xl p-4">
          {/* A kép a saját, belépéshez kötött útvonalunkról jön; a képoptimalizáló nem érné el. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={source} alt={file.name} className="max-h-[80dvh] max-w-full rounded-xl object-contain" />
        </div>
      )}

      {file.kind === "docx" && wordHtml !== undefined && (
        <div className="overflow-hidden rounded-3xl border border-white/10 bg-white shadow-[0_30px_80px_-30px_rgb(0_0_0/0.8)]">
          <iframe sandbox="" srcDoc={`<!doctype html><html lang="hu"><head><meta charset="utf-8">${DOCX_STYLE}</head><body>${wordHtml}</body></html>`} title={file.name} className="h-[80dvh] min-h-[32rem] w-full" />
        </div>
      )}

      {(file.kind === "text" || file.kind === "doc" || (file.kind === "docx" && wordHtml === undefined)) &&
        (file.text ? (
          <Panel title="Tartalom">
            <pre className={`max-h-[75dvh] overflow-auto text-sm leading-relaxed whitespace-pre-wrap text-white/85 [overflow-wrap:anywhere] [scrollbar-width:thin] ${file.kind === "text" ? "font-mono" : "font-sans"}`}>{file.text}</pre>
          </Panel>
        ) : (
          <NoPreview text="Ebből a fájlból nem sikerült szöveget kiolvasni (lehet, hogy sérült vagy jelszóval védett). Letöltve megnyitható." />
        ))}

      {!["pdf", "image", "docx", "doc", "text"].includes(file.kind) && <NoPreview text="Ehhez a fájltípushoz nincs beépített előnézet. Töltsd le, és nyisd meg a megfelelő programmal." />}
    </div>
  );
}

function NoPreview({ text }: { text: string }) {
  return (
    <div className="grid place-items-center rounded-3xl border border-dashed border-white/12 px-6 py-14 text-center">
      <span className="grid size-14 place-items-center rounded-2xl bg-white/6 text-white/60">
        <FileWarning size={26} aria-hidden />
      </span>
      <p className="mt-4 max-w-md text-sm text-white/60">{text}</p>
    </div>
  );
}
