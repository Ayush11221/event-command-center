import { Check, QrCode } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ProofError } from "../services/proof";
import { subscribeAccountSession } from "../services/account-session";
import { getPublicDetail, type PublicEventItem } from "../services/discovery";
import { accessMessage } from "./auth-feedback";
import { publicEventTime } from "./PublicEventInfo";
import {
  participantSession,
  registrationRequest,
  type Registration,
  type Credential,
} from "../services/registrations";
import { ParticipantProof } from "./ParticipantProof";
import { OwnerCertificatePanel } from "./OwnerCertificatePanel";
import { EntryCode } from "./EntryCode";

const messages: Record<string, string> = {
  CAPACITY_FULL:
    "Registration capacity is full. A cancellation may free a place.",
  DUPLICATE_ACTIVE:
    "You already have an active registration. Refresh to recover it.",
  REGISTRATION_NOT_OPEN: "Registration has not opened yet.",
  REGISTRATION_CLOSED: "This event is not accepting registrations.",
  EVENT_CANCELLED: "This event has been cancelled.",
  CANCELLATION_CUTOFF_REACHED:
    "Cancellation is no longer available for this event.",
  ALREADY_CHECKED_IN:
    "Your registration can no longer be cancelled after check-in.",
  FRESH_GUEST_PROOF_REQUIRED:
    "Verify the same email or phone number again to cancel your registration.",
  CREDENTIAL_REVOKED:
    "This entry QR is no longer active. Refresh your registration.",
  CREDENTIAL_EXPIRED:
    "This entry QR has expired. Contact the organizer for help.",
  IDEMPOTENCY_CONFLICT:
    "The retry conflicts with an earlier request. Refresh your registration before trying again.",
};

function CheckInProgressRail({
  cancelledEvent = false,
  stepTwoNote = "Show entry QR on arrival",
}: {
  cancelledEvent?: boolean;
  stepTwoNote?: string;
}) {
  return (
    <div className="registration-status-rail">
      <p className="eyebrow">CHECK-IN PROGRESS</p>
      <ol className="checkin-progress-rail">
        <li className="is-done">
          <span className="rail-step-dot" aria-hidden="true">
            <Check size={12} strokeWidth={2.75} />
          </span>
          <div>
            <strong>Seat reserved</strong>
            <small>Confirmed registration</small>
          </div>
        </li>
        <li className="is-current">
          <span className="rail-step-dot" aria-hidden="true">
            2
          </span>
          <div>
            <strong>Scan at venue gate</strong>
            <small>{stepTwoNote}</small>
          </div>
        </li>
        <li>
          <span className="rail-step-dot" aria-hidden="true">
            3
          </span>
          <div>
            <strong>Certificate unlocks</strong>
            <small>Issued after gate scan</small>
          </div>
        </li>
      </ol>
      {cancelledEvent && (
        <p>The event is cancelled. This entry QR does not grant entry.</p>
      )}
    </div>
  );
}

function PassBannerHead({
  details,
  badgeLabel,
}: {
  details: PublicEventItem | null;
  badgeLabel: string;
}) {
  return (
    <div className="entry-pass-banner">
      <div>
        <p className="entry-pass-kicker">OFFICIAL ENTRY PASS</p>
        <strong className="entry-pass-event">
          {details?.name ?? "Event Entry Pass"}
        </strong>
        {details?.start_at && (
          <span className="entry-pass-sub">
            {publicEventTime(details.start_at, details.time_zone)}
            {details.public_location
              ? ` · ${details.public_location}`
              : " · SINGLE-USE QR"}
          </span>
        )}
      </div>
      <span className="entry-pass-valid">
        <span className="dot-valid" aria-hidden="true" />
        {badgeLabel}
      </span>
    </div>
  );
}

export function RegistrationPanel({
  eventId,
  registrationId,
  privateProof,
  event,
  embedded = false,
}: {
  eventId?: string;
  registrationId?: string;
  privateProof?: () => string | null;
  event?: PublicEventItem;
  embedded?: boolean;
}) {
  const [opened, setOpened] = useState(Boolean(registrationId)),
    [session, setSession] = useState<Awaited<
      ReturnType<typeof participantSession>
    > | null>(null),
    [row, setRow] = useState<Registration | null>(null),
    [qr, setQr] = useState<Credential | null>(null),
    [phase, setPhase] = useState("idle"),
    [message, setMessage] = useState(""),
    [confirm, setConfirm] = useState(false),
    [fresh, setFresh] = useState(false),
    [attempt, setAttempt] = useState(0);
  const [cancellationBlocked, setCancellationBlocked] = useState("");
  const [verificationBusy, setVerificationBusy] = useState(false);
  const [recoveredEvent, setRecoveredEvent] = useState<PublicEventItem | null>(
    null,
  );
  const details = event ?? recoveredEvent;
  const entryOnly =
    details?.event_state === "LIVE" || row?.event_state === "LIVE";
  const inFlight = useRef(false),
    accessVersion = useRef(0);
  const expectedCsrf = useRef<string | null>(null);
  const expectedMode = useRef<"account" | "guest" | null>(null);
  const lifecycle = useRef<AbortController | null>(null),
    keys = useRef<{ register?: string; cancel?: string }>({}),
    heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifecycle.current = controller;
    const clear = () => {
      controller.abort();
      setQr(null);
      setRow(null);
      setSession(null);
      setPhase("lost");
    };
    window.addEventListener("pagehide", clear);
    return () => {
      controller.abort();
      window.removeEventListener("pagehide", clear);
    };
  }, [eventId, registrationId]);
  useEffect(
    () =>
      subscribeAccountSession((change) => {
        if (change !== "expired" && change !== "signed-out") return;
        accessVersion.current += 1;
        setQr(null);
        setRow(null);
        setSession(null);
        setConfirm(false);
        setFresh(false);
        keys.current = {};
        setPhase("verify");
        setMessage(
          change === "expired"
            ? "Your session has expired. Sign in again to continue."
            : "You're signed out. Choose how to continue.",
        );
      }),
    [],
  );
  useEffect(() => {
    if (event || !row) return;
    const controller = new AbortController();
    void getPublicDetail(row.event_id, controller.signal)
      .then((detail) => {
        if (!controller.signal.aborted) setRecoveredEvent(detail);
      })
      .catch(() => {
        /* Registration recovery does not require public event visibility. */
      });
    return () => controller.abort();
  }, [event, row?.event_id]);
  function failure(error: unknown) {
    setQr(null);
    setConfirm(false);
    if (error instanceof ProofError) {
      if (error.code === "FRESH_GUEST_PROOF_REQUIRED") {
        setFresh(true);
        setPhase("verify");
        setMessage(messages[error.code]);
        return;
      }
      if (error.status === 401) {
        setSession(null);
        setRow(null);
        setPhase("verify");
        keys.current = {};
        setMessage(accessMessage(error, session !== null));
        return;
      }
      if (error.code === "IDENTITY_CHANGED") {
        setSession(null);
        setRow(null);
        keys.current = {};
        setPhase("verify");
        setMessage(
          "Your sign-in has changed. Choose how to continue before viewing or changing a registration.",
        );
        return;
      }
      if (error.status === 403 || error.status === 404) {
        setSession(null);
        setRow(null);
        setPhase("lost");
        keys.current = {};
        setMessage(
          error.status === 403
            ? "You don't have permission to view or change this registration. You can use a different identity."
            : "Registration unavailable. Verify the email or phone number you used to register, or contact the organizer.",
        );
        return;
      }
      if (
        error.code === "CANCELLATION_CUTOFF_REACHED" ||
        error.code === "ALREADY_CHECKED_IN"
      )
        setCancellationBlocked(messages[error.code]);
      if (error.code === "DUPLICATE_ACTIVE") {
        setMessage("You already registered. Loading your registration…");
        setAttempt((value) => value + 1);
        return;
      }
      setMessage(
        messages[error.code] ??
          (error.status === 503
            ? "We couldn't verify your access right now. Please try again."
            : "We couldn't confirm the result. Retry your action or refresh your registration to check what happened."),
      );
    } else
      setMessage(
        "We couldn't confirm the result. Check your connection and try again.",
      );
    setPhase("error");
  }
  const path = () =>
    registrationId
      ? `/registrations/${encodeURIComponent(registrationId)}`
      : `/events/${encodeURIComponent(eventId!)}/registrations`;
  useEffect(() => {
    const signal = lifecycle.current!.signal;
    const version = accessVersion.current;
    let current = true;
    setPhase("loading");
    setQr(null);
    setConfirm(false);
    void participantSession()
      .then(async (actor) => {
        if (!current || signal.aborted || version !== accessVersion.current)
          return;
        if (expectedCsrf.current && actor.csrf !== expectedCsrf.current)
          throw new ProofError("IDENTITY_CHANGED", 409);
        const mode = actor.guest ? "guest" : "account";
        if (expectedMode.current && expectedMode.current !== mode)
          throw new ProofError("IDENTITY_CHANGED", 409);
        expectedMode.current = mode;
        expectedCsrf.current = actor.csrf;
        setSession(actor);
        const result = await registrationRequest<{
          registration: Registration | null;
        }>(path(), signal, undefined, privateProof?.());
        if (current && !signal.aborted && version === accessVersion.current) {
          setRow(result.registration);
          setPhase("ready");
          setFresh(false);
          setMessage("");
          heading.current?.focus();
        }
      })
      .catch((error) => {
        if (current && !signal.aborted && version === accessVersion.current)
          failure(error);
      });
    return () => {
      current = false;
    };
  }, [attempt, eventId, registrationId, privateProof]);
  async function command(action: "register" | "cancel") {
    if (
      !session ||
      !lifecycle.current ||
      lifecycle.current.signal.aborted ||
      inFlight.current
    )
      return;
    inFlight.current = true;
    const version = accessVersion.current;
    const signal = lifecycle.current.signal;
    setPhase(action === "register" ? "registering" : "cancelling");
    setMessage("");
    setQr(null);
    setConfirm(false);
    keys.current[action] ??= crypto.randomUUID();
    try {
      const result = await registrationRequest<{ registration: Registration }>(
        action === "register"
          ? `/events/${encodeURIComponent(eventId!)}/registrations`
          : `/registrations/${row!.registration_id}/cancel`,
        signal,
        { csrf: session.csrf, key: keys.current[action]! },
        privateProof?.(),
      );
      // A replay may describe an older state; always recover the current record.
      if (signal.aborted || version !== accessVersion.current) return;
      const current = await registrationRequest<{ registration: Registration }>(
        `/registrations/${result.registration.registration_id}`,
        signal,
      );
      if (!signal.aborted && version === accessVersion.current) {
        setRow(current.registration);
        setPhase("ready");
        setMessage(
          current.registration.state === "CANCELLED"
            ? "Registration cancelled. Your entry QR no longer works."
            : action === "register"
              ? "Registration successful."
              : "Your registration is up to date.",
        );
        keys.current = {};
        heading.current?.focus();
      }
    } catch (error) {
      if (!signal.aborted && version === accessVersion.current) failure(error);
    } finally {
      inFlight.current = false;
    }
  }
  async function showCredential() {
    if (
      !row ||
      !lifecycle.current ||
      lifecycle.current.signal.aborted ||
      inFlight.current
    )
      return;
    inFlight.current = true;
    const version = accessVersion.current;
    const signal = lifecycle.current.signal;
    setPhase("qr");
    setQr(null);
    setMessage("");
    try {
      const result = await registrationRequest<Credential>(
        `/registrations/${row.registration_id}/credential`,
        signal,
      );
      if (!signal.aborted && version === accessVersion.current) {
        setQr(result);
        setPhase("ready");
      }
    } catch (error) {
      if (!signal.aborted && version === accessVersion.current) failure(error);
    } finally {
      inFlight.current = false;
    }
  }
  if (!opened) {
    const isRegisteredOwner =
      row?.state === "REGISTERED" && row.relationship === "own";
    const buttonLabel =
      entryOnly || isRegisteredOwner
        ? "View my registration"
        : details?.availability.policy_status === "CLOSED"
          ? "View registration"
          : "Register";
    if (isRegisteredOwner) {
      return (
        <section
          className="registration-panel"
          aria-labelledby="participant-entry-heading"
        >
          <div className="registration-split-grid has-pass">
            <div className="registration-main-col">
              <div className="registration-card registration-entry-card">
                <div className="registration-card-header">
                  <div className="registration-header-title">
                    <h2 id="participant-entry-heading">Your registration</h2>
                    <strong className="reg-chip is-registered">
                      Registered
                    </strong>
                  </div>
                </div>
                <CheckInProgressRail
                  cancelledEvent={row.event_state === "CANCELLED"}
                  stepTwoNote="Open registration to reveal pass"
                />
                <div className="registration-card-footer">
                  <span className="registration-session-note">
                    {session?.guest
                      ? "Verified guest session"
                      : "Verified session active"}
                  </span>
                  <div className="registration-primary-actions">
                    <button type="button" onClick={() => setOpened(true)}>
                      {buttonLabel}
                    </button>
                  </div>
                </div>
              </div>
              <section
                className="certificate-owner-card"
                aria-label="My certificate"
              >
                <div className="certificate-card-head">
                  <div className="certificate-card-title">
                    <h3>My certificate</h3>
                    <strong className="reg-chip is-neutral">
                      Certificate status
                    </strong>
                  </div>
                </div>
                <p className="certificate-guidance">
                  Check in at the entry gate to become eligible for a
                  certificate. Open your registration above to save your
                  recipient name or download your PDF once issued.
                </p>
              </section>
            </div>
            <aside className="entry-pass-wrap registration-pass-col">
              <figure
                className="entry-pass is-locked-pass"
                data-event={details?.name ?? ""}
              >
                <PassBannerHead details={details} badgeLabel="Valid" />
                <div className="entry-pass-qr-stage">
                  <div className="entry-pass-locked-frame">
                    <span className="entry-pass-locked-icon" aria-hidden="true">
                      <QrCode size={28} />
                    </span>
                    <strong>Pass ready</strong>
                    <span>
                      Protected until you open your registration
                    </span>
                  </div>
                  <figcaption>
                    <strong>Entry QR &amp; manual code available inside</strong>
                    <span>
                      Select View my registration to display or cancel
                    </span>
                  </figcaption>
                </div>
              </figure>
            </aside>
          </div>
        </section>
      );
    }
    const summaryText = entryOnly
      ? "This event is currently live. Open your existing registration to display your entry QR pass."
      : details?.availability.policy_status === "CLOSED"
        ? "New registration is closed. Open your registration panel to check an existing record."
        : "Reserve your spot for this event, or open an existing registration to view your entry QR pass and certificate status.";
    return (
      <section
        className="registration-panel"
        aria-labelledby="participant-entry-heading"
      >
        <div className="registration-card registration-entry-card">
          <div className="registration-card-header">
            <div className="registration-header-title">
              <h2 id="participant-entry-heading">Your registration</h2>
              {row?.state === "CANCELLED" ? (
                <strong className="reg-chip is-cancelled">Cancelled</strong>
              ) : entryOnly ? (
                <strong className="reg-chip is-neutral">
                  Live entry only
                </strong>
              ) : details?.availability.policy_status === "CLOSED" ? (
                <strong className="reg-chip is-neutral">
                  Registration closed
                </strong>
              ) : null}
            </div>
          </div>
          <p className="registration-hint">{summaryText}</p>
          <div className="registration-primary-actions">
            <button type="button" onClick={() => setOpened(true)}>
              {buttonLabel}
            </button>
          </div>
        </div>
      </section>
    );
  }
  const registrationBusy = [
    "loading",
    "registering",
    "cancelling",
    "qr",
  ].includes(phase);
  const busy = registrationBusy || verificationBusy;
  return (
    <section
      className="registration-panel"
      aria-labelledby="participant-heading"
      aria-busy={busy}
    >
      {phase === "verify" && (
        <h2 id="participant-heading" ref={heading} tabIndex={-1}>
          Your registration
        </h2>
      )}
      {phase === "lost" && lifecycle.current?.signal.aborted && (
        <p role="status">
          This display was cleared. Reload the page to verify and recover it
          again.
        </p>
      )}
      {phase === "lost" && lifecycle.current?.signal.aborted && (
        <button type="button" onClick={() => window.location.reload()}>
          Reload registration view
        </button>
      )}
      {registrationBusy && (
        <p role="status">
          {phase === "registering"
            ? "Registering…"
            : phase === "cancelling"
              ? "Cancelling registration…"
              : phase === "qr"
                ? "Loading entry QR…"
                : "Loading registration…"}
        </p>
      )}
      {message && (
        <p role={phase === "ready" ? "status" : "alert"}>{message}</p>
      )}
      {phase === "verify" ? (
        <ParticipantProof
          fresh={fresh}
          onBusyChange={setVerificationBusy}
          onVerified={(mode) => {
            expectedMode.current = mode;
            expectedCsrf.current = null;
            keys.current = {};
            setAttempt((value) => value + 1);
          }}
        />
      ) : (
        <div
          className={`registration-split-grid${
            qr ||
            (session &&
              row?.state === "REGISTERED" &&
              row.relationship === "own")
              ? " has-pass"
              : ""
          }`}
        >
          <div className="registration-main-col">
            <div className="registration-card">
              <div className="registration-card-header">
                <div className="registration-header-title">
                  <h2 id="participant-heading" ref={heading} tabIndex={-1}>
                    Your registration
                  </h2>
                  {row && (
                    <p className="registration-status-line">
                      <span className="sr-only">Registration status: </span>
                      <strong
                        className={`reg-chip ${row.state === "CANCELLED" ? "is-cancelled" : "is-registered"}`}
                      >
                        {row.state === "CANCELLED" ? "Cancelled" : "Registered"}
                      </strong>
                    </p>
                  )}
                </div>
                {row && (
                  <div className="registration-links">
                    <a
                      className="secondary-button-link registration-link-pill"
                      href={`/registrations/${row.registration_id}`}
                    >
                      View registration <span aria-hidden="true">↗</span>
                    </a>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(
                            new URL(
                              `/registrations/${row.registration_id}`,
                              window.location.origin,
                            ).href,
                          );
                          setMessage(
                            "Registration link copied. Share it with the organizer for certificate lookup.",
                          );
                        } catch {
                          setMessage(
                            "Open View registration and copy the page address from your browser.",
                          );
                        }
                      }}
                    >
                      Copy registration link
                    </button>
                    {row.state === "REGISTERED" &&
                      row.relationship === "own" && (
                        <button
                          type="button"
                          disabled={
                            busy ||
                            (phase === "lost" &&
                              lifecycle.current?.signal.aborted)
                          }
                          className="secondary-button"
                          onClick={() => {
                            setRow(null);
                            setAttempt((value) => value + 1);
                          }}
                        >
                          Refresh registration
                        </button>
                      )}
                  </div>
                )}
              </div>
              {row && (
                <>
                  {!embedded &&
                    (details ? (
                      <div className="registration-event">
                        <h3>{details.name}</h3>
                        <p>
                          {publicEventTime(details.start_at, details.time_zone)}{" "}
                          – {publicEventTime(details.end_at, details.time_zone)}
                          {details.time_zone && ` · ${details.time_zone}`}
                        </p>
                      </div>
                    ) : (
                      <p className="registration-hint">
                        Open your event&apos;s original link for its name and
                        schedule.
                      </p>
                    ))}
                  {row.relationship === "managed" && (
                    <p>
                      This registration belongs to another participant. Your
                      current staff scope permits metadata access.
                    </p>
                  )}
                  {row.state === "CANCELLED" && (
                    <p>
                      Registration cancelled. The previous entry QR no longer
                      works.
                    </p>
                  )}
                  {session?.guest && row.relationship === "own" && (
                    <p className="registration-hint">
                      To return, save the View registration link or open this
                      event again. Verify the same email or phone number to view
                      your registration and entry QR. No account is needed.
                    </p>
                  )}
                </>
              )}
              {session && !row && (
                <p>
                  {entryOnly
                    ? "No registration was found for this identity. New registration is closed while the event is live. Sign in or verify the same contact you used to register."
                    : session.guest
                      ? "Your contact is verified. You can register without an account."
                      : "You're registering with your signed-in account."}
                </p>
              )}
              {session &&
                !entryOnly &&
                (!row ||
                  (row.state === "CANCELLED" && row.relationship === "own")) &&
                eventId && (
                  <button
                    disabled={busy}
                    onClick={() => void command("register")}
                  >
                    {row ? "Register again" : "Confirm registration"}
                  </button>
                )}
              {session &&
                row?.state === "REGISTERED" &&
                row.relationship === "own" && (
                  <CheckInProgressRail
                    cancelledEvent={row.event_state === "CANCELLED"}
                  />
                )}
              {session &&
                row?.state === "REGISTERED" &&
                row.relationship === "own" && (
                  <div className="registration-card-footer">
                    <div className="registration-utility-actions">
                      <span className="registration-session-note">
                        {session.guest
                          ? "Verified guest session"
                          : "Verified session active"}
                      </span>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy || lifecycle.current?.signal.aborted}
                        onClick={() => {
                          accessVersion.current += 1;
                          setQr(null);
                          setRow(null);
                          setSession(null);
                          setConfirm(false);
                          setFresh(false);
                          setMessage("");
                          setPhase("verify");
                          keys.current = {};
                          setCancellationBlocked("");
                        }}
                      >
                        Use a different identity
                      </button>
                      {!embedded && eventId && (
                        <>
                          <span aria-hidden="true">·</span>
                          <button
                            type="button"
                            className="text-button"
                            disabled={busy}
                            onClick={() => {
                              setOpened(false);
                              setQr(null);
                            }}
                          >
                            Back to event
                          </button>
                        </>
                      )}
                    </div>
                    <div className="registration-primary-actions">
                      {qr ? (
                        <span className="reg-chip is-registered pass-visible-chip">
                          QR pass visible <span aria-hidden="true">→</span>
                        </span>
                      ) : (
                        <span className="registration-session-note">
                          Reveal entry QR on pass
                        </span>
                      )}
                      {cancellationBlocked ? (
                        <p>{cancellationBlocked}</p>
                      ) : !confirm ? (
                        <button
                          disabled={busy}
                          className="secondary-button release-seat-button"
                          onClick={() => setConfirm(true)}
                        >
                          Cancel registration
                        </button>
                      ) : (
                        <div className="notice confirm-panel is-danger">
                          <p>
                            Cancel your registration? Your entry QR will stop
                            working and your place will be released.
                          </p>
                          <button
                            disabled={busy}
                            className="danger-button"
                            onClick={() => void command("cancel")}
                          >
                            Confirm cancellation
                          </button>
                          <button
                            disabled={busy}
                            className="secondary-button"
                            onClick={() => setConfirm(false)}
                          >
                            Keep registration
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              {(!session ||
                row?.state !== "REGISTERED" ||
                row.relationship !== "own") && (
                <div className="registration-utility-actions is-standalone">
                  <button
                    disabled={
                      busy ||
                      (phase === "lost" && lifecycle.current?.signal.aborted)
                    }
                    className="secondary-button"
                    onClick={() => {
                      setRow(null);
                      setAttempt((value) => value + 1);
                    }}
                  >
                    Refresh registration
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy || lifecycle.current?.signal.aborted}
                    onClick={() => {
                      accessVersion.current += 1;
                      setQr(null);
                      setRow(null);
                      setSession(null);
                      setConfirm(false);
                      setFresh(false);
                      setMessage("");
                      setPhase("verify");
                      keys.current = {};
                      setCancellationBlocked("");
                    }}
                  >
                    Use a different identity
                  </button>
                </div>
              )}
            </div>
            {row?.relationship === "own" && session && (
              <OwnerCertificatePanel
                registrationId={row.registration_id}
                registrationState={row.state}
                csrf={session.csrf}
                onOwnershipLost={failure}
              />
            )}
          </div>
          {(qr ||
            (session &&
              row?.state === "REGISTERED" &&
              row.relationship === "own")) && (
            <aside className="entry-pass-wrap registration-pass-col">
              <figure
                className={`entry-pass${qr ? "" : " is-locked-pass"}`}
                data-event={details?.name ?? ""}
              >
                <PassBannerHead
                  details={details}
                  badgeLabel={qr ? "Valid" : "Ready"}
                />
                <div className="entry-pass-divider" aria-hidden="true" />
                {qr ? (
                  <>
                    <div className="entry-pass-qr-stage">
                      <div className="entry-pass-qr-frame">
                        <img
                          className="participant-qr"
                          src={`data:image/svg+xml,${encodeURIComponent(qr.qr_svg)}`}
                          alt="Your entry QR"
                        />
                      </div>
                      <figcaption>
                        <strong>
                          Show this QR at the event entrance. Keep it private.
                        </strong>
                        <span>Keep screen bright for fast check-in</span>
                      </figcaption>
                    </div>
                    <div className="entry-pass-footer">
                      <EntryCode
                        key={qr.credential_id}
                        code={qr.entry_code}
                        hideAction={
                          <button
                            type="button"
                            className="secondary-button entry-pass-hide-btn"
                            onClick={() => setQr(null)}
                          >
                            Hide entry QR
                          </button>
                        }
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div className="entry-pass-qr-stage">
                      <div className="entry-pass-locked-frame">
                        <span
                          className="entry-pass-locked-icon"
                          aria-hidden="true"
                        >
                          <QrCode size={28} />
                        </span>
                        <strong>Entry pass hidden</strong>
                        <span>Open it when arriving at the venue gate</span>
                      </div>
                      <figcaption>
                        <strong>Single-use QR &amp; manual entry code</strong>
                        <span>Keep screen bright for fast check-in</span>
                      </figcaption>
                    </div>
                    <div className="entry-pass-footer">
                      <button
                        type="button"
                        className="entry-pass-reveal-btn"
                        disabled={busy}
                        onClick={() => void showCredential()}
                      >
                        <QrCode aria-hidden="true" className="size-4" />
                        Show entry QR
                      </button>
                    </div>
                  </>
                )}
              </figure>
            </aside>
          )}
        </div>
      )}
      {!embedded &&
        (eventId ? (
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => {
              setOpened(false);
              setQr(null);
            }}
          >
            Back to event
          </button>
        ) : (
          <a
            className="participant-link"
            href={details ? `/events/${details.event_id}` : "/events"}
          >
            {details ? "Back to event" : "Browse events"}
          </a>
        ))}
    </section>
  );
}
