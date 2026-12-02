import { useEffect, useRef, useState } from "react";
import { Accent } from "../components/common/Iso";
import {
  currentActor,
  enableOrganizerAccess,
  type ActorState,
} from "../services/proof";
import { accessMessage } from "./auth-feedback";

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
  const controller = useRef<AbortController | null>(null);
  const submitting = useRef(false);

  useEffect(() => () => controller.current?.abort(), []);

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
      <p className="eyebrow">YOU'RE SIGNED IN</p>
      <h1>
        Find your next <Accent>event</Accent>
      </h1>
      <p>
        Your account is ready. Browse events, register, and show your entry QR
        when you arrive.
      </p>
      <a className="participant-link" href="/events">
        Browse events
      </a>
      <h2>Already registered?</h2>
      <p>
        Open your event and choose View my registration to find your entry QR.
        You can also use a saved registration link.
      </p>
      {csrfToken && onUpgraded && (
        <section
          className="organizer-upgrade-card"
          aria-labelledby="organizer-upgrade-heading"
        >
          <h2 id="organizer-upgrade-heading">Host an event</h2>
          <p>
            Enable organizer access on your account to create events, publish
            registration pages, and manage gate staff.
          </p>
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => void becomeOrganizer()}
          >
            {busy ? "Enabling organizer workspace…" : "Become an organizer"}
          </button>
          {error && <p role="alert">{error}</p>}
        </section>
      )}
    </main>
  );
}
