import { useEffect, useMemo, useState } from "react";
import { QrCode, Tv } from "lucide-react";
import { EventContextShell } from "../components/layout/EventContextShell";
import { useOperations } from "./useOperations";
import { useForecastModel } from "./useForecasts";
import { humanLabel } from "./event-presentation";
import { useEventInformation } from "./useEventInformation";
import { OccupancyTrend, type OccupancySample } from "./OccupancyTrend";
import { BigScreen } from "./BigScreen";
import { gateLabel } from "./gate-label";
import { formatEventTime } from "../services/event-time";
import { currentActor } from "../services/proof";
import { listStaff, type StaffAssignment } from "../services/staff";
import { LiveValue } from "../components/common/LiveValue";
import {
  CapacityMeter,
  capacityTone,
} from "../components/common/CapacityMeter";
import { StatusDot, type StatusTone } from "../components/common/StatusDot";
export function OccupancyPage({ eventId }: { eventId: string }) {
  const [attempt, setAttempt] = useState(0);
  const { state, connection } = useOperations(eventId, attempt);
  const information = useEventInformation(eventId);
  const [role, setRole] = useState<string | null>(null);
  const denied =
    state.phase === "error" && [401, 403, 404].includes(state.status);
  useEffect(() => {
    if (denied) information.clear();
  }, [denied, information.clear]);
  useEffect(() => {
    let active = true;
    setRole(null);
    if (!denied)
      void currentActor()
        .then((actor) => {
          if (!active) return;
          const admin = actor.assignments.some(
            (assignment) =>
              assignment.event_id === eventId &&
              assignment.role === "EVENT_ADMIN",
          );
          // A successful operations read is required before showing this label:
          // the server admits only the capable owner or this event's assigned Admin.
          setRole(
            admin
              ? "Event Admin"
              : actor.organizer_capable
                ? "Organizer"
                : null,
          );
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [eventId, denied]);
  const snapshot = state.phase === "ready" ? state.snapshot : null;
  const [samples, setSamples] = useState<OccupancySample[]>([]);
  const [bigScreen, setBigScreen] = useState(false);
  const [ackRevision, setAckRevision] = useState<number | null>(null);
  const [staffAssignments, setStaffAssignments] = useState<
    StaffAssignment[] | null
  >(null);
  const forecastModel = useForecastModel(eventId, state, connection);
  const forecast = useMemo(
    () => ({
      run: forecastModel.lost ? null : (forecastModel.run ?? null),
      stale: forecastModel.stale,
    }),
    [forecastModel.lost, forecastModel.run, forecastModel.stale],
  );
  useEffect(() => {
    if (denied || state.phase !== "ready") {
      setStaffAssignments(null);
      return;
    }
    const controller = new AbortController();
    listStaff(eventId, controller.signal)
      .then((res) => setStaffAssignments(res.assignments))
      .catch(() => setStaffAssignments(null));
    return () => controller.abort();
  }, [eventId, denied, state.phase]);
  const sampleAt = snapshot ? Date.parse(snapshot.as_of) : NaN;
  const sampleValue = snapshot?.occupied;
  useEffect(() => {
    if (sampleValue === undefined || !Number.isFinite(sampleAt)) return;
    // One point per authoritative snapshot, kept in time order.
    setSamples((current) =>
      [
        ...current.filter((s) => s.at !== sampleAt),
        { at: sampleAt, occupied: sampleValue },
      ]
        .sort((a, b) => a.at - b.at)
        .slice(-240),
    );
  }, [sampleAt, sampleValue]);
  const over =
    snapshot !== null &&
    snapshot.capacity !== null &&
    snapshot.occupied > snapshot.capacity;
  const connectionTone: StatusTone = connection.startsWith("Reconciling")
    ? "pending"
    : connection.startsWith("Live")
      ? "live"
      : "degraded";
  const tone = snapshot
    ? capacityTone(snapshot.occupied, snapshot.capacity)
    : "unknown";
  const timeZone = information.detail?.time_zone ?? null;
  const gates = information.detail?.gates ?? [];
  const sortedGates = useMemo(
    () => [...gates].sort((a, b) => a.gate_id.localeCompare(b.gate_id)),
    [gates],
  );
  const gateSummary = useMemo(() => {
    const byGate: Record<string, { security: number; volunteer: number }> = {};
    for (const row of staffAssignments ?? []) {
      if (!row.gateId) continue;
      if (!byGate[row.gateId])
        byGate[row.gateId] = { security: 0, volunteer: 0 };
      if (row.role === "GATE_SECURITY") byGate[row.gateId].security += 1;
      else if (row.role === "VOLUNTEER") byGate[row.gateId].volunteer += 1;
    }
    const totalStaff = (staffAssignments ?? []).length;
    const onlineCount =
      snapshot?.event_state === "LIVE" ? sortedGates.length : 0;
    return { byGate, totalStaff, onlineCount };
  }, [staffAssignments, snapshot?.event_state, sortedGates.length]);
  const point30 =
    forecast.run?.status === "AVAILABLE"
      ? (forecast.run.points.find((p) => p.horizon_minutes === 30) ?? null)
      : null;
  const peakPoint =
    forecast.run?.status === "AVAILABLE" && forecast.run.points.length > 0
      ? forecast.run.points.reduce((best, p) =>
          p.predicted_occupancy > best.predicted_occupancy ? p : best,
        )
      : null;
  return (
    <main className="page-shell operations-page">
      <EventContextShell
        eventId={eventId}
        eventName={snapshot?.event_name ?? "Live Operations"}
        title={snapshot ? snapshot.event_name : "Live Operations"}
        subtitle={
          state.phase === "ready"
            ? `Role: ${role ?? "Unconfirmed — return to the workspace to check your role"}`
            : "Real-time venue occupancy, gate throughput, and advisory forecast."
        }
        statusLabel={
          state.phase === "ready"
            ? humanLabel(state.snapshot.event_state)
            : undefined
        }
        statusTone={
          state.phase === "ready"
            ? state.snapshot.event_state === "LIVE"
              ? "live"
              : state.snapshot.event_state === "PUBLISHED"
                ? "published"
                : state.snapshot.event_state === "COMPLETED"
                  ? "completed"
                  : "draft"
            : "draft"
        }
        activeTab="operations"
        onRefresh={
          state.phase === "ready"
            ? () => setAttempt((value) => value + 1)
            : undefined
        }
        refreshLabel="Refresh occupancy"
        headerActions={
          state.phase === "ready" ? (
            <>
              <button
                type="button"
                className="v3-btn v3-btn-md v3-btn-outline"
                onClick={() => setBigScreen(true)}
              >
                <Tv aria-hidden="true" size={15} />
                <span>Big screen</span>
              </button>
              <a className="v3-btn v3-btn-md v3-btn-primary" href="/scanner">
                <QrCode aria-hidden="true" size={15} />
                <span>Gate scanner</span>
              </a>
            </>
          ) : undefined
        }
      />
      {state.phase !== "ready" && (
        <p
          className="freshness"
          aria-live="polite"
          style={{ marginBottom: "14px" }}
        >
          <StatusDot tone={connectionTone} />{" "}
          {connection.startsWith("Reconciling")
            ? "Updating latest information… Last confirmed values are shown until the update is confirmed."
            : "Latest information is not confirmed."}
        </p>
      )}
      {state.phase === "loading" ? (
        <p role="status" className="notice is-loading ops-occupancy">
          Loading occupancy snapshot...
        </p>
      ) : state.phase === "error" ? (
        <section className="notice critical ops-occupancy" role="alert">
          <p>{state.message}</p>
          <button
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Retry operations read
          </button>
        </section>
      ) : (
        <section
          aria-label="Event occupancy"
          className="ops-occupancy ops-panel reveal"
          data-revision={state.snapshot.revision}
        >
          <dl className="occupancy-values ops-metrics">
            <div className={`ops-primary capacity-${tone}`}>
              <dt>Inside venue</dt>
              <dd className="ops-kpi-inline">
                <LiveValue value={state.snapshot.occupied} />
                <span className="ops-kpi-meta">
                  <span aria-hidden="true"> / </span>
                  <span>{state.snapshot.capacity ?? "Not configured"}</span>
                  <span aria-hidden="true"> (</span>
                  <LiveValue
                    value={
                      state.snapshot.utilization_percentage === null
                        ? "Unavailable"
                        : state.snapshot.utilization_percentage + "%"
                    }
                  />
                  <span aria-hidden="true">)</span>
                </span>
              </dd>
              <CapacityMeter
                occupied={state.snapshot.occupied}
                capacity={state.snapshot.capacity}
              />
              {state.snapshot.occupied === 0 && (
                <dd className="ops-kpi-sub">No accepted check-ins recorded.</dd>
              )}
            </div>
            <div>
              <dt>Registered</dt>
              <dd>
                <LiveValue value={state.snapshot.registered} />
              </dd>
              <dd className="ops-kpi-sub">
                <LiveValue value={state.snapshot.remaining ?? "Unavailable"} />{" "}
                remaining
              </dd>
            </div>
            <div>
              <dt>30m forecast</dt>
              <dd>
                {point30
                  ? (() => {
                      const delta =
                        point30.predicted_occupancy - state.snapshot.occupied;
                      return `${delta >= 0 ? "+" : ""}${delta}`;
                    })()
                  : "—"}
              </dd>
              <dd className="ops-kpi-sub">
                {point30
                  ? `Expected ${point30.predicted_occupancy} inside`
                  : forecast.run
                    ? "Unavailable"
                    : "Pending"}
              </dd>
            </div>
            <div>
              <dt>Gates online</dt>
              <dd>
                {sortedGates.length > 0
                  ? `${gateSummary.onlineCount} / ${sortedGates.length}`
                  : "0"}
              </dd>
              <dd className="ops-kpi-sub">
                {gateSummary.totalStaff > 0
                  ? `${gateSummary.totalStaff} staff assigned · ${humanLabel(state.snapshot.event_state)}`
                  : `${humanLabel(state.snapshot.event_state)} mode`}
              </dd>
            </div>
          </dl>

          {(over || tone !== "normal" || state.snapshot.occupied > 0) && (
            <div
              className={`ops-advisory-strip tone-${tone}${ackRevision === state.snapshot.revision ? " is-acknowledged" : ""}`}
            >
              <div className="ops-advisory-body">
                <p className={`notice capacity-note capacity-${tone}`}>
                  <strong className="ops-advisory-prefix">Advisory · </strong>
                  {over
                    ? "Above configured registration capacity. This is a factual occupancy state; valid registered participants may still check in."
                    : state.snapshot.capacity !== null &&
                        state.snapshot.occupied === state.snapshot.capacity
                      ? "At configured registration capacity. This does not block valid check-ins."
                      : state.snapshot.capacity === null
                        ? "Registration capacity is not configured; capacity comparison is unavailable."
                        : "Below configured registration capacity."}
                </p>
                <p className="field-help ops-advisory-note">
                  Registration capacity is a registration limit, not a
                  gate-entry ceiling.
                </p>
              </div>
              <button
                type="button"
                className="v3-btn v3-btn-sm v3-btn-outline ops-ack-btn"
                aria-pressed={ackRevision === state.snapshot.revision}
                onClick={() =>
                  setAckRevision((curr) =>
                    curr === state.snapshot.revision
                      ? null
                      : state.snapshot.revision,
                  )
                }
              >
                {ackRevision === state.snapshot.revision
                  ? "Acknowledged"
                  : "Acknowledge"}
              </button>
            </div>
          )}

          <div className="ops-grid ops-body-grid">
            <div className="ops-visual-col">
              <div className="ops-section-head">
                <span className="ops-section-eyebrow">
                  Arrival pace &amp; 60m forecast
                </span>
                {peakPoint && (
                  <span className="ops-peak-readout">
                    Peak est. {peakPoint.predicted_occupancy}
                    {state.snapshot.capacity !== null
                      ? ` / ${state.snapshot.capacity}`
                      : ""}{" "}
                    at {formatEventTime(peakPoint.target_at, timeZone)}
                  </span>
                )}
              </div>
              <OccupancyTrend
                samples={samples}
                capacity={state.snapshot.capacity}
                forecast={forecast.run}
                forecastStale={forecast.stale}
                timeZone={timeZone}
              />
            </div>

            <aside
              className="ops-gates-col"
              aria-label="Configured entry gates"
            >
              <div className="ops-section-head">
                <span className="ops-section-eyebrow">Active gates</span>
              </div>
              {sortedGates.length === 0 ? (
                <p className="ops-gates-empty">
                  No gates configured yet. Add entry lanes in Details &amp;
                  gates.
                </p>
              ) : (
                <ul className="ops-gates-list">
                  {sortedGates.map((gate) => {
                    const counts = gateSummary.byGate[gate.gate_id] ?? {
                      security: 0,
                      volunteer: 0,
                    };
                    const assignedSummary =
                      staffAssignments === null
                        ? `${humanLabel(state.snapshot.event_state)} gate lane`
                        : counts.security > 0
                          ? `Assigned: ${counts.security} Gate/Security staff${counts.volunteer > 0 ? ` · ${counts.volunteer} Volunteer` : ""}`
                          : counts.volunteer > 0
                            ? `Assigned: ${counts.volunteer} Volunteer staff`
                            : "Assigned: 0 Gate/Security staff";
                    const gateStatusLabel =
                      state.snapshot.event_state === "LIVE"
                        ? "Online"
                        : humanLabel(state.snapshot.event_state);
                    const gateStatusTone: StatusTone =
                      state.snapshot.event_state === "LIVE"
                        ? counts.security > 0
                          ? "live"
                          : "pending"
                        : "degraded";
                    return (
                      <li key={gate.gate_id} className="ops-gate-row">
                        <div className="ops-gate-main">
                          <span className="ops-gate-name">
                            {gateLabel(sortedGates, gate.gate_id)}
                          </span>
                          <span className="ops-gate-sub">
                            {assignedSummary}
                          </span>
                        </div>
                        <div className="ops-gate-meta">
                          <span className="ops-gate-status">
                            <StatusDot tone={gateStatusTone} />
                            {gateStatusLabel}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="ops-gates-footer">
                <p className="ops-gate-last-scan">
                  Last check-in ·{" "}
                  {state.snapshot.last_attendance_at
                    ? formatEventTime(
                        state.snapshot.last_attendance_at,
                        timeZone,
                      )
                    : "No accepted check-ins recorded"}
                </p>
              </div>
            </aside>
          </div>

          <footer className="ops-secondary-footer">
            <div className="ops-freshness">
              <p className="freshness">
                Event status: {humanLabel(state.snapshot.event_state)}.
                {state.snapshot.event_state === "LIVE"
                  ? " Check-in is open for eligible registrations."
                  : " Check-in is closed."}
              </p>
              <p className="freshness">
                Confirmed as of:{" "}
                {formatEventTime(state.snapshot.as_of, timeZone)}.
              </p>
              <p className="freshness">
                Calculated:{" "}
                {formatEventTime(state.snapshot.calculated_at, timeZone)}.{" "}
                Attendance last changed:{" "}
                {state.snapshot.last_attendance_at
                  ? formatEventTime(state.snapshot.last_attendance_at, timeZone)
                  : "No accepted check-ins recorded"}
                .
              </p>
              <p className="freshness">{connection}</p>
              {!connection.startsWith("Live") && (
                <p className="freshness" aria-live="polite">
                  {connection.startsWith("Reconciling")
                    ? "Updating latest information… Last confirmed values are shown until the update is confirmed."
                    : "Live connection unavailable. Showing last confirmed information; refresh to check the latest values."}
                </p>
              )}
            </div>
          </footer>
        </section>
      )}
      {bigScreen && snapshot && (
        <BigScreen
          eventId={eventId}
          snapshot={snapshot}
          forecast={forecast.run}
          forecastStale={forecast.stale}
          connectionTone={connectionTone}
          connectionLabel={
            connectionTone === "live"
              ? "Connected"
              : connectionTone === "pending"
                ? "Updating"
                : "Live connection unavailable · last confirmed"
          }
          samples={samples}
          gates={information.detail?.gates ?? []}
          timeZone={timeZone}
          onClose={() => setBigScreen(false)}
        />
      )}
    </main>
  );
}
