import type { FoundationConfig } from "../../config/foundation.js";
import { createBrevoEmailSender } from "../email/brevo.js";
import type {
  CertificateSendInput,
  CertificateSender,
  DetailedSendResult,
} from "./sender.js";

export function createBrevoSender(config: FoundationConfig): CertificateSender {
  const email = createBrevoEmailSender(config);
  const sendDetailed = async (
    input: CertificateSendInput,
  ): Promise<DetailedSendResult> => {
    if (!email.available()) return { outcome: "FAILED" };
    try {
      return await email.sendWithResult({
        recipient: input.recipient,
        subject: input.subject ?? "Your event certificate",
        text: input.text ?? "Your issued event certificate is attached.",
        ...(input.html ? { html: input.html } : {}),
        ...(input.replyTo ? { replyTo: input.replyTo } : {}),
        attachments: [
          {
            name: `certificate-${input.certificateNumber}.pdf`,
            content: Buffer.from(input.pdf).toString("base64"),
          },
        ],
        // Brevo assigns Message-ID itself; this correlates the durable attempt.
        headers: {
          "X-Mailin-custom": `certificate-attempt:${input.attemptId}`,
        },
      });
    } catch {
      return { outcome: "FAILED" };
    }
  };
  return {
    sendDetailed,
    async send(input) {
      return (await sendDetailed(input)).outcome;
    },
  };
}
