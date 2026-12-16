import { useEffect, useId, useRef, useState } from "react";
import { ArrowRight, Moon, QrCode, Radio, ScanLine, Sun } from "lucide-react";
import { Accent } from "../components/common/Iso";
import { FloatingToastCard } from "../components/common/ToastRegion";
import { currentActor, type ActorState } from "../services/proof";
import { buildPrivateAccessPath } from "./private-entry";
import { ThemeControl } from "./ThemeControl";
import { VerificationForm } from "./VerificationForm";
import { AccountProfileForm } from "./AccountProfileForm";

type PreviewMode = "passes" | "scanner" | "occupancy";

function LandingThemeMenu() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        !panel.current?.contains(target) &&
        !trigger.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="settings-menu">
      <button
        ref={trigger}
        type="button"
        className="settings-trigger entry-theme-trigger"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        <Moon size={14} className="theme-icon-light" aria-hidden="true" />
        <Sun size={14} className="theme-icon-dark" aria-hidden="true" />
        <span>Theme</span>
      </button>
      {open && (
        <div
          ref={panel}
          id={panelId}
          className="settings-panel"
          role="group"
          aria-label="Theme preferences"
        >
          <p className="settings-label">Appearance</p>
          <ThemeControl />
        </div>
      )}
    </div>
  );
}

interface Props {
  onAccountAuthenticated: (actor: ActorState) => void;
  expired?: boolean;
}

export function ProofEntry({ onAccountAuthenticated, expired = false }: Props) {
  const [verified, setVerified] = useState<ActorState | null>(null);
  const [preview, setPreview] = useState<PreviewMode>("passes");
  const [expiredDismissed, setExpiredDismissed] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteValue, setInviteValue] = useState("");
  const [inviteError, setInviteError] = useState("");
  const inviteInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!inviteOpen) return;
    inviteInputRef.current?.focus();
  }, [inviteOpen]);

  function openInvitePanel() {
    setInviteError("");
    setInviteOpen(true);
    window.setTimeout(() => inviteInputRef.current?.focus(), 0);
  }

  function submitInvite(event: React.FormEvent) {
    event.preventDefault();
    const target = buildPrivateAccessPath(inviteValue);
    if (!target) {
      setInviteError(
        "Paste an invitation URL ending in #access=… or your 43-character invite code.",
      );
      inviteInputRef.current?.focus();
      return;
    }
    setInviteError("");
    window.location.assign(target);
  }

  useEffect(() => {
    if (!expired) {
      setExpiredDismissed(false);
      return;
    }
    setExpiredDismissed(false);
    const timer = window.setTimeout(() => setExpiredDismissed(true), 6000);
    return () => window.clearTimeout(timer);
  }, [expired]);

  return (
    <div className="entry-shell">
      <div className="entry-utility-bar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <span className="brand-mark-dot" />
          </span>
          <span>Event Command Center</span>
          {verified && (
            <>
              <span className="entry-sep" aria-hidden="true">
                /
              </span>
              <span className="entry-breadcrumb">Profile onboarding</span>
            </>
          )}
        </div>
        <nav className="entry-utility-links" aria-label="Entry shortcuts">
          {verified ? (
            <>
              <span className="entry-verified-pill">
                <span className="dot-live" aria-hidden="true" />
                Email verified
                {verified.display_name ? ` · ${verified.display_name}` : ""}
              </span>
              <LandingThemeMenu />
            </>
          ) : (
            <>
              <a href="/events">Explore events</a>
              <a href="/verify">Verify certificate</a>
              <button
                type="button"
                className="entry-utility-link"
                onClick={openInvitePanel}
              >
                Have a private link?
              </button>
              <a className="entry-signin-chip" href="#proof-heading">
                Sign in
              </a>
              <LandingThemeMenu />
            </>
          )}
        </nav>
      </div>
      <div className={`entry-hero-stage${verified ? " is-onboarding" : ""}`}>
        <main
          className={`page-shell entry-layout${verified ? " is-onboarding" : ""}`}
        >
          <div className="entry-intro">
            <div className="entry-hero-header">
              <p className="eyebrow entry-kicker">
                {verified
                  ? "STEP 2 OF 2 · ACCOUNT SETUP"
                  : "EVENT COMMAND CENTER"}
              </p>
              <h1>
                {verified ? (
                  <>
                    Complete <Accent>your details</Accent>
                  </>
                ) : (
                  <>
                    Sign in or create <Accent>an account</Accent>
                  </>
                )}
              </h1>
              <p className="entry-lead">
                {verified
                  ? "Confirm these details once so digital QR passes, gate verification lookups, and certificates always show the right name and organization."
                  : "Browse open events, claim high-contrast QR passes, validate entries offline-safely at every hall gate, and monitor real-time room occupancy without clutter."}
              </p>
              {!verified && (
                <>
                  <div className="entry-hero-actions">
                    <a className="primary-cta-link" href="/events">
                      Explore public events
                      <ArrowRight size={15} aria-hidden="true" />
                    </a>
                    <button
                      type="button"
                      className="entry-invite-link"
                      aria-expanded={inviteOpen}
                      aria-controls="entry-invite-panel"
                      onClick={() => {
                        setInviteError("");
                        setInviteOpen((open) => !open);
                      }}
                    >
                      Open invitation link
                    </button>
                  </div>
                  {inviteOpen && (
                    <form
                      id="entry-invite-panel"
                      className="entry-invite-panel"
                      onSubmit={submitInvite}
                    >
                      <div className="entry-invite-panel-head">
                        <label htmlFor="landing-invite-input">
                          Invitation link or access code
                        </label>
                        <button
                          type="button"
                          className="notice-dismiss"
                          aria-label="Close invitation input"
                          onClick={() => {
                            setInviteOpen(false);
                            setInviteError("");
                          }}
                        >
                          <span aria-hidden="true">×</span>
                        </button>
                      </div>
                      <div className="entry-invite-panel-row">
                        <input
                          ref={inviteInputRef}
                          id="landing-invite-input"
                          type="text"
                          placeholder="Paste /private#access=… or 43-character code"
                          value={inviteValue}
                          aria-invalid={inviteError ? "true" : undefined}
                          onChange={(e) => {
                            setInviteValue(e.target.value);
                            if (inviteError) setInviteError("");
                          }}
                        />
                        <button type="submit" className="entry-invite-submit">
                          Open event
                        </button>
                      </div>
                      {inviteError && (
                        <p className="field-error" role="alert">
                          {inviteError}
                        </p>
                      )}
                    </form>
                  )}
                </>
              )}
            </div>
            {verified ? (
              <div className="entry-capabilities">
                <ol className="capability-list">
                  <li>
                    <span className="capability-index" aria-hidden="true">
                      01
                    </span>
                    <div>
                      <strong>
                        Displayed on entry passes &amp; PDF certificates
                      </strong>
                      <p>
                        Your display name appears verbatim on verified
                        certificates unless updated later.
                      </p>
                    </div>
                  </li>
                  <li>
                    <span className="capability-index" aria-hidden="true">
                      02
                    </span>
                    <div>
                      <strong>
                        Used for gate lookup &amp; staff coordination
                      </strong>
                      <p>
                        Phone number and organization verify student or guest
                        eligibility at venue doors.
                      </p>
                    </div>
                  </li>
                  <li>
                    <span className="capability-index" aria-hidden="true">
                      03
                    </span>
                    <div>
                      <strong>Optional organizer hosting access</strong>
                      <p>
                        Switch on hosting right here to create drafts, manage
                        gates, and assign staff teams.
                      </p>
                    </div>
                  </li>
                </ol>
              </div>
            ) : (
              <section
                className="entry-showcase-card"
                aria-label="Interactive workflow preview"
              >
                <div className="entry-showcase-head">
                  <span className="eyebrow">WORKFLOW PREVIEW</span>
                  <div
                    className="entry-preview-tabs"
                    role="tablist"
                    aria-label="Preview platform workflows"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={preview === "passes"}
                      onClick={() => setPreview("passes")}
                    >
                      <QrCode size={13} aria-hidden="true" />
                      Pass &amp; QR
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={preview === "scanner"}
                      onClick={() => setPreview("scanner")}
                    >
                      <ScanLine size={13} aria-hidden="true" />
                      Gate scanner
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={preview === "occupancy"}
                      onClick={() => setPreview("occupancy")}
                    >
                      <Radio size={13} aria-hidden="true" />
                      Live ops
                    </button>
                  </div>
                </div>
                <div className="entry-specimen-grid" role="tabpanel">
                  {preview === "passes" && (
                    <ol className="specimen-specs">
                      <li>
                        <span className="capability-index" aria-hidden="true">
                          01
                        </span>
                        <div>
                          <strong>Instant digital pass issuance</strong>
                          <p>
                            Public catalog registrations and private invite
                            links unlock your scannable QR immediately.
                          </p>
                        </div>
                      </li>
                      <li>
                        <span className="capability-index" aria-hidden="true">
                          02
                        </span>
                        <div>
                          <strong>Manual backup reference code</strong>
                          <p>
                            Reveal and copy your manual check-in code whenever a
                            gate needs keyboard lookup.
                          </p>
                        </div>
                      </li>
                      <li>
                        <span className="capability-index" aria-hidden="true">
                          03
                        </span>
                        <div>
                          <strong>Automatic post-scan certificates</strong>
                          <p>
                            Attended check-ins become eligible for verified PDF
                            certificates in three clean styles.
                          </p>
                        </div>
                      </li>
                    </ol>
                  )}
                  {preview === "scanner" && (
                    <ol className="specimen-specs">
                      <li>
                        <span className="capability-index" aria-hidden="true">
                          01
                        </span>
                        <div>
                          <strong>Browser camera &amp; fallback input</strong>
                          <p>
                            Scan attendee passes from mobile or laptop doors
                            with explicit entry and exit modes.
                          </p>
                        </div>
                      </li>
                      <li>
                        <span className="capability-index" aria-hidden="true">
                          02
                        </span>
                        <div>
                          <strong>Idempotent duplicate protection</strong>
                          <p>
                            Repeated scans and network retries preserve exact
                            admission decisions without double-counting.
                          </p>
                        </div>
                      </li>
                      <li>
                        <span className="capability-index" aria-hidden="true">
                          03
                        </span>
                        <div>
                          <strong>Gate-scoped staff permissions</strong>
                          <p>
                            Assigned Gate Security staff only check passes on
                            gates explicitly delegated by organizers.
                          </p>
                        </div>
                      </li>
                    </ol>
                  )}
                  {preview === "occupancy" && (
                    <ol className="specimen-specs">
                      <li>
                        <span className="capability-index" aria-hidden="true">
                          01
                        </span>
                        <div>
                          <strong>Authoritative hall headcount</strong>
                          <p>
                            Monitor inside-venue capacity, utilization, and
                            remaining registration buffer live.
                          </p>
                        </div>
                      </li>
                      <li>
                        <span className="capability-index" aria-hidden="true">
                          02
                        </span>
                        <div>
                          <strong>Advisory arrival forecasting</strong>
                          <p>
                            Spot upcoming entry peaks across 30–60 minute
                            windows before gates queue up.
                          </p>
                        </div>
                      </li>
                      <li>
                        <span className="capability-index" aria-hidden="true">
                          03
                        </span>
                        <div>
                          <strong>Dedicated Big Screen mode</strong>
                          <p>
                            One click switches Live Operations into a
                            wall-display view for staff coordination.
                          </p>
                        </div>
                      </li>
                    </ol>
                  )}
                </div>
              </section>
            )}
            {!verified && (
              <div className="entry-trust-row">
                <span>Passwordless 6-digit email verification</span>
                <span>Switch to organizer hosting anytime</span>
                <span>Zero tracking clutter</span>
              </div>
            )}
          </div>
          <div className="entry-auth-column">
            <section
              className="entry-panel"
              aria-labelledby={verified ? undefined : "proof-heading"}
            >
              {!verified && (
                <>
                  <p className="entry-step-kicker">
                    STEP 1 · EMAIL VERIFICATION
                  </p>
                  <h2 id="proof-heading">Continue with email</h2>
                </>
              )}
              {verified ? (
                <AccountProfileForm
                  actor={verified}
                  onComplete={onAccountAuthenticated}
                />
              ) : (
                <>
                  <VerificationForm
                    mode="account"
                    onVerified={async () => setVerified(await currentActor())}
                  />
                  {!verified && (
                    <div className="entry-panel-footer">
                      <p className="entry-step-kicker">
                        FIRST-TIME SETUP TAKES UNDER 20 SECONDS
                      </p>
                      <div className="entry-footer-row">
                        <span>Full name &amp; affiliation</span>
                        <span>Shown on pass &amp; certificate</span>
                      </div>
                      <div className="entry-footer-row">
                        <span>Optional organizer role</span>
                        <span>Unlock hosting inside workspace</span>
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>
            {!verified && (
              <aside
                className="entry-role-summary"
                aria-label="Who this is for"
              >
                <div>
                  <strong>Participants &amp; Volunteers</strong>
                  <p>
                    Open your QR pass, check assignments, and download
                    certificates.
                  </p>
                </div>
                <div>
                  <strong>Event Organizers</strong>
                  <p>
                    Create drafts, run multi-gate entry scans, and track live
                    hall capacity.
                  </p>
                </div>
              </aside>
            )}
          </div>
        </main>
      </div>
      {expired && !verified && !expiredDismissed && (
        <div className="toast-stack" aria-label="Session alert">
          <FloatingToastCard
            tone="warning"
            role="alert"
            message="Your session has expired. Sign in again to continue."
            onDismiss={() => setExpiredDismissed(true)}
          />
        </div>
      )}
      {!verified && (
        <section
          id="platform-surfaces"
          className="landing-surfaces-band"
          aria-labelledby="surfaces-heading"
        >
          <div className="page-shell landing-band-inner">
            <div className="landing-band-head">
              <div>
                <p className="eyebrow">END-TO-END WORKFLOW</p>
                <h2 id="surfaces-heading">
                  Calm operations from registration to completion
                </h2>
              </div>
              <a className="landing-band-link" href="/events">
                Browse live public events
                <ArrowRight size={14} aria-hidden="true" />
              </a>
            </div>
            <ol className="landing-band-ledger">
              <li>
                <span className="eyebrow">01 · DISCOVERY &amp; ACCESS</span>
                <h3>Public Catalog &amp; Private Invites</h3>
                <p>
                  Publish open events with registration caps or share
                  revocation-safe private links for closed sessions and invited
                  guests.
                </p>
              </li>
              <li>
                <span className="eyebrow">02 · DOOR OPERATIONS</span>
                <h3>Multi-Gate Scanning &amp; Volunteer Tasks</h3>
                <p>
                  Provision venue gates, assign Gate Security and Volunteers,
                  and process high-throughput door check-ins cleanly.
                </p>
              </li>
              <li>
                <span className="eyebrow">03 · TELEMETRY &amp; RECORDS</span>
                <h3>Live Occupancy, Analytics &amp; Audit Logs</h3>
                <p>
                  Monitor hall capacity in real time, project arrival pacing,
                  issue post-scan PDF certificates, and audit every decision.
                </p>
              </li>
            </ol>
          </div>
        </section>
      )}
      <footer className="landing-footer">
        <div className="page-shell landing-footer-inner">
          <div className="landing-footer-grid">
            <div className="landing-footer-brand">
              <div className="brand">
                <span className="brand-mark" aria-hidden="true">
                  <span className="brand-mark-dot" />
                </span>
                <span>Event Command Center</span>
              </div>
              <p>
                Quiet operational workspace for event registration, digital QR
                entry passes, gate scanning, and live venue capacity telemetry.
              </p>
            </div>
            <div className="landing-footer-col">
              <p className="eyebrow">NAVIGATE</p>
              <ul>
                <li>
                  <a href="/events">Explore public events</a>
                </li>
                <li>
                  <a href="/private">Open invitation link</a>
                </li>
                {!verified && (
                  <>
                    <li>
                      <a href="#proof-heading">Sign in with email</a>
                    </li>
                    <li>
                      <a href="#platform-surfaces">Workflow overview</a>
                    </li>
                  </>
                )}
              </ul>
            </div>
            <div className="landing-footer-col">
              <p className="eyebrow">SYSTEM GUARANTEES</p>
              <ul>
                <li>Passwordless 6-digit email verification</li>
                <li>Role-scoped organizer &amp; gate permissions</li>
                <li>Light, Dark &amp; System theme support</li>
              </ul>
            </div>
          </div>
          <div className="landing-footer-bottom">
            <span>Event Command Center · Quiet Operations Interface</span>
            <span className="landing-footer-meta">
              OTP AUTH · IDEMPOTENT GATES · WCAG AA
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
