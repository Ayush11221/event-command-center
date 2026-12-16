import nodemailer from "nodemailer";
import type { FoundationConfig } from "../../config/foundation.js";
import { createBrevoSender } from "./brevo-sender.js";
import {
  createBrevoEmailSender,
  type EmailSendDetailedResult,
  type EmailSendOutcome,
} from "../email/brevo.js";

export type SendOutcome = EmailSendOutcome;
export type DetailedSendResult = EmailSendDetailedResult;

export interface CertificateSendInput {
  attemptId: string;
  recipient: string;
  certificateNumber: string;
  pdf: Uint8Array;
  subject?: string;
  text?: string;
  html?: string;
  replyTo?: { email: string; name?: string };
}

export interface CertificateSender {
  send(input: CertificateSendInput): Promise<SendOutcome>;
  sendDetailed?(input: CertificateSendInput): Promise<DetailedSendResult>;
}

export interface AlertEmailTransport {
  send(input: {
    recipient: string;
    subject: string;
    text: string;
    html?: string;
  }): Promise<SendOutcome>;
}

export function smtpFailure(error: unknown): SendOutcome {
  const row = error as {
    responseCode?: number;
    command?: string;
    code?: string;
  };
  // An explicit SMTP rejection is definite. Timeouts/disconnects are ambiguous.
  return typeof row?.responseCode === "number" &&
    row.responseCode >= 400 &&
    row.responseCode < 600
    ? "FAILED"
    : "UNKNOWN";
}

function createSmtpTransporter(config: FoundationConfig) {
  return config.smtpUrl
    ? nodemailer.createTransport({
        url: config.smtpUrl,
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 10000,
        pool: false,
      } as import("nodemailer/lib/smtp-transport/index.js").Options)
    : null;
}

export function createCertificateSender(
  config: FoundationConfig,
): CertificateSender {
  if (config.emailTransport === "brevo_api") return createBrevoSender(config);
  const smtp = createSmtpTransporter(config);
  const sendDetailed = async (
    input: CertificateSendInput,
  ): Promise<DetailedSendResult> => {
    if (!smtp || !config.smtpFrom) return { outcome: "FAILED" };
    try {
      const result = await smtp.sendMail({
        from: config.smtpFrom,
        to: input.recipient,
        messageId: `<certificate-${input.attemptId}@event-command-center.invalid>`,
        subject: input.subject ?? "Your event certificate",
        text: input.text ?? "Your issued event certificate is attached.",
        ...(input.html ? { html: input.html } : {}),
        ...(input.replyTo
          ? {
              replyTo: input.replyTo.name
                ? `${input.replyTo.name} <${input.replyTo.email}>`
                : input.replyTo.email,
            }
          : {}),
        attachments: [
          {
            filename: `certificate-${input.certificateNumber}.pdf`,
            content: Buffer.from(input.pdf),
            contentType: "application/pdf",
          },
        ],
      });
      return { outcome: result.accepted?.length === 1 ? "SENT" : "FAILED" };
    } catch (error) {
      const code = (error as { responseCode?: number })?.responseCode;
      if (code === 429) {
        return { outcome: "FAILED", statusCode: 429, retryAfterMs: 15_000 };
      }
      return { outcome: smtpFailure(error), statusCode: code };
    }
  };
  return {
    sendDetailed,
    async send(input) {
      return (await sendDetailed(input)).outcome;
    },
  };
}

export function createAlertEmailTransport(
  config: FoundationConfig,
): AlertEmailTransport {
  if (config.emailTransport === "brevo_api") {
    const brevo = createBrevoEmailSender(config);
    return {
      async send(input) {
        return brevo.send({
          recipient: input.recipient,
          subject: input.subject,
          text: input.text,
          ...(input.html ? { html: input.html } : {}),
        });
      },
    };
  }
  const smtp = createSmtpTransporter(config);
  return {
    async send(input) {
      if (!smtp || !config.smtpFrom) return "FAILED";
      try {
        const result = await smtp.sendMail({
          from: config.smtpFrom,
          to: input.recipient,
          subject: input.subject,
          text: input.text,
          ...(input.html ? { html: input.html } : {}),
        });
        return result.accepted?.length === 1 ? "SENT" : "FAILED";
      } catch (error) {
        return smtpFailure(error);
      }
    },
  };
}
