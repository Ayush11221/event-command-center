import { useState, type ReactNode, type RefObject } from "react";
import type { PublicDetail } from "../services/discovery";
import { publicEventTime, PublicPolicy, PublicTags } from "./PublicEventInfo";
import { RegistrationPanel } from "./RegistrationPanel";

function EventBanner({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <p className="freshness">Event image unavailable.</p>
  ) : (
    <img
      className="public-event-banner"
      src={url}
      alt=""
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}
export function PublishedEventContent({
  detail,
  heading,
  onRefresh,
  accessLabel,
  refreshLabel = "Refresh event detail",
  privateProof,
  backHref,
  backLabel = "Back to public events",
  topBanner,
}: {
  detail: PublicDetail;
  heading: RefObject<HTMLHeadingElement | null>;
  onRefresh: () => void;
  accessLabel?: string;
  refreshLabel?: string;
  privateProof?: () => string | null;
  backHref?: string;
  backLabel?: string;
  topBanner?: ReactNode;
}) {
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false);
  const statusPillClass =
    detail.event_state === "LIVE"
      ? "is-registered is-live-status"
      : detail.availability.policy_status === "OPEN"
        ? "is-registered"
        : "is-neutral";
  const shortStatusLabel =
    detail.event_state === "LIVE"
      ? "LIVE"
      : detail.availability.policy_status;

  return (
    <article className="published-event-detail">
      <div className="public-breadcrumb-bar">
        <div className="public-breadcrumbs">
          {backHref && (
            <>
              <a href={backHref} className="catalog-back">
                {backLabel}
              </a>
              <span className="breadcrumb-sep" aria-hidden="true">
                /
              </span>
            </>
          )}
          <span className="breadcrumb-current">{detail.name}</span>
        </div>
        <span className={`reg-chip mobile-breadcrumb-status ${statusPillClass}`}>
          {shortStatusLabel}
        </span>
        <div className="event-summary-actions">
          <p className="freshness">
            Event confirmed {new Date(detail.as_of).toLocaleString()}.
          </p>
          <button type="button" className="secondary-button" onClick={onRefresh}>
            {refreshLabel}
          </button>
        </div>
      </div>
      {topBanner}
      <section
        className={`event-summary-card${mobileDetailsOpen ? " is-mobile-expanded" : ""}`}
        aria-label="Event summary"
      >
        <div className="event-summary-meta-row">
          <div className="event-summary-badges">
            <p className="eyebrow">
              {accessLabel ??
                (detail.event_state === "LIVE"
                  ? "LIVE EVENT"
                  : "PUBLISHED EVENT")}
            </p>
            <span className={`reg-chip ${statusPillClass}`}>
              {detail.event_state === "LIVE"
                ? "Live event"
                : detail.availability.policy_status === "OPEN"
                  ? "Open for registration"
                  : "Registration closed"}
            </span>
            {!accessLabel && (
              <span className="event-catalog-pill">Public catalog</span>
            )}
            <PublicTags event={detail} />
          </div>
          {detail.availability.closes_at && detail.event_state !== "LIVE" && (
            <span className="event-close-hint">
              Registration closes{" "}
              {publicEventTime(
                detail.availability.closes_at,
                detail.time_zone,
              )}
            </span>
          )}
        </div>
        <div className="page-heading">
          <div>
            <h1 ref={heading} tabIndex={-1}>
              {detail.name}
            </h1>
            <p className="mobile-schedule-subline">
              {publicEventTime(detail.start_at, detail.time_zone)} –{" "}
              {publicEventTime(detail.end_at, detail.time_zone)}
              {detail.time_zone ? ` · ${detail.time_zone}` : ""}
            </p>
            <p className="public-description">
              {detail.description ?? "No description provided."}
            </p>
          </div>
        </div>
        <button
          type="button"
          className="mobile-schedule-toggle"
          aria-expanded={mobileDetailsOpen}
          onClick={() => setMobileDetailsOpen((value) => !value)}
        >
          <span>Schedule &amp; registration policy</span>
          <span className="mobile-schedule-toggle-action">
            {mobileDetailsOpen ? "Hide ▴" : "Details ▾"}
          </span>
        </button>
        <div className="event-summary-collapsible">
          <dl className="event-detail-fields event-facts">
            <div>
              <dt>Starts</dt>
              <dd>{publicEventTime(detail.start_at, detail.time_zone)}</dd>
            </div>
            <div>
              <dt>Ends</dt>
              <dd>{publicEventTime(detail.end_at, detail.time_zone)}</dd>
            </div>
            <div>
              <dt>Event time zone</dt>
              <dd>{detail.time_zone ?? "Not configured"}</dd>
            </div>
            <div>
              <dt>Public location</dt>
              <dd>{detail.public_location ?? "Location not provided"}</dd>
            </div>
          </dl>
          {detail.image_url && (
            <EventBanner key={detail.image_url} url={detail.image_url} />
          )}
          <PublicPolicy event={detail} />
        </div>
      </section>
      <RegistrationPanel
        key={detail.event_id}
        eventId={detail.event_id}
        event={detail}
        privateProof={privateProof}
        embedded
      />
    </article>
  );
}
