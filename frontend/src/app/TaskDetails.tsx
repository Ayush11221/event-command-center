import { useState } from "react";
import type { Task } from "../services/event-review";
import type { StaffAssignment } from "../services/staff";
import {
  eventTimeInput,
  formatEventTime,
  serializeEventTime,
} from "../services/event-time";
import { humanLabel } from "./event-presentation";
export function TaskForm({
  task,
  onSave,
  busy,
  timeZone = null,
  volunteers = [],
}: {
  task?: Task;
  onSave: (body: Record<string, unknown>) => void;
  busy: boolean;
  timeZone?: string | null;
  volunteers?: StaffAssignment[];
}) {
  const [title, setTitle] = useState(task?.title ?? ""),
    [instructions, setInstructions] = useState(task?.instructions ?? ""),
    [location, setLocation] = useState(task?.location ?? ""),
    [starts, setStarts] = useState(
      eventTimeInput(task?.starts_at ?? null, timeZone),
    ),
    [ends, setEnds] = useState(eventTimeInput(task?.ends_at ?? null, timeZone)),
    [volunteer, setVolunteer] = useState(task?.assigned_volunteer_id ?? "");
  const [timeError, setTimeError] = useState("");
  return (
    <form
      className="certificate-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (task && (task.starts_at || task.ends_at) && !timeZone) {
          setTimeError(
            "The event time zone must be confirmed before editing this schedule.",
          );
          return;
        }
        try {
          onSave({
            title,
            instructions,
            location: location.trim() || null,
            starts_at: starts
              ? serializeEventTime(starts, timeZone ?? "")
              : null,
            ends_at: ends ? serializeEventTime(ends, timeZone ?? "") : null,
            ...(!task ? { assigned_volunteer_id: volunteer.trim() } : {}),
          });
        } catch (error) {
          setTimeError((error as Error).message);
        }
      }}
    >
      <fieldset disabled={busy} className="task-form-fieldset">
        <label>
          Title
          <input
            required
            placeholder="e.g. Gate 1 scanner briefing"
            value={title}
            maxLength={320}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label>
          Instructions
          <textarea
            required
            rows={3}
            placeholder="Describe duties, handoff expectations, or check-in instructions..."
            value={instructions}
            maxLength={8000}
            onChange={(e) => setInstructions(e.target.value)}
          />
        </label>
        <div className={!task ? "task-form-row-2" : undefined}>
          <label>
            Location (optional)
            <input
              placeholder="e.g. Main Hall Gate 1"
              value={location}
              maxLength={480}
              onChange={(e) => setLocation(e.target.value)}
            />
          </label>
          {!task && (
            <label>
              Volunteer
              <select
                required
                value={volunteer}
                onChange={(e) => setVolunteer(e.target.value)}
              >
                <option value="">Choose a team volunteer</option>
                {volunteers.map((row) => (
                  <option key={row.id} value={row.userId}>
                    {row.email ?? "Verified volunteer"}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="task-form-row-2">
          <label>
            Starts (event time, optional)
            <input
              type="datetime-local"
              value={starts}
              onChange={(e) => setStarts(e.target.value)}
            />
          </label>
          <label>
            Ends (event time, optional)
            <input
              type="datetime-local"
              value={ends}
              onChange={(e) => setEnds(e.target.value)}
            />
          </label>
        </div>
        {timeError && <p role="alert">{timeError}</p>}
      </fieldset>
      <div className="task-form-submit-row">
        <button
          className="v3-btn v3-btn-md v3-btn-primary"
          disabled={busy}
        >
          {task ? "Save details" : "Create task"}
        </button>
      </div>
    </form>
  );
}
export function TaskDetails({
  task,
  staff,
  busy,
  mutate,
  timeZone = null,
  volunteers = [],
}: {
  task: Task;
  staff: boolean;
  timeZone?: string | null;
  volunteers?: StaffAssignment[];
  busy: boolean;
  mutate: (
    action: "EDIT" | "ASSIGN" | "STATUS" | "CANCEL",
    body: Record<string, unknown>,
  ) => void;
}) {
  const [who, setWho] = useState(""),
    [reason, setReason] = useState("");
  const mutable = task.status === "ASSIGNED" || task.status === "IN_PROGRESS";
  const volunteerEmail =
    volunteers.find((row) => row.userId === task.assigned_volunteer_id)
      ?.email ?? "Assigned volunteer";
  return (
    <section aria-label="Task details" className="task-detail-card">
      <div className="task-detail-topbar">
        <span className="team-kicker">TASK DETAIL</span>
        <span
          className={`task-status-dot state-${task.status.toLowerCase()}`}
        >
          {humanLabel(task.status)}
        </span>
      </div>
      <h2>{task.title}</h2>
      <p className="task-instructions">{task.instructions}</p>
      <dl className="task-detail-meta">
        {staff && (
          <div>
            <dt>Volunteer</dt>
            <dd>{volunteerEmail}</dd>
          </div>
        )}
        <div>
          <dt>Location</dt>
          <dd>{task.location ?? "No location specified"}</dd>
        </div>
        <div>
          <dt>Window</dt>
          <dd>
            {task.starts_at
              ? staff
                ? formatEventTime(task.starts_at, timeZone)
                : new Date(task.starts_at).toLocaleString()
              : "No start time"}{" "}
            ·{" "}
            {task.ends_at
              ? staff
                ? formatEventTime(task.ends_at, timeZone)
                : new Date(task.ends_at).toLocaleString()
              : "No end time"}
          </dd>
        </div>
      </dl>
      {staff && task.status === "ASSIGNED" && (
        <form
          className="certificate-form task-reassign-form"
          onSubmit={(e) => {
            e.preventDefault();
            mutate("ASSIGN", { assigned_volunteer_id: who.trim() });
          }}
        >
          <label htmlFor="reassign-volunteer-select">Reassign volunteer</label>
          <div className="task-reassign-row">
            <select
              id="reassign-volunteer-select"
              required
              value={who}
              onChange={(e) => setWho(e.target.value)}
            >
              <option value="">Choose a team volunteer</option>
              {volunteers.map((row) => (
                <option key={row.id} value={row.userId}>
                  {row.email ?? "Verified volunteer"}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="secondary-button"
              disabled={busy || !who}
            >
              Reassign task
            </button>
          </div>
        </form>
      )}
      {staff && mutable && (
        <details className="task-edit-accordion">
          <summary>Edit task details</summary>
          <TaskForm
            key={task.updated_at + task.id + timeZone}
            task={task}
            busy={busy}
            timeZone={timeZone}
            volunteers={volunteers}
            onSave={(b) => mutate("EDIT", b)}
          />
        </details>
      )}
      {staff && mutable && (
        <form
          className="certificate-form task-cancel-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim()) mutate("CANCEL", { reason });
          }}
        >
          <label htmlFor="task-cancel-reason">Cancellation reason</label>
          <textarea
            id="task-cancel-reason"
            required
            rows={2}
            maxLength={1000}
            placeholder="Optional note before cancelling this shift"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <button
            type="submit"
            className="secondary-button task-cancel-btn"
            disabled={busy || !reason.trim()}
          >
            Cancel task
          </button>
        </form>
      )}
      {!staff && mutable && (
        <div className="task-volunteer-actions">
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              mutate("STATUS", {
                status: task.status === "ASSIGNED" ? "IN_PROGRESS" : "COMPLETED",
              })
            }
          >
            {task.status === "ASSIGNED" ? "Start task" : "Complete task"}
          </button>
        </div>
      )}
      {task.status === "CANCELLED" && staff && (
        <div className="task-cancelled-box">
          <p>Cancellation reason: {task.cancellation_reason}</p>
          <p className="field-help">
            Cancelled on {formatEventTime(task.cancelled_at, timeZone)}
          </p>
        </div>
      )}
      {!mutable && <p className="field-help">This task is read-only.</p>}
    </section>
  );
}
