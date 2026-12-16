import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ShieldAlert, ShieldCheck, ShieldX } from "lucide-react";
import {
  CertificateError,
  verifyPublicCertificate,
  type PublicCertificateVerification,
} from "../services/certificates";
import { ProofError } from "../services/proof";
import { publicEventTime } from "./PublicEventInfo";

type LookupState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "found"; data: PublicCertificateVerification }
  | { kind: "not-found" }
  | { kind: "error"; message: string };

export function VerifyCertificatePage({
  initialNumber = "",
}: {
  initialNumber?: string;
}) {
  const [query, setQuery] = useState(initialNumber);
  const [validationError, setValidationError] = useState("");
  const [lookup, setLookup] = useState<LookupState>({ kind: "idle" });
  const inputId = useId();
  const activeLookup = useRef<AbortController | null>(null);

  const runLookup = useCallback(async (rawNumber: string) => {
    const trimmed = rawNumber.trim();
    if (!trimmed) {
      setValidationError("Enter a certificate number to verify.");
      return;
    }
    setValidationError("");
    activeLookup.current?.abort();
    const abort = new AbortController();
    activeLookup.current = abort;
    setLookup({ kind: "loading" });

    try {
      const result = await verifyPublicCertificate(trimmed, abort.signal);
      if (!abort.signal.aborted) {
        setLookup({ kind: "found", data: result });
      }
    } catch (error) {
      if (abort.signal.aborted) return;
      if (
        (error instanceof CertificateError || error instanceof ProofError) &&
        error.status === 404
      ) {
        setLookup({ kind: "not-found" });
      } else {
        setLookup({
          kind: "error",
          message:
            "We couldn't verify this certificate right now. Please try again in a moment.",
        });
      }
    }
  }, []);

  useEffect(() => {
    if (initialNumber.trim()) {
      void runLookup(initialNumber);
    }
    return () => {
      activeLookup.current?.abort();
    };
  }, [initialNumber, runLookup]);

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) {
      setValidationError("Enter a certificate number to verify.");
      return;
    }
    window.history.replaceState(
      null,
      "",
      `/verify/${encodeURIComponent(trimmed)}`,
    );
    void runLookup(trimmed);
  }

  return (
    <main className="page-shell verify-page">
      <div className="verify-card">
        <header className="verify-header">
          <p className="eyebrow">PUBLIC CERTIFICATE VERIFICATION</p>
          <h1>Verify a certificate</h1>
          <p className="verify-lead">
            Enter a certificate number from a PDF or QR seal to confirm its
            authenticity and issuance status without signing in.
          </p>
        </header>

        <form className="verify-form" onSubmit={handleSubmit} noValidate>
          <label htmlFor={inputId} className="verify-label">
            Certificate number
          </label>
          <div className="verify-input-row">
            <input
              id={inputId}
              type="text"
              value={query}
              placeholder="e.g. 11111111-2222-4333-8444-555555555555"
              aria-invalid={validationError ? "true" : undefined}
              onChange={(e) => {
                setQuery(e.target.value);
                if (validationError) setValidationError("");
              }}
            />
            <button
              type="submit"
              className="v3-btn v3-btn-md v3-btn-primary"
              disabled={lookup.kind === "loading"}
            >
              {lookup.kind === "loading" ? "Verifying…" : "Verify"}
            </button>
          </div>
          {validationError && (
            <p className="field-error" role="alert">
              {validationError}
            </p>
          )}
        </form>

        {lookup.kind === "loading" && (
          <p className="verify-status-note" role="status">
            Checking certificate registry…
          </p>
        )}

        {lookup.kind === "found" && (
          <section
            className={`verify-verdict ${
              lookup.data.verified ? "is-verified" : "is-revoked"
            }`}
            aria-live="polite"
          >
            <div className="verify-verdict-head">
              {lookup.data.verified ? (
                <ShieldCheck size={20} aria-hidden="true" />
              ) : (
                <ShieldAlert size={20} aria-hidden="true" />
              )}
              <span
                className={`verify-verdict-badge ${
                  lookup.data.verified ? "is-verified" : "is-revoked"
                }`}
              >
                {lookup.data.verified ? "Authentic · Issued" : "Revoked"}
              </span>
            </div>
            <p className="verify-verdict-summary">
              {lookup.data.verified
                ? "This certificate matches an official issued record."
                : "This certificate record has been revoked by the organizer and is no longer valid."}
            </p>
            <dl className="verify-facts">
              <div>
                <dt>Recipient name</dt>
                <dd>{lookup.data.recipient_name}</dd>
              </div>
              <div>
                <dt>Event</dt>
                <dd>{lookup.data.event_name}</dd>
              </div>
              {lookup.data.event_start_at && (
                <div>
                  <dt>Event date</dt>
                  <dd>
                    {publicEventTime(
                      lookup.data.event_start_at,
                      lookup.data.event_time_zone,
                    )}
                  </dd>
                </div>
              )}
              {lookup.data.issuer_organization && (
                <div>
                  <dt>Issuer</dt>
                  <dd>{lookup.data.issuer_organization}</dd>
                </div>
              )}
              <div>
                <dt>Issued at</dt>
                <dd>{new Date(lookup.data.issued_at).toLocaleString()}</dd>
              </div>
              {lookup.data.revoked_at && (
                <div>
                  <dt>Revoked at</dt>
                  <dd>{new Date(lookup.data.revoked_at).toLocaleString()}</dd>
                </div>
              )}
              <div>
                <dt>Certificate number</dt>
                <dd className="verify-mono">
                  {lookup.data.certificate_number}
                </dd>
              </div>
            </dl>
          </section>
        )}

        {lookup.kind === "not-found" && (
          <section className="verify-verdict is-missing" aria-live="polite">
            <div className="verify-verdict-head">
              <ShieldX size={20} aria-hidden="true" />
              <span className="verify-verdict-badge is-missing">
                Certificate not found
              </span>
            </div>
            <p className="verify-verdict-summary">
              No issued or revoked certificate matched that certificate number.
              Check for typos and try again.
            </p>
          </section>
        )}

        {lookup.kind === "error" && (
          <section className="verify-verdict is-missing" role="alert">
            <p className="verify-verdict-summary">{lookup.message}</p>
          </section>
        )}
      </div>
    </main>
  );
}
