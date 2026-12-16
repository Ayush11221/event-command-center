import { Accent } from "../components/common/Iso";
import { GateStage } from "../components/common/GateStage";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { currentActor, ProofError, type ActorState } from "../services/proof";
import {
  scannerScope,
  submitScan,
  type ScanCommand,
  type ScanResult,
} from "../services/scanning";
import { CameraCapture } from "./CameraCapture";
import {
  playScanFeedback,
  rememberSoundPreference,
  storedSoundPreference,
} from "./scan-feedback";
import {
  ArrowRight,
  CircleCheck,
  Maximize,
  Minimize,
  Shield,
  Volume2,
  VolumeX,
  CircleX,
  Repeat2,
  TriangleAlert,
} from "lucide-react";
import type { ScannerScope } from "../services/scanning";

type Outcome = "accepted" | "duplicate" | "rejected" | "unknown";
// Visual language per outcome; the heading text stays the source of meaning.
const outcomeStyle: Record<
  Outcome,
  { label: string; Icon: typeof CircleCheck }
> = {
  accepted: { label: "Accepted", Icon: CircleCheck },
  duplicate: { label: "Duplicate", Icon: Repeat2 },
  rejected: { label: "Rejected", Icon: CircleX },
  unknown: { label: "Hold entry", Icon: TriangleAlert },
};
function outcomeOf(result: ScanResult): Outcome {
  if (result.decision === "ACCEPTED") return "accepted";
  return ["ALREADY_CHECKED_IN", "ALREADY_CHECKED_OUT"].includes(result.reason)
    ? "duplicate"
    : "rejected";
}
function OutcomeMark({
  outcome,
  exit = false,
}: {
  outcome: Outcome;
  exit?: boolean;
}) {
  const { label, Icon } = outcomeStyle[outcome];
  return (
    <p className="scan-outcome-label">
      <span className="scan-outcome-icon" aria-hidden="true">
        <Icon strokeWidth={2.4} />
      </span>
      {outcome === "unknown" && exit ? "Exit unconfirmed" : label}
    </p>
  );
}
const messages = {
  ACCEPTED: "Entry allowed",
  INVALID_CREDENTIAL: "QR code not recognized",
  EXPIRED_CREDENTIAL: "QR code expired",
  CANCELLED_CREDENTIAL: "Registration cancelled",
  ALREADY_CHECKED_IN: "Already checked in",
  CHECKOUT_DISABLED: "Check-out is disabled for this event",
  NOT_CHECKED_IN: "Participant has not checked in",
  ALREADY_CHECKED_OUT: "Already checked out",
  REGISTRATION_UNAVAILABLE: "Entry is not currently open",
};
export function GateScanner() {
  const [actor, setActor] = useState<ActorState | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const scopeLost = useCallback(() => {
    setActor(null);
    setError(
      "Scanner access lost. You are not assigned to this gate or your session has ended. Hold entry and recheck your access.",
    );
  }, []);
  useEffect(() => {
    let active = true;
    void currentActor()
      .then((value) => {
        if (active) {
          setActor(value);
          setChecking(false);
        }
      })
      .catch((failure: unknown) => {
        if (!active) return;
        setError(
          failure instanceof ProofError && failure.status === 401
            ? "Sign in with a Gate/Security account to scan."
            : "Session unavailable. Hold entry and retry the session check.",
        );
        setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  const gates =
    actor?.assignments.filter((a) => a.role === "GATE_SECURITY" && a.gate_id) ??
    [];
  return (
    <main className="page-shell scanner-page">
      <div className="scanner-page-header">
        <h1>
          Gate <Accent>scanner</Accent>
        </h1>
        <p className="scanner-lede">
          Live check-in and exit station for your assigned gate. Each change
          requires an accepted server decision.
        </p>
      </div>
      {checking ? (
        <p role="status">Checking scanner access...</p>
      ) : error ? (
        <>
          <p role="alert">{error}</p>
          <a href="/">Sign in at the event workspace</a>
          <button
            type="button"
            onClick={() => {
              setChecking(true);
              setError("");
              setAttempt((v) => v + 1);
            }}
          >
            Retry session check
          </button>
        </>
      ) : !gates.length ? (
        <section className="v3-state-card" aria-label="Scanner role required">
          <div className="v3-state-icon" aria-hidden="true">
            <Shield size={20} />
          </div>
          <h2>Gate/Security role required</h2>
          <p role="alert">
            Scanner access requires a current Gate/Security assignment.
            Organizer, Event Admin and Volunteer roles alone cannot scan.
          </p>
          <div className="v3-state-actions">
            <a href="/" className="v3-btn v3-btn-md v3-btn-primary">
              <span>Assign staff in Event workspace</span>
              <ArrowRight aria-hidden="true" size={14} />
            </a>
          </div>
        </section>
      ) : (
        <ScannerPanel actor={actor!} gates={gates} onScopeLost={scopeLost} />
      )}
    </main>
  );
}
function ScannerPanel({
  actor,
  gates,
  onScopeLost,
}: {
  actor: ActorState;
  gates: ActorState["assignments"];
  onScopeLost: () => void;
}) {
  const [gateIndex, setGateIndex] = useState(0);
  const [direction, setDirection] = useState<"CHECK_IN" | "CHECK_OUT">(
    "CHECK_IN",
  );
  const [scope, setScope] = useState<"checking" | "ready" | "error">(
    "checking",
  );
  const [scopeAttempt, setScopeAttempt] = useState(0);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [error, setError] = useState("");
  const [retryable, setRetryable] = useState(false);
  const pending = useRef<ScanCommand | null>(null);
  const [labels, setLabels] = useState<Record<string, ScannerScope>>({});
  const controller = useRef<AbortController | null>(null);
  const manual = useRef<HTMLDetailsElement>(null);
  const manualInput = useRef<HTMLInputElement>(null);
  const capture = useRef<HTMLDivElement>(null);
  const [sound, setSound] = useState(storedSoundPreference);
  const soundRef = useRef(sound);
  soundRef.current = sound;
  // Device-local tally of server decisions shown here (one per scan_id).
  const [tally, setTally] = useState({
    accepted: 0,
    duplicate: 0,
    rejected: 0,
  });
  const [recentScans, setRecentScans] = useState<
    Array<{ id: string; time: string; outcome: Outcome; text: string }>
  >([]);
  const counted = useRef(new Set<string>());
  const fullscreenSupported =
    typeof document !== "undefined" && !!document.fullscreenEnabled;
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const sync = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  useEffect(() => {
    if (!result) return;
    const outcome = outcomeOf(result);
    if (!counted.current.has(result.scan_id)) {
      counted.current.add(result.scan_id);
      if (outcome !== "unknown")
        setTally((current) => ({
          ...current,
          [outcome]: current[outcome] + 1,
        }));
      const stamp = new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      const labelText =
        result.reason === "ACCEPTED" && direction === "CHECK_OUT"
          ? "Exit recorded"
          : (messages[result.reason] ?? result.reason);
      setRecentScans((prev) =>
        [
          { id: result.scan_id, time: stamp, outcome, text: labelText },
          ...prev,
        ].slice(0, 5),
      );
    }
    playScanFeedback(outcome, soundRef.current);
  }, [result]);
  useEffect(() => {
    if (error) playScanFeedback("unknown", soundRef.current);
  }, [error]);
  const gate = gates[gateIndex];
  const eventId = gate.event_id,
    gateId = gate.gate_id!;
  useEffect(() => {
    let active = true;
    const abort = new AbortController();
    setScope("checking");
    setDirection("CHECK_IN");
    setToken("");
    setResult(null);
    setError("");
    pending.current = null;
    setBusy(false);
    void scannerScope(eventId, gateId, abort.signal)
      .then((context) => {
        if (active) {
          setLabels((current) => ({ ...current, [gate.id]: context }));
          setScope("ready");
        }
      })
      .catch((failure: unknown) => {
        if (!active) return;
        if (
          failure instanceof ProofError &&
          [401, 403, 404].includes(failure.status)
        )
          onScopeLost();
        else setScope("error");
      });
    const hide = () => {
      controller.current?.abort();
      pending.current = null;
      setToken("");
      setResult(null);
      onScopeLost();
    };
    window.addEventListener("pagehide", hide);
    return () => {
      active = false;
      abort.abort();
      controller.current?.abort();
      pending.current = null;
      window.removeEventListener("pagehide", hide);
    };
  }, [eventId, gateId, gate.id, scopeAttempt, onScopeLost]);
  useEffect(() => {
    const abort = new AbortController();
    void Promise.allSettled(
      gates
        .filter((assignment) => assignment.id !== gates[0].id)
        .map(async (assignment) => {
          const value = await scannerScope(
            assignment.event_id,
            assignment.gate_id!,
            abort.signal,
          );
          if (!abort.signal.aborted)
            setLabels((current) => ({ ...current, [assignment.id]: value }));
        }),
    );
    return () => abort.abort();
  }, [gates]);
  async function send(command: ScanCommand) {
    const abort = new AbortController();
    controller.current = abort;
    pending.current = command;
    setToken("");
    setBusy(true);
    setResult(null);
    setError("");
    setRetryable(false);
    try {
      const response = await submitScan(
        command,
        actor.csrf_token,
        abort.signal,
      );
      if (abort.signal.aborted) return;
      pending.current = null;
      setResult(response);
    } catch (failure) {
      if (abort.signal.aborted) return;
      if (
        failure instanceof ProofError &&
        [401, 403, 404].includes(failure.status)
      ) {
        pending.current = null;
        onScopeLost();
        return;
      }
      const retry =
        !(failure instanceof ProofError) ||
        failure.status === 0 ||
        failure.status >= 500;
      setRetryable(retry);
      const hold =
        command.direction === "CHECK_OUT"
          ? "Do not assume this exit was recorded."
          : "Hold entry.";
      setError(
        retry
          ? `Couldn't confirm this scan. Check your connection and try again. Decision unknown. ${hold} Retry this same scan to recover its server result.`
          : failure instanceof ProofError && failure.status === 409
            ? `Scan retry conflicts with the original command. ${hold} Start a new scan.`
            : failure instanceof ProofError && failure.status === 410
              ? `Scan replay expired. ${hold} Start a new scan.`
              : `Scan request was not accepted. ${hold} Check the input.`,
      );
      if (!retry) pending.current = null;
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (scope !== "ready" || busy || pending.current || !token.trim()) return;
    scan(token.trim());
  }
  function scan(value: string) {
    if (
      scope !== "ready" ||
      pending.current ||
      (controller.current && !controller.current.signal.aborted && busy)
    )
      return;
    if (!value || value.length > 128) {
      setResult(null);
      setError(
        "This QR code cannot be read as an entry code. Use the attendee's entry QR.",
      );
      setRetryable(false);
      return;
    }
    void send({
      scan_id: crypto.randomUUID(),
      event_id: eventId,
      gate_id: gateId,
      credential: value,
      ...(direction === "CHECK_OUT" ? { direction } : {}),
    });
  }
  return (
    <section aria-label="Gate scan station">
      {gates.length > 1 && (
        <label className="scanner-context">
          Assigned gate
          <select
            value={gateIndex}
            disabled={busy || !!pending.current}
            onChange={(e) => setGateIndex(Number(e.target.value))}
          >
            {gates.map((g, index) => (
              <option key={`${g.id}-${index}`} value={index}>
                {labels[g.id]
                  ? `${labels[g.id].event_name} / ${labels[g.id].gate_label}`
                  : `Assigned gate ${index + 1} — checking name`}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="scanner-context-bar">
        <div className="scanner-context-left">
          <div className="scanner-context-summary">
            <span className="scanner-context-event">
              {labels[gate.id]?.event_name ?? "Checking event…"}
            </span>
            <span aria-hidden="true"> · </span>
            <span>{labels[gate.id]?.gate_label ?? "Checking gate…"}</span>
            <span aria-hidden="true"> · </span>
            <span>Gate / Security</span>
          </div>
          <div className="scanner-toggles">
            <button
              type="button"
              className="secondary-button scanner-utility-btn"
              aria-pressed={sound}
              onClick={() => {
                rememberSoundPreference(!sound);
                setSound(!sound);
              }}
            >
              {sound ? (
                <Volume2 aria-hidden="true" className="size-4" />
              ) : (
                <VolumeX aria-hidden="true" className="size-4" />
              )}
              Sound: {sound ? "On" : "Off"}
            </button>
            {fullscreenSupported && (
              <button
                type="button"
                className="secondary-button scanner-utility-btn"
                aria-pressed={fullscreen}
                onClick={() => {
                  if (document.fullscreenElement)
                    void document.exitFullscreen().catch(() => {});
                  else
                    void document.documentElement
                      .requestFullscreen()
                      .catch(() => {});
                }}
              >
                {fullscreen ? (
                  <Minimize aria-hidden="true" className="size-4" />
                ) : (
                  <Maximize aria-hidden="true" className="size-4" />
                )}
                Full screen
              </button>
            )}
          </div>
        </div>
        {scope === "ready" && (
          <div className="scanner-mode-col">
            <div
              className="scanner-mode-tabs"
              role="tablist"
              aria-label="Entry or exit scan mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={direction === "CHECK_IN"}
                disabled={busy || !!pending.current}
                onClick={() => {
                  if (direction !== "CHECK_IN") {
                    setDirection("CHECK_IN");
                    setResult(null);
                    setError("");
                    setToken("");
                    setRetryable(false);
                  }
                }}
              >
                Check in (Entry)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={direction === "CHECK_OUT"}
                disabled={
                  busy ||
                  !!pending.current ||
                  !labels[gate.id]?.checkout_enabled
                }
                onClick={() => {
                  if (direction !== "CHECK_OUT") {
                    setDirection("CHECK_OUT");
                    setResult(null);
                    setError("");
                    setToken("");
                    setRetryable(false);
                  }
                }}
              >
                Check out (Exit)
              </button>
            </div>
            <label className="sr-only">
              <span>Scan mode</span>
              <select
                value={direction}
                disabled={busy || !!pending.current}
                onChange={(e) => {
                  setDirection(e.target.value as "CHECK_IN" | "CHECK_OUT");
                  setResult(null);
                  setError("");
                  setToken("");
                  setRetryable(false);
                }}
              >
                <option value="CHECK_IN">Entry</option>
                <option
                  value="CHECK_OUT"
                  disabled={!labels[gate.id]?.checkout_enabled}
                >
                  Exit
                </option>
              </select>
            </label>
            {!labels[gate.id]?.checkout_enabled && (
              <p className="scanner-mode-note">
                Exit scanning is disabled for this event.
              </p>
            )}
          </div>
        )}
      </div>
      <div className="scanner-station-grid">
        <div className="scanner-left-col">
          {scope === "checking" ? (
            <p role="status">Verifying gate context...</p>
          ) : scope === "error" ? (
            <>
              <p role="alert">Gate context unavailable. Hold entry.</p>
              <button
                type="button"
                onClick={() => setScopeAttempt((v) => v + 1)}
              >
                Retry gate check
              </button>
            </>
          ) : (
            <>
              <div ref={capture} tabIndex={-1} className="scanner-bezel">
                <div className="scanner-bezel-head">
                  <span className="scanner-live-label">
                    <span className="dot-accent" aria-hidden="true" />
                    AUTO-SCANNING ·{" "}
                    {direction === "CHECK_OUT"
                      ? "Exit mode"
                      : "Ready for next pass"}
                  </span>
                </div>
                <CameraCapture
                  key={`${eventId}:${gateId}:${direction}`}
                  onDetect={scan}
                  blocked={busy || !!pending.current}
                  onManualEntry={() => {
                    if (manual.current) manual.current.open = true;
                    manualInput.current?.focus();
                  }}
                />
              </div>
              <details ref={manual} open className="scanner-manual">
                <summary>
                  <span>Enter QR code manually</span>
                </summary>
                <form
                  onSubmit={submit}
                  className="scanner-form"
                  aria-busy={busy}
                >
                  <label htmlFor="scan-token" className="sr-only">
                    Entry QR code
                  </label>
                  <div className="scanner-manual-row">
                    <input
                      ref={manualInput}
                      id="scan-token"
                      type="password"
                      placeholder="Enter pass reference or QR code"
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={128}
                      aria-describedby="scan-help"
                      value={token}
                      onChange={(e) => setToken(e.target.value)}
                      disabled={busy || !!pending.current}
                    />
                    <button
                      type="submit"
                      className="scanner-submit-btn"
                      disabled={busy || !!pending.current || !token.trim()}
                    >
                      {direction === "CHECK_OUT" ? "Check out" : "Check in"}
                    </button>
                  </div>
                  <p id="scan-help" className="scanner-help-note">
                    Ask the participant for their entry code beside the QR —
                    idempotent check-in prevents duplicate counting.
                  </p>
                </form>
              </details>
            </>
          )}
        </div>

        <div className="scanner-right-col">
          <div className="scanner-outcome-head">
            <p className="eyebrow">LATEST SCAN OUTCOME</p>
            <span className="scanner-outcome-meta">
              {direction === "CHECK_OUT" ? "Exit mode" : "Entry mode"}
            </span>
          </div>
          {busy && (
            <p role="status">
              {direction === "CHECK_OUT"
                ? "Confirming exit. Wait for the server result…"
                : "Confirming entry. Hold entry…"}
            </p>
          )}
          {result ? (
            <div
              key={result.scan_id}
              className={`scanner-result scan-outcome scan-outcome-${outcomeOf(result)} ${
                result.decision === "ACCEPTED"
                  ? "scanner-accepted"
                  : "scanner-rejected"
              }`}
              role="status"
              aria-live="polite"
            >
              <GateStage outcome={outcomeOf(result)} />
              <OutcomeMark outcome={outcomeOf(result)} />
              <h2>
                {result.reason === "CANCELLED_CREDENTIAL" &&
                result.registration_status !== "CANCELLED"
                  ? "QR code cancelled"
                  : result.reason === "ACCEPTED" && direction === "CHECK_OUT"
                    ? "Exit recorded"
                    : messages[result.reason]}
              </h2>
              <p>
                {result.decision === "ACCEPTED"
                  ? direction === "CHECK_OUT"
                    ? "Participant checked out. Occupancy updated."
                    : "Registration confirmed. Participant checked in."
                  : result.reason === "INVALID_CREDENTIAL"
                    ? "This QR code cannot be used here. Use the entry QR for this event. Hold entry."
                    : direction === "CHECK_OUT"
                      ? "Exit was not recorded. Check the result before trying again."
                      : "Entry not permitted. Hold entry."}
              </p>
              {result.replayed && <p>Recovered result.</p>}
              <p>Ready for the next person. Move this QR code out of view.</p>
              <button
                type="button"
                onClick={() => {
                  setResult(null);
                  setToken("");
                  if (manual.current) manual.current.open = false;
                  capture.current?.focus();
                }}
              >
                Scan next person
              </button>
            </div>
          ) : error ? (
            <div
              className="scanner-result scan-outcome scan-outcome-unknown"
              role="alert"
            >
              <GateStage outcome="unknown" />
              <OutcomeMark outcome="unknown" exit={direction === "CHECK_OUT"} />
              <p>{error}</p>
              {retryable && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (pending.current) void send(pending.current);
                  }}
                >
                  Retry same scan
                </button>
              )}
              {!retryable && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    pending.current = null;
                    setError("");
                    setRetryable(false);
                    setResult(null);
                  }}
                >
                  Start new scan
                </button>
              )}
            </div>
          ) : (
            <div className="scanner-idle-outcome">
              <p>Point camera at an entry QR pass or enter a manual code.</p>
            </div>
          )}

          <div className="scanner-metrics-row">
            <div>
              <span className="eyebrow scanner-kpi-label">
                <span className="dot-valid" aria-hidden="true" />
                ACCEPTED
              </span>
              <strong>{tally.accepted}</strong>
            </div>
            <div>
              <span className="eyebrow scanner-kpi-label">
                <span className="dot-warn" aria-hidden="true" />
                DUPLICATE
              </span>
              <strong>{tally.duplicate}</strong>
            </div>
            <div>
              <span className="eyebrow scanner-kpi-label">
                <span className="dot-danger" aria-hidden="true" />
                DECLINED
              </span>
              <strong>{tally.rejected}</strong>
            </div>
          </div>

          <section
            className="scanner-recent-section"
            aria-label="Recent gate scans"
          >
            <div className="scanner-recent-head">
              <p className="eyebrow">RECENT GATE SCANS</p>
              <span className="scanner-outcome-meta">Device session</span>
            </div>
            {recentScans.length === 0 ? (
              <p className="field-help">
                No scans recorded on this device yet.
              </p>
            ) : (
              <ul className="scanner-recent-list">
                {recentScans.map((entry, idx) => (
                  <li key={`${entry.id}-${idx}`}>
                    <span className="recent-time">{entry.time}</span>
                    <span className="recent-text">{entry.text}</span>
                    <span className={`recent-outcome is-${entry.outcome}`}>
                      {outcomeStyle[entry.outcome].label}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </section>
  );
}
