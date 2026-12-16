import { useEffect, useRef, useState } from "react";
import { Check, Mail, RotateCcw, X } from "lucide-react";
import {
  STUDIO_DEFAULT_EMAIL_BODY,
  STUDIO_DEFAULT_EMAIL_SUBJECT,
} from "./EmailMessageComposer";

interface EmailComposerModalProps {
  open: boolean;
  initialSubject: string;
  initialBody: string;
  initialReplyTo: boolean;
  sampleRecipientName: string;
  eventName: string;
  organizerName: string;
  onSave: (next: {
    emailSubject: string;
    emailBody: string;
    replyToOrganizer: boolean;
  }) => void;
  onClose: () => void;
}

const TOKENS = [
  { token: "{{recipient_name}}", label: "Recipient name" },
  { token: "{{event_name}}", label: "Event name" },
  { token: "{{certificate_number}}", label: "Certificate ID" },
  { token: "{{organizer_name}}", label: "Organizer name" },
] as const;

export function EmailComposerModal({
  open,
  initialSubject,
  initialBody,
  initialReplyTo,
  sampleRecipientName,
  eventName,
  organizerName,
  onSave,
  onClose,
}: EmailComposerModalProps) {
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState(initialBody);
  const [replyTo, setReplyTo] = useState(initialReplyTo);

  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setSubject(initialSubject);
    setBody(initialBody);
    setReplyTo(initialReplyTo);
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const timer = window.setTimeout(() => subjectRef.current?.focus(), 20);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
      previousFocusRef.current?.focus?.();
    };
  }, [open, initialSubject, initialBody, initialReplyTo, onClose]);

  if (!open) return null;

  const insertToken = (token: string) => {
    const el = bodyRef.current;
    if (
      el &&
      typeof el.selectionStart === "number" &&
      typeof el.selectionEnd === "number"
    ) {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = `${body.slice(0, start)}${token}${body.slice(end)}`;
      setBody(next);
      window.requestAnimationFrame(() => {
        el.focus();
        const cursor = start + token.length;
        el.setSelectionRange(cursor, cursor);
      });
      return;
    }
    setBody((prev) => (prev ? `${prev} ${token}` : token));
  };

  const applyVars = (tpl: string) =>
    tpl
      .replaceAll("{{recipient_name}}", sampleRecipientName || "Attendee")
      .replaceAll("{{event_name}}", eventName || "Event")
      .replaceAll("{{certificate_number}}", "CERT-9F3A-2026")
      .replaceAll("{{organizer_name}}", organizerName || "Event Organizer");

  const resolvedSubject = applyVars(
    subject.trim() || STUDIO_DEFAULT_EMAIL_SUBJECT,
  );
  const resolvedParagraphs = applyVars(
    body.trim() || STUDIO_DEFAULT_EMAIL_BODY,
  ).split(/\n{2,}/);

  return (
    <div
      className="cert-modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="cert-email-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cert-email-modal-title"
      >
        <header className="cert-font-modal-head">
          <div>
            <span className="team-kicker">DELIVERY EMAIL COMPOSER</span>
            <h2 id="cert-email-modal-title">
              Write &amp; customize delivery email
            </h2>
          </div>
          <button
            type="button"
            className="secondary-button cert-modal-close"
            onClick={onClose}
            aria-label="Close email editor"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </header>

        <div className="cert-email-fields cert-email-modal-body">
          <div>
            <label htmlFor="cert-modal-email-subject">Email subject</label>
            <input
              ref={subjectRef}
              id="cert-modal-email-subject"
              type="text"
              maxLength={200}
              value={subject}
              placeholder={STUDIO_DEFAULT_EMAIL_SUBJECT}
              onChange={(event) => setSubject(event.target.value)}
            />
          </div>

          <div>
            <div className="cert-label-with-chips">
              <label htmlFor="cert-modal-email-body">Email paragraph</label>
              <div
                className="cert-token-chips"
                aria-label="Insert email placeholder"
              >
                {TOKENS.map((item) => (
                  <button
                    key={item.token}
                    type="button"
                    className="specimen-pill"
                    onClick={() => insertToken(item.token)}
                  >
                    + {item.label}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              ref={bodyRef}
              id="cert-modal-email-body"
              rows={9}
              className="cert-email-modal-textarea"
              maxLength={2500}
              value={body}
              placeholder={STUDIO_DEFAULT_EMAIL_BODY}
              onChange={(event) => setBody(event.target.value)}
            />
          </div>

          <label className="cert-checkbox-row">
            <input
              type="checkbox"
              checked={replyTo}
              onChange={(event) => setReplyTo(event.target.checked)}
            />
            <span>
              Set Reply-To header to my verified organizer email so attendees
              can reply directly
            </span>
          </label>

          <div
            className="cert-email-preview-card"
            aria-label="Email live preview"
          >
            <div className="cert-email-preview-head">
              <Mail aria-hidden="true" className="size-4" />
              <strong>Inbox preview:</strong>
              <span>{resolvedSubject}</span>
            </div>
            <div className="cert-email-preview-body">
              {resolvedParagraphs.map((para, idx) => (
                <p key={idx}>{para}</p>
              ))}
              <span className="cert-meta-chip">
                Attachment: certificate-CERT-9F3A-2026.pdf
              </span>
            </div>
          </div>
        </div>

        <footer className="cert-modal-footer">
          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              setSubject(STUDIO_DEFAULT_EMAIL_SUBJECT);
              setBody(STUDIO_DEFAULT_EMAIL_BODY);
              setReplyTo(false);
            }}
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span>Reset default</span>
          </button>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="secondary-button"
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onSave({
                  emailSubject: subject,
                  emailBody: body,
                  replyToOrganizer: replyTo,
                });
                onClose();
              }}
            >
              <Check className="size-4" aria-hidden="true" />
              <span>Save email</span>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
