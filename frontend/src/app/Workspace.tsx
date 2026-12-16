import { GuidedTour, WORKSPACE_TOUR } from "./GuidedTour";
import { Accent, IsoBuilding } from "../components/common/Iso";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  EventApiError,
  listAllEvents,
  type ManagementEvent,
} from "../services/events";
import { currentActor, ProofError, type ActorState } from "../services/proof";
import {
  contextKey,
  contextsFromLists,
  rememberContext,
  rememberedContext,
  selectAuthorizedContext,
  type EventContext,
} from "./contexts";
import { CreateDraftForm } from "./CreateDraftForm";
import { CompletedEvents } from "./CompletedEvents";
import { EventDetail } from "./EventDetail";
import type { WorkspaceSection } from "./EventDetail";
import { formatEventTime, timeZoneLabel } from "../services/event-time";
import { humanLabel } from "./event-presentation";
import { AssignedGateContext } from "./AssignedGateContext";
import { CommandPalette, type Command } from "./CommandPalette";
import { EventContextShell } from "../components/layout/EventContextShell";
import {
  ArrowLeft,
  ArrowRight,
  Award,
  CalendarRange,
  ChartColumn,
  Compass,
  History,
  LayoutGrid,
  Search,
  ListChecks,
  Plus,
  Radio,
  RefreshCw,
  ScanLine,
} from "lucide-react";

interface Props {
  initialActor: ActorState;
  onSessionExpired: () => void;
}

type WorkspaceState =
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | {
      phase: "ready";
      owned: ManagementEvent[];
      assigned: ManagementEvent[];
      contexts: EventContext[];
      selected: EventContext | null;
      asOf: string;
    };

function schedule(event: ManagementEvent): string {
  if (!event.start_at) return "Schedule not set";
  return `${formatEventTime(event.start_at, event.time_zone)} · ${timeZoneLabel(event.time_zone)}`;
}

export function Workspace({ initialActor, onSessionExpired }: Props) {
  const [actor, setActor] = useState(initialActor);
  const [workspace, setWorkspace] = useState<WorkspaceState>({
    phase: "loading",
  });
  const initialParams =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search)
      : null;
  const initialDeepEventId = initialParams?.get("event") ?? null;
  const initialDeepSection = initialParams?.get("section") ?? null;
  const validInitialSection: WorkspaceSection =
    initialDeepSection === "setup" ||
    initialDeepSection === "registrations" ||
    initialDeepSection === "team" ||
    initialDeepSection === "overview"
      ? initialDeepSection
      : "overview";

  const [detailOpen, setDetailOpen] = useState(Boolean(initialDeepEventId));
  const [detailVisited, setDetailVisited] = useState(
    Boolean(initialDeepEventId),
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [section, setSection] = useState<WorkspaceSection>(validInitialSection);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [accessError, setAccessError] = useState("");
  const generation = useRef(0);
  const refreshingRead = useRef(false);
  const [eventsView, setEventsView] = useState<"active" | "completed">(
    "active",
  );
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [touring, setTouring] = useState(false);
  const [createRequest, setCreateRequest] = useState(0);
  useEffect(() => {
    if (!createRequest) return;
    const form = document.getElementById("create-draft");
    form?.scrollIntoView?.({ block: "start", behavior: "smooth" });
    form
      ?.querySelector<HTMLInputElement>("input")
      ?.focus({ preventScroll: true });
  }, [createRequest]);
  const openCreate = () => {
    setDetailOpen(false);
    setCreateOpen(true);
    setCreateRequest((value) => value + 1);
    window.history.replaceState(null, "", "#create-draft");
  };
  const isMac =
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    setActor(initialActor);
  }, [initialActor]);

  const expireSession = useCallback(() => {
    rememberContext(null);
    onSessionExpired();
  }, [onSessionExpired]);

  const reload = useCallback(
    async (
      preferred: Pick<EventContext, "eventId" | "relationship"> | null,
      preserveForms = false,
    ) => {
      if (preserveForms && refreshingRead.current) return;
      refreshingRead.current = true;
      const current = ++generation.current;
      if (!preserveForms) setWorkspace({ phase: "loading" });
      else setRefreshing(true);
      setAccessError("");
      try {
        const fresh = await currentActor();
        const [owned, assigned] = await Promise.all([
          fresh.organizer_capable
            ? listAllEvents("owned")
            : Promise.resolve([]),
          fresh.assignments.some((item) => item.role === "EVENT_ADMIN")
            ? listAllEvents("assigned").catch((error: unknown) => {
                if (error instanceof EventApiError && error.status === 403)
                  return [];
                throw error;
              })
            : Promise.resolve([]),
        ]);
        if (generation.current !== current) return;
        const contexts = contextsFromLists(owned, assigned);
        const selected = selectAuthorizedContext(contexts, preferred);
        rememberContext(selected);
        setActor(fresh);
        setWorkspace({
          phase: "ready",
          owned,
          assigned,
          contexts,
          selected,
          asOf: new Date().toISOString(),
        });
        if (preserveForms) setRefreshToken((value) => value + 1);
      } catch (error) {
        if (generation.current !== current) return;
        if (
          (error instanceof ProofError || error instanceof EventApiError) &&
          error.status === 401
        ) {
          rememberContext(null);
          expireSession();
          return;
        }
        const reference =
          error instanceof EventApiError && error.correlationId
            ? ` Reference: ${error.correlationId}.`
            : "";
        if (preserveForms) {
          setAccessError(
            "Your session could not be checked. Check the connection and retry.",
          );
          return;
        }
        setWorkspace({
          phase: "error",
          message: `The event workspace could not be loaded.${reference}`,
        });
      } finally {
        if (generation.current === current) {
          refreshingRead.current = false;
          setRefreshing(false);
        }
      }
    },
    [expireSession],
  );

  useEffect(() => {
    const preferred = initialDeepEventId
      ? { eventId: initialDeepEventId, relationship: "owned" as const }
      : rememberedContext();
    void reload(preferred);
    return () => {
      generation.current += 1;
    };
  }, [reload, initialDeepEventId]);

  useEffect(() => {
    function onVisible() {
      if (document.visibilityState === "visible")
        void reload(rememberedContext(), true);
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [reload]);

  const selected = workspace.phase === "ready" ? workspace.selected : null;
  const hasGateAssignment = actor.assignments.some(
    (assignment) => assignment.role === "GATE_SECURITY" && assignment.gate_id,
  );
  const showOwned =
    workspace.phase === "ready" &&
    (selected?.relationship === "owned" ||
      (!selected && actor.organizer_capable));

  const activeOwned =
    workspace.phase === "ready"
      ? workspace.owned.filter((event) => event.state !== "COMPLETED")
      : [];
  const completedOwned =
    workspace.phase === "ready"
      ? workspace.owned.filter((event) => event.state === "COMPLETED")
      : [];
  const showWorkspaceBar =
    Boolean(selected) ||
    hasGateAssignment ||
    (workspace.phase === "ready" && workspace.contexts.length > 1);

  const onScopeLost = useCallback(() => {
    rememberContext(null);
    setDetailOpen(false);
    void reload(null);
  }, [reload]);

  const commands: Command[] = [];
  if (workspace.phase === "ready") {
    const open = (value: WorkspaceSection) => () => {
      setSection(value);
      setDetailVisited(true);
      setDetailOpen(true);
    };
    if (selected || actor.organizer_capable)
      commands.push({
        id: "my-events",
        label: "My events",
        description: "Browse owned and completed events in this workspace",
        hint: "Home",
        group: "Sections",
        Icon: LayoutGrid,
        run: () => setDetailOpen(false),
      });
    if (selected) {
      (
        [
          [
            "overview",
            "Overview",
            "Lifecycle controls, summary metrics, and publishing status",
            "Overview tab",
          ],
          [
            "setup",
            "Setup",
            "Public listing details, registration cutoffs, and entry-gate rules",
            "Setup tab",
          ],
          [
            "registrations",
            "Registrations",
            "Search attendee registrations by confirmation reference",
            "Registrations tab",
          ],
          [
            "team",
            "Team & Gates",
            "Configure entry gates and assign Event Admins, Gate/Security, and Volunteers",
            "Team & Gates tab",
          ],
        ] as const
      ).forEach(([value, label, description, hint]) =>
        commands.push({
          id: `section-${value}`,
          label,
          description,
          hint: section === value && detailOpen ? "Current" : hint,
          group: "Sections",
          Icon: LayoutGrid,
          run: open(value),
        }),
      );
      const id = encodeURIComponent(selected.eventId);
      (
        [
          [
            "operations",
            "Live Operations",
            "Real-time venue count, occupancy chart, and forecast outlook",
            "/operations",
            Radio,
          ],
          [
            "certificates",
            "Certificates",
            "Design verified PDF credentials with 12 templates, Google Fonts & email delivery",
            "/certificates",
            Award,
          ],
          [
            "tasks",
            "Volunteer tasks",
            "Assign on-floor volunteer tasks and track acknowledgements",
            "/tasks",
            ListChecks,
          ],
          [
            "results",
            "Results",
            "Final attendance turnout, gate totals, and verified exports",
            "/results",
            ChartColumn,
          ],
          [
            "audit",
            "Activity",
            "Immutable audit trail across lifecycle and staff actions",
            "/audit",
            History,
          ],
        ] as const
      ).forEach(([path, label, description, hint, Icon]) =>
        commands.push({
          id: `page-${path}`,
          label,
          description,
          hint,
          group: "Pages",
          Icon,
          run: () => window.location.assign(`/${path}/${id}`),
        }),
      );
    }
    if (hasGateAssignment)
      commands.push({
        id: "scanner",
        label: "Gate scanner",
        description: "Switch directly to QR check-in and exit scanning station",
        hint: "/scanner",
        group: "Pages",
        Icon: ScanLine,
        run: () => window.location.assign("/scanner"),
      });
    if (showOwned)
      commands.push({
        id: "create",
        label: "Create event",
        description: "Start a new private draft event in this workspace",
        hint: "New draft",
        group: "Actions",
        Icon: Plus,
        run: openCreate,
      });
    workspace.contexts
      .filter(
        (context) => !selected || contextKey(context) !== contextKey(selected),
      )
      .forEach((context) =>
        commands.push({
          id: `context-${contextKey(context)}`,
          label: `${context.name} — ${context.relationship === "owned" ? "Organizer" : "Event Admin"}`,
          group: "Switch event",
          Icon: CalendarRange,
          run: () => void reload(context),
        }),
      );
  }
  const showWorkspaceHomeHeader = !(detailOpen && selected);
  const selectedStatusTone:
    "live" | "published" | "draft" | "completed" | "cancelled" =
    selected?.state === "LIVE"
      ? "live"
      : selected?.state === "PUBLISHED"
        ? "published"
        : selected?.state === "COMPLETED"
          ? "completed"
          : selected?.state === "CANCELLED"
            ? "cancelled"
            : "draft";

  return (
    <>
      {showWorkspaceBar &&
        showWorkspaceHomeHeader &&
        ((hasGateAssignment && !selected) ||
          (workspace.phase === "ready" && workspace.contexts.length > 1)) && (
          <div
            className="workspace-bar"
            role="region"
            aria-label="Current event and role"
          >
            <div className="workspace-bar-inner">
              <span className="workspace-label">WORKSPACE</span>
              {workspace.phase === "ready" && workspace.contexts.length > 1 ? (
                <label className="context-switcher">
                  <span>Event and role</span>
                  <select
                    value={selected ? contextKey(selected) : ""}
                    onChange={(event) => {
                      const chosen = workspace.contexts.find(
                        (context) => contextKey(context) === event.target.value,
                      );
                      if (chosen) void reload(chosen);
                    }}
                  >
                    {workspace.contexts.map((context) => (
                      <option
                        key={contextKey(context)}
                        value={contextKey(context)}
                      >
                        {context.name} —{" "}
                        {context.relationship === "owned"
                          ? "Organizer"
                          : "Event Admin"}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <AssignedGateContext assignments={actor.assignments} />
              )}
            </div>
          </div>
        )}
      <main
        className={`page-shell workspace-main${detailOpen && selected ? " has-open-event" : ""}`}
      >
        {detailOpen && selected ? (
          <EventContextShell
            eventId={selected.eventId}
            eventName={selected.name}
            subtitle={`${selected.relationship === "owned" ? "Organizer" : "Event Admin"}`}
            statusLabel={humanLabel(selected.state)}
            statusTone={selectedStatusTone}
            activeTab={section === "gates" ? "team" : section}
            onSelectWorkspaceTab={(tab) => {
              setSection(tab);
              setDetailVisited(true);
              setDetailOpen(true);
            }}
            onBackToAllEvents={() => {
              setDetailOpen(false);
              setCreateOpen(false);
              window.history.replaceState(null, "", "/");
            }}
            onRefresh={() => void reload(selected, true)}
            refreshLabel="Refresh event"
            refreshBusy={refreshing}
          />
        ) : (
          <div className="page-heading workspace-hero-bar">
            <div>
              <p className="eyebrow">EVENT MANAGEMENT</p>
              <h1>
                Event <Accent>workspace</Accent>
              </h1>
              <p className="workspace-lead-note">
                {hasGateAssignment && !selected
                  ? "Your assigned event and gate are shown above. Open the scanner to check entries."
                  : "Manage your active events, venue gates, certificates, and live operations."}
              </p>
            </div>
            <div className="page-heading-actions workspace-header-actions">
              {showOwned && !createOpen && (
                <a
                  className="v3-btn v3-btn-md v3-btn-primary nav-link-create"
                  href="#create-draft"
                  onClick={(event) => {
                    event.preventDefault();
                    openCreate();
                  }}
                >
                  <Plus aria-hidden="true" size={15} />
                  <span>Create event</span>
                </a>
              )}
              <div
                className="workspace-header-util-row"
                style={{ display: "flex", gap: "8px", alignItems: "center" }}
              >
                {workspace.phase === "ready" && commands.length > 0 && (
                  <button
                    className="v3-btn v3-btn-md v3-btn-outline palette-trigger"
                    type="button"
                    aria-keyshortcuts="Control+K Meta+K"
                    onClick={() => setPaletteOpen(true)}
                  >
                    <Search aria-hidden="true" size={15} />
                    <span>Quick actions</span>
                    <kbd aria-hidden="true">{isMac ? "⌘K" : "Ctrl K"}</kbd>
                  </button>
                )}
                {workspace.phase === "ready" && (
                  <button
                    className="v3-btn v3-btn-md v3-btn-outline"
                    type="button"
                    onClick={() => setTouring(true)}
                  >
                    <Compass aria-hidden="true" size={15} />
                    <span>Tour</span>
                  </button>
                )}
                <button
                  className="v3-btn v3-btn-sm v3-btn-outline v3-btn-icon"
                  type="button"
                  aria-label="Refresh workspace"
                  title="Refresh workspace"
                  disabled={workspace.phase === "loading" || refreshing}
                  onClick={() =>
                    void reload(selected ?? rememberedContext(), true)
                  }
                >
                  <RefreshCw
                    aria-hidden="true"
                    size={14}
                    className={refreshing ? "v3-spin" : undefined}
                  />
                </button>
              </div>
            </div>
          </div>
        )}
        {accessError && (
          <div role="alert" className="notice critical is-dismissible">
            <p>{accessError}</p>
            <button
              type="button"
              className="notice-dismiss"
              aria-label="Dismiss alert"
              onClick={() => setAccessError("")}
            >
              ×
            </button>
          </div>
        )}
        {refreshing && <p role="status">Updating latest information…</p>}
        {workspace.phase === "loading" ? (
          <p role="status" className="notice is-loading">
            Loading workspace…
          </p>
        ) : workspace.phase === "error" ? (
          <div className="notice critical" role="alert">
            <p>{workspace.message}</p>
            <button
              type="button"
              onClick={() => void reload(rememberedContext())}
            >
              Retry event list
            </button>
          </div>
        ) : (
          <>
            {actor.assignments.some(
              (a) => a.role === "GATE_SECURITY" && a.gate_id,
            ) && (
              <a href="/scanner">
                <ScanLine aria-hidden="true" className="size-4" />
                Scan entry QR at your assigned gate
              </a>
            )}
            {actor.assignments.some((a) => a.role === "VOLUNTEER") &&
              !detailOpen && (
                <a href="/volunteer">
                  <ListChecks aria-hidden="true" className="size-4" />
                  My volunteer tasks
                </a>
              )}
            {workspace.contexts.length === 0 &&
              !actor.organizer_capable &&
              !hasGateAssignment && (
                <section className="notice" aria-label="No event context">
                  <h2>No event context</h2>
                  <p>
                    Your account is ready to register for events. You do not
                    currently have an Event management assignment.
                  </p>
                  <a href="/events">Browse public events</a>
                </section>
              )}
            {selected?.relationship === "assigned" && !detailOpen && (
              <section className="notice" aria-label="Event Admin context">
                <h2>Assigned events</h2>
                <p>
                  Events you are currently authorized to manage as Event Admin.
                </p>
                <ul className="event-list">
                  {workspace.assigned
                    .filter((event) => event.state !== "COMPLETED")
                    .map((event) => (
                      <li key={event.event_id}>
                        <button
                          type="button"
                          className="event-row"
                          onClick={() => {
                            setDetailOpen(true);
                            setDetailVisited(true);
                            void reload({
                              eventId: event.event_id,
                              relationship: "assigned",
                            });
                          }}
                        >
                          <span className="event-row-title">
                            <IsoBuilding
                              tone={`state-${event.state.toLowerCase()}`}
                            />
                            {event.name}
                          </span>
                          <span className="event-row-date">
                            {schedule(event)}
                          </span>
                          <span
                            className={`state-pill state-${event.state.toLowerCase()}`}
                          >
                            {humanLabel(event.state)}
                          </span>
                        </button>
                      </li>
                    ))}
                </ul>
                {workspace.assigned.some(
                  (event) => event.state === "COMPLETED",
                ) && (
                  <CompletedEvents
                    key={actor.user_id}
                    userId={actor.user_id}
                    events={workspace.assigned}
                    schedule={schedule}
                    onOpen={(eventId) => {
                      setDetailOpen(true);
                      setDetailVisited(true);
                      void reload({ eventId, relationship: "assigned" });
                    }}
                  />
                )}
              </section>
            )}
            {workspace.assigned.length === 0 &&
              !actor.organizer_capable &&
              !hasGateAssignment &&
              !detailOpen && <p className="empty-state">No assigned events.</p>}
            {selected && detailVisited && (
              <div className="workspace-panel" hidden={!detailOpen}>
                <EventDetail
                  key={contextKey(selected)}
                  context={selected}
                  csrf={actor.csrf_token}
                  section={section}
                  refreshToken={refreshToken}
                  inShell
                  onSectionChange={setSection}
                  onUpdated={(detail) =>
                    setWorkspace((current) =>
                      current.phase !== "ready"
                        ? current
                        : {
                            ...current,
                            owned: current.owned.map((item) =>
                              item.event_id === detail.event_id
                                ? {
                                    ...item,
                                    name: detail.name,
                                    state: detail.state,
                                    start_at: detail.start_at,
                                    end_at: detail.end_at,
                                    time_zone: detail.time_zone,
                                  }
                                : item,
                            ),
                            assigned: current.assigned.map((item) =>
                              item.event_id === detail.event_id
                                ? {
                                    ...item,
                                    name: detail.name,
                                    state: detail.state,
                                    start_at: detail.start_at,
                                    end_at: detail.end_at,
                                    time_zone: detail.time_zone,
                                  }
                                : item,
                            ),
                            contexts: current.contexts.map((item) =>
                              item.eventId === detail.event_id
                                ? {
                                    ...item,
                                    name: detail.name,
                                    state: detail.state,
                                  }
                                : item,
                            ),
                            selected:
                              current.selected?.eventId === detail.event_id
                                ? {
                                    ...current.selected,
                                    name: detail.name,
                                    state: detail.state,
                                  }
                                : current.selected,
                          },
                    )
                  }
                  onSessionExpired={expireSession}
                  onScopeLost={onScopeLost}
                />
              </div>
            )}
            {showOwned && !detailOpen && (
              <>
                {createOpen ? (
                  <div className="v3-create-view">
                    {workspace.owned.length > 0 && (
                      <div style={{ marginBottom: "18px" }}>
                        <button
                          type="button"
                          className="v3-btn v3-btn-sm v3-btn-outline"
                          onClick={() => {
                            setCreateOpen(false);
                            window.history.replaceState(null, "", "/");
                          }}
                        >
                          <ArrowLeft aria-hidden="true" size={14} />
                          <span>Back to My events</span>
                        </button>
                      </div>
                    )}
                    <CreateDraftForm
                      key={`create:${actor.user_id}`}
                      csrf={actor.csrf_token}
                      onCreated={(eventId) => {
                        setCreateOpen(false);
                        setDetailVisited(true);
                        setDetailOpen(true);
                        setSection("overview");
                        void reload({ eventId, relationship: "owned" });
                      }}
                      onSessionExpired={onSessionExpired}
                      onForbidden={() => void reload(rememberedContext())}
                    />
                  </div>
                ) : (
                  <>
                    <section
                      id="owned-events"
                      className="event-section"
                      aria-labelledby="owned-heading"
                    >
                      <div className="my-events-header">
                        <div className="section-heading">
                          <p className="eyebrow">YOUR EVENTS</p>
                          <h2 id="owned-heading">My events</h2>
                          <p>
                            Drafts remain private to management until you
                            configure and publish them.
                          </p>
                        </div>
                        <div
                          className="view-switch my-events-toggle"
                          role="tablist"
                          aria-label="Filter my events by status"
                        >
                          <button
                            type="button"
                            role="tab"
                            aria-selected={eventsView === "active"}
                            onClick={() => setEventsView("active")}
                          >
                            Active ({activeOwned.length})
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={eventsView === "completed"}
                            onClick={() => setEventsView("completed")}
                          >
                            Completed ({completedOwned.length})
                          </button>
                        </div>
                      </div>
                      {eventsView === "active" ? (
                        activeOwned.length === 0 ? (
                          <div className="empty-state">
                            <h3>
                              {workspace.owned.length === 0
                                ? "No events yet"
                                : "No active events"}
                            </h3>
                            <p>
                              Create a Draft to start an event. Only you can
                              manage events you own.
                            </p>
                          </div>
                        ) : (
                          <ul className="event-list">
                            {activeOwned.map((event) => {
                              const isCurrent =
                                selected?.eventId === event.event_id &&
                                selected.relationship === "owned";
                              const canOperate =
                                event.state === "PUBLISHED" ||
                                event.state === "LIVE";
                              const badgeText =
                                event.state === "LIVE"
                                  ? "LIVE NOW"
                                  : event.state === "DRAFT"
                                    ? "DRAFT · PRIVATE"
                                    : humanLabel(event.state).toUpperCase();
                              const openEventWorkspace = () => {
                                setSection(
                                  event.state === "DRAFT"
                                    ? "setup"
                                    : "overview",
                                );
                                setDetailVisited(true);
                                setDetailOpen(true);
                                void reload({
                                  eventId: event.event_id,
                                  relationship: "owned",
                                });
                              };
                              return (
                                <li
                                  key={event.event_id}
                                  className={`event-row${isCurrent ? " is-selected" : ""}`}
                                >
                                  <div className="event-row-main">
                                    <div className="event-row-heading">
                                      <button
                                        type="button"
                                        className="event-row-title-button"
                                        aria-current={
                                          isCurrent ? "true" : undefined
                                        }
                                        onClick={openEventWorkspace}
                                      >
                                        {event.name}
                                      </button>
                                      <span
                                        className={`state-pill state-${event.state.toLowerCase()}`}
                                      >
                                        {badgeText}
                                      </span>
                                      <span className="event-row-role">
                                        Organizer
                                      </span>
                                    </div>
                                    <span className="event-row-date">
                                      {schedule(event)}
                                    </span>
                                  </div>
                                  <div className="event-row-actions">
                                    {canOperate && (
                                      <a
                                        className="v3-btn v3-btn-md v3-btn-outline"
                                        href={`/operations/${encodeURIComponent(event.event_id)}`}
                                      >
                                        Live operations
                                      </a>
                                    )}
                                    <button
                                      type="button"
                                      className={`v3-btn v3-btn-md ${event.state === "LIVE" ? "v3-btn-primary" : "v3-btn-outline"}`}
                                      onClick={openEventWorkspace}
                                    >
                                      <span>
                                        {event.state === "DRAFT"
                                          ? "Continue setup"
                                          : "Open event"}
                                      </span>
                                      <ArrowRight
                                        aria-hidden="true"
                                        size={14}
                                      />
                                    </button>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        )
                      ) : (
                        <CompletedEvents
                          key={actor.user_id}
                          userId={actor.user_id}
                          events={workspace.owned}
                          schedule={schedule}
                          onOpen={(eventId) => {
                            setDetailVisited(true);
                            setDetailOpen(true);
                            setSection("overview");
                            void reload({ eventId, relationship: "owned" });
                          }}
                        />
                      )}
                    </section>
                    {workspace.owned.length === 0 && (
                      <CreateDraftForm
                        key={`create:${actor.user_id}`}
                        csrf={actor.csrf_token}
                        onCreated={(eventId) => {
                          setDetailVisited(true);
                          setDetailOpen(true);
                          setSection("overview");
                          void reload({ eventId, relationship: "owned" });
                        }}
                        onSessionExpired={onSessionExpired}
                        onForbidden={() => void reload(rememberedContext())}
                      />
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
      </main>
      {touring && (
        <GuidedTour steps={WORKSPACE_TOUR} onClose={() => setTouring(false)} />
      )}
      {paletteOpen && commands.length > 0 && (
        <CommandPalette
          commands={commands}
          onClose={() => setPaletteOpen(false)}
        />
      )}
    </>
  );
}
