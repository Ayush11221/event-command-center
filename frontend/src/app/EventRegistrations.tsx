import { ExternalLink, RefreshCw, Search } from "lucide-react";
import { AutoFadeNotice } from "../components/common/ToastRegion";
import { useEffect, useRef, useState } from "react";
import { EventApiError, type ManagementDetail } from "../services/events";
import { getOperations, type OperationsSnapshot } from "../services/occupancy";
import {
  registrationRequest,
  type Registration,
} from "../services/registrations";
import { ProofError } from "../services/proof";
import { formatEventTime } from "../services/event-time";
import { humanLabel, registrationStatus } from "./event-presentation";

export function EventRegistrations({
  detail,
  refreshToken,
  onSessionExpired,
  onScopeLost,
  onCount,
}: {
  detail: ManagementDetail;
  refreshToken: number;
  onSessionExpired: () => void;
  onScopeLost: () => void;
  onCount?: (snapshot: OperationsSnapshot | null) => void;
}) {
  const [snapshot, setSnapshot] = useState<OperationsSnapshot | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [countError, setCountError] = useState("");
  const [reference, setReference] = useState("");
  const [registration, setRegistration] = useState<Registration | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const lookup = useRef<AbortController | null>(null);
  const { event_id: eventId, revision } = detail;
  useEffect(() => {
    const controller = new AbortController();
    setCountError("");
    setSnapshot(null);
    void getOperations(eventId, controller.signal)
      .then((current) => {
        if (!controller.signal.aborted) setSnapshot(current);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof EventApiError && error.status === 401)
          onSessionExpired();
        else if (
          error instanceof EventApiError &&
          [403, 404].includes(error.status)
        )
          onScopeLost();
        else
          setCountError(
            "Available places could not be checked. Retry to get the latest registration count.",
          );
      });
    return () => controller.abort();
  }, [eventId, revision, refreshToken, attempt, onSessionExpired, onScopeLost]);
  useEffect(() => () => lookup.current?.abort(), []);
  const current =
    snapshot?.event_state === detail.state &&
    snapshot.capacity === detail.registration_capacity
      ? snapshot
      : null;
  useEffect(() => {
    onCount?.(current);
  }, [current, onCount]);
  async function read() {
    if (busy) return;
    lookup.current = new AbortController();
    const signal = lookup.current.signal;
    setBusy(true);
    setRegistration(null);
    setMessage("");
    try {
      const result = await registrationRequest<{ registration: Registration }>(
        `/registrations/${encodeURIComponent(reference.trim())}`,
        signal,
      );
      if (signal.aborted) return;
      if (result.registration.event_id !== eventId)
        setMessage("This registration is not part of this event.");
      else setRegistration(result.registration);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof ProofError && error.status === 401)
        onSessionExpired();
      else
        setMessage(
          error instanceof ProofError && error.status === 404
            ? "This registration is unavailable for this event or your access."
            : "Registration could not be loaded. Check the reference and retry.",
        );
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  const remaining =
    current && detail.registration_capacity !== null
      ? Math.max(0, detail.registration_capacity - current.registered)
      : null;
  const focusLookup = () => {
    document.getElementById("managed-registration-reference")?.focus();
  };
  return (
    <section aria-label="Event registrations" className="registrations-panel">
      <div className="registrations-header">
        <div className="reg-summary-head">
          <div className="reg-title-line">
            <h3>Registrations</h3>
            <p role="status" className="registrations-status">
              {registrationStatus(detail, current?.registered)}
            </p>
          </div>
          <p className="reg-roster-subtitle">
            {current
              ? `${current.registered} confirmed registration${current.registered === 1 ? "" : "s"} · ${remaining !== null ? `${remaining} seats remaining of ${detail.registration_capacity} capacity` : "Unlimited capacity"} · ${detail.checkout_enabled ? "Entry & Exit" : "Entry only"}`
              : countError
                ? "Available places unavailable"
                : "Checking confirmed registrations…"}
          </p>
        </div>
        <div className="registrations-header-actions">
          {detail.visibility === "PUBLIC" && detail.state !== "DRAFT" && (
            <a
              className="secondary-button-link"
              href={`/events/${encodeURIComponent(eventId)}`}
            >
              <ExternalLink aria-hidden="true" className="size-4" />
              Open participant event page
            </a>
          )}
          <button
            type="button"
            className="secondary-button"
            onClick={() => setAttempt((value) => value + 1)}
          >
            <RefreshCw aria-hidden="true" className="size-4" />
            Refresh registrations
          </button>
        </div>
      </div>

      {countError && (
        <p role="alert" className="notice critical">
          {countError}
        </p>
      )}

      <div className="reg-roster-toolbar">
        <form
          className="reg-lookup-form reg-toolbar-search"
          onSubmit={(event) => {
            event.preventDefault();
            void read();
          }}
        >
          <span className="sr-only" onClick={focusLookup}>
            Registration lookup by ID
          </span>
          <label
            htmlFor="managed-registration-reference"
            className="sr-only"
          >
            Registration reference
          </label>
          <div className="reg-search-input-wrap">
            <Search aria-hidden="true" className="reg-search-icon size-4" />
            <input
              id="managed-registration-reference"
              value={reference}
              required
              disabled={busy}
              placeholder="Look up by registration ID (UUID)…"
              onChange={(event) => {
                setReference(event.target.value);
                setRegistration(null);
              }}
            />
          </div>
          <button disabled={busy} type="submit" className="secondary-button">
            {busy ? "Loading…" : "Find registration"}
          </button>
        </form>

        <div
          className="reg-segmented-stats"
          aria-label="Registration totals summary"
        >
          <span className="reg-seg-item is-active">
            Confirmed ({current ? current.registered : "—"})
          </span>
          <span className="reg-seg-item">
            Remaining ({remaining !== null ? remaining : "—"})
          </span>
          <span className="reg-seg-item">
            Limit ({detail.registration_capacity ?? "∞"})
          </span>
          <span className="reg-seg-item">
            {detail.checkout_enabled ? "Entry & Exit" : "Entry only"}
          </span>
        </div>
      </div>

      <AutoFadeNotice
        message={message}
        tone="critical"
        role="alert"
        className="notice critical"
        onClear={() => setMessage("")}
      />

      <div
        className="review-table reg-result-table reg-roster-table-wrap"
        role="region"
        aria-label="Registration lookup result"
      >
        <table>
          <thead>
            <tr>
              <th>Pass reference</th>
              <th>Status</th>
              <th>Registered at</th>
              <th>Cancellation</th>
            </tr>
          </thead>
          <tbody>
            {registration ? (
              <tr>
                <td data-label="Pass reference" className="audit-time-cell">
                  <strong>{registration.registration_id}</strong>
                </td>
                <td data-label="Status">
                  <span
                    className={`audit-outcome ${
                      registration.state === "CANCELLED"
                        ? "is-denied"
                        : "is-accepted"
                    }`}
                  >
                    {humanLabel(registration.state)}
                  </span>
                </td>
                <td data-label="Registered at">
                  {formatEventTime(
                    registration.created_at,
                    detail.time_zone,
                  )}
                </td>
                <td data-label="Cancellation">
                  {registration.cancelled_at
                    ? formatEventTime(
                        registration.cancelled_at,
                        detail.time_zone,
                      )
                    : "Active pass"}
                </td>
              </tr>
            ) : (
              <tr className="reg-empty-row">
                <td colSpan={4}>
                  Enter a participant registration ID above to inspect pass
                  status, registration time, and cancellation state. No
                  attendee directory is stored or listed for organizer lookup.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
