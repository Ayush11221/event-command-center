import { ApiError } from "../auth/errors.js";

export const DEFAULT_EMAIL_SUBJECT = "Your certificate for {{event_name}}";
export const DEFAULT_EMAIL_BODY = [
  "Hi {{recipient_name}},",
  "",
  "Thank you for attending {{event_name}}. Your official certificate ({{certificate_number}}) is attached as a PDF.",
  "",
  "Warm regards,",
  "{{organizer_name}}",
].join("\n");

const UNSAFE_SUBJECT = /[\p{Cc}\p{Cf}\r\n]/u;
const UNSAFE_BODY = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\p{Cf}]/u;

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function stripHeaderBreaks(value: string): string {
  return value.replaceAll(/[\r\n]+/g, " ").trim();
}

export function validateEmailSubject(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== "string") {
    throw new ApiError(400, "VALIDATION", "Invalid email subject", {
      details: { field: "email_subject" },
    });
  }
  const clean = raw.normalize("NFC").trim();
  if (!clean) return null;
  if (
    [...clean].length < 2 ||
    [...clean].length > 200 ||
    UNSAFE_SUBJECT.test(clean)
  ) {
    throw new ApiError(400, "VALIDATION", "Invalid email subject", {
      details: { field: "email_subject" },
    });
  }
  return clean;
}

export function validateEmailBody(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== "string") {
    throw new ApiError(400, "VALIDATION", "Invalid email body", {
      details: { field: "email_body" },
    });
  }
  const clean = raw
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .normalize("NFC")
    .trim();
  if (!clean) return null;
  if (
    [...clean].length < 5 ||
    [...clean].length > 2500 ||
    UNSAFE_BODY.test(clean)
  ) {
    throw new ApiError(400, "VALIDATION", "Invalid email body", {
      details: { field: "email_body" },
    });
  }
  return clean;
}

function applyPlaceholders(
  template: string,
  values: Record<
    "recipient_name" | "event_name" | "certificate_number" | "organizer_name",
    string
  >,
): string {
  return template.replace(
    /\{\{(recipient_name|event_name|certificate_number|organizer_name)\}\}/g,
    (_match, key: keyof typeof values) => values[key],
  );
}

export function renderCertificateEmail(input: {
  subject?: string | null;
  body?: string | null;
  recipientName: string;
  eventName: string;
  certificateNumber: string;
  organizerName: string;
}): { subject: string; text: string; html: string } {
  const plainValues = {
    recipient_name: input.recipientName,
    event_name: input.eventName,
    certificate_number: input.certificateNumber,
    organizer_name: input.organizerName,
  };
  const subjectTemplate = input.subject?.trim() || DEFAULT_EMAIL_SUBJECT;
  const bodyTemplate = input.body?.trim() || DEFAULT_EMAIL_BODY;

  const subject = stripHeaderBreaks(
    applyPlaceholders(subjectTemplate, plainValues),
  ).slice(0, 200);
  const text = applyPlaceholders(bodyTemplate, plainValues);

  // Escape user-authored body text BEFORE substituting escaped placeholder HTML,
  // preventing injection even when event/organizer names or paragraphs include "<" / "&".
  const escapedTemplate = escapeHtml(bodyTemplate);
  const htmlBody = applyPlaceholders(escapedTemplate, {
    recipient_name: `<strong>${escapeHtml(input.recipientName)}</strong>`,
    event_name: `<strong>${escapeHtml(input.eventName)}</strong>`,
    certificate_number: `<code style="font-family:monospace;background:#f4f4f5;padding:2px 6px;border-radius:4px;">${escapeHtml(input.certificateNumber)}</code>`,
    organizer_name: escapeHtml(input.organizerName),
  });

  const paragraphs = htmlBody
    .split(/\n{2,}/)
    .map(
      (block) =>
        `<p style="margin:0 0 14px;line-height:1.6;color:#27272a;font-size:15px;">${block.replaceAll("\n", "<br>")}</p>`,
    )
    .join("");

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden;">
    <div style="padding:22px 28px;border-bottom:1px solid #e4e4e7;background:#fafafa;">
      <div style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#71717a;font-weight:600;">Official Certificate</div>
      <div style="margin-top:6px;font-size:18px;font-weight:600;color:#09090b;">${escapeHtml(input.eventName)}</div>
    </div>
    <div style="padding:26px 28px;">
      ${paragraphs}
      <div style="margin-top:20px;padding:12px 14px;background:#fafafa;border:1px solid #e4e4e7;border-radius:8px;font-size:13px;color:#52525b;">
        Your signed certificate PDF is attached to this email.<br>
        Certificate ID: <span style="font-family:monospace;color:#18181b;">${escapeHtml(input.certificateNumber)}</span>
      </div>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#71717a;">
      Sent by ${escapeHtml(input.organizerName)} via Event Command Center
    </div>
  </div>
</body>
</html>`;

  return { subject, text, html };
}

export function buildFailureAlertEmail(input: {
  eventName: string;
  scopeLabel: string;
  failedCount: number;
  failureSummary: { code: string; count: number }[];
  studioUrl: string;
}): { subject: string; text: string; html: string } {
  const safeEvent = stripHeaderBreaks(input.eventName);
  const subject =
    `Certificate delivery alert: ${input.failedCount} failed for ${safeEvent}`.slice(
      0,
      200,
    );
  const lines = input.failureSummary.map(
    (row) => `- ${row.code}: ${row.count}`,
  );
  const text = [
    `Certificate distribution reported ${input.failedCount} failed or incomplete ${input.scopeLabel} for "${input.eventName}".`,
    "",
    "Failure breakdown (no participant PII is stored or included in alerts):",
    ...lines,
    "",
    `Review and retry affected certificates in Certificate Studio: ${input.studioUrl}`,
  ].join("\n");

  const htmlRows = input.failureSummary
    .map(
      (row) =>
        `<tr><td style="padding:8px 12px;border-bottom:1px solid #e4e4e7;font-family:monospace;font-size:13px;color:#18181b;">${escapeHtml(row.code)}</td><td style="padding:8px 12px;border-bottom:1px solid #e4e4e7;text-align:right;font-weight:600;color:#b91c1c;">${row.count}</td></tr>`,
    )
    .join("");

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden;">
    <div style="padding:20px 26px;background:#fef2f2;border-bottom:1px solid #fecaca;">
      <div style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#b91c1c;font-weight:600;">Distribution Failure Alert</div>
      <div style="margin-top:6px;font-size:18px;font-weight:600;color:#09090b;">${escapeHtml(input.eventName)}</div>
    </div>
    <div style="padding:24px 26px;">
      <p style="margin:0 0 16px;line-height:1.6;color:#27272a;font-size:15px;">
        <strong>${input.failedCount}</strong> ${escapeHtml(input.scopeLabel)} could not be completed automatically. Affected attendees can still download their certificates directly from their registration portal, or you can retry email delivery from Certificate Studio.
      </p>
      <table style="width:100%;border-collapse:collapse;border:1px solid #e4e4e7;border-radius:8px;overflow:hidden;margin-bottom:20px;">
        <thead><tr style="background:#fafafa;"><th style="padding:8px 12px;text-align:left;font-size:12px;color:#71717a;">Reason code</th><th style="padding:8px 12px;text-align:right;font-size:12px;color:#71717a;">Count</th></tr></thead>
        <tbody>${htmlRows}</tbody>
      </table>
      <a href="${escapeHtml(input.studioUrl)}" style="display:inline-block;padding:10px 18px;background:#18181b;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">Open Certificate Studio</a>
    </div>
  </div>
</body>
</html>`;

  return { subject, text, html };
}
