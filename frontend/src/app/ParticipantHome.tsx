import { useEffect, useRef, useState } from "react";
import { Accent } from "../components/common/Iso";
import {
  currentActor,
  enableOrganizerAccess,
  type ActorState,
} from "../services/proof";
import { accessMessage } from "./auth-feedback";
import { buildPrivateAccessPath } from "./private-entry";

// Sign out lives in the header Settings menu.
export function ParticipantHome({
  csrfToken,
  onUpgraded,
}: {
  csrfToken?: string;
  onUpgraded?: (actor: ActorState) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [inviteValue, setInviteValue] = useState("");
  const [inviteError, setInviteError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const inviteInputRef = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);

  useEffect(() => () => controller.current?.abort(), []);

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
          <p className="eyebrow">YOU'RE SIGNED IN</p>
          <h1>
            Find your next <Accent>event</Accent>
          </h1>
          <p className="participant-lead">
            Your account is ready. Browse events, register, and show your entry
            QR when you arrive.
          </p>
          <div className="participant-action-row">
            <a className="participant-link primary-cta-link" href="/events">
              Browse events<span aria-hidden="true"> →</span>
            </a>
            <button
              type="button"
              className="secondary-button-link"
              onClick={() => inviteInputRef.current?.focus()}
            >
              Open invite link
            </button>
          </div>

          <section
            className="participant-invite-section"
            aria-labelledby="private-invite-heading"
          >
            <h2 id="private-invite-heading" className="eyebrow">
              HAVE A PRIVATE INVITATION LINK?
            </h2>
            <form className="invite-inline-form" onSubmit={openPrivateInvite}>
              <input
                ref={inviteInputRef}
                type="text"
                aria-label="Private invitation link or token"
                placeholder="Paste invite URL or code (e.g. /private#access=…)"
                value={inviteValue}
                aria-invalid={inviteError ? "true" : undefined}
                onChange={(e) => {
                  setInviteValue(e.target.value);
                  if (inviteError) setInviteError("");
                }}
              />
              <button type="submit" className="accent-button">
                Open invite
              </button>
            </form>
            {inviteError && (
              <p className="field-error" role="alert">
                {inviteError}
              </p>
            )}
          </section>

          <section className="participant-help-section">
            <h2>Already registered?</h2>
            <p>
              Open your event and choose View my registration to find your entry
              QR. You can also use a saved registration link.
            </p>
          </section>
        </div>

        <aside className="participant-side-col">
          {csrfToken && onUpgraded && (
            <section
              className="organizer-upgrade-card"
              aria-labelledby="organizer-upgrade-heading"
            >
              <p className="eyebrow">ORGANIZER WORKSPACE</p>
              <h2 id="organizer-upgrade-heading">Host an event</h2>
              <p>
                Enable organizer access on your account to create events,
                publish registration pages, and manage gate staff.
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
            aria-label="Profile and appearance"
          >
            <p className="eyebrow">APPEARANCE &amp; PASSES</p>
            <div className="participant-kv-row">
              <span>Theme switcher</span>
              <span>Theme toggle in top bar</span>
            </div>
            <div className="participant-kv-row">
              <span>Entry QR format</span>
              <span>Signed offline-safe QR &amp; PNG</span>
            </div>
          </section>
        </aside>
      </div>
    </main>
  );
}
