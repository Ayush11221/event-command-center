import { ArrowRight, BarChart3, Download } from "lucide-react";
import { useEffect, useState } from "react";
import { ReviewEntry } from "./ReviewEntry";
import { EventContextShell } from "../components/layout/EventContextShell";
import { gateLabel } from "./gate-label";
import { humanLabel } from "./event-presentation";
import { formatEventTime } from "../services/event-time";
import { buildCsvFilename, downloadCsv } from "../services/csv-export";
import { useEventInformation } from "./useEventInformation";
import {
  reviewRequest,
  reviewMessage,
  type Results,
} from "../services/event-review";
const limitations: Record<string, string> = {
  NO_EXIT_OR_DWELL_DATA: "Exit and dwell-duration data are unavailable.",
  NO_DWELL_ANALYSIS:
    "Time spent at the event is not analyzed. Exit capture is optional.",
  HISTORICAL_OCCUPANCY_NOT_RECORDED:
    "No persisted historical occupancy series is available.",
  NO_REGISTERED_DENOMINATOR:
    "Attendance percentage is unavailable because there are no current registrations.",
  ATTENDANCE_RATE_UNAVAILABLE:
    "Attendance evidence does not support a valid percentage.",
  CERTIFICATE_PROCESSING_INCOMPLETE:
    "Certificate processing is still in progress.",
  DELIVERY_PENDING_OR_UNCERTAIN:
    "Some email submissions are pending or their outcome is uncertain.",
  DELIVERY_STATE_NOT_RECORDED:
    "Some certificates have no recorded delivery state.",
};
const deliveryHelp: Record<string, string> = {
  SENT: "Accepted by outbound mail relay for delivery",
  PENDING: "Awaiting batch worker confirmation",
  SENDING: "Submission currently in flight",
  UNKNOWN: "Held for reconciliation without duplicate send",
  FAILED: "Submission rejected; review recipient status",
  NOT_REQUIRED: "Attendee had not requested or finalized certificate",
};
export function ResultsPage({ eventId }: { eventId: string }) {
  return (
    <ReviewEntry title="Event results summary" hideHero>
      {(_actor, fail) => <ResultsView eventId={eventId} fail={fail} />}
    </ReviewEntry>
  );
}
function ResultsView({
  eventId,
  fail,
}: {
  eventId: string;
  fail: (e: unknown) => void;
}) {
  const [data, setData] = useState<Results | null>(null),
    [message, setMessage] = useState(""),
    [attempt, setAttempt] = useState(0);
  const information = useEventInformation(eventId);
  useEffect(() => {
    const c = new AbortController();
    setData(null);
    setMessage("");
    void reviewRequest<{ results: Results }>(
      `/events/${encodeURIComponent(eventId)}/results`,
      c.signal,
    )
      .then((r) => {
        if (!c.signal.aborted) setData(r.data.results);
      })
      .catch((e) => {
        if (!c.signal.aborted) {
          setMessage(reviewMessage(e));
          fail(e);
        }
      });
    const clear = () => {
      c.abort();
      setData(null);
    };
    window.addEventListener("pagehide", clear);
    return () => {
      c.abort();
      window.removeEventListener("pagehide", clear);
    };
  }, [eventId, attempt]);
  const notCompletedYet = /after the event is completed/i.test(message);
  return (
    <div className="results-page-wrap">
      <EventContextShell
        eventId={eventId}
        eventName={information.detail?.name ?? "Event"}
        title="Event results summary"
        subtitle="Verified attendance turnout, per-gate throughput, certificate totals, and provenance disclosures."
        statusLabel={
          data
            ? "Completed"
            : information.detail
              ? humanLabel(information.detail.state)
              : undefined
        }
        statusTone={
          data
            ? "completed"
            : information.detail?.state === "LIVE"
              ? "live"
              : information.detail?.state === "PUBLISHED"
                ? "published"
                : "draft"
        }
        activeTab="results"
        onRefresh={() => setAttempt((a) => a + 1)}
        refreshLabel="Refresh results"
      />
      {message && notCompletedYet ? (
        <section className="v3-state-card" aria-label="Results unavailable yet">
          <div className="v3-state-icon" aria-hidden="true">
            <BarChart3 size={20} />
          </div>
          <h2>Results unlock after completion</h2>
          <p role="status">{message}</p>
          <div className="v3-state-actions">
            <a
              href={`/?event=${encodeURIComponent(eventId)}&section=overview`}
              className="v3-btn v3-btn-md v3-btn-primary"
            >
              <span>Go to Event Overview</span>
              <ArrowRight aria-hidden="true" size={14} />
            </a>
          </div>
        </section>
      ) : message ? (
        <p role="alert" className="notice critical">
          {message}
        </p>
      ) : null}
      {!data && !message && <p role="status">Loading results…</p>}
      {data && (
        <>
          <div className="results-header-bar">
            <p className="results-asof-note">
              As of{" "}
              {formatEventTime(
                data.as_of,
                information.detail?.time_zone ?? null,
              )}
              . Certificate and delivery states may continue to change.
            </p>
            <button
              type="button"
              className="v3-btn v3-btn-sm v3-btn-outline"
              onClick={() => {
                const rows: unknown[][] = [
                  ["Summary", "Total registrations", data.total_registrations],
                  [
                    "Summary",
                    "Cancelled registrations",
                    data.cancelled_registrations,
                  ],
                  ["Summary", "Accepted check-ins", data.accepted_check_ins],
                  [
                    "Summary",
                    "Attendance percentage",
                    data.attendance_rate_percentage === null
                      ? "Unavailable"
                      : `${data.attendance_rate_percentage}%`,
                  ],
                  [
                    "Summary",
                    "Eligible certificates",
                    data.certificate_eligible_count,
                  ],
                  [
                    "Summary",
                    "Issued certificates",
                    data.certificate_issued_count,
                  ],
                  [
                    "Summary",
                    "Revoked certificates",
                    data.certificate_revoked_count,
                  ],
                  ...data.gate_check_ins.map((g) => [
                    "Gate check-ins",
                    gateLabel(
                      information.detail?.gates ?? data.gate_check_ins,
                      g.gate_id,
                    ),
                    g.accepted_check_ins,
                  ]),
                  ...Object.entries(data.certificate_delivery_counts).map(
                    ([state, count]) => [
                      "Certificate email submissions",
                      humanLabel(state),
                      count,
                    ],
                  ),
                ];
                downloadCsv(
                  buildCsvFilename(
                    information.detail?.name ?? "event",
                    "results",
                  ),
                  ["Section", "Metric", "Value"],
                  rows,
                );
              }}
            >
              <Download aria-hidden="true" size={14} />
              <span>Export CSV</span>
            </button>
          </div>
          <dl className="review-metrics results-kpi-strip">
            <div>
              <dt>Total registrations</dt>
              <dd>
                <strong>{data.total_registrations}</strong>
                <span className="results-kpi-sub">
                  {data.cancelled_registrations} cancelled excluded
                </span>
              </dd>
            </div>
            <div>
              <dt>Accepted check-ins</dt>
              <dd>
                <strong>{data.accepted_check_ins}</strong>
                <span className="results-kpi-sub">Unique gate passes</span>
              </dd>
            </div>
            <div>
              <dt>Attendance percentage</dt>
              <dd>
                <strong>
                  {data.attendance_rate_percentage === null
                    ? "Unavailable"
                    : `${data.attendance_rate_percentage}%`}
                </strong>
                <span className="results-kpi-sub">
                  {data.accepted_check_ins} / {data.total_registrations}{" "}
                  registered
                </span>
              </dd>
            </div>
            <div>
              <dt>Eligible certificates</dt>
              <dd>
                <strong>{data.certificate_eligible_count}</strong>
                <span className="results-kpi-sub">Verified check-ins</span>
              </dd>
            </div>
            <div>
              <dt>Issued certificates</dt>
              <dd>
                <strong>{data.certificate_issued_count}</strong>
                <span className="results-kpi-sub">
                  {data.certificate_revoked_count} revoked
                </span>
              </dd>
            </div>
          </dl>

          <div className="results-panels-grid">
            <div className="results-left-col">
              <section className="results-gate-card">
                <h2 className="eyebrow results-col-title">
                  Gate check-ins by entry lane
                </h2>
                {data.gate_check_ins.length ? (
                  <ul className="tally-list results-gate-bars">
                    {data.gate_check_ins.map((g) => {
                      const max = Math.max(
                        1,
                        ...data.gate_check_ins.map((x) => x.accepted_check_ins),
                      );
                      const widthPct = Math.round(
                        (g.accepted_check_ins / max) * 100,
                      );
                      return (
                        <li key={g.gate_id} className="results-gate-row">
                          <div className="results-gate-label">
                            <span>
                              {gateLabel(
                                information.detail?.gates ??
                                  data.gate_check_ins,
                                g.gate_id,
                              )}
                            </span>
                            <strong>{g.accepted_check_ins} check-ins</strong>
                          </div>
                          <div className="results-bar-track" aria-hidden="true">
                            <div
                              className="results-bar-fill"
                              style={{ width: `${widthPct}%` }}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="field-help">No configured gates.</p>
                )}
              </section>

              <section className="results-provenance-box">
                <h2 className="eyebrow results-col-title">
                  Data limitations &amp; provenance
                </h2>
                <ul className="results-limitations-list">
                  <li>
                    Registration counts include retained rows; attendance
                    percentage uses the current registered population.
                  </li>
                  {data.data_limitations.map((code) => (
                    <li key={code}>{limitations[code] ?? code}</li>
                  ))}
                </ul>
              </section>
            </div>

            <div className="results-right-col">
              <h2 className="eyebrow results-col-title">
                Certificate email submissions
              </h2>
              <section
                className="results-delivery-card"
                aria-label="Certificate email submissions"
              >
                <dl className="results-delivery-rows">
                  {Object.entries(data.certificate_delivery_counts).map(
                    ([state, count]) => (
                      <div key={state} className="results-delivery-row">
                        <dt>
                          <span
                            className={`results-dot is-${state.toLowerCase()}`}
                          >
                            {humanLabel(state)}
                          </span>
                          <span className="results-delivery-sub">
                            {deliveryHelp[state] ??
                              "Delivery state recorded by outbound mail relay."}
                          </span>
                        </dt>
                        <dd>{count}</dd>
                      </div>
                    ),
                  )}
                </dl>
              </section>
              <div className="results-delivery-footer">
                <p>
                  SENT means accepted for submission, not confirmed recipient
                  receipt. Need full per-action accountability?
                </p>
                <a
                  className="gate-open-link"
                  href={`/audit/${encodeURIComponent(eventId)}`}
                >
                  Open Activity &amp; Audit log →
                </a>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
