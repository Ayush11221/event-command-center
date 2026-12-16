import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Accent } from "../components/common/Iso";
import {
  currentActor,
  enableOrganizerAccess,
  type ActorState,
} from "../services/proof";
import { accountProfile, type AccountProfile } from "../services/profile";
import { accessMessage } from "./auth-feedback";
import { buildPrivateAccessPath } from "./private-entry";

// Sign out lives in the header Settings menu.
export function ParticipantHome({
  csrfToken,
  displayName,
  onUpgraded,
}: {
  csrfToken?: string;
  displayName?: string | null;
  onUpgraded?: (actor: ActorState) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [inviteValue, setInviteValue] = useState("");
  const [inviteError, setInviteError] = useState("");
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const controller = useRef<AbortController | null>(null);
  const inviteInputRef = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    const abort = new AbortController();
    Promise.resolve()
      .then(() => accountProfile(abort.signal))
      .then((data) => {
        if (!abort.signal.aborted && data) setProfile(data);
      })
      .catch(() => {});
    return () => abort.abort();
  }, []);

  function openPrivateInvite(event: React.FormEvent) {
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

  async function becomeOrganizer() {
    if (!csrfToken || !onUpgraded || submitting.current) return;
    const abort = new AbortController();
    controller.current = abort;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await enableOrganizerAccess(csrfToken, abort.signal);
      const refreshed = await currentActor();
      if (!abort.signal.aborted) onUpgraded(refreshed);
    } catch (failure) {
      if (!abort.signal.aborted) setError(accessMessage(failure));
    } finally {
      submitting.current = false;
      if (!abort.signal.aborted) setBusy(false);
    }
  }

  return (
    <main className="page-shell participant-home">
      <div className="participant-home-grid">
        <div className="participant-main-col">
          <p className="eyebrow">
            {displayName
              ? `SIGNED IN · ${displayName.toUpperCase()}`
              : "SIGNED IN"}
          </p>
          <h1>
            Find your next <Accent>event</Accent>
          </h1>
          <p className="participant-lead">
            Your account is ready. Browse campus events, or join an
            invitation-only session with a private link.
          </p>
          <div className="participant-action-row">
            <a className="v3-btn v3-btn-lg v3-btn-primary" href="/events">
              <span>Browse events</span>
              <ArrowRight aria-hidden="true" size={15} />
            </a>
          </div>

          <section
            className="participant-invite-section"
            aria-labelledby="private-invite-heading"
          >
            <h2 id="private-invite-heading" className="eyebrow">
              HAVE A PRIVATE INVITATION?
            </h2>
            <form className="invite-inline-form" onSubmit={openPrivateInvite}>
              <input
                ref={inviteInputRef}
                type="text"
                aria-label="Private invitation link or token"
                placeholder="Paste invitation link or code"
                value={inviteValue}
                aria-invalid={inviteError ? "true" : undefined}
                onChange={(e) => {
                  setInviteValue(e.target.value);
                  if (inviteError) setInviteError("");
                }}
              />
              <button type="submit" className="v3-btn v3-btn-md v3-btn-outline">
                Open invite
              </button>
            </form>
            {inviteError && (
              <p className="field-error" role="alert">
                {inviteError}
              </p>
            )}
          </section>

          <section
            className="participant-help-section"
            aria-labelledby="saved-passes-heading"
          >
            <h2 id="saved-passes-heading" className="eyebrow">
              ALREADY REGISTERED?
            </h2>
            <div className="participant-help-card">
              <div className="participant-help-copy">
                <strong>View my registration &amp; entry QR</strong>
                <p>
                  Open your event page and choose View my registration to
                  display your signed QR pass, or open a saved registration
                  link.
                </p>
              </div>
              <a className="secondary-button-link" href="/events">
                Find event<span aria-hidden="true"> →</span>
              </a>
            </div>
          </section>
        </div>

        <aside className="participant-side-col">
          {csrfToken && onUpgraded && (
            <section
              className="organizer-upgrade-card"
              aria-labelledby="organizer-upgrade-heading"
            >
              <p className="eyebrow">ORGANIZER WORKSPACE</p>
              <h2 id="organizer-upgrade-heading">Host your own event</h2>
              <p>
                Enable organizer studio on this account to draft events, issue
                digital QR passes, configure entry gates, and manage staff
                roles.
              </p>
              <button
                type="button"
                className="primary-cta-button"
                disabled={busy}
                onClick={() => void becomeOrganizer()}
              >
                {busy ? (
                  "Enabling organizer workspace…"
                ) : (
                  <>
                    Become an organizer<span aria-hidden="true"> →</span>
                  </>
                )}
              </button>
              <p className="field-help organizer-reassurance">
                Takes effect immediately · Keep attending campus events on the
                same account.
              </p>
              {error && <p role="alert">{error}</p>}
            </section>
          )}
          <section
            className="participant-appearance-card"
            aria-label="Your profile"
          >
            <p className="eyebrow">YOUR PROFILE</p>
            {(displayName || profile?.display_name) && (
              <div className="participant-kv-row">
                <span>Display &amp; certificate name</span>
                <span>{displayName ?? profile?.display_name}</span>
              </div>
            )}
            {profile?.verified_email && (
              <div className="participant-kv-row">
                <span>Verified email</span>
                <span>{profile.verified_email}</span>
              </div>
            )}
            {profile?.organization && (
              <div className="participant-kv-row">
                <span>Organization</span>
                <span>{profile.organization}</span>
              </div>
            )}
            {profile?.phone_number && (
              <div className="participant-kv-row">
                <span>Contact number</span>
                <span>{profile.phone_number}</span>
              </div>
            )}
          </section>
        </aside>
      </div>
    </main>
  );
}
