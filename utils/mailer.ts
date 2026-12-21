// Slanje mejlova (pozivnice, nova lozinka) sa naloga doma.
// SMTP (sopstveni domen, npr. mail.medikalija.rs): SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASSWORD, SMTP_FROM
// (i SMTP_TLS_SERVERNAME kad je SMTP_HOST IP adresa servera).
// Gmail: GMAIL_USER (npr. dommedikalija@gmail.com) + GMAIL_APP_PASSWORD (lozinka za aplikaciju).
// Alternativa: RESEND_API_KEY + MAIL_FROM (sopstveni domen).
// Bez toga mejl se ne šalje — admin tada kopira link iz aplikacije i prosleđuje ga.
import nodemailer from "nodemailer";

const gmailUser = () => process.env.GMAIL_USER?.trim();
// Google prikazuje lozinku za aplikaciju u grupama od po 4 slova sa razmacima
const gmailPassword = () => process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "");
const smtpUser = () => process.env.SMTP_USER?.trim();
const useSmtp = () => !!process.env.SMTP_HOST?.trim() && !!smtpUser() && !!process.env.SMTP_PASSWORD;
const useGmail = () => !useSmtp() && !!gmailUser() && !!gmailPassword();
const useResend = () => !!process.env.RESEND_API_KEY && !!process.env.MAIL_FROM;

export const isMailEnabled = () => useSmtp() || useGmail() || useResend();

/** Pošiljalac: "Dom Medikalija <dommedikalija@gmail.com>" */
function sender(): string {
  const address = useSmtp() ? process.env.SMTP_FROM?.trim() || smtpUser() : useGmail() ? gmailUser() : null;
  if (!address) return process.env.MAIL_FROM!;
  const name = process.env.MAIL_FROM_NAME?.trim() || "Dom Medikalija";
  return `"${name.replace(/"/g, "")}" <${address}>`;
}

let transport: nodemailer.Transporter | null = null;
function smtpTransport() {
  const port = Number(process.env.SMTP_PORT) || 465;
  const secureEnv = process.env.SMTP_SECURE?.trim().toLowerCase();
  const secure = secureEnv ? secureEnv === "true" || secureEnv === "1" : port === 465;
  // SMTP_TLS_SERVERNAME: kad se server zove drugačije od imena na sertifikatu (npr. SMTP_HOST je IP adresa
  // jer mail.domen ide preko Cloudflare-a); sertifikat se i dalje proverava, samo za to ime.
  const servername = process.env.SMTP_TLS_SERVERNAME?.trim();
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST!.trim(),
    port,
    secure,
    auth: { user: smtpUser(), pass: process.env.SMTP_PASSWORD },
    ...(servername ? { tls: { servername } } : {}),
    // Kratko čekanje: bolje brza poruka "mejl nije poslat" nego da Vercel prekine zahtev
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}
const mailTransport = () =>
  (transport ??= useSmtp() ? smtpTransport() : nodemailer.createTransport({ service: "gmail", auth: { user: gmailUser(), pass: gmailPassword() } }));

/** Za testove: zamena SMTP/Gmail veze (null = prava veza) */
export function setMailTransport(t: nodemailer.Transporter | null) {
  transport = t;
}

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export async function sendMail({ to, subject, html, text, attachments = [] }: { to: string; subject: string; html: string; text: string; attachments?: MailAttachment[] }): Promise<boolean> {
  if (!isMailEnabled()) return false;
  try {
    if (useSmtp() || useGmail()) {
      await mailTransport().sendMail({ from: sender(), to, subject, html, text, attachments });
      return true;
    }
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: sender(),
        to,
        subject,
        html,
        text,
        ...(attachments.length ? { attachments: attachments.map((a) => ({ filename: a.filename, content: a.content.toString("base64") })) } : {}),
      }),
    });
    if (!res.ok) console.error("Mejl nije poslat:", res.status, await res.text().catch(() => ""));
    return res.ok;
  } catch (err) {
    console.error("Mejl nije poslat:", err);
    return false;
  }
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Jednostavan mejl sa jednim dugmetom (radi i u starim mejl klijentima). `note` = lična poruka pošiljaoca */
export function linkEmail({ facility, greeting, body, action, url, footer, note = "" }: { facility: string; greeting: string; body: string; action: string; url: string; footer: string; note?: string }) {
  const html = `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Arial,sans-serif;color:#18181b">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table width="480" cellpadding="0" cellspacing="0" style="max-width:480px;background:#fff;border-radius:12px;padding:32px">
<tr><td style="font-size:14px;color:#71717a">${escape(facility)}</td></tr>
<tr><td style="padding-top:16px;font-size:16px">${escape(greeting)}</td></tr>
<tr><td style="padding-top:12px;font-size:15px;line-height:1.5">${escape(body)}</td></tr>
${note ? `<tr><td style="padding-top:12px;font-size:15px;line-height:1.5;white-space:pre-line;border-left:3px solid #d4d4d8;padding-left:12px">${escape(note)}</td></tr>` : ""}
<tr><td style="padding-top:24px"><a href="${escape(url)}" style="display:inline-block;background:#2c712e;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold">${escape(action)}</a></td></tr>
<tr><td style="padding-top:24px;font-size:12px;color:#71717a;line-height:1.5">${escape(footer)}<br>${escape(url)}</td></tr>
</table></td></tr></table></body></html>`;
  const text = `${greeting}\n\n${body}${note ? `\n\n${note}` : ""}\n\n${action}: ${url}\n\n${footer}`;
  return { html, text };
}
