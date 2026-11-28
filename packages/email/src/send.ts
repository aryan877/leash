import { render } from "@react-email/components";
import { createTransport, type Transporter } from "nodemailer";
import type { ReactElement } from "react";
import { Resend } from "resend";

export interface OutgoingEmail {
  to: string | string[];
  subject: string;
  react: ReactElement;
  replyTo?: string;
}

const from = () => process.env.LEASH_EMAIL_FROM ?? "Leash <noreply@leash.local>";

let smtp: Transporter | undefined;

/**
 * Renders a React Email template and sends it with Resend when RESEND_API_KEY is set, otherwise
 * over SMTP (LEASH_SMTP_URL, Mailpit at smtp://localhost:1025 by default).
 */
export async function sendEmail(
  email: OutgoingEmail,
): Promise<{ id?: string; via: "resend" | "smtp" }> {
  const html = await render(email.react);
  const text = await render(email.react, { plainText: true });
  const key = process.env.RESEND_API_KEY;
  if (key) {
    const { data, error } = await new Resend(key).emails.send({
      from: from(),
      to: email.to,
      subject: email.subject,
      html,
      text,
      replyTo: email.replyTo,
    });
    if (error) throw new Error(`Resend refused the email: ${error.message}`);
    return { id: data?.id, via: "resend" };
  }
  smtp ??= createTransport(process.env.LEASH_SMTP_URL ?? "smtp://localhost:1025");
  const info = await smtp.sendMail({
    from: from(),
    to: email.to,
    subject: email.subject,
    html,
    text,
    replyTo: email.replyTo,
  });
  return { id: info.messageId, via: "smtp" };
}
