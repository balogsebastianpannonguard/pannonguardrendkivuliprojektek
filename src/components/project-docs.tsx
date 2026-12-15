"use client";

import { useActionState, useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  CircleAlert,
  CircleCheck,
  Download,
  Eye,
  File as FileIcon,
  FileSpreadsheet,
  FileText,
  FileUp,
  Film,
  Image as ImageIcon,
  LoaderCircle,
  Music,
  Presentation,
  RotateCcw,
  Search,
  Send,
  Trash2,
  UploadCloud,
  X,
  type LucideIcon,
} from "lucide-react";
import { Feedback, Input, Label, Textarea, buttonClass } from "@/components/ui";
import { useKeepForm } from "@/components/use-keep-form";
import { deleteProjectFile, forwardProjectFiles } from "@/lib/actions/project-files";
import type { FormState } from "@/lib/form";
import { KIND_LABEL, MAX_MAIL_ATTACH_BYTES, MAX_PROJECT_FILE_BYTES, UPLOAD_CHUNK_BYTES, hasPreview, kindOf, sizeLabel, type FileKind, type ProjectFileView } from "@/lib/project-files-meta";

const ICONS: Record<FileKind, { icon: LucideIcon; tone: string }> = {
  pdf: { icon: FileText, tone: "bg-red-400/15 text-red-200 ring-red-300/20" },
  image: { icon: ImageIcon, tone: "bg-azure/15 text-azure ring-azure/25" },
  text: { icon: FileText, tone: "bg-white/8 text-white/75 ring-white/12" },
  docx: { icon: FileText, tone: "bg-sky-400/15 text-sky-200 ring-sky-300/20" },
  doc: { icon: FileText, tone: "bg-sky-400/15 text-sky-200 ring-sky-300/20" },
  sheet: { icon: FileSpreadsheet, tone: "bg-emerald-400/15 text-emerald-200 ring-emerald-300/20" },
  slides: { icon: Presentation, tone: "bg-amber-400/15 text-amber-200 ring-amber-300/20" },
  archive: { icon: Archive, tone: "bg-white/8 text-white/75 ring-white/12" },
  audio: { icon: Music, tone: "bg-ember/15 text-ember-bright ring-ember/25" },
  video: { icon: Film, tone: "bg-ember/15 text-ember-bright ring-ember/25" },
  other: { icon: FileIcon, tone: "bg-white/8 text-white/75 ring-white/12" },
};

export function KindIcon({ kind, size = 44 }: { kind: FileKind; size?: number }) {
  const { icon: Icon, tone } = ICONS[kind] ?? ICONS.other;
  return (
    <span className={`grid shrink-0 place-items-center rounded-xl ring-1 ring-inset ${tone}`} style={{ width: size, height: size }}>
      <Icon size={Math.round(size * 0.45)} aria-hidden />
    </span>
  );
}

type Status = "waiting" | "uploading" | "done" | "error";
type Item = { key: string; file: File; status: Status; progress: number; note?: string; id?: string };

const stamp = new Intl.DateTimeFormat("hu-HU", { timeZone: "Europe/Budapest", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const randomId = () => [...crypto.getRandomValues(new Uint8Array(12))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** Egy fájl feltöltése darabokban; a `onProgress` 0–1 közötti értéket kap. Hibánál magyar üzenettel dob. */
async function uploadInChunks(projectId: string, file: File, onProgress: (value: number) => void) {
  const fileId = randomId();
  const total = Math.max(1, Math.ceil(file.size / UPLOAD_CHUNK_BYTES));
  for (let index = 0; index < total; index++) {
    const chunk = file.slice(index * UPLOAD_CHUNK_BYTES, (index + 1) * UPLOAD_CHUNK_BYTES);
    let failure = "A feltöltés megszakadt. Ellenőrizd a kapcsolatot, és próbáld újra.";
    let ok = false;
    // Hálózati vagy átmeneti szerverhiba esetén a darabot kétszer újrapróbáljuk; a szerver elutasítása (jogosultság,
    // méret) végleges, azt nem.
    for (let attempt = 0; attempt < 3 && !ok; attempt++) {
      let response: Response;
      try {
        response = await fetch(`/projektek/${projectId}/dokumentumok/feltoltes?fajl=${fileId}&resz=${index}&ossz=${total}`, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name), "X-File-Size": String(file.size) },
          body: chunk,
        });
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)));
        continue;
      }
      if (response.ok) {
        ok = true;
        break;
      }
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      failure = body?.error ?? `A szerver hibát jelzett (${response.status}).`;
      if (response.status < 500) throw new Error(failure);
      await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)));
    }
    if (!ok) throw new Error(failure);
    onProgress((index + 1) / total);
  }
  return fileId;
}

export function ProjectDocs({
  projectId,
  files,
  canUpload,
  canManage,
  selfId,
  mailOn,
}: {
  projectId: string;
  files: ProjectFileView[];
  canUpload: boolean;
  canManage: boolean;
  selfId: string;
  mailOn: boolean;
}) {
  const router = useRouter();
  const [items, setItems] = useState<Item[]>([]);
  const [running, setRunning] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{ error?: string; message?: string }>({});
  const [deleting, startDelete] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);
  const itemsRef = useRef(items);
  const alive = useRef(true);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // A mezőn kívülre ejtett fájlt a böngésző megnyitná (és elnavigálna): ezt megakadályozzuk.
  useEffect(() => {
    const stop = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => {
      window.removeEventListener("dragover", stop);
      window.removeEventListener("drop", stop);
    };
  }, []);

  const patch = useCallback((key: string, change: Partial<Item>) => {
    itemsRef.current = itemsRef.current.map((item) => (item.key === key ? { ...item, ...change } : item));
    if (alive.current) setItems(itemsRef.current);
  }, []);

  const add = (list: FileList | File[] | null) => {
    const incoming = [...(list ?? [])];
    if (!incoming.length) return;
    const next = [...itemsRef.current];
    for (const file of incoming) {
      const key = `${file.name}|${file.size}|${file.lastModified}`;
      if (next.some((item) => item.key === key)) continue;
      const problem = file.size === 0 ? "üres fájl (0 bájt)" : file.size > MAX_PROJECT_FILE_BYTES ? `túl nagy (${sizeLabel(file.size)}); egy fájl legfeljebb ${sizeLabel(MAX_PROJECT_FILE_BYTES)} lehet` : undefined;
      next.push({ key, file, status: problem ? "error" : "waiting", progress: 0, note: problem });
    }
    itemsRef.current = next;
    setItems(next);
    void run();
  };

  async function run() {
    if (running) return;
    setRunning(true);
    let sent = 0;
    try {
      for (;;) {
        const next = itemsRef.current.find((item) => item.status === "waiting");
        if (!next || !alive.current) break;
        patch(next.key, { status: "uploading", progress: 0, note: undefined });
        try {
          const id = await uploadInChunks(projectId, next.file, (progress) => patch(next.key, { progress }));
          patch(next.key, { status: "done", progress: 1, id });
          sent += 1;
        } catch (error) {
          patch(next.key, { status: "error", note: error instanceof Error ? error.message : "A feltöltés nem sikerült." });
        }
      }
    } finally {
      if (alive.current) {
        setRunning(false);
        if (sent) router.refresh();
      }
    }
  }

  const needle = query.trim().toLocaleLowerCase("hu");
  const shown = useMemo(() => (needle ? files.filter((file) => `${file.name} ${file.uploadedBy}`.toLocaleLowerCase("hu").includes(needle)) : files), [files, needle]);
  const existing = new Set(files.map((file) => file.id));
  const picked = selected.filter((id) => existing.has(id));
  const pickedFiles = files.filter((file) => picked.includes(file.id));
  const target = picked.length ? pickedFiles : files;
  const targetBytes = target.reduce((sum, file) => sum + file.size, 0);
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const zipHref = `/projektek/${projectId}/dokumentumok/zip${picked.length ? `?ids=${picked.join(",")}` : ""}`;
  const queue = items.filter((item) => item.status !== "done" || !existing.has(item.id ?? ""));

  return (
    <div className="space-y-6">
      {canUpload && (
        <section className="pg-panel rounded-3xl p-5 sm:p-6">
          <label
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              add(event.dataTransfer.files);
            }}
            onPaste={(event) => add(event.clipboardData.files)}
            className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-6 py-9 text-center transition ${
              dragging ? "scale-[1.01] border-volt bg-volt/10" : "border-white/15 hover:border-volt/45 hover:bg-white/3"
            }`}
          >
            <span className={`grid size-14 place-items-center rounded-2xl bg-volt/12 text-volt ring-1 ring-volt/25 transition ${dragging ? "scale-110" : ""}`}>
              <UploadCloud size={28} aria-hidden />
            </span>
            <span className="mt-1 font-display text-lg font-semibold">{dragging ? "Engedd el a fájlokat" : "Húzd ide a fájlokat, vagy kattints a tallózáshoz"}</span>
            <span className="max-w-xl text-xs leading-relaxed text-white/50">
              Bármilyen formátum feltölthető (PDF, Word, Excel, kép, videó, tömörített fájl…), egyszerre több is. Egy fájl legfeljebb {sizeLabel(MAX_PROJECT_FILE_BYTES)}. A projekt minden tagja látja és
              letöltheti.
            </span>
            <input
              ref={inputRef}
              type="file"
              multiple
              className="sr-only"
              onChange={(event) => {
                add(event.target.files);
                event.target.value = "";
              }}
            />
          </label>

          {queue.length > 0 && (
            <ul className="mt-4 divide-y divide-white/6 overflow-hidden rounded-2xl border border-white/8 bg-white/2">
              {queue.map((item) => (
                <li key={item.key} className="relative flex items-center gap-3 px-3.5 py-2.5">
                  {item.status === "uploading" && <span aria-hidden className="absolute inset-y-0 left-0 bg-volt/8 transition-[width] duration-300" style={{ width: `${Math.round(item.progress * 100)}%` }} />}
                  <span className={`relative grid size-9 shrink-0 place-items-center rounded-lg ${item.status === "done" ? "bg-volt/15 text-volt" : item.status === "error" ? "bg-red-500/12 text-red-300" : "bg-white/6 text-white/60"}`}>
                    {item.status === "uploading" ? <LoaderCircle size={17} aria-hidden className="animate-spin text-volt" /> : item.status === "done" ? <CircleCheck size={17} aria-hidden /> : item.status === "error" ? <CircleAlert size={17} aria-hidden /> : <FileUp size={17} aria-hidden />}
                  </span>
                  <div className="relative min-w-0 flex-1">
                    <p className="truncate text-sm font-medium" title={item.file.name}>
                      {item.file.name}
                    </p>
                    <p className={`text-xs [overflow-wrap:anywhere] ${item.status === "error" ? "text-red-300" : item.status === "done" ? "text-volt/80" : "text-white/45"}`}>
                      {sizeLabel(item.file.size)} ·{" "}
                      {item.status === "waiting" ? "feltöltésre vár" : item.status === "uploading" ? `feltöltés… ${Math.round(item.progress * 100)}%` : item.status === "done" ? "feltöltve" : (item.note ?? "hiba")}
                    </p>
                  </div>
                  {item.status === "error" && item.file.size > 0 && item.file.size <= MAX_PROJECT_FILE_BYTES && (
                    <button
                      type="button"
                      className={`relative ${buttonClass("secondary", "sm")}`}
                      onClick={() => {
                        patch(item.key, { status: "waiting", note: undefined });
                        void run();
                      }}
                    >
                      <RotateCcw size={14} aria-hidden /> Újra
                    </button>
                  )}
                  {item.status !== "uploading" && (
                    <button
                      type="button"
                      aria-label={`${item.file.name} eltávolítása a listáról`}
                      className="relative grid size-8 shrink-0 place-items-center rounded-lg text-white/40 transition hover:bg-white/8 hover:text-white"
                      onClick={() => {
                        itemsRef.current = itemsRef.current.filter((other) => other.key !== item.key);
                        setItems(itemsRef.current);
                      }}
                    >
                      <X size={15} aria-hidden />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {running && <p role="status" className="mt-3 text-sm text-white/55">Feltöltés folyamatban – ne zárd be az oldalt.</p>}
        </section>
      )}

      <section className="pg-panel rounded-3xl p-5 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold">
              Dokumentumok <span className="text-base font-normal text-white/40">({files.length})</span>
            </h2>
            <p className="text-xs text-white/45">{files.length ? `Összesen ${sizeLabel(totalBytes)} · a legújabb elöl` : "A projekt közös iratai egy helyen"}</p>
          </div>
          {files.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="relative">
                <Search size={15} aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-white/35" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Keresés név vagy feltöltő szerint"
                  aria-label="Keresés a dokumentumok között"
                  className="pg-field pg-input h-10 w-64 max-w-full rounded-xl pr-3 pl-9 text-sm text-white placeholder:text-white/30"
                />
              </span>
              <a href={zipHref} className={buttonClass("primary", "sm")}>
                <Download size={15} aria-hidden /> {picked.length ? `${picked.length} letöltése ZIP-ben` : "Összes letöltése ZIP-ben"}
              </a>
              {canManage && (
                <button type="button" className={buttonClass("secondary", "sm")} onClick={() => setSending(true)}>
                  <Send size={15} aria-hidden /> {picked.length ? `${picked.length} továbbküldése` : "Összes továbbküldése"}
                </button>
              )}
            </div>
          )}
        </div>

        <Feedback error={notice.error} message={notice.message} />

        {files.length === 0 ? (
          <div className="grid place-items-center rounded-2xl border border-dashed border-white/12 px-6 py-12 text-center">
            <span className="grid size-14 place-items-center rounded-2xl bg-volt/10 text-volt">
              <FileUp size={26} aria-hidden />
            </span>
            <p className="mt-4 font-display text-lg font-semibold">Még nincs feltöltött dokumentum</p>
            <p className="mt-1 max-w-md text-sm text-white/55">{canUpload ? "Húzd a fájlokat a fenti mezőbe: a projekt minden tagja látni fogja őket." : "Amint valaki feltölt egy dokumentumot, itt jelenik meg."}</p>
          </div>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-3 text-xs text-white/50">
              <span>Jelöld ki, amit egyben szeretnél letölteni vagy továbbküldeni; kijelölés nélkül az összes megy.</span>
              {picked.length < files.length ? (
                <button type="button" className="font-semibold text-volt hover:underline" onClick={() => setSelected(files.map((file) => file.id))}>
                  Mind kijelölése
                </button>
              ) : (
                <button type="button" className="font-semibold text-volt hover:underline" onClick={() => setSelected([])}>
                  Kijelölés törlése
                </button>
              )}
            </div>
            {shown.length === 0 && <p className="py-8 text-center text-sm text-white/50">Nincs a keresésnek megfelelő dokumentum.</p>}
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {shown.map((file) => {
                const checked = picked.includes(file.id);
                const mayDelete = canManage || (canUpload && file.uploaderId === selfId);
                const previewHref = `/projektek/${projectId}/dokumentumok/${file.id}`;
                const downloadHref = `/projektek/${projectId}/dokumentumok/fajl/${file.id}?letoltes=1`;
                return (
                  <li key={file.id} className={`pg-card group relative flex flex-col rounded-2xl p-4 ${checked ? "!border-volt/60 bg-volt/5" : ""}`}>
                    <label className="absolute top-3 right-3 grid size-7 cursor-pointer place-items-center rounded-lg border border-white/15 bg-ink-950/60 transition hover:border-volt/60">
                      <input
                        type="checkbox"
                        className="peer sr-only"
                        checked={checked}
                        onChange={() => setSelected(checked ? picked.filter((id) => id !== file.id) : [...picked, file.id])}
                        aria-label={`${file.name} kijelölése`}
                      />
                      <CircleCheck size={17} aria-hidden className={checked ? "text-volt" : "text-transparent"} />
                    </label>
                    <div className="flex items-start gap-3 pr-9">
                      <KindIcon kind={file.kind ?? kindOf(file.name)} />
                      <div className="min-w-0">
                        <Link href={hasPreview(file.kind) ? previewHref : downloadHref} prefetch={false} className="block truncate font-semibold hover:text-volt-bright" title={file.name}>
                          {file.name}
                        </Link>
                        <p className="text-xs text-white/45">
                          {KIND_LABEL[file.kind] ?? "Fájl"} · {sizeLabel(file.size)}
                        </p>
                      </div>
                    </div>
                    <p className="mt-3 flex-1 text-xs text-white/45">
                      {file.uploadedBy} · {stamp.format(new Date(file.uploadedAt))}
                    </p>
                    <div className="mt-3 flex items-center gap-1.5 border-t border-white/6 pt-3">
                      {hasPreview(file.kind) && (
                        <Link href={previewHref} className={buttonClass("secondary", "sm")}>
                          <Eye size={14} aria-hidden /> Megnyitás
                        </Link>
                      )}
                      <a href={downloadHref} className={buttonClass(hasPreview(file.kind) ? "ghost" : "secondary", "sm")}>
                        <Download size={14} aria-hidden /> Letöltés
                      </a>
                      {mayDelete && (
                        <button
                          type="button"
                          disabled={deleting}
                          aria-label={`${file.name} törlése`}
                          title="Törlés"
                          className="ml-auto grid size-9 place-items-center rounded-lg text-white/40 transition hover:bg-red-500/10 hover:text-red-200 disabled:opacity-40"
                          onClick={() => {
                            if (!window.confirm(`Biztosan törlöd ezt a dokumentumot?\n\n${file.name}`)) return;
                            startDelete(async () => {
                              const result = await deleteProjectFile(projectId, file.id).catch(() => ({ error: "A törlés nem sikerült. Próbáld újra." }) as FormState);
                              setNotice(result.error ? { error: result.error } : { message: `Törölve: ${file.name}` });
                              setSelected((current) => current.filter((id) => id !== file.id));
                              router.refresh();
                            });
                          }}
                        >
                          <Trash2 size={15} aria-hidden />
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      {sending && <ForwardDialog projectId={projectId} files={target} bytes={targetBytes} mailOn={mailOn} zipHref={zipHref} onClose={() => setSending(false)} />}
    </div>
  );
}

function ForwardDialog({ projectId, files, bytes, mailOn, zipHref, onClose }: { projectId: string; files: ProjectFileView[]; bytes: number; mailOn: boolean; zipHref: string; onClose: () => void }) {
  const [state, action, pending] = useActionState<FormState, FormData>(forwardProjectFiles, {});
  const { ref, onSubmit } = useKeepForm(action, state);
  const tooBig = bytes > MAX_MAIL_ATTACH_BYTES;
  const blocked = tooBig || !mailOn;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-ink-950/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Dokumentumok továbbküldése" onClick={(event) => event.target === event.currentTarget && onClose()}>
      <div className="pg-panel w-full max-w-lg rounded-3xl p-6">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-xl font-semibold">Továbbküldés e-mailben</h3>
            <p className="mt-1 text-sm text-white/55">
              {files.length} dokumentum · {sizeLabel(bytes)} · a levél mellékleteként
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Bezárás" className="grid size-9 place-items-center rounded-lg text-white/50 transition hover:bg-white/8 hover:text-white">
            <X size={18} aria-hidden />
          </button>
        </div>

        {state.ok ? (
          <div className="space-y-4 text-center">
            <span className="mx-auto grid size-14 place-items-center rounded-full bg-volt/15 text-volt">
              <CircleCheck size={28} aria-hidden />
            </span>
            <p className="text-sm text-white/80">{state.message}</p>
            <button type="button" onClick={onClose} className={buttonClass("primary")}>
              Rendben
            </button>
          </div>
        ) : (
          <form ref={ref} onSubmit={onSubmit} className="space-y-4">
            <input type="hidden" name="projectId" value={projectId} />
            {files.map((file) => (
              <input key={file.id} type="hidden" name="ids" value={file.id} />
            ))}
            {blocked && (
              <p className="rounded-xl border border-amber-300/25 bg-amber-300/8 px-3.5 py-3 text-sm text-amber-100">
                {tooBig
                  ? `Ez így ${sizeLabel(bytes)}, egy levélben legfeljebb ${sizeLabel(MAX_MAIL_ATTACH_BYTES)} fér el. Jelölj ki kevesebb dokumentumot, vagy töltsd le egyben ZIP-ben, és küldd el fájlmegosztón.`
                  : "A levélküldés nincs beállítva a szerveren. Töltsd le egyben ZIP-ben, és küldd el a saját leveleződből."}{" "}
                <a href={zipHref} className="font-semibold text-volt underline underline-offset-4">
                  Letöltés ZIP-ben
                </a>
              </p>
            )}
            <Label label="Címzettek" hint="Több címet vesszővel válassz el.">
              <Input name="to" type="text" required placeholder="pl. partner@ceg.hu, kollega@pannonguard.hu" autoComplete="off" disabled={blocked} />
            </Label>
            <Label label="Tárgy" hint="Üresen a projekt neve lesz.">
              <Input name="subject" maxLength={160} disabled={blocked} />
            </Label>
            <Label label="Üzenet" hint="Nem kötelező.">
              <Textarea name="message" rows={3} maxLength={3000} disabled={blocked} />
            </Label>
            <ul className="max-h-32 space-y-1 overflow-y-auto rounded-xl border border-white/8 bg-white/3 p-3 text-xs text-white/65 [scrollbar-width:thin]">
              {files.map((file) => (
                <li key={file.id} className="flex justify-between gap-3">
                  <span className="truncate">{file.name}</span>
                  <span className="shrink-0 text-white/40">{sizeLabel(file.size)}</span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-3">
              <button type="submit" disabled={pending || blocked} className={buttonClass("primary")}>
                {pending ? <LoaderCircle size={17} aria-hidden className="animate-spin" /> : <Send size={16} aria-hidden />} Küldés
              </button>
              <button type="button" onClick={onClose} className={buttonClass("ghost")}>
                Mégse
              </button>
              <Feedback error={state.error} />
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
