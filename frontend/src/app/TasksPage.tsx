import { ArrowRight, ClipboardCheck, ClipboardList, Plus } from "lucide-react";
import { EventContextShell } from "../components/layout/EventContextShell";
import { useEffect, useRef, useState } from "react";
import { AutoFadeNotice } from "../components/common/ToastRegion";
import { type ActorState } from "../services/proof";
import { ReviewEntry } from "./ReviewEntry";
import { TaskDetails, TaskForm } from "./TaskDetails";
import { listStaff, type StaffAssignment } from "../services/staff";
import { humanLabel } from "./event-presentation";
import { useEventInformation } from "./useEventInformation";
import {
  tasksPath,
  reviewRequest,
  reviewMessage,
  outcomeUnknown,
  type Command,
  type Task,
  type TaskList,
  type TaskResponse,
} from "../services/event-review";
export function TasksPage({
  eventId,
  taskId,
  staff = false,
}: {
  eventId: string;
  taskId?: string;
  staff?: boolean;
}) {
  return (
    <ReviewEntry
      title={staff ? "Volunteer tasks" : "My tasks"}
      subtitle={
        staff
          ? "Assign gate briefings, badge checks, and floor handoffs across staff and volunteers."
          : undefined
      }
      hideHero={staff}
    >
      {(actor, fail) => (
        <TaskWorkspace
          eventId={eventId}
          initialId={taskId}
          staff={staff}
          actor={actor}
          fail={fail}
        />
      )}
    </ReviewEntry>
  );
}
function TaskWorkspace({
  eventId,
  initialId,
  staff,
  actor,
  fail,
}: {
  eventId: string;
  initialId?: string;
  staff: boolean;
  actor: ActorState;
  fail: (e: unknown) => void;
}) {
  const [list, setList] = useState<TaskList | null>(null),
    [selected, setSelected] = useState<{ task: Task; etag: string } | null>(
      null,
    ),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [stale, setStale] = useState(false),
    [pending, setPending] = useState<{ path: string; command: Command } | null>(
      null,
    ),
    [cursor, setCursor] = useState<string | null>(null),
    [attempt, setAttempt] = useState(0);
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [showCreate, setShowCreate] = useState(false);
  const lifecycle = useRef(new AbortController()),
    epoch = useRef(0);
  const base = tasksPath(eventId);
  const information = useEventInformation(staff ? eventId : null);
  const [volunteers, setVolunteers] = useState<StaffAssignment[]>([]);
  const [teamError, setTeamError] = useState("");
  useEffect(() => {
    if (!staff) return;
    const controller = new AbortController();
    setTeamError("");
    void listStaff(eventId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted)
          setVolunteers(
            data.assignments.filter((row) => row.role === "VOLUNTEER"),
          );
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setTeamError(
            "The team list could not be loaded. Refresh tasks before assigning a volunteer.",
          );
      });
    return () => controller.abort();
  }, [staff, eventId, attempt]);
  function error(e: unknown) {
    setMessage(reviewMessage(e));
    if (e instanceof Error && e.message === "VERSION_CONFLICT") setStale(true);
    fail(e);
  }
  useEffect(() => {
    const c = new AbortController();
    lifecycle.current = c;
    const version = ++epoch.current;
    setList(null);
    setSelected(null);
    setStale(false);
    setMessage("");
    void (async () => {
      const r = await reviewRequest<TaskList>(
        `${base}?view=${staff ? "manage" : "own"}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        c.signal,
      );
      if (c.signal.aborted || version !== epoch.current) return;
      setList(r.data);
      if (initialId) {
        const d = await reviewRequest<TaskResponse>(
          `${base}/${encodeURIComponent(initialId)}`,
          c.signal,
        );
        if (!c.signal.aborted && version === epoch.current) {
          if (!d.etag) throw new Error("Missing task revision");
          setSelected({ task: d.data.task, etag: d.etag });
        }
      }
    })().catch((e) => {
      if (!c.signal.aborted && version === epoch.current) error(e);
    });
    const clear = () => {
      c.abort();
      epoch.current++;
      setList(null);
      setSelected(null);
      setPending(null);
    };
    window.addEventListener("pagehide", clear);
    return () => {
      c.abort();
      epoch.current++;
      window.removeEventListener("pagehide", clear);
    };
  }, [base, staff, cursor, attempt, initialId]);
  async function select(id: string) {
    const version = ++epoch.current;
    setSelected(null);
    setMessage("");
    try {
      const r = await reviewRequest<TaskResponse>(
        `${base}/${encodeURIComponent(id)}`,
        lifecycle.current.signal,
      );
      if (version === epoch.current && !lifecycle.current.signal.aborted) {
        if (!r.etag) throw new Error("Missing task revision");
        setStale(false);
        setSelected({ task: r.data.task, etag: r.etag });
      }
    } catch (e) {
      if (version === epoch.current && !lifecycle.current.signal.aborted)
        error(e);
    }
  }
  async function send(operation: { path: string; command: Command }) {
    setBusy(true);
    setMessage("");
    const version = epoch.current;
    let acknowledged = false;
    try {
      const r = await reviewRequest<TaskResponse>(
        operation.path,
        lifecycle.current.signal,
        operation.command,
      );
      if (version !== epoch.current || lifecycle.current.signal.aborted) return;
      if (!r.etag) throw new Error("Missing task revision");
      acknowledged = true;
      setSelected({ task: r.data.task, etag: r.etag });
      setPending(null);
      setShowCreate(false);
      setMessage("Task saved.");
      const fresh = await reviewRequest<TaskList>(
        `${base}?view=${staff ? "manage" : "own"}`,
        lifecycle.current.signal,
      );
      if (version === epoch.current && !lifecycle.current.signal.aborted)
        setList(fresh.data);
    } catch (e) {
      if (version === epoch.current && !lifecycle.current.signal.aborted) {
        setPending(!acknowledged && outcomeUnknown(e) ? operation : null);
        error(e);
      }
    } finally {
      if (version === epoch.current) setBusy(false);
    }
  }
  function mutate(
    action: "EDIT" | "ASSIGN" | "STATUS" | "CANCEL",
    body: Record<string, unknown>,
  ) {
    if (!selected) return;
    void send({
      path: `${base}/${selected.task.id}${action === "EDIT" ? "" : action === "ASSIGN" ? "/assignee" : action === "STATUS" ? "/status" : "/cancel"}`,
      command: {
        method: action === "CANCEL" ? "POST" : "PATCH",
        body,
        csrf: actor.csrf_token,
        key: crypto.randomUUID(),
        etag: selected.etag,
      },
    });
  }
  const visibleTasks = list
    ? list.items.filter((t) =>
        statusFilter === "ALL" ? true : t.status === statusFilter,
      )
    : [];
  const counts = list
    ? {
        ALL: list.items.length,
        ASSIGNED: list.items.filter((t) => t.status === "ASSIGNED").length,
        IN_PROGRESS: list.items.filter((t) => t.status === "IN_PROGRESS")
          .length,
        COMPLETED: list.items.filter((t) => t.status === "COMPLETED").length,
        CANCELLED: list.items.filter((t) => t.status === "CANCELLED").length,
      }
    : null;
  const inspectorShowsCreate =
    staff && !pending && information.detail && (showCreate || !selected);
  return (
    <div className="tasks-page-wrap">
      {staff && (
        <EventContextShell
          eventId={eventId}
          eventName={
            information.detail?.name ?? list?.event.event_name ?? "Event"
          }
          title="Volunteer tasks"
          subtitle="Assign bounded briefings, stand readiness, and floor support to event volunteers."
          statusLabel={
            information.detail
              ? `${humanLabel(information.detail.state)}${list ? ` · ${list.items.length} tasks` : ""}`
              : undefined
          }
          statusTone={
            information.detail?.state === "LIVE"
              ? "live"
              : information.detail?.state === "PUBLISHED"
                ? "published"
                : information.detail?.state === "COMPLETED"
                  ? "completed"
                  : "draft"
          }
          activeTab="tasks"
          onRefresh={() => {
            setCursor(null);
            setAttempt((a) => a + 1);
          }}
          refreshLabel="Refresh tasks"
          refreshBusy={busy}
          headerActions={
            !pending && information.detail && !inspectorShowsCreate ? (
              <button
                type="button"
                className="v3-btn v3-btn-md v3-btn-primary"
                onClick={() => setShowCreate(true)}
              >
                <Plus aria-hidden="true" size={15} />
                <span>Create task</span>
              </button>
            ) : !pending && information.detail && showCreate && selected ? (
              <button
                type="button"
                className="v3-btn v3-btn-md v3-btn-outline"
                onClick={() => setShowCreate(false)}
              >
                View details
              </button>
            ) : undefined
          }
        />
      )}
      {!staff && (
        <div className="tasks-header-bar">
          <div className="tasks-header-actions">
            <button
              type="button"
              className="v3-btn v3-btn-sm v3-btn-outline"
              disabled={busy}
              onClick={() => {
                setCursor(null);
                setAttempt((a) => a + 1);
              }}
            >
              Refresh tasks
            </button>
          </div>
        </div>
      )}
      <AutoFadeNotice
        message={teamError}
        tone="critical"
        role="alert"
        className="notice"
        onClear={() => setTeamError("")}
      />
      <AutoFadeNotice
        message={message}
        tone="info"
        className="notice"
        onClear={() => setMessage("")}
      />
      {pending && (
        <button disabled={busy} onClick={() => void send(pending)}>
          Retry same command
        </button>
      )}
      {!list && !message && <p role="status">Loading tasks…</p>}
      {list && (
        <div
          className={`tasks-workspace-grid${selected || inspectorShowsCreate ? " has-inspector-left" : ""}`}
        >
          {(selected || inspectorShowsCreate) && (
            <aside className="tasks-inspector-col">
              {selected && !showCreate && (
                <TaskDetails
                  key={selected.task.id}
                  task={selected.task}
                  staff={staff}
                  busy={
                    busy || stale || !!pending || (staff && !information.detail)
                  }
                  timeZone={information.detail?.time_zone ?? null}
                  volunteers={volunteers}
                  mutate={mutate}
                />
              )}
              {inspectorShowsCreate && (
                <section className="task-create-card" aria-label="Create task">
                  <div className="task-detail-topbar">
                    <span className="team-kicker">NEW ASSIGNMENT</span>
                  </div>
                  <h2>Create task</h2>
                  <p className="task-create-sub">
                    Choose an account already granted the Volunteer role for
                    this event.
                  </p>
                  <TaskForm
                    busy={busy || stale}
                    timeZone={information.detail?.time_zone ?? null}
                    volunteers={volunteers}
                    onSave={(body) =>
                      void send({
                        path: base,
                        command: {
                          method: "POST",
                          body,
                          csrf: actor.csrf_token,
                          key: crypto.randomUUID(),
                        },
                      })
                    }
                  />
                </section>
              )}
            </aside>
          )}
          <div className="tasks-main-col tasks-board-card">
            <div className="tasks-list-header tasks-board-head">
              <div className="tasks-board-title-group">
                {!staff ? (
                  <h2>{list.event.event_name}</h2>
                ) : (
                  <>
                    <span className="team-kicker">TASK QUEUE</span>
                    <h2>
                      Assigned tasks{" "}
                      <span className="tasks-board-count">
                        ({list.items.length})
                      </span>
                    </h2>
                  </>
                )}
              </div>
              {list.items.length > 0 && counts ? (
                <div className="tasks-filter-row">
                  <div
                    className="view-switch cert-mode-switch"
                    role="tablist"
                    aria-label="Filter tasks"
                  >
                    {(
                      [
                        ["ALL", `All (${counts.ALL})`],
                        ["ASSIGNED", `Open (${counts.ASSIGNED})`],
                        ["IN_PROGRESS", `In progress (${counts.IN_PROGRESS})`],
                        ["COMPLETED", `Completed (${counts.COMPLETED})`],
                        ...(counts.CANCELLED > 0
                          ? ([
                              ["CANCELLED", `Cancelled (${counts.CANCELLED})`],
                            ] as const)
                          : []),
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={statusFilter === key}
                        onClick={() => setStatusFilter(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <span className="team-kicker">LIVE SYNC</span>
                </div>
              ) : (
                staff && <span className="team-kicker">LIVE SYNC</span>
              )}
            </div>
            {!visibleTasks.length ? (
              <div className="empty-state task-empty-card tasks-board-empty">
                <div className="v3-state-icon" aria-hidden="true">
                  <ClipboardList size={20} />
                </div>
                <h3>No tasks in this view.</h3>
                <p>
                  {staff
                    ? "Use Create task to brief volunteers, track stand readiness, or assign floor coverage."
                    : "Tasks assigned to you for this event will appear here."}
                </p>
                {staff && (
                  <div
                    className="tasks-empty-workflow-strip"
                    aria-hidden="true"
                  >
                    <span>1. Assign to volunteer</span>
                    <span className="tasks-workflow-arrow">→</span>
                    <span>2. Volunteer marks in progress</span>
                    <span className="tasks-workflow-arrow">→</span>
                    <span>3. Completed on floor</span>
                  </div>
                )}
              </div>
            ) : (
              <ul className="task-queue-list">
                {visibleTasks.map((t) => {
                  const assignee = volunteers.find(
                    (row) => row.userId === t.assigned_volunteer_id,
                  );
                  return (
                    <li key={t.id}>
                      {staff ? (
                        <button
                          type="button"
                          className={`task-queue-row${selected?.task.id === t.id && !showCreate ? " is-selected" : ""}`}
                          disabled={busy || !!pending}
                          onClick={() => {
                            setShowCreate(false);
                            void select(t.id);
                          }}
                        >
                          <div className="task-row-main">
                            <strong>{t.title}</strong>
                            <span className="task-row-sub">
                              {t.location || "All gates"} ·{" "}
                              {assignee?.email ?? "Assigned volunteer"}
                            </span>
                          </div>
                          <span
                            className={`task-status-dot state-${t.status.toLowerCase()}`}
                          >
                            {humanLabel(t.status)}
                          </span>
                        </button>
                      ) : (
                        <a
                          className="task-queue-row task-queue-link"
                          href={`/volunteer/${encodeURIComponent(eventId)}/tasks/${encodeURIComponent(t.id)}`}
                        >
                          <div className="task-row-main">
                            <strong>{t.title}</strong>
                            <span className="task-row-sub">
                              {t.location || "Assigned shift"}
                            </span>
                          </div>
                          <span
                            className={`task-status-dot state-${t.status.toLowerCase()}`}
                          >
                            {humanLabel(t.status)}
                          </span>
                        </a>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {list.next_cursor && (
              <button
                className="secondary-button"
                disabled={busy || !!pending}
                onClick={() => setCursor(list.next_cursor)}
              >
                Next tasks
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
export function VolunteerEntry() {
  return (
    <ReviewEntry title="My volunteer assignments">
      {(actor) => {
        const events = [
          ...new Set(
            actor.assignments
              .filter((a) => a.role === "VOLUNTEER")
              .map((a) => a.event_id),
          ),
        ];
        return events.length ? (
          <ul>
            {events.map((id, i) => (
              <li key={id}>
                <a href={`/volunteer/${encodeURIComponent(id)}/tasks`}>
                  View assigned event {i + 1} tasks
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <section className="v3-state-card" aria-label="No assignments">
            <div className="v3-state-icon" aria-hidden="true">
              <ClipboardCheck size={20} />
            </div>
            <h2>No active volunteer assignments</h2>
            <p>
              No current Volunteer assignment. When an organizer assigns you a
              task for an event, its instructions, location, and schedule will
              appear here.
            </p>
            <div className="v3-state-actions">
              <a href="/events" className="v3-btn v3-btn-md v3-btn-primary">
                <span>Explore public events</span>
                <ArrowRight aria-hidden="true" size={14} />
              </a>
              {(actor.organizer_capable || actor.assignments.length > 0) && (
                <a href="/" className="v3-btn v3-btn-md v3-btn-outline">
                  Event workspace
                </a>
              )}
            </div>
          </section>
        );
      }}
    </ReviewEntry>
  );
}
