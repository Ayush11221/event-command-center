import { Mail, Pencil } from "lucide-react";

export const STUDIO_DEFAULT_EMAIL_SUBJECT =
  "Your certificate for {{event_name}}";
export const STUDIO_DEFAULT_EMAIL_BODY = [
  "Hi {{recipient_name}},",
  "",
  "Thank you for attending {{event_name}}. Your official certificate ({{certificate_number}}) is attached as a PDF.",
  "",
  "Warm regards,",
  "{{organizer_name}}",
].join("\n");

interface Props {
  emailSubject: string;
  emailBody: string;
  replyToOrganizer: boolean;
  sampleRecipientName: string;
  eventName: string;
  organizerName: string;
  onChangeReplyTo: (next: boolean) => void;
  onOpenComposer: () => void;
}

export function EmailMessageComposer({
  emailSubject,
  emailBody,
  replyToOrganizer,
  sampleRecipientName,
  eventName,
  organizerName,
  onChangeReplyTo,
  onOpenComposer,
}: Props) {
  const applyPreviewVars = (tpl: string) =>
    tpl
      .replaceAll("{{recipient_name}}", sampleRecipientName || "Attendee")
      .replaceAll("{{event_name}}", eventName || "Event")
      .replaceAll("{{certificate_number}}", "CERT-9F3A-2026")
      .replaceAll("{{organizer_name}}", organizerName || "Event Organizer");

  const resolvedSubject = applyPreviewVars(
    emailSubject.trim() || STUDIO_DEFAULT_EMAIL_SUBJECT,
  );
  const resolvedParagraphs = applyPreviewVars(
    emailBody.trim() || STUDIO_DEFAULT_EMAIL_BODY,
  ).split(/\n{2,}/);

  return (
    <section
      className="certificate-panel cert-email-composer"
      aria-label="Email delivery message composer"
    >
      <div className="cert-email-composer-head cert-step-header-row">
        <div className="cert-panel-header">
          <h2>3. Personalize Delivery Email</h2>
          <p>
            Open the full email composer to customize your subject, message, and
            Reply-To header alongside each attached PDF certificate.
          </p>
        </div>
        <button
          type="button"
          className="v3-btn v3-btn-sm v3-btn-outline cert-edit-email-btn"
          onClick={onOpenComposer}
        >
          <Pencil size={14} aria-hidden="true" />
          <span>Write / edit email</span>
        </button>
      </div>

      <div className="cert-email-preview-card" aria-label="Email preview">
        <div className="cert-email-preview-head">
          <Mail aria-hidden="true" className="size-4" />
          <strong>Inbox preview:</strong>
          <span>{resolvedSubject}</span>
        </div>
        <div className="cert-email-preview-body">
          {resolvedParagraphs.map((para, idx) => (
            <p key={idx}>{para}</p>
          ))}
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "8px",
              alignItems: "center",
              marginTop: "8px",
            }}
          >
            <span className="cert-meta-chip">
              Attachment: certificate-CERT-9F3A-2026.pdf
            </span>
            {replyToOrganizer && (
              <span className="cert-meta-chip">
                Reply-To: Verified organizer email
              </span>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
