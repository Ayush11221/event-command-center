import { useState } from "react";
import type { PublicEventItem } from "../services/discovery";

export function publicEventTime(
  value: string | null,
  zone: string | null,
): string {
  if (!value) return "Not configured";
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
      ...(zone ? { timeZone: zone } : {}),
    }).format(new Date(value));
  } catch {
    return "Unavailable";
  }
}
const reasons = {
  NOT_OPEN_YET:
    "The configured registration opening time has not been reached.",
  SCHEDULED_CLOSE_REACHED:
    "The scheduled registration closing time has been reached.",
  MANUALLY_CLOSED: "Registration is manually closed.",
};
export function PublicPolicy({
  event,
  compact = false,
}: {
  event: PublicEventItem;
  compact?: boolean;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const { availability } = event;
  if (event.event_state === "LIVE") {
    if (compact) {
      return (
        <section
          className="public-policy is-compact"
          aria-label="Registration policy"
        >
          <p className="policy-label">
            <span className="policy-compact-note">Event status: </span>
            <strong className="reg-chip is-registered is-live-status">
              LIVE
            </strong>
          </p>
          <p className="policy-compact-note">
            New registration is closed. Already registered? Open your
            registration to show your entry QR.
          </p>
        </section>
      );
    }
    return (
      <section className="public-policy" aria-label="Registration policy">
        <div className="policy-summary-line">
          <div className="policy-inline-left">
            <span className="policy-kicker">EVENT STATUS</span>
            <strong className="reg-chip is-registered is-live-status">
              LIVE
            </strong>
            <span className="policy-inline-summary">
              New registration is closed. Already registered? Open your
              registration to show your entry QR.
            </span>
          </div>
        </div>
      </section>
    );
  }
  if (compact)
    return (
      <section
        className="public-policy is-compact"
        aria-label="Registration policy"
      >
        <div className="policy-summary-line">
          <p className="policy-label">
            <span className="policy-compact-note">Registration policy: </span>
            <strong
              className={`reg-chip ${availability.policy_status === "OPEN" ? "is-registered" : "is-neutral"}`}
            >
              {availability.policy_status}
            </strong>
          </p>
          {availability.reasons.length > 0 ? (
            <ul className="policy-compact-note">
              {availability.reasons.map((reason) => (
                <li key={reason}>{reasons[reason]}</li>
              ))}
            </ul>
          ) : (
            <p className="policy-compact-note">
              No policy closure reasons apply.
            </p>
          )}
        </div>
      </section>
    );

  const openText = availability.opens_at
    ? publicEventTime(availability.opens_at, event.time_zone)
    : "On publication";
  const closeText = publicEventTime(availability.closes_at, event.time_zone);
  const restrictionText =
    availability.reasons.length > 0
      ? availability.reasons.map((reason) => reasons[reason]).join(" ")
      : "No restrictions apply";

  return (
    <section className="public-policy" aria-label="Registration policy">
      <div className="policy-summary-line">
        <div className="policy-inline-left">
          <span className="policy-kicker">POLICY WINDOW</span>
          {availability.policy_status !== "OPEN" && (
            <strong className="reg-chip is-neutral">
              {availability.policy_status}
            </strong>
          )}
          <span className="policy-inline-summary">
            Opens: {openText} · Closes: {closeText} · {restrictionText}
          </span>
        </div>
        <button
          type="button"
          className="policy-details-toggle"
          aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen((value) => !value)}
        >
          {detailsOpen ? "Hide policy details ▴" : "Policy details ▾"}
        </button>
      </div>
      {detailsOpen && (
        <div className="policy-details-panel">
          <div className="policy-summary-line">
            <p className="policy-label">
              <span className="policy-prefix">Registration policy: </span>
              <strong
                className={`reg-chip ${availability.policy_status === "OPEN" ? "is-registered" : "is-neutral"}`}
              >
                {availability.policy_status}
              </strong>
            </p>
            {availability.reasons.length > 0 ? (
              <ul className="policy-compact-note policy-reasons-inline">
                {availability.reasons.map((reason) => (
                  <li key={reason}>{reasons[reason]}</li>
                ))}
              </ul>
            ) : (
              <p className="policy-compact-note">
                No policy closure reasons apply.
              </p>
            )}
          </div>
          <div className="policy-footnote-row">
            <p className="policy-footnote">
              Policy {availability.policy_status} describes the configured
              registration window. Registration also requires a Published event,
              verified identity, and an available place.
            </p>
            <p className="freshness">
              Policy confirmed {new Date(availability.as_of).toLocaleString()}.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

export function PublicTags({
  event,
}: {
  event: Pick<PublicEventItem, "category" | "tags">;
}) {
  return (
    <>
      {event.category && <p className="event-category">{event.category}</p>}
      {event.tags.length > 0 && (
        <ul className="public-tags" aria-label="Event tags">
          {event.tags.map((tag) => (
            <li key={tag}>{tag}</li>
          ))}
        </ul>
      )}
    </>
  );
}
