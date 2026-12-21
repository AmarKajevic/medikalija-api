import { test } from "node:test";
import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { isMailEnabled, sendMail, setMailTransport } from "../../utils/mailer.js";

const KEYS = ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM", "GMAIL_USER", "GMAIL_APP_PASSWORD", "MAIL_FROM_NAME"];

test("SMTP sopstvenog domena: šalje sa SMTP_FROM adrese i ima prednost nad Gmailom", async () => {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  try {
    for (const k of KEYS) delete process.env[k];
    assert.equal(isMailEnabled(), false);
    Object.assign(process.env, {
      SMTP_HOST: "mail.example.rs",
      SMTP_PORT: "465",
      SMTP_SECURE: "true",
      SMTP_USER: "dom@example.rs",
      SMTP_PASSWORD: "tajna",
      SMTP_FROM: "dom@example.rs",
      GMAIL_USER: "drugi@gmail.com",
      GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop",
    });
    process.env.SMTP_PASSWORD = "";
    assert.equal(isMailEnabled(), true, "bez SMTP lozinke radi Gmail");
    process.env.SMTP_PASSWORD = "tajna";
    const sent: nodemailer.SendMailOptions[] = [];
    const fake = nodemailer.createTransport({ jsonTransport: true });
    const orig = fake.sendMail.bind(fake);
    fake.sendMail = ((opts: nodemailer.SendMailOptions) => (sent.push(opts), orig(opts))) as typeof fake.sendMail;
    setMailTransport(fake);
    assert.equal(await sendMail({ to: "a@b.rs", subject: "s", html: "<p>h</p>", text: "h" }), true);
    assert.equal(sent[0].from, '"Dom Medikalija" <dom@example.rs>');
  } finally {
    setMailTransport(null);
    for (const k of KEYS) (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]));
  }
});
