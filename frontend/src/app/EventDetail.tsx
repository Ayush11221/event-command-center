import { Celebration } from "../components/common/Celebration";
import type { ReactNode } from "react";
import {
  CalendarClock,
  Check,
  Copy,
  Info,
  Pencil,
  QrCode,
  RefreshCw,
  Ticket,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AutoFadeNotice } from "../components/common/ToastRegion";
import {
  EventApiError,
  getEventDetail,
  getEventShareQr,
  type ManagementDetail,
} from "../services/events";
import { downloadEventPosterPng } from "../services/event-poster";
import { formatEventTime } from "../services/event-time";
import type { StaffList } from "../services/staff";
import type { OperationsSnapshot } from "../services/occupancy";
import type { EventContext } from "./contexts";
import { EditEventForm } from "./EditEventForm";
import { EventRegistrations } from "./EventRegistrations";
import { GatePanel } from "./GatePanel";
import { LifecyclePanel } from "./LifecyclePanel";
import { PrivateLinkPanel } from "./PrivateLinkPanel";
import { TeamPanel } from "./TeamPanel";
import { humanLabel, readinessLabels } from "./event-presentation";

export type WorkspaceSection =
  "overview" | "setup" | "registrations" | "team" | "gates";
interface Props {
  context: EventContext;
  csrf?: string;
  section?: WorkspaceSection;
  refreshToken?: number;
  inShell?: boolean;
  onSectionChange?: (section: WorkspaceSection) => void;
  onUpdated?: (detail: ManagementDetail) => void;
  onSessionExpired: () => void;
  onScopeLost: () => void;
}
type DetailState =
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "ready"; detail: ManagementDetail };

export function EventDetail({
  context,
  csrf,
  section,
  refreshToken = 0,
  inShell = false,
  onSectionChange,
  onUpdated,
  onSessionExpired,
  onScopeLost,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [localSection, setLocalSection] =
    useState<WorkspaceSection>("overview");
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<DetailState>({ phase: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState("");
  const [team, setTeam] = useState<StaffList | null>(null);
  const [registrations, setRegistrations] = useState<OperationsSnapshot | null>(
    null,
  );
  const [shareBusy, setShareBusy] = useState(false);
  const [copiedShareLink, setCopiedShareLink] = useState(false);
  const [saveNotice, setSaveNotice] = useState("");
  const [shareNotice, setShareNotice] = useState<{
    message: string;
    tone: "success" | "critical";
  } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const currentRead = useRef<AbortController | null>(null);
  const version = useRef(0);
  const ready = useRef(false);
  const latestDetail = useRef<ManagementDetail | null>(null);
  const updated = useRef(onUpdated);
  updated.current = onUpdated;
  const { eventId, relationship } = context;
  const active = section ?? localSection;
  useEffect(() => {
    if (active === "setup") setEditing(true);
  }, [active]);
  const confirmedTeam = useCallback((data: StaffList) => setTeam(data), []);
  const confirmedCount = useCallback(
    (data: OperationsSnapshot | null) => setRegistrations(data),
    [],
  );
  const acceptCurrent = useCallback((detail: ManagementDetail) => {
    if (
      latestDetail.current?.event_id === detail.event_id &&
      latestDetail.current.revision > detail.revision
    )
      return;
    latestDetail.current = detail;
    version.current += 1;
    currentRead.current?.abort();
    ready.current = true;
    setRefreshing(false);
    setState({ phase: "ready", detail });
    updated.current?.(detail);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    currentRead.current = controller;
    const readVersion = ++version.current;
    if (!ready.current) setState({ phase: "loading" });
    else setRefreshing(true);
    setRefreshError("");
    void getEventDetail(eventId, controller.signal)
      .then((detail) => {
        if (controller.signal.aborted || readVersion !== version.current)
          return;
        if (
          latestDetail.current?.event_id === detail.event_id &&
          latestDetail.current.revision > detail.revision
        ) {
          setRefreshing(false);
          return;
        }
        latestDetail.current = detail;
        ready.current = true;
        setState({ phase: "ready", detail });
        setRefreshing(false);
        updated.current?.(detail);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || readVersion !== version.current)
          return;
        setRefreshing(false);
        if (error instanceof EventApiError && error.status === 401) {
          onSessionExpired();
          return;
        }
        if (
          error instanceof EventApiError &&
          [403, 404].includes(error.status)
        ) {
          onScopeLost();
          return;
        }
        const reference =
          error instanceof EventApiError && error.correlationId
            ? ` Reference: ${error.correlationId}.`
            : "";
        const message = `Event details could not be updated. Check the connection and retry.${reference}`;
        if (ready.current) setRefreshError(message);
        else setState({ phase: "error", message });
      });
    return () => controller.abort();
  }, [eventId, attempt, refreshToken, onSessionExpired, onScopeLost]);
  useEffect(() => {
    if (state.phase === "ready") heading.current?.focus();
  }, [state.phase]);
  // Celebrate only a confirmed Published -> Live transition seen here.
  const lifecycleState = state.phase === "ready" ? state.detail.state : null;
  const previousState = useRef(lifecycleState);
  const [celebrate, setCelebrate] = useState(0);
  useEffect(() => {
    if (previousState.current === "PUBLISHED" && lifecycleState === "LIVE")
      setCelebrate(Date.now());
    if (lifecycleState) previousState.current = lifecycleState;
  }, [lifecycleState]);
  if (state.phase === "loading")
    return (
      <p role="status" className="notice is-loading">
        Loading event detail…
      </p>
    );
  if (state.phase === "error")
    return (
      <div role="alert" className="notice critical">
        <p>{state.message}</p>
        <button type="button" onClick={() => setAttempt((value) => value + 1)}>
          Retry event detail
        </button>
      </div>
    );
  const { detail } = state;
  const canEdit =
    detail.permitted_actions.includes("EDIT_EVENT") &&
    (detail.state === "DRAFT" || detail.state === "PUBLISHED");
  const common = {
    detail,
    csrf,
    onCurrent: acceptCurrent,
    onSessionExpired,
    onScopeLost,
  };
  const showEditor = editing || active === "setup";
  const fieldList: [string, ReactNode][] = [
    ["Description", detail.description ?? "Not configured"],
    ["Public location", detail.public_location ?? "Not configured"],
    ["Event image", detail.image_url ?? "Not configured"],
    ["Category", detail.category ?? "Not configured"],
    ["Tags", detail.tags.join(", ") || "None"],
    [
      "Event access",
      detail.visibility === "PUBLIC"
        ? "Public"
        : detail.visibility === "PRIVATE"
          ? "Invitation"
          : "Not configured",
    ],
    ["Event starts", formatEventTime(detail.start_at, detail.time_zone)],
    ["Event ends", formatEventTime(detail.end_at, detail.time_zone)],
    ["Registration limit", detail.registration_capacity ?? "Not configured"],
    [
      "Registration opens",
      detail.registration_opens_at
        ? formatEventTime(detail.registration_opens_at, detail.time_zone)
        : "On publication",
    ],
    [
      "Registration closes",
      formatEventTime(
        detail.registration_closes_at ?? detail.start_at,
        detail.time_zone,
      ),
    ],
    [
      "Participants can cancel until",
      formatEventTime(
        detail.registration_cancellation_cutoff_at,
        detail.time_zone,
      ),
    ],
    ["Check-out", detail.checkout_enabled ? "Enabled" : "Disabled"],
  ];
  const pick = (labels: string[]) =>
    fieldList.filter(([label]) => labels.includes(label));
  const detailGroups: [string, LucideIcon, [string, ReactNode][]][] = [
    [
      "About this event",
      Info,
      pick([
        "Description",
        "Public location",
        "Event image",
        "Category",
        "Tags",
        "Event access",
      ]),
    ],
    ["Schedule", CalendarClock, pick(["Event starts", "Event ends"])],
    [
      "Registration policy",
      Ticket,
      pick([
        "Registration limit",
        "Registration opens",
        "Registration closes",
        "Participants can cancel until",
        "Check-out",
      ]),
    ],
  ];
  const optionalEmptyLabels: string[] = [];
  if (!detail.description) optionalEmptyLabels.push("Description");
  if (!detail.public_location) optionalEmptyLabels.push("Public location");
  if (!detail.image_url) optionalEmptyLabels.push("Cover banner");
  if (!detail.category) optionalEmptyLabels.push("Category");
  if (detail.tags.length === 0) optionalEmptyLabels.push("Tags");
  if (!detail.registration_cancellation_cutoff_at)
    optionalEmptyLabels.push("Cancel cutoff");

  const filteredDetailGroups: [string, LucideIcon, [string, ReactNode][]][] =
    detailGroups
      .map(([title, Icon, fields]) => {
        const populated = inShell
          ? fields.filter(
              ([, value]) => value !== "Not configured" && value !== "None",
            )
          : fields;
        return [title, Icon, populated] as [
          string,
          LucideIcon,
          [string, ReactNode][],
        ];
      })
      .filter(([, , fields]) => fields.length > 0);

  return (
    <section
      id="event-detail"
      aria-labelledby={inShell ? undefined : "event-detail-heading"}
      className="event-section"
    >
      <Celebration trigger={celebrate} />
      {!inShell && (
        <div className="page-heading event-hero">
          <div>
            <span
              aria-hidden="true"
              className={`state-pill state-${detail.state.toLowerCase()}`}
              data-label={humanLabel(detail.state)}
            />
            <h2 id="event-detail-heading" ref={heading} tabIndex={-1}>
              {detail.name}
            </h2>
          </div>
          <button
            type="button"
            className="secondary-button"
            disabled={refreshing}
            onClick={() => setAttempt((value) => value + 1)}
          >
            <RefreshCw aria-hidden="true" className="size-4" />
            Reload detail
          </button>
        </div>
      )}
      {refreshing && <p role="status">Updating latest information…</p>}
      {refreshError && (
        <p role="alert">{refreshError} Your entered values have been kept.</p>
      )}
      <div className="detail-tab" hidden={active !== "overview"}>
        {saveNotice && (
          <AutoFadeNotice
            message={saveNotice}
            tone="success"
            role="status"
            onClear={() => setSaveNotice("")}
          />
        )}
        <div className="overview-split-grid">
          <div className="overview-summary-col">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "12px",
                marginBottom: "12px",
              }}
            >
              <h3 style={{ margin: 0 }}>Event details</h3>
              {csrf && canEdit && (
                <button
                  type="button"
                  className="v3-btn v3-btn-sm v3-btn-outline overview-edit-button"
                  onClick={() => {
                    setEditing(true);
                    setLocalSection("setup");
                    onSectionChange?.("setup");
                  }}
                >
                  <Pencil aria-hidden="true" size={14} />
                  <span>Edit event</span>
                </button>
              )}
            </div>
            <div className="detail-groups">
              {filteredDetailGroups.map(([title, Icon, fields]) => (
                <section key={title} className="detail-group">
                  <h4>
                    <Icon aria-hidden="true" className="size-4" />
                    {title}
                  </h4>
                  <dl className="event-detail-fields">
                    {fields.map(([label, value]) => (
                      <div key={label}>
                        <dt>{label}</dt>
                        <dd>{value}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
            </div>
            {inShell && optionalEmptyLabels.length > 0 && csrf && canEdit && (
              <div
                style={{
                  marginTop: "16px",
                  padding: "12px 14px",
                  borderRadius: "10px",
                  border: "1px dashed var(--border)",
                  background: "var(--surface-inset)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "12px",
                  flexWrap: "wrap",
                  fontSize: "0.8125rem",
                  color: "var(--text-muted)",
                }}
              >
                <span>
                  Optional fields not added yet:{" "}
                  {optionalEmptyLabels.join(", ")}
                </span>
                <button
                  type="button"
                  className="text-button"
                  style={{ padding: 0, fontWeight: 600, color: "var(--text)" }}
                  onClick={() => {
                    setEditing(true);
                    setLocalSection("setup");
                    onSectionChange?.("setup");
                  }}
                >
                  Add in Setup →
                </button>
              </div>
            )}
          </div>
          <div className="overview-lifecycle-col">
            <LifecyclePanel
              {...common}
              owner={relationship === "owned"}
              registeredCount={
                registrations?.event_state === detail.state &&
                registrations.capacity === detail.registration_capacity
                  ? registrations.registered
                  : null
              }
            />
            {csrf &&
              detail.visibility === "PUBLIC" &&
              (detail.state === "PUBLISHED" || detail.state === "LIVE") && (
                <section className="share-event-card" aria-label="Share event">
                  <p className="eyebrow">SHARE &amp; PROMOTE</p>
                  <h3>Registration link &amp; QR poster</h3>
                  <p className="field-help">
                    Copy the public registration URL or download a printable QR
                    poster for campus boards.
                  </p>
                  <div className="share-event-actions">
                    <button
                      type="button"
                      className="v3-btn v3-btn-sm v3-btn-outline"
                      onClick={async () => {
                        const url = `${window.location.origin}/events/${encodeURIComponent(detail.event_id)}`;
                        try {
                          await navigator.clipboard.writeText(url);
                          setCopiedShareLink(true);
                          setShareNotice({
                            message: "Public event link copied to clipboard.",
                            tone: "success",
                          });
                          window.setTimeout(
                            () => setCopiedShareLink(false),
                            2000,
                          );
                        } catch {
                          setShareNotice({
                            message: `Share URL: ${url}`,
                            tone: "success",
                          });
                        }
                      }}
                    >
                      {copiedShareLink ? (
                        <Check aria-hidden="true" size={14} />
                      ) : (
                        <Copy aria-hidden="true" size={14} />
                      )}
                      <span>
                        {copiedShareLink ? "Link copied" : "Copy event link"}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="v3-btn v3-btn-sm v3-btn-outline"
                      disabled={shareBusy}
                      onClick={async () => {
                        setShareBusy(true);
                        setShareNotice(null);
                        try {
                          const qr = await getEventShareQr(detail.event_id);
                          const eventTime = detail.start_at
                            ? formatEventTime(detail.start_at, detail.time_zone)
                            : null;
                          await downloadEventPosterPng({
                            qrSvg: qr.qr_svg,
                            shareUrl: qr.share_url,
                            eventName: detail.name,
                            eventTime,
                            location: detail.public_location,
                          });
                          setShareNotice({
                            message: "Registration QR poster downloaded.",
                            tone: "success",
                          });
                        } catch {
                          setShareNotice({
                            message:
                              "Could not generate the QR poster right now. Retry in a moment.",
                            tone: "critical",
                          });
                        } finally {
                          setShareBusy(false);
                        }
                      }}
                    >
                      <QrCode aria-hidden="true" size={14} />
                      <span>
                        {shareBusy
                          ? "Generating poster…"
                          : "Download QR Poster (PNG)"}
                      </span>
                    </button>
                  </div>
                  {shareNotice && (
                    <AutoFadeNotice
                      message={shareNotice.message}
                      tone={shareNotice.tone}
                      role="status"
                      onClear={() => setShareNotice(null)}
                    />
                  )}
                </section>
              )}
          </div>
        </div>
      </div>
      <div className="detail-tab" hidden={active !== "setup"}>
        {!inShell && <h3>Setup</h3>}
        {relationship === "owned" &&
          detail.state === "DRAFT" &&
          detail.readiness.publish_blockers.length > 0 && (
            <div
              className="notice setup-checklist-card"
              style={{ marginBottom: "20px" }}
            >
              <strong>Still needed before publishing</strong>
              <ul>
                {detail.readiness.publish_blockers.map((reason) => (
                  <li key={reason}>
                    {readinessLabels[reason] ?? "Review the event setup."}
                  </li>
                ))}
              </ul>
            </div>
          )}
        <div
          className={
            detail.visibility === "PRIVATE"
              ? "setup-workspace-grid"
              : "setup-workspace-full"
          }
        >
          <div className="setup-main-col">
            {csrf && showEditor && (canEdit || editing) ? (
              <EditEventForm
                {...common}
                csrf={csrf}
                owner={relationship === "owned"}
                editable={canEdit}
                onSaved={() => {
                  setSaveNotice("Changes saved.");
                  setEditing(false);
                  setLocalSection("overview");
                  onSectionChange?.("overview");
                }}
              />
            ) : (
              <p>Setup is read-only in the event's current status.</p>
            )}
          </div>
          {detail.visibility === "PRIVATE" && (
            <aside className="setup-side-col">
              <PrivateLinkPanel {...common} owner={relationship === "owned"} />
            </aside>
          )}
        </div>
      </div>
      <div className="detail-tab" hidden={active !== "registrations"}>
        {csrf && (
          <EventRegistrations
            detail={detail}
            csrf={csrf}
            refreshToken={refreshToken}
            onSessionExpired={onSessionExpired}
            onScopeLost={onScopeLost}
            onCount={confirmedCount}
          />
        )}
      </div>
      <div className="detail-tab" hidden={active !== "gates"}>
        <GatePanel {...common} assignments={team?.assignments} />
      </div>
      <div className="detail-tab" hidden={active !== "team"}>
        {csrf && (
          <TeamPanel
            key={`team:${detail.event_id}`}
            detail={detail}
            csrf={csrf}
            onCurrent={acceptCurrent}
            onLoaded={confirmedTeam}
            refreshToken={refreshToken}
            onSessionExpired={onSessionExpired}
            onScopeLost={onScopeLost}
          />
        )}
      </div>
    </section>
  );
}
