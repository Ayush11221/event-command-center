import { useEffect, useRef, useState } from "react";
import { AutoFadeNotice } from "../components/common/ToastRegion";
import { ProofError } from "../services/proof";
import { CertificateDeliveryPanel } from "./CertificateDeliveryPanel";
import {
  certificateRequest,
  ownerCertificatePath,
  certificateMessage,
  certificateOutcomeUnknown,
  type OwnerCertificateStatus,
} from "../services/certificates";

export function OwnerCertificatePanel({
  registrationId,
  registrationState,
  csrf,
  onOwnershipLost,
}: {
  registrationId: string;
  registrationState: string;
  csrf: string;
  onOwnershipLost: (error: ProofError) => void;
}) {
  const [status, setStatus] = useState<OwnerCertificateStatus | null>(null),
    [name, setName] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [attempt, setAttempt] = useState(0),
    [artifact, setArtifact] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null),
    url = useRef<string | null>(null),
    pending = useRef<{ key: string; name: string } | null>(null);
  const lost = useRef(onOwnershipLost);
  lost.current = onOwnershipLost;
  function clearArtifact() {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null;
    setArtifact(null);
  }
  function fail(error: unknown) {
    clearArtifact();
    setMessage(certificateMessage(error));
    if (
      error instanceof ProofError &&
      (error.status === 401 || error.status === 404)
    ) {
      setStatus(null);
      setName("");
      lost.current(error);
    }
  }
  useEffect(() => {
    const active = new AbortController();
    controller.current = active;
    setStatus(null);
    setName("");
    setMessage("");
    setBusy(true);
    certificateRequest<OwnerCertificateStatus>(
      ownerCertificatePath(registrationId),
      active.signal,
    )
      .then((next) => {
        if (!active.signal.aborted) {
          setStatus(next);
          setName(next.recipient_name ?? "");
        }
      })
      .catch((error: unknown) => {
        if (!active.signal.aborted) {
          setMessage(certificateMessage(error));
          if (
            error instanceof ProofError &&
            (error.status === 401 || error.status === 404)
          )
            lost.current(error);
        }
      })
      .finally(() => {
        if (!active.signal.aborted) setBusy(false);
      });
    const clear = () => {
      active.abort();
      clearArtifact();
      setStatus(null);
      setName("");
      setBusy(false);
    };
    window.addEventListener("pagehide", clear);
    return () => {
      active.abort();
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = null;
      window.removeEventListener("pagehide", clear);
    };
  }, [registrationId, csrf, attempt]);
  async function save() {
    const active = controller.current;
    if (!active || active.signal.aborted || busy) return;
    const command = pending.current ?? { name, key: crypto.randomUUID() };
    pending.current = command;
    setBusy(true);
    setMessage("");
    clearArtifact();
    try {
      await certificateRequest(
        ownerCertificatePath(registrationId) + "/recipient-name",
        active.signal,
        { csrf, key: command.key, body: { recipient_name: command.name } },
      );
      pending.current = null;
      if (!active.signal.aborted) {
        setAttempt((value) => value + 1);
        setMessage("Recipient name saved.");
      }
    } catch (error) {
      if (!certificateOutcomeUnknown(error)) pending.current = null;
      if (!active.signal.aborted) fail(error);
    } finally {
      if (!active.signal.aborted) setBusy(false);
    }
  }
  async function download() {
    const active = controller.current;
    if (!active || active.signal.aborted || busy) return;
    setBusy(true);
    clearArtifact();
    setMessage("");
    try {
      const blob = await certificateRequest<Blob>(
        ownerCertificatePath(registrationId) + "/artifact",
        active.signal,
      );
      if (!active.signal.aborted) {
        url.current = URL.createObjectURL(blob);
        setArtifact(url.current);
      }
    } catch (error) {
      if (!active.signal.aborted) fail(error);
    } finally {
      if (!active.signal.aborted) setBusy(false);
    }
  }
  return (
    <section
      className="certificate-panel certificate-owner-card"
      aria-labelledby="owner-certificate-heading"
    >
      <div className="certificate-card-head">
        <div className="certificate-card-title">
          <h3 id="owner-certificate-heading">My certificate</h3>
          {status && (
            <p className="certificate-status-line">
              <span className="sr-only">Certificate status: </span>
              <strong
                className={`reg-chip ${
                  status.state === "ISSUED" || status.state === "ELIGIBLE"
                    ? "is-registered"
                    : status.state === "REVOKED"
                      ? "is-cancelled"
                      : "is-neutral"
                }`}
              >
                {status.state === "NOT_ELIGIBLE"
                  ? "Not eligible yet"
                  : status.state.replace(/_/g, " ")}
              </strong>
            </p>
          )}
        </div>
        <button
          type="button"
          className="secondary-button certificate-refresh-btn"
          disabled={busy}
          onClick={() => {
            clearArtifact();
            setAttempt((value) => value + 1);
          }}
        >
          Refresh certificate status
        </button>
      </div>
      <AutoFadeNotice
        message={message}
        tone={message === "Recipient name saved." ? "success" : "warning"}
        role="status"
        onClear={() => setMessage("")}
      />
      {busy && <p role="status">Checking certificate…</p>}
      {status && (
        <>
          <p className="certificate-guidance">
            {status.state === "NOT_ELIGIBLE"
              ? "Check in at the entry gate to become eligible for a certificate."
              : status.state === "ELIGIBLE"
                ? status.recipient_name_set
                  ? "Your name is saved. Ask the organizer to issue your certificate, then refresh certificate status here. No exit scan is required."
                  : "Save the name you want on your certificate, then ask the organizer to issue it. No exit scan is required."
                : status.state === "ISSUED"
                  ? "Your certificate PDF is ready. Prepare the download below, then tap Download my certificate PDF. Email delivery is tracked separately."
                  : "Ask the organizer about this revoked certificate."}
          </p>
          <form
            className="certificate-form"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <label htmlFor="certificate-recipient-name">
              Certificate recipient name
            </label>
            <div className="certificate-input-row">
              <input
                id="certificate-recipient-name"
                value={name}
                maxLength={100}
                placeholder="Enter your name as it should appear on the PDF…"
                disabled={
                  busy ||
                  status.recipient_name_locked ||
                  registrationState === "CANCELLED" ||
                  pending.current !== null
                }
                onChange={(event) => setName(event.target.value)}
                aria-describedby="certificate-name-help"
                autoComplete="name"
              />
              {!status.recipient_name_locked &&
                registrationState !== "CANCELLED" && (
                  <button disabled={busy} type="submit">
                    {pending.current
                      ? "Retry same name command"
                      : "Save recipient name"}
                  </button>
                )}
            </div>
            <p id="certificate-name-help">
              Enter your name exactly as it should appear on the PDF. Use 2–100
              characters: Latin letters, spaces, apostrophes, hyphens or
              periods. The name is locked once issued.
            </p>
          </form>
          {status.certificate && (
            <>
              <p className="certificate-identifiers">
                Certificate number: {status.certificate.certificate_number}
                <br />
                Issued:{" "}
                {new Date(status.certificate.issued_at).toLocaleString()}
              </p>
              <p className="certificate-verify-row">
                <a
                  className="verify-inline-link"
                  href={`/verify/${encodeURIComponent(status.certificate.certificate_number)}`}
                >
                  Public verification link
                </a>
              </p>
            </>
          )}
          <div className="certificate-issued-actions">
            {status.state === "ISSUED" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void download()}
              >
                Prepare certificate download
              </button>
            )}
            {artifact && status.state === "ISSUED" && (
              <a
                className="secondary-button"
                href={artifact}
                download={`certificate-${status.certificate!.certificate_number}.pdf`}
              >
                Download my certificate PDF
              </a>
            )}
          </div>
          {status.state === "REVOKED" && (
            <p>This certificate has been revoked. Download is unavailable.</p>
          )}
          {status.certificate && (
            <CertificateDeliveryPanel
              path={ownerCertificatePath(registrationId) + "/delivery"}
              csrf={csrf}
              onFailure={fail}
            />
          )}
        </>
      )}
    </section>
  );
}
