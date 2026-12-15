"use server";

import { ObjectId } from "mongodb";
import { revalidatePath } from "next/cache";
import { takeQuota } from "@/lib/assistant";
import { emails, longText, text, type FormState } from "@/lib/form";
import { MAIL_LOGO_BASE64 } from "@/lib/mail-logo";
import { mailAvailable, sendMail } from "@/lib/mail";
import { deleteProjectFiles, projectFilesCol, readFileBuffer } from "@/lib/project-files";
import { MAX_MAIL_ATTACH_BYTES, sizeLabel } from "@/lib/project-files-meta";
import { can, logActivity, projectAccess } from "@/lib/projects";
import { requireUser } from "@/lib/session";

const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const ids = (raw: unknown) => (Array.isArray(raw) ? raw : []).filter((value): value is string => typeof value === "string" && /^[0-9a-f]{24}$/i.test(value)).map((value) => new ObjectId(value));

/** Dokumentum törlése: a saját feltöltését bárki, másét csak a projektvezető törölheti. */
export async function deleteProjectFile(projectId: string, fileId: string): Promise<FormState> {
  const user = await requireUser();
  const access = await projectAccess(user, projectId);
  if (!access) return { error: "A projekt nem található." };
  const [target] = ids([fileId]);
  const file = target ? await (await projectFilesCol()).findOne({ _id: target, projectId: access.project._id }, { projection: { name: 1, uploadedBy: 1 } }) : null;
  if (!file) return { error: "A dokumentum nem található (lehet, hogy közben törölték)." };
  const own = file.uploadedBy.equals(user.oid) && can.contribute(access.role);
  if (!own && !can.manage(access.role)) return { error: "Más dokumentumát csak a projektvezető törölheti." };
  await deleteProjectFiles(access.project._id, [file._id]);
  await logActivity(access.project._id, user.oid, `${user.name} törölte: „${file.name}”`);
  revalidatePath(`/projektek/${projectId}`);
  return { ok: true, message: "Törölve." };
}

/**
 * A kijelölt (vagy az összes) dokumentum továbbküldése egy levélben, csatolmányként. Külső címre megy ki adat, ezért
 * csak a projektvezető küldhet, óránként korlátozott számban; a levél válaszcíme a küldő.
 */
export async function forwardProjectFiles(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  const access = await projectAccess(user, projectId);
  if (!access) return { error: "A projekt nem található." };
  if (!can.manage(access.role)) return { error: "Dokumentumot e-mailben csak a projektvezető küldhet tovább. ZIP-ben bármelyik tag letöltheti." };
  if (!mailAvailable()) return { error: "A levélküldés nincs beállítva a szerveren. Töltsd le ZIP-ben, és küldd el a saját leveleződből." };

  const recipients = emails(text(formData, "to", 600));
  if (recipients.invalid.length) return { error: `Hibás e-mail-cím: ${recipients.invalid.join(", ")}` };
  if (!recipients.valid.length) return { error: "Adj meg legalább egy címzettet." };
  if (recipients.valid.length > 10) return { error: "Egyszerre legfeljebb 10 címzett adható meg." };
  const subject = text(formData, "subject", 160) || `${access.project.name} – dokumentumok`;
  const message = longText(formData, "message", 3000);

  const picked = ids(formData.getAll("ids"));
  const files = await (await projectFilesCol())
    .find({ projectId: access.project._id, ...(picked.length && { _id: { $in: picked } }) }, { projection: { text: 0 } })
    .sort({ uploadedAt: 1 })
    .toArray();
  if (!files.length) return { error: "Nincs küldhető dokumentum." };
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > MAX_MAIL_ATTACH_BYTES) {
    return { error: `A kijelölt dokumentumok együtt ${sizeLabel(total)}; egy levélben legfeljebb ${sizeLabel(MAX_MAIL_ATTACH_BYTES)} küldhető. Jelölj ki kevesebbet, vagy töltsd le ZIP-ben.` };
  }
  if (!(await takeQuota(user.id, "forward", 10))) return { error: "Az elmúlt órában már sok levelet küldtél innen. Próbáld újra később." };

  const attachments = await Promise.all(files.map(async (file) => ({ filename: file.name, content: await readFileBuffer(file._id), contentType: file.contentType })));
  const list = files.map((file) => `• ${file.name} (${sizeLabel(file.size)})`).join("\n");
  const plain = `${message ? `${message}\n\n` : ""}Csatolva ${files.length} dokumentum a(z) „${access.project.name}” projektből:\n${list}\n\nKüldte: ${user.name} (${user.email})\nPannonGuard · Rendkívüli projekt`;
  const html = `<!doctype html><html lang="hu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"></head>
<body style="margin:0;padding:0;background:#f3f5ee;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f3f5ee;"><tr><td align="center" style="padding:32px 14px;">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;">
<tr><td style="background:#0b100c;border-radius:22px 22px 0 0;padding:34px 32px 26px;text-align:center;">
<img src="cid:pannonguard-logo" width="60" alt="PannonGuard" style="display:block;margin:0 auto 14px;width:60px;height:auto;border:0;">
<div style="font:600 11px/1 Arial,sans-serif;letter-spacing:4px;text-transform:uppercase;color:#c6f432;">PannonGuard · Rendkívüli projekt</div>
<div style="height:14px;line-height:14px;font-size:0;">&nbsp;</div>
<div style="font:400 26px/1.25 Georgia,serif;color:#ffffff;">${files.length} dokumentum érkezett</div></td></tr>
<tr><td height="5" style="height:5px;line-height:5px;font-size:0;background:linear-gradient(90deg,#c6f432,#ff3d8b);background-color:#c6f432;">&nbsp;</td></tr>
<tr><td style="background:#ffffff;padding:30px 32px 14px;font:400 15px/1.65 Arial,sans-serif;color:#1d2418;">
${message ? `<p style="margin:0 0 18px;padding:12px 14px;border-left:3px solid #ff3d8b;background:#fff5f9;color:#3a2230;">${esc(message).replace(/\n/g, "<br>")}</p>` : ""}
<p style="margin:0 0 12px;"><strong>${esc(user.name)}</strong> a következő dokumentumokat küldi a(z) <strong>${esc(access.project.emoji)} ${esc(access.project.name)}</strong> projektből (a levél mellékleteként):</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #dfe6cf;border-radius:14px;border-collapse:separate;margin:0 0 20px;">
${files.map((file, index) => `<tr><td style="padding:10px 16px;${index ? "border-top:1px solid #e9efdc;" : ""}font:600 14px/1.4 Arial,sans-serif;color:#0b100c;word-break:break-word;">${esc(file.name)}</td><td align="right" style="padding:10px 16px;${index ? "border-top:1px solid #e9efdc;" : ""}font:400 12px/1.4 Arial,sans-serif;color:#5d6652;white-space:nowrap;">${sizeLabel(file.size)}</td></tr>`).join("")}
</table>
<p style="margin:0 0 20px;font-size:13px;color:#5d6652;">Erre a levélre válaszolva a válasz közvetlenül a küldőhöz (${esc(user.email)}) megy.</p></td></tr>
<tr><td style="background:#f7faee;border-radius:0 0 22px 22px;padding:18px 32px;border-top:1px solid #e3ead3;font:400 12px/1.6 Arial,sans-serif;color:#5d6652;">PannonGuard Biztonsági Szolgáltató Zrt. · Küldve a PannonGuard Komplex rendszer Rendkívüli projekt moduljából.</td></tr>
</table></td></tr></table></body></html>`;

  const failure = await sendMail({
    to: recipients.valid,
    replyTo: user.email,
    subject,
    text: plain,
    html,
    attachments: [...attachments, { filename: "pannonguard.png", content: Buffer.from(MAIL_LOGO_BASE64, "base64"), contentType: "image/png", cid: "pannonguard-logo" }],
  });
  if (failure) return { error: `${failure} Töltsd le ZIP-ben, és küldd el a saját leveleződből.` };
  await logActivity(access.project._id, user.oid, `${user.name} továbbküldött ${files.length} dokumentumot e-mailben: ${recipients.valid.join(", ")}`);
  revalidatePath(`/projektek/${projectId}`);
  return { ok: true, message: `Elküldve ${files.length} dokumentum: ${recipients.valid.join(", ")}.` };
}
