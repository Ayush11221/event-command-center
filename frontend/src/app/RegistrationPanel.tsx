import { CalendarPlus, Check, Download, QrCode } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ProofError } from "../services/proof";
import { downloadEntryTicketPng } from "../services/entry-ticket";
import { downloadEventIcs } from "../services/calendar";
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
import { AutoFadeNotice } from "../components/common/ToastRegion";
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
  stage,
  cancelledEvent = false,
  stepOneNote,
  stepTwoNote = "Show entry QR on arrival",
}: {
  stage: "reserve" | "gate" | "cancelled";
  cancelledEvent?: boolean;
  stepOneNote?: string;
  stepTwoNote?: string;
}) {
  const stepOneClass =
    stage === "gate" ? "is-done" : stage === "reserve" ? "is-current" : "";
  const stepTwoClass = stage === "gate" ? "is-current" : "";
  return (
    <div className="registration-status-rail">
      <p className="eyebrow">CHECK-IN PROGRESS</p>
      <ol className="checkin-progress-rail">
        <li className={stepOneClass}>
          <span className="rail-step-dot" aria-hidden="true">
            {stage === "gate" ? <Check size={12} strokeWidth={2.75} /> : "1"}
          </span>
          <div>
            <strong>
              {stage === "gate" ? "Seat reserved" : "Reserve seat"}
            </strong>
            <small>
              {stepOneNote ??
                (stage === "gate"
                  ? "Confirmed registration"
                  : stage === "cancelled"
                    ? "Registration cancelled"
                    : "Claim your spot")}
            </small>
          </div>
        </li>
        <li className={stepTwoClass}>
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

function CertificatePreviewCard({ message }: { message: string }) {
  return (
    <section className="certificate-owner-card" aria-label="My certificate">
      <div className="certificate-card-head">
        <div className="certificate-card-title">
          <h3>My certificate</h3>
          <strong className="reg-chip is-neutral">Certificate status</strong>
        </div>
      </div>
      <p className="certificate-guidance">{message}</p>
    </section>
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
  const [downloadingTicket, setDownloadingTicket] = useState(false);
  const [ticketNotice, setTicketNotice] = useState<{
    message: string;
    tone: "success" | "warning";
  } | null>(null);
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
  useEffect(() => {
    setTicketNotice(null);
  }, [qr?.credential_id]);
  async function handleDownloadTicket() {
    if (!qr || downloadingTicket) return;
    setDownloadingTicket(true);
    setTicketNotice(null);
    try {
      await downloadEntryTicketPng({
        qrSvg: qr.qr_svg,
        credentialId: qr.credential_id,
        eventName: details?.name,
        eventTime: details?.start_at
          ? publicEventTime(details.start_at, details.time_zone)
          : null,
        location: details?.public_location,
        expiresAt: qr.expires_at,
      });
      setTicketNotice({
        message: "Ticket PNG downloaded.",
        tone: "success",
      });
    } catch {
      setTicketNotice({
        message:
          "Could not download ticket PNG. Take a screenshot or use Show entry code.",
        tone: "warning",
      });
    } finally {
      setDownloadingTicket(false);
    }
  }
  if (!opened) {
    const isRegisteredOwner =
      row?.state === "REGISTERED" && row.relationship === "own";
    const isCancelledOwner =
      row?.state === "CANCELLED" && row.relationship === "own";
    const buttonLabel =
      entryOnly || isRegisteredOwner
        ? "View my registration"
        : details?.availability.policy_status === "CLOSED"
          ? "View registration"
          : "Register";
    const badge = isRegisteredOwner ? (
      <strong className="reg-chip is-registered">Registered</strong>
    ) : isCancelledOwner ? (
      <strong className="reg-chip is-cancelled">Cancelled</strong>
    ) : entryOnly ? (
      <strong className="reg-chip is-neutral">Live entry only</strong>
    ) : details?.availability.policy_status === "CLOSED" ? (
      <strong className="reg-chip is-neutral">Registration closed</strong>
    ) : (
      <strong className="reg-chip is-registered">Open</strong>
    );
    const summaryText = isRegisteredOwner
      ? "Your seat is confirmed and your entry pass is ready. Open your registration to view your QR pass, entry code, and certificate status."
      : isCancelledOwner
        ? "Your previous registration was cancelled. Open your registration panel to register again."
        : entryOnly
          ? "This event is currently live. Open your existing registration to display your entry QR pass."
          : details?.availability.policy_status === "CLOSED"
            ? "New registration is closed. Open your registration panel to check an existing record."
            : "Reserve your spot for this event, or open an existing registration to view your entry QR pass and certificate status.";
    const passBadge = isRegisteredOwner
      ? "Valid"
      : isCancelledOwner
        ? "Cancelled"
        : "Preview";
    const passLockTitle = isRegisteredOwner
      ? "Pass ready"
      : isCancelledOwner
        ? "Pass inactive"
        : entryOnly
          ? "Registered pass lookup"
          : "Entry pass preview";
    const passLockDesc = isRegisteredOwner
      ? "Protected until you open your registration"
      : isCancelledOwner
        ? "Register again to issue an active entry QR"
        : entryOnly
          ? "Open View my registration to recover your pass"
          : "Your single-use QR pass unlocks once registered";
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
                  {badge}
                </div>
              </div>
              <p className="registration-hint">{summaryText}</p>
              <CheckInProgressRail
                stage={
                  isRegisteredOwner
                    ? "gate"
                    : isCancelledOwner
                      ? "cancelled"
                      : "reserve"
                }
                cancelledEvent={row?.event_state === "CANCELLED"}
                stepOneNote={
                  isRegisteredOwner
                    ? "Confirmed registration"
                    : isCancelledOwner
                      ? "Registration cancelled"
                      : entryOnly
                        ? "Registered attendees only"
                        : "Select Register below"
                }
                stepTwoNote={
                  isRegisteredOwner
                    ? "Open registration to reveal pass"
                    : "Unlocks after registration"
                }
              />
              <div className="registration-card-footer">
                <span className="registration-session-note">
                  {session
                    ? session.guest
                      ? "Verified guest session"
                      : "Verified session active"
                    : "Account or guest verification supported"}
                </span>
                <div className="registration-primary-actions">
                  <button type="button" onClick={() => setOpened(true)}>
                    {buttonLabel}
                  </button>
                </div>
              </div>
            </div>
            <CertificatePreviewCard
              message={
                isRegisteredOwner
                  ? "Check in at the entry gate to become eligible for a certificate. Open your registration above to save your recipient name or download your PDF once issued."
                  : "Check in at the entry gate to become eligible for a certificate. You can save your exact PDF recipient name once your registration is confirmed."
              }
            />
          </div>
          <aside className="entry-pass-wrap registration-pass-col">
            <figure
              className="entry-pass is-locked-pass"
              data-event={details?.name ?? ""}
            >
              <PassBannerHead details={details} badgeLabel={passBadge} />
              <div className="entry-pass-qr-stage">
                <div className="entry-pass-locked-frame">
                  <span className="entry-pass-locked-icon" aria-hidden="true">
                    <QrCode size={28} />
                  </span>
                  <strong>{passLockTitle}</strong>
                  <span>{passLockDesc}</span>
                </div>
                <figcaption>
                  <strong>Single-use QR &amp; manual entry code</strong>
                  <span>Keep screen bright for fast check-in</span>
                </figcaption>
              </div>
            </figure>
          </aside>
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
      <AutoFadeNotice
        message={message}
        tone={phase === "ready" ? "success" : "critical"}
        role={phase === "ready" ? "status" : "alert"}
        onClear={() => setMessage("")}
      />
      {phase === "verify" ? (
        <div className="registration-split-grid has-pass">
          <div className="registration-main-col">
            <div className="registration-card">
              <div className="registration-card-header">
                <div className="registration-header-title">
                  <h2 id="participant-heading" ref={heading} tabIndex={-1}>
                    Your registration
                  </h2>
                  <strong className="reg-chip is-neutral">
                    Verification needed
                  </strong>
                </div>
              </div>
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
            </div>
            <CertificatePreviewCard message="Verify your email or phone above to view registration status and manage your certificate recipient name." />
          </div>
          <aside className="entry-pass-wrap registration-pass-col">
            <figure
              className="entry-pass is-locked-pass"
              data-event={details?.name ?? ""}
            >
              <PassBannerHead details={details} badgeLabel="Preview" />
              <div className="entry-pass-qr-stage">
                <div className="entry-pass-locked-frame">
                  <span className="entry-pass-locked-icon" aria-hidden="true">
                    <QrCode size={28} />
                  </span>
                  <strong>Verify identity to continue</strong>
                  <span>
                    Complete verification to load or claim your entry QR
                  </span>
                </div>
                <figcaption>
                  <strong>Single-use QR &amp; manual entry code</strong>
                  <span>Keep screen bright for fast check-in</span>
                </figcaption>
              </div>
            </figure>
          </aside>
        </div>
      ) : (
        <div className="registration-split-grid has-pass">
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
                (!row ||
                  row.state !== "REGISTERED" ||
                  row.relationship !== "own") && (
                  <CheckInProgressRail
                    stage={row?.state === "CANCELLED" ? "cancelled" : "reserve"}
                    cancelledEvent={row?.event_state === "CANCELLED"}
                    stepOneNote={
                      row?.state === "CANCELLED"
                        ? "Registration cancelled"
                        : entryOnly
                          ? "Closed for new registrations"
                          : "Confirm registration above"
                    }
                    stepTwoNote="Unlocks after registration"
                  />
                )}
              {session &&
                row?.state === "REGISTERED" &&
                row.relationship === "own" && (
                  <CheckInProgressRail
                    stage="gate"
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
            {row?.relationship === "own" && session ? (
              <OwnerCertificatePanel
                registrationId={row.registration_id}
                registrationState={row.state}
                csrf={session.csrf}
                onOwnershipLost={failure}
              />
            ) : (
              <CertificatePreviewCard
                message={
                  entryOnly && !row
                    ? "Certificates unlock for registered attendees after venue check-in."
                    : "Check in at the entry gate to become eligible for a certificate. Confirm your registration above first."
                }
              />
            )}
          </div>
          <aside className="entry-pass-wrap registration-pass-col">
            <figure
              className={`entry-pass${qr ? "" : " is-locked-pass"}`}
              data-event={details?.name ?? ""}
            >
              <PassBannerHead
                details={details}
                badgeLabel={
                  qr
                    ? "Valid"
                    : session &&
                        row?.state === "REGISTERED" &&
                        row.relationship === "own"
                      ? "Ready"
                      : row?.state === "CANCELLED"
                        ? "Cancelled"
                        : "Preview"
                }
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
                    <button
                      type="button"
                      className="entry-pass-download-btn"
                      disabled={downloadingTicket}
                      onClick={() => void handleDownloadTicket()}
                    >
                      <Download aria-hidden="true" size={16} />
                      <span>
                        {downloadingTicket
                          ? "Preparing ticket…"
                          : "Download ticket (PNG)"}
                      </span>
                    </button>
                    {details?.start_at && (
                      <button
                        type="button"
                        className="entry-pass-secondary-btn"
                        onClick={() =>
                          downloadEventIcs({
                            eventId: details.event_id,
                            name: details.name,
                            startAt: details.start_at!,
                            endAt: details.end_at,
                            description:
                              "description" in details &&
                              typeof details.description === "string"
                                ? details.description
                                : null,
                            location: details.public_location,
                            url: window.location.href,
                          })
                        }
                      >
                        <CalendarPlus aria-hidden="true" size={15} />
                        <span>Add to calendar (.ics)</span>
                      </button>
                    )}
                    {ticketNotice && (
                      <AutoFadeNotice
                        message={ticketNotice.message}
                        tone={ticketNotice.tone}
                        role="status"
                        onClear={() => setTicketNotice(null)}
                      />
                    )}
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
              ) : session &&
                row?.state === "REGISTERED" &&
                row.relationship === "own" ? (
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
              ) : (
                <div className="entry-pass-qr-stage">
                  <div className="entry-pass-locked-frame">
                    <span className="entry-pass-locked-icon" aria-hidden="true">
                      <QrCode size={28} />
                    </span>
                    <strong>
                      {row?.state === "CANCELLED"
                        ? "Pass cancelled"
                        : "Entry pass preview"}
                    </strong>
                    <span>
                      {row?.state === "CANCELLED"
                        ? "Register again on the left to issue an active pass"
                        : entryOnly
                          ? "Active pass loads here if this identity is registered"
                          : "Confirm registration on the left to unlock your QR pass"}
                    </span>
                  </div>
                  <figcaption>
                    <strong>Single-use QR &amp; manual entry code</strong>
                    <span>Keep screen bright for fast check-in</span>
                  </figcaption>
                </div>
              )}
            </figure>
          </aside>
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
