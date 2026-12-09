import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { currentActor, ProofError } from "../services/proof";
import {
  certificateRequest,
  staffCertificatePath,
  certificateMessage,
  certificateOutcomeUnknown,
  type Catalogue,
  type StaffCertificateStatus,
} from "../services/certificates";
import { ProofEntry } from "./ProofEntry";
import { CertificateBatchPanel } from "./CertificateBatchPanel";
import { CertificateDeliveryPanel } from "./CertificateDeliveryPanel";
import { humanLabel } from "./event-presentation";
import { formatEventTime } from "../services/event-time";
import { useEventInformation } from "./useEventInformation";
import { EventInformation } from "./EventInformation";
import {
  parseRegistrationReference,
  registrationReferenceHelp,
} from "../services/registration-reference";

export function CertificatesPage({ eventId }: { eventId: string }) {
  const information = useEventInformation(eventId);
  const [csrf, setCsrf] = useState<string | null>(null),
    [catalogue, setCatalogue] = useState<Catalogue | null>(null),
    [registrationId, setRegistrationId] = useState(""),
    [status, setStatus] = useState<StaffCertificateStatus | null>(null),
    [template, setTemplate] = useState("classic"),
    [font, setFont] = useState("sans"),
    [reason, setReason] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [preview, setPreview] = useState<string | null>(null),
    [verify, setVerify] = useState(false),
    [attempt, setAttempt] = useState(0),
    [confirmRevoke, setConfirmRevoke] = useState(false);
  const lifecycle = useRef(new AbortController()),
    previewUrl = useRef<string | null>(null),
    scope = useRef(0),
    pending = useRef<{
      path: string;
      body: Record<string, unknown>;
      key: string;
    } | null>(null);
  function clearPreview() {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = null;
    setPreview(null);
  }
  function fail(error: unknown) {
    clearPreview();
    setMessage(certificateMessage(error));
    if (
      error instanceof ProofError &&
      (error.status === 401 || error.code === "EVENT_NOT_FOUND")
    ) {
      lifecycle.current.abort();
      scope.current++;
      pending.current = null;
      setBusy(false);
      setStatus(null);
      setCatalogue(null);
      setCsrf(null);
      setVerify(error.status === 401);
      information.clear();
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    lifecycle.current = controller;
    void currentActor()
      .then(async (actor) => {
        const next = await certificateRequest<Catalogue>(
          `/events/${encodeURIComponent(eventId)}/certificate-templates`,
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setCsrf(actor.csrf_token);
          setCatalogue(next);
          setVerify(false);
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setMessage(certificateMessage(error));
          setVerify(error instanceof ProofError && error.status === 401);
        }
      });
    const clear = () => {
      controller.abort();
      scope.current++;
      clearPreview();
      setStatus(null);
      setCatalogue(null);
      setCsrf(null);
      setBusy(false);
    };
    window.addEventListener("pagehide", clear);
    return () => {
      controller.abort();
      scope.current++;
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = null;
      window.removeEventListener("pagehide", clear);
    };
  }, [eventId, attempt]);
  async function read() {
    const version = scope.current,
      signal = lifecycle.current.signal;
    if (!registrationId || signal.aborted) return;
    try {
      const next = await certificateRequest<StaffCertificateStatus>(
        staffCertificatePath(
          eventId,
          parseRegistrationReference(registrationId, window.location.origin),
        ),
        signal,
      );
      if (!signal.aborted && version === scope.current) {
        setStatus(next);
        return next;
      }
    } catch (error) {
      if (!signal.aborted && version === scope.current) {
        setStatus(null);
        if (error instanceof Error && !(error instanceof ProofError))
          setMessage(registrationReferenceHelp);
        else fail(error);
      }
    }
  }
  useEffect(() => {
    if (status?.issue_work?.status !== "PENDING") return;
    const timer = setTimeout(() => {
      void read();
    }, 1000);
    return () => clearTimeout(timer);
  }, [status, eventId, registrationId]);
  async function command(
    action: "preview" | "issue" | "revoke",
    retry = false,
  ) {
    if (!csrf || !status || busy) return;
    const version = scope.current,
      signal = lifecycle.current.signal;
    const selected = {
      template_id: template,
      template_version: 1,
      font_id: font,
    };
    const fresh = {
      path:
        staffCertificatePath(eventId, status.registration_id) +
        (action === "issue" ? "" : `/${action}`),
      body: action === "revoke" ? { ...(reason ? { reason } : {}) } : selected,
      key: crypto.randomUUID(),
    };
    const request = retry && pending.current ? pending.current : fresh;
    if (action !== "preview") pending.current = request;
    setBusy(true);
    setMessage("");
    clearPreview();
    try {
      const result = await certificateRequest<Blob | Record<string, unknown>>(
        request.path,
        signal,
        {
          csrf,
          body: request.body,
          ...(action !== "preview" ? { key: request.key } : {}),
        },
      );
      if (action !== "preview") pending.current = null;
      if (signal.aborted || version !== scope.current) return;
      if (action === "preview") {
        previewUrl.current = URL.createObjectURL(result as Blob);
        setPreview(previewUrl.current);
      } else {
        setConfirmRevoke(false);
        setMessage(
          action === "revoke"
            ? "Certificate revoked."
            : "Issue command accepted. Checking authoritative status.",
        );
        await read();
      }
    } catch (error) {
      if (!certificateOutcomeUnknown(error)) pending.current = null;
      if (!signal.aborted && version === scope.current) fail(error);
    } finally {
      if (!signal.aborted && version === scope.current) setBusy(false);
    }
  }
  function changeScope(value: string) {
    scope.current++;
    clearPreview();
    setRegistrationId(value);
    setStatus(null);
    setConfirmRevoke(false);
    setMessage("");
    pending.current = null;
  }
  const generationPending = status?.issue_work?.status === "PENDING",
    uncertain = pending.current !== null;
  return (
    <main className="page-shell public-page">
      <a href="/" className="back-link">
        <ArrowLeft aria-hidden="true" className="size-4" />
        Back to event workspace
      </a>
      <h1>Certificates</h1>
      <EventInformation information={information} />
      <p>
        Issue certificates after accepted check-in, while the event is Live or
        Completed. Ask each participant to set their certificate name on their
        registration page. They can download their certificate there after it is
        issued.
      </p>
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      {verify && (
        <ProofEntry
          onAccountAuthenticated={() => setAttempt((value) => value + 1)}
        />
      )}
      {catalogue && csrf && (
        <div className="certificates-workspace-grid">
          <section
            className="certificate-panel"
            aria-label="Single certificate operations"
          >
            <h2>Issue one certificate</h2>
            <p>
              Ask the participant to open their registration and choose Copy
              registration link.
            </p>
            <form
              className="certificate-form"
              onSubmit={(event) => {
                event.preventDefault();
                setBusy(true);
                void read().finally(() => setBusy(false));
              }}
            >
              <label htmlFor="certificate-registration-id">
                Participant registration link or ID
              </label>
              <div className="certificate-lookup-row">
                <input
                  id="certificate-registration-id"
                  value={registrationId}
                  disabled={busy}
                  required
                  onChange={(event) => changeScope(event.target.value)}
                  autoComplete="off"
                  aria-describedby="certificate-reference-help"
                  placeholder="Paste the participant’s registration page link"
                />
                <button disabled={busy} type="submit">
                  Check eligibility
                </button>
              </div>
              <p id="certificate-reference-help" className="field-help">
                {registrationReferenceHelp}
              </p>
            </form>
            {status && (
              <>
                <h2>Certificate status: {humanLabel(status.state)}</h2>
                <p>
                  Recipient name:{" "}
                  {status.recipient_name_set
                    ? "Set by owner"
                    : "Missing — owner must supply it"}
                </p>
                {status.issue_work && (
                  <p role="status">
                    Generation: {humanLabel(status.issue_work.status)}. Attempt{" "}
                    {status.issue_work.attempt_count} of 3.{" "}
                    {status.issue_work.last_error_code
                      ? `Last result: ${status.issue_work.last_error_code}.`
                      : ""}
                  </p>
                )}
                {status.certificate && (
                  <>
                    <p>
                      Certificate number:{" "}
                      {status.certificate.certificate_number}
                    </p>
                    <p>
                      Issued:{" "}
                      {formatEventTime(
                        status.certificate.issued_at,
                        information.detail?.time_zone ?? null,
                      )}
                    </p>
                    <details className="advanced-details">
                      <summary>Advanced details — certificate</summary>
                      <dl className="certificate-identifiers">
                        <dt>Certificate number</dt>
                        <dd>{status.certificate.certificate_number}</dd>
                        <dt>Issued</dt>
                        <dd>
                          {formatEventTime(
                            status.certificate.issued_at,
                            information.detail?.time_zone ?? null,
                          )}
                        </dd>
                        <dt>Template / font</dt>
                        <dd>
                          {status.certificate.template_id} v
                          {status.certificate.template_version} /{" "}
                          {status.certificate.font_id}
                        </dd>
                        <dt>Eligibility evidence</dt>
                        <dd>{status.certificate.attendance_transition_id}</dd>
                        <dt>Issuer</dt>
                        <dd>{status.certificate.issued_by_user_id}</dd>
                        <dt>PDF SHA-256</dt>
                        <dd>{status.certificate.pdf_sha256}</dd>
                      </dl>
                    </details>
                  </>
                )}
                {status.certificate && (
                  <CertificateDeliveryPanel
                    key={status.registration_id}
                    path={
                      staffCertificatePath(eventId, status.registration_id) +
                      "/delivery"
                    }
                    csrf={csrf!}
                    staff
                    revoked={status.state === "REVOKED"}
                    onFailure={fail}
                  />
                )}
                <fieldset
                  className="certificate-form"
                  disabled={busy || uncertain || generationPending}
                >
                  <legend>Preview and issue</legend>
                  <details className="advanced-details">
                    <summary>Certificate appearance (optional)</summary>
                    <label htmlFor="certificate-template">Template</label>
                    <select
                      id="certificate-template"
                      value={template}
                      onChange={(event) => {
                        clearPreview();
                        setTemplate(event.target.value);
                      }}
                    >
                      {catalogue.templates.map((item) => (
                        <option key={item.template_id} value={item.template_id}>
                          {humanLabel(item.template_id)}
                        </option>
                      ))}
                    </select>
                    <label htmlFor="certificate-font">Font</label>
                    <select
                      id="certificate-font"
                      value={font}
                      onChange={(event) => {
                        clearPreview();
                        setFont(event.target.value);
                      }}
                    >
                      {catalogue.fonts.map((item) => (
                        <option key={item.font_id} value={item.font_id}>
                          {humanLabel(item.font_id)}
                        </option>
                      ))}
                    </select>
                  </details>
                  <button
                    type="button"
                    disabled={!status.recipient_name_set}
                    onClick={() => void command("preview")}
                  >
                    Preview certificate
                  </button>
                  <button
                    type="button"
                    disabled={
                      status.state !== "ELIGIBLE" || !status.recipient_name_set
                    }
                    onClick={() => void command("issue")}
                  >
                    {status.issue_work?.status === "FAILED"
                      ? "Retry generation"
                      : "Issue certificate"}
                  </button>
                  <p>
                    Preview and issue are available only while the event is Live
                    or Completed. Preview is watermarked and does not issue a
                    certificate.
                  </p>
                </fieldset>
                {uncertain && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void command(
                        pending.current!.path.endsWith("/revoke")
                          ? "revoke"
                          : "issue",
                        true,
                      )
                    }
                  >
                    Retry same uncertain command
                  </button>
                )}
                {preview && (
                  <p>
                    <a href={preview} target="_blank" rel="noreferrer">
                      Open watermarked preview PDF
                    </a>
                  </p>
                )}
                {status.state === "ISSUED" && (
                  <form
                    className="certificate-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (confirmRevoke) void command("revoke");
                      else setConfirmRevoke(true);
                    }}
                  >
                    <label htmlFor="certificate-revoke-reason">
                      Revocation reason (optional, no personal data)
                    </label>
                    <input
                      id="certificate-revoke-reason"
                      maxLength={200}
                      value={reason}
                      disabled={busy || uncertain}
                      onChange={(event) => setReason(event.target.value)}
                    />
                    {confirmRevoke && (
                      <p>
                        Revocation permanently denies owner downloads. This
                        certificate cannot be reissued.
                      </p>
                    )}
                    <button disabled={busy || uncertain} type="submit">
                      {confirmRevoke
                        ? "Confirm revocation"
                        : "Revoke certificate"}
                    </button>
                  </form>
                )}
              </>
            )}
          </section>
          <aside
            className="certificate-specimen-aside"
            aria-label="Certificate template specimen"
          >
            <div className="specimen-header-bar">
              <span className="eyebrow">CERTIFICATE SPECIMEN</span>
              <div
                className="specimen-template-switch"
                role="group"
                aria-label="Preview template style"
              >
                {(["classic", "modern", "minimal"] as const).map((tpl) => (
                  <button
                    key={tpl}
                    type="button"
                    aria-pressed={template === tpl}
                    className={`specimen-pill${template === tpl ? " is-active" : ""}`}
                    onClick={() => {
                      clearPreview();
                      setTemplate(tpl);
                    }}
                  >
                    {tpl.charAt(0).toUpperCase() + tpl.slice(1)}
                  </button>
                ))}
              </div>
            </div>
            <div className={`cert-specimen-sheet is-${template}`}>
              {template === "modern" && (
                <div className="cert-modern-spine" aria-hidden="true">
                  <span className="cert-spine-mark" />
                  <span>2026</span>
                </div>
              )}
              <div className="cert-specimen-body">
                <div className="cert-specimen-top">
                  <span>EVENT COMMAND CENTER · VERIFIED</span>
                  <span className="cert-specimen-badge">OFFICIAL</span>
                </div>
                <p className="cert-specimen-kind">
                  Certificate of Participation
                </p>
                <p className="cert-specimen-name">Participant Name</p>
                <p className="cert-specimen-desc">
                  has attended and completed verified check-in at{" "}
                  <strong>{information.detail?.name ?? "Event"}</strong>.
                </p>
                <div className="cert-specimen-foot">
                  <div>
                    <span className="eyebrow">ISSUED BY</span>
                    <strong>Event Command Center</strong>
                  </div>
                  <div>
                    <span className="eyebrow">TEMPLATE</span>
                    <strong>{humanLabel(template)}</strong>
                  </div>
                </div>
              </div>
            </div>
          </aside>
        </div>
      )}
      {csrf && catalogue && (
        <details className="certificate-panel">
          <summary>Issue several certificates</summary>
          <CertificateBatchPanel
            key={eventId}
            eventId={eventId}
            csrf={csrf}
            catalogue={catalogue}
            timeZone={information.detail?.time_zone ?? null}
            onFailure={fail}
          />
        </details>
      )}
    </main>
  );
}
