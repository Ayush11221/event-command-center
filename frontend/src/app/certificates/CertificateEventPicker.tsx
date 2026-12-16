import { RefreshCw } from "lucide-react";
import type { CertificateEventSummary } from "../../services/certificates";

interface Props {
  events: CertificateEventSummary[];
  selectedEventId: string;
  onSelectEvent: (eventId: string) => void;
  onRefresh: () => void;
  loading?: boolean;
}

export function CertificateEventPicker({
  events,
  selectedEventId,
  onSelectEvent,
  onRefresh,
  loading = false,
}: Props) {
  const completed = events.filter((e) => e.state === "COMPLETED");
  const live = events.filter((e) => e.state === "LIVE");
  const selected = events.find((e) => e.event_id === selectedEventId);

  return (
    <section
      className="cert-event-picker"
      aria-label="Select event for certificates"
    >
      <div className="cert-event-picker-field">
        <label htmlFor="studio-event-select" className="team-kicker">
          SELECT COMPLETED OR LIVE EVENT
        </label>
        <div className="cert-event-picker-row">
          <select
            id="studio-event-select"
            className="cert-event-select"
            value={selectedEventId}
            disabled={loading || events.length === 0}
            onChange={(e) => onSelectEvent(e.target.value)}
          >
            {events.length === 0 && (
              <option value="">No Completed or Live events found</option>
            )}
            {completed.length > 0 && (
              <optgroup label="Completed events (recommended)">
                {completed.map((ev) => (
                  <option key={ev.event_id} value={ev.event_id}>
                    {ev.name} — {ev.checked_in_count} attended ·{" "}
                    {ev.ready_count} ready
                  </option>
                ))}
              </optgroup>
            )}
            {live.length > 0 && (
              <optgroup label="Live events">
                {live.map((ev) => (
                  <option key={ev.event_id} value={ev.event_id}>
                    {ev.name} — {ev.checked_in_count} checked in ·{" "}
                    {ev.ready_count} ready
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <button
            type="button"
            className="secondary-button cert-refresh-btn"
            disabled={loading}
            onClick={onRefresh}
            aria-label="Refresh events and attendee list"
          >
            <RefreshCw
              aria-hidden="true"
              className={`size-4${loading ? " cert-spin" : ""}`}
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {selected && (
        <div className="cert-event-picker-badges">
          <span
            className={`cert-status-pill ${
              selected.state === "COMPLETED" ? "is-issued" : "is-eligible"
            }`}
          >
            {selected.state === "COMPLETED" ? "Completed event" : "Live event"}
          </span>
          <span className="cert-meta-chip">
            {selected.checked_in_count} checked in
          </span>
          <span className="cert-meta-chip">{selected.issued_count} issued</span>
          {selected.failed_delivery_count > 0 && (
            <span className="cert-status-pill is-revoked">
              {selected.failed_delivery_count} email{" "}
              {selected.failed_delivery_count === 1 ? "failure" : "failures"}
            </span>
          )}
        </div>
      )}
    </section>
  );
}
