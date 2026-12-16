import { useEffect, useId, useRef, useState } from "react";
import { LogOut, Settings } from "lucide-react";
import {
  currentActor,
  logout,
  ProofError,
  type ActorState,
} from "../services/proof";
import { accountProfile, type AccountProfile } from "../services/profile";
import {
  getAccountBilling,
  saveWorkspaceDefaults,
  type OrganizerSubscription,
} from "../services/billing";
import { accountSignedOut } from "../services/account-session";
import { accessMessage } from "./auth-feedback";

type Account = "checking" | "signed-in" | "signed-out";

/**
 * Header settings: signed-in user details and Sign out when an account session
 * exists. Appearance lives directly in the top bar for one-click access. Sign
 * out always uses the CSRF token from a fresh session read.
 */
export function SettingsMenu() {
  const [open, setOpen] = useState(false);
  const [account, setAccount] = useState<Account>("checking");
  const [actorInfo, setActorInfo] = useState<ActorState | null>(null);
  const [profileInfo, setProfileInfo] = useState<AccountProfile | null>(null);
  const [subscription, setSubscription] =
    useState<OrganizerSubscription | null>(null);
  const [brandOpen, setBrandOpen] = useState(false);
  const [brandName, setBrandName] = useState("");
  const [signatoryName, setSignatoryName] = useState("");
  const [signatoryRole, setSignatoryRole] = useState("");
  const [savingDefaults, setSavingDefaults] = useState(false);
  const [defaultsStatus, setDefaultsStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    let active = true;
    const abort = new AbortController();
    setError("");
    setDefaultsStatus("");
    setAccount("checking");
    setProfileInfo(null);
    setSubscription(null);
    Promise.resolve()
      .then(() => currentActor())
      .then(async (actor) => {
        if (!active) return;
        if (!actor) {
          setActorInfo(null);
          setAccount("signed-out");
          return;
        }
        setActorInfo(actor);
        setAccount("signed-in");
        try {
          const [profile, billing] = await Promise.all([
            Promise.resolve()
              .then(() => accountProfile(abort.signal))
              .catch(() => null),
            actor.organizer_capable
              ? Promise.resolve()
                  .then(() => getAccountBilling(abort.signal))
                  .catch(() => null)
              : Promise.resolve(null),
          ]);
          if (active && !abort.signal.aborted) {
            if (profile) setProfileInfo(profile);
            if (billing?.subscription) {
              setSubscription(billing.subscription);
              setBrandName(
                billing.subscription.brand_defaults.workspace_brand_name ?? "",
              );
              setSignatoryName(
                billing.subscription.brand_defaults.default_signatory_name ??
                  "",
              );
              setSignatoryRole(
                billing.subscription.brand_defaults.default_signatory_role ??
                  "",
              );
            }
          }
        } catch {
          /* Profile and billing fields are supplementary to confirmed session metadata. */
        }
      })
      .catch(() => {
        if (active) {
          setActorInfo(null);
          setProfileInfo(null);
          setAccount("signed-out");
        }
      });
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        !panel.current?.contains(target) &&
        !trigger.current?.contains(target)
      )
        setOpen(false);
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
      active = false;
      abort.abort();
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function signOut() {
    setBusy(true);
    setError("");
    try {
      const actor = await currentActor();
      await logout(actor.csrf_token);
      setOpen(false);
      if (window.location.pathname !== "/") window.location.assign("/");
    } catch (failure) {
      if (failure instanceof ProofError && failure.status === 401) {
        // Already signed out server-side; reflect that everywhere.
        accountSignedOut();
        setOpen(false);
        if (window.location.pathname !== "/") window.location.assign("/");
      } else setError(accessMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function submitBrandDefaults(event: React.FormEvent) {
    event.preventDefault();
    if (!actorInfo || savingDefaults) return;
    setSavingDefaults(true);
    setDefaultsStatus("");
    setError("");
    try {
      const fresh = await currentActor();
      const res = await saveWorkspaceDefaults(fresh.csrf_token, {
        workspace_brand_name: brandName.trim() || null,
        default_signatory_name: signatoryName.trim() || null,
        default_signatory_role: signatoryRole.trim() || null,
      });
      if (res.subscription) setSubscription(res.subscription);
      setDefaultsStatus("Certificate defaults saved.");
    } catch (failure) {
      setError(accessMessage(failure));
    } finally {
      setSavingDefaults(false);
    }
  }

  const assignmentCount = actorInfo?.assignments.length ?? 0;
  const accessSummary = actorInfo?.organizer_capable
    ? assignmentCount > 0
      ? `Organizer · ${assignmentCount} event assignment${assignmentCount === 1 ? "" : "s"}`
      : "Organizer access enabled"
    : "Attendee account";

  return (
    <div className="settings-menu">
      <button
        ref={trigger}
        type="button"
        className="settings-trigger"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        <Settings aria-hidden="true" className="size-4" />
        <span>Settings</span>
      </button>
      {open && (
        <div
          ref={panel}
          id={panelId}
          className="settings-panel"
          role="group"
          aria-label="Settings"
        >
          {account === "checking" && (
            <p className="settings-empty-note" role="status">
              Checking account details…
            </p>
          )}
          {account === "signed-in" && actorInfo && (
            <>
              <div className="settings-identity">
                <p className="settings-label">Account details</p>
                <div className="settings-identity-row">
                  <strong>
                    {actorInfo.display_name ||
                      profileInfo?.display_name ||
                      "Signed-in account"}
                  </strong>
                  <span
                    className={`reg-chip ${actorInfo.organizer_capable ? "is-registered" : "is-neutral"}`}
                  >
                    {actorInfo.organizer_capable ? "Organizer" : "Attendee"}
                  </span>
                </div>
              </div>
              <dl className="settings-details-list" aria-label="User details">
                {profileInfo?.verified_email && (
                  <div>
                    <dt>Email</dt>
                    <dd>{profileInfo.verified_email}</dd>
                  </div>
                )}
                {profileInfo?.phone_number && (
                  <div>
                    <dt>Phone</dt>
                    <dd>{profileInfo.phone_number}</dd>
                  </div>
                )}
                {profileInfo?.organization && (
                  <div>
                    <dt>Organization</dt>
                    <dd>{profileInfo.organization}</dd>
                  </div>
                )}
                {profileInfo?.affiliation_id && (
                  <div>
                    <dt>Affiliation ID</dt>
                    <dd>{profileInfo.affiliation_id}</dd>
                  </div>
                )}
                <div>
                  <dt>Access</dt>
                  <dd>{accessSummary}</dd>
                </div>
                {actorInfo.organizer_capable && subscription && (
                  <div>
                    <dt>Workspace Plan</dt>
                    <dd>
                      {subscription.plan_name} · {subscription.receipt_number}
                    </dd>
                  </div>
                )}
              </dl>
              {actorInfo.organizer_capable && (
                <div className="settings-brand-kit">
                  <button
                    type="button"
                    className="text-button settings-brand-toggle"
                    aria-expanded={brandOpen}
                    onClick={() => {
                      setBrandOpen((v) => !v);
                      setDefaultsStatus("");
                    }}
                  >
                    {brandOpen
                      ? "Hide certificate brand defaults"
                      : "Certificate brand defaults"}
                  </button>
                  {brandOpen && (
                    <form
                      className="settings-brand-defaults"
                      onSubmit={(e) => void submitBrandDefaults(e)}
                    >
                      <label htmlFor="settings-brand-issuer">
                        Default organization / issuer
                      </label>
                      <input
                        id="settings-brand-issuer"
                        type="text"
                        maxLength={120}
                        value={brandName}
                        onChange={(e) => setBrandName(e.target.value)}
                        placeholder="e.g. Acme Engineering Dept."
                      />
                      <label htmlFor="settings-brand-signatory">
                        Default signatory name
                      </label>
                      <input
                        id="settings-brand-signatory"
                        type="text"
                        maxLength={100}
                        value={signatoryName}
                        onChange={(e) => setSignatoryName(e.target.value)}
                        placeholder="e.g. Dr. Priya Sharma"
                      />
                      <label htmlFor="settings-brand-role">
                        Default signatory role
                      </label>
                      <input
                        id="settings-brand-role"
                        type="text"
                        maxLength={100}
                        value={signatoryRole}
                        onChange={(e) => setSignatoryRole(e.target.value)}
                        placeholder="e.g. Program Chair"
                      />
                      <button
                        type="submit"
                        className="v3-btn v3-btn-sm v3-btn-primary"
                        disabled={savingDefaults}
                      >
                        {savingDefaults ? "Saving…" : "Save defaults"}
                      </button>
                      {defaultsStatus && (
                        <p className="settings-brand-saved" role="status">
                          {defaultsStatus}
                        </p>
                      )}
                    </form>
                  )}
                </div>
              )}
              <hr />
              <button
                type="button"
                className="settings-signout"
                disabled={busy}
                onClick={() => void signOut()}
              >
                <LogOut aria-hidden="true" className="size-4" />
                {busy ? "Signing out…" : "Sign out"}
              </button>
            </>
          )}
          {account === "signed-out" && (
            <div className="settings-identity settings-identity-signedout">
              <p className="settings-label">Account details</p>
              <strong>Not signed in</strong>
              <span>
                Public events remain browseable. Sign in from Event workspace or
                verify to manage registrations.
              </span>
            </div>
          )}
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}
