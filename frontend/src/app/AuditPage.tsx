import { Eye, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ReviewEntry } from "./ReviewEntry";
import { EventContextShell } from "../components/layout/EventContextShell";
import { humanLabel } from "./event-presentation";
import { formatEventTime, serializeEventTime } from "../services/event-time";
import { useEventInformation } from "./useEventInformation";
import {
  reviewRequest,
  reviewMessage,
  type AuditEventDetail,
  type AuditEventDetailResponse,
  type AuditList,
  type AuditPersonSummary,
  type AuditRecord,
} from "../services/event-review";

const targets = [
  "EVENT",
  "GATE",
  "USER",
  "REGISTRATION",
  "CREDENTIAL",
  "SCAN_DECISION",
  "PRIVATE_ACCESS_LINK",
  "CERTIFICATE",
  "CERTIFICATE_ISSUE_WORK",
  "CERTIFICATE_BATCH",
  "CERTIFICATE_DELIVERY",
  "VOLUNTEER_TASK",
  "UNKNOWN",
];

const NOISY_READ_ACTIONS = new Set([
  "AUDIT_SEARCHED",
  "EVENT_RESULTS_VIEWED",
  "REGISTRATION_VIEWED",
  "CREDENTIAL_VIEWED",
  "CERTIFICATE_STATUS_VIEWED",
  "CERTIFICATE_ARTIFACT_VIEWED",
  "CERTIFICATE_CANDIDATES_VIEWED",
  "CERTIFICATE_PREVIEW_VIEWED",
]);

function isNoisyReadAction(action: string): boolean {
  return NOISY_READ_ACTIONS.has(action) || action.endsWith("_VIEWED");
}

const FRIENDLY_ACTION_LABELS: Record<string, string> = {
  SCAN_CHECK_IN: "Gate entry",
  SCAN_CHECK_OUT: "Gate exit",
  GATE_CREATED: "Gate created",
  VOLUNTEER_TASK_CREATED: "Task assigned",
  VOLUNTEER_TASK_UPDATED: "Task updated",
  VOLUNTEER_TASK_REASSIGNED: "Task reassigned",
  VOLUNTEER_TASK_STATUS_CHANGED: "Task progress updated",
  VOLUNTEER_TASK_CANCELLED: "Task cancelled",
  REGISTRATION_CREATED: "Attendee registered",
  REGISTRATION_CANCELLED: "Registration cancelled",
  STAFF_GRANTED: "Staff role assigned",
  STAFF_REVOKED: "Staff role removed",
  STAFF_EMAIL_VERIFIED: "Team email verified",
  EVENT_CREATED: "Event created",
  EVENT_UPDATED: "Event updated",
  EVENT_TRANSITIONED: "Event status changed",
  PRIVATE_LINK_ISSUED: "Private link created",
  PRIVATE_LINK_REISSUED: "Private link reissued",
  PRIVATE_LINK_REVOKED: "Private link revoked",
  CERTIFICATE_ISSUED: "Certificate issued",
  CERTIFICATE_REVOKED: "Certificate revoked",
  CERTIFICATE_BATCH_ACCEPTED: "Certificate batch started",
  CERTIFICATE_BATCH_COMPLETED: "Certificate batch completed",
  CERTIFICATE_DELIVERY_OUTCOME: "Certificate email delivered",
};

function friendlyActionLabel(action: string): string {
  return FRIENDLY_ACTION_LABELS[action] ?? humanLabel(action);
}

function outcomeTone(outcome: string): "denied" | "warning" | "accepted" {
  if (/denied|fail|reject|error/i.test(outcome)) return "denied";
  if (/dup|pend|warn/i.test(outcome)) return "warning";
  return "accepted";
}

function PersonDetailSection({
  heading,
  person,
}: {
  heading: string;
  person: AuditPersonSummary;
}) {
  const rows: [string, string][] = [
    [
      "Name",
      person.name ??
        (person.kind === "GUEST"
          ? "Verified guest"
          : person.kind === "SYSTEM"
            ? "System"
            : "Not provided"),
    ],
  ];
  if (person.email) rows.push(["Email", person.email]);
  if (person.phone) rows.push(["Phone", person.phone]);
  if (person.organization) rows.push(["Organization", person.organization]);
  if (person.affiliation_id) rows.push(["ID", person.affiliation_id]);
  if (!person.email && !person.phone && person.kind === "ACCOUNT") {
    rows.push(["Email", "Not on file"]);
  }

  return (
    <section className="audit-detail-section">
      <h4>{heading}</h4>
      <dl className="audit-detail-dl">
        {rows.map(([label, value]) => (
          <div key={label} className="audit-detail-row">
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function AuditPage({ eventId }: { eventId: string }) {
  return (
    <ReviewEntry title="Recorded event activity" hideHero>
      {(_actor, fail) => <AuditView eventId={eventId} fail={fail} />}
    </ReviewEntry>
  );
}

function AuditView({
  eventId,
  fail,
}: {
  eventId: string;
  fail: (e: unknown) => void;
}) {
  const [data, setData] = useState<AuditList | null>(null),
    [message, setMessage] = useState(""),
    [query, setQuery] = useState(""),
    [attempt, setAttempt] = useState(0),
    [showAllRecords, setShowAllRecords] = useState(false);

  const [activeRecord, setActiveRecord] = useState<AuditRecord | null>(null);
  const [detailState, setDetailState] = useState<
    | { phase: "idle" }
    | { phase: "loading" }
    | { phase: "ready"; detail: AuditEventDetail }
    | { phase: "error"; message: string }
  >({ phase: "idle" });

  const information = useEventInformation(eventId);

  useEffect(() => {
    const c = new AbortController();
    setData(null);
    setMessage("");
    void reviewRequest<AuditList>(
      `/events/${encodeURIComponent(eventId)}/audit-events${query ? `?${query}` : ""}`,
      c.signal,
    )
      .then((r) => {
        if (!c.signal.aborted) setData(r.data);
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
  }, [eventId, query, attempt]);

  useEffect(() => {
    if (!activeRecord) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveRecord(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeRecord]);

  useEffect(() => {
    if (!activeRecord) {
      setDetailState({ phase: "idle" });
      return;
    }
    const c = new AbortController();
    setDetailState({ phase: "loading" });
    void reviewRequest<AuditEventDetailResponse>(
      `/events/${encodeURIComponent(eventId)}/audit-events/${encodeURIComponent(activeRecord.id)}/details`,
      c.signal,
    )
      .then((r) => {
        if (!c.signal.aborted) {
          setDetailState({ phase: "ready", detail: r.data.detail });
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) {
          setDetailState({ phase: "error", message: reviewMessage(e) });
          fail(e);
        }
      });
    return () => c.abort();
  }, [activeRecord, eventId]);

  const queryParams = new URLSearchParams(query);
  const explicitActionFilter = queryParams.get("action") ?? "";
  const effectiveShowAll =
    showAllRecords ||
    (explicitActionFilter.length > 0 &&
      isNoisyReadAction(explicitActionFilter));

  const visibleItems = data
    ? effectiveShowAll
      ? data.items
      : data.items.filter((r) => !isNoisyReadAction(r.action))
    : [];

  return (
    <div className="audit-page-wrap">
      <EventContextShell
        eventId={eventId}
        eventName={information.detail?.name ?? "Event"}
        title="Recorded event activity"
        subtitle="Track gate entries and exits, gate creation, volunteer task assignments, and team actions."
        statusLabel={
          data
            ? `Activity log · ${visibleItems.length} ${visibleItems.length === 1 ? "entry" : "entries"}`
            : "Activity log"
        }
        statusTone="live"
        activeTab="audit"
        onRefresh={() => setAttempt((a) => a + 1)}
        refreshLabel="Refresh activity"
      />

      <form
        className="audit-filter-form"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget),
            p = new URLSearchParams();
          try {
            for (const key of [
              "actor",
              "action",
              "outcome",
              "target_type",
              "from",
              "to",
            ]) {
              const value = String(f.get(key) ?? "").trim();
              if (value)
                p.set(
                  key,
                  key === "from" || key === "to"
                    ? serializeEventTime(
                        value,
                        information.detail?.time_zone ?? "",
                      )!
                    : value,
                );
            }
          } catch (error) {
            setMessage((error as Error).message);
            return;
          }
          setQuery(p.toString());
          setAttempt((a) => a + 1);
        }}
        onReset={() => {
          setQuery("");
          setAttempt((a) => a + 1);
        }}
      >
        <div className="audit-filter-bar">
          <label className="audit-filter-field">
            <span>Actor</span>
            <input name="actor" placeholder="Actor ID, SYSTEM, or GUEST" />
          </label>
          <label className="audit-filter-field">
            <span>Action</span>
            <input
              name="action"
              maxLength={80}
              list="audit-action-suggestions"
              placeholder="All actions"
            />
            <datalist id="audit-action-suggestions">
              <option value="SCAN_CHECK_IN" label="Gate entry" />
              <option value="SCAN_CHECK_OUT" label="Gate exit" />
              <option value="GATE_CREATED" label="Gate created" />
              <option value="VOLUNTEER_TASK_CREATED" label="Task assigned" />
              <option
                value="VOLUNTEER_TASK_STATUS_CHANGED"
                label="Task progress updated"
              />
              <option
                value="REGISTRATION_CREATED"
                label="Attendee registered"
              />
              <option value="STAFF_GRANTED" label="Staff role assigned" />
              <option value="EVENT_TRANSITIONED" label="Event status changed" />
              <option value="CERTIFICATE_ISSUED" label="Certificate issued" />
            </datalist>
          </label>
          <label className="audit-filter-field">
            <span>Target entity</span>
            <select name="target_type">
              <option value="">All targets</option>
              {targets.map((t) => (
                <option key={t} value={t}>
                  {humanLabel(t)}
                </option>
              ))}
            </select>
          </label>
          <label className="audit-filter-field">
            <span>Outcome</span>
            <select name="outcome">
              <option value="">All outcomes</option>
              <option value="ACCEPTED">Accepted</option>
              <option value="SUCCESS">Success</option>
              <option value="DENIED">Denied</option>
              <option value="REJECTED">Rejected</option>
              <option value="FAILED">Failed</option>
            </select>
          </label>
          <div style={{ display: "flex", gap: "8px", alignItems: "flex-end" }}>
            <button type="submit" className="v3-btn v3-btn-md v3-btn-primary">
              Search activity
            </button>
            {query && (
              <button type="reset" className="v3-btn v3-btn-md v3-btn-outline">
                Reset
              </button>
            )}
          </div>
        </div>
        <div className="audit-toolbar-meta-row">
          <details className="audit-time-disclosure">
            <summary>Filter by event date &amp; time window</summary>
            <div className="audit-time-toolbar">
              <label>
                From (event time, inclusive)
                <input name="from" type="datetime-local" />
              </label>
              <label>
                To (event time, exclusive)
                <input name="to" type="datetime-local" />
              </label>
            </div>
          </details>
          <div
            className="audit-mode-switch"
            role="group"
            aria-label="Activity visibility"
          >
            <button
              type="button"
              className={!effectiveShowAll ? "is-active" : undefined}
              aria-pressed={!effectiveShowAll}
              onClick={() => setShowAllRecords(false)}
            >
              Key activity
            </button>
            <button
              type="button"
              className={effectiveShowAll ? "is-active" : undefined}
              aria-pressed={effectiveShowAll}
              onClick={() => setShowAllRecords(true)}
            >
              All records
            </button>
          </div>
        </div>
      </form>

      {message && (
        <p role="alert" className="notice critical">
          {message}
        </p>
      )}
      {!data && !message && <p role="status">Loading activity…</p>}
      {data && (
        <>
          {!visibleItems.length ? (
            <div className="empty-state task-empty-card">
              <h3>No matching activity.</h3>
              <p>
                {data.items.length > 0 && !effectiveShowAll
                  ? "Only background view logs exist on this page. Gate scans, gate creations, tasks, and registrations appear here automatically."
                  : "Adjust the actor, action, outcome, or date window filters above and run the search again."}
              </p>
            </div>
          ) : (
            <div
              className="review-table audit-table-wrap"
              tabIndex={0}
              role="region"
              aria-label="Activity records"
            >
              <table className="audit-table">
                <thead>
                  <tr>
                    {[
                      "Timestamp",
                      "Actor",
                      "Action & details",
                      "Target entity",
                      "Outcome",
                    ].map((h) => (
                      <th key={h} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visibleItems.map((r) => (
                    <tr key={r.id}>
                      <td data-label="Timestamp" className="audit-time-cell">
                        {formatEventTime(
                          r.occurred_at,
                          information.detail?.time_zone ?? null,
                        )}
                      </td>
                      <td data-label="Actor" className="audit-actor-cell">
                        {humanLabel(r.actor.kind)}
                      </td>
                      <td
                        data-label="Action & details"
                        className="audit-action-cell"
                      >
                        {friendlyActionLabel(r.action)}
                      </td>
                      <td data-label="Target entity">
                        <span className="audit-target-pill">
                          {humanLabel(r.target_type)}
                        </span>
                      </td>
                      <td data-label="Outcome" className="audit-outcome-cell">
                        <div className="audit-outcome-actions">
                          <button
                            type="button"
                            className="audit-view-btn"
                            aria-label={`View details for ${friendlyActionLabel(r.action)}`}
                            onClick={() => setActiveRecord(r)}
                          >
                            <Eye aria-hidden="true" size={13} />
                            <span>View</span>
                          </button>
                          <span
                            className={`audit-outcome is-${outcomeTone(r.outcome)}`}
                          >
                            {humanLabel(r.outcome)}
                          </span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.next_cursor && (
            <div className="audit-pagination-row">
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  const p = new URLSearchParams(query);
                  p.set("cursor", data.next_cursor!);
                  setQuery(p.toString());
                }}
              >
                Next activity
              </button>
            </div>
          )}
        </>
      )}

      {activeRecord && (
        <div
          className="audit-detail-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveRecord(null);
          }}
        >
          <div
            className="audit-detail-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="audit-detail-title"
          >
            <div className="audit-detail-header">
              <div>
                <span className="team-kicker">ACTIVITY DETAILS</span>
                <h2 id="audit-detail-title">
                  {friendlyActionLabel(activeRecord.action)}
                </h2>
                <p className="audit-detail-timestamp">
                  {formatEventTime(
                    activeRecord.occurred_at,
                    information.detail?.time_zone ?? null,
                  )}
                </p>
              </div>
              <div className="audit-detail-header-right">
                <span
                  className={`audit-outcome is-${outcomeTone(activeRecord.outcome)}`}
                >
                  {humanLabel(activeRecord.outcome)}
                </span>
                <button
                  type="button"
                  className="v3-btn v3-btn-sm v3-btn-outline v3-btn-icon"
                  aria-label="Close activity details"
                  onClick={() => setActiveRecord(null)}
                >
                  <X aria-hidden="true" size={15} />
                </button>
              </div>
            </div>

            <div className="audit-detail-body">
              {detailState.phase === "loading" && (
                <p role="status" className="audit-detail-loading">
                  Loading activity details…
                </p>
              )}
              {detailState.phase === "error" && (
                <p role="alert" className="notice critical">
                  {detailState.message}
                </p>
              )}
              {detailState.phase === "ready" && (
                <>
                  {detailState.detail.subject_person && (
                    <PersonDetailSection
                      heading={
                        detailState.detail.subject_person.role_label ??
                        "Person details"
                      }
                      person={detailState.detail.subject_person}
                    />
                  )}
                  {detailState.detail.details.length > 0 && (
                    <section className="audit-detail-section">
                      <h4>Activity summary</h4>
                      <dl className="audit-detail-dl">
                        {detailState.detail.details.map((item) => (
                          <div key={item.label} className="audit-detail-row">
                            <dt>{item.label}</dt>
                            <dd>{item.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </section>
                  )}
                  <PersonDetailSection
                    heading={
                      detailState.detail.subject_person
                        ? "Performed by"
                        : "Actor details"
                    }
                    person={detailState.detail.actor}
                  />
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
