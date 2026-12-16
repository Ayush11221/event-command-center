import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { MotionConfig } from "motion/react";
import { Moon, Sun } from "lucide-react";
import {
  applyTheme,
  rememberTheme,
  storedTheme,
  THEME_STORAGE_KEY,
} from "./theme";
import { currentActor, ProofError, type ActorState } from "../services/proof";
import { subscribeAccountSession } from "../services/account-session";
import { ProofEntry } from "./ProofEntry";
import { SettingsMenu } from "./SettingsMenu";
import { Workspace } from "./Workspace";
import { PublicCatalog } from "./PublicCatalog";
import { PublicEventDetail } from "./PublicEventDetail";
import { PrivateEventDetail } from "./PrivateEventDetail";
import type { PrivateEntry } from "./private-entry";
import { RegistrationPanel } from "./RegistrationPanel";
import { ParticipantHome } from "./ParticipantHome";
import { accessMessage } from "./auth-feedback";
import { DemoBanner } from "./DemoBanner";
import { AccountProfileForm } from "./AccountProfileForm";
import { FloatingToastCard, ToastHost } from "../components/common/ToastRegion";

// Staff-only screens load on demand so the participant first load stays small.
const GateScanner = lazy(() =>
  import("./GateScanner").then((m) => ({ default: m.GateScanner })),
);
const OccupancyPage = lazy(() =>
  import("./OccupancyPage").then((m) => ({ default: m.OccupancyPage })),
);
const CertificatesPage = lazy(() =>
  import("./CertificatesPage").then((m) => ({ default: m.CertificatesPage })),
);
const TasksPage = lazy(() =>
  import("./TasksPage").then((m) => ({ default: m.TasksPage })),
);
const VolunteerEntry = lazy(() =>
  import("./TasksPage").then((m) => ({ default: m.VolunteerEntry })),
);
const ResultsPage = lazy(() =>
  import("./ResultsPage").then((m) => ({ default: m.ResultsPage })),
);
const AuditPage = lazy(() =>
  import("./AuditPage").then((m) => ({ default: m.AuditPage })),
);
const VerifyCertificatePage = lazy(() =>
  import("./VerifyCertificatePage").then((m) => ({
    default: m.VerifyCertificatePage,
  })),
);

function HeaderThemePill() {
  const [dark, setDark] = useState(
    () =>
      typeof document !== "undefined" &&
      document.documentElement.dataset.theme === "dark",
  );

  useEffect(() => {
    const sync = () =>
      setDark(document.documentElement.dataset.theme === "dark");
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY) {
        const mode = storedTheme();
        const darkPreferred =
          typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-color-scheme: dark)").matches;
        applyTheme(mode, darkPreferred);
        sync();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      observer.disconnect();
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return (
    <button
      type="button"
      className="secondary-button topbar-theme-toggle"
      aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
      onClick={() => {
        const next = dark ? "light" : "dark";
        const darkPreferred =
          typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-color-scheme: dark)").matches;
        applyTheme(next, darkPreferred);
        rememberTheme(next);
        window.dispatchEvent(new Event("eoc-theme-sync"));
      }}
    >
      {dark ? (
        <Moon aria-hidden="true" className="size-3.5" />
      ) : (
        <Sun aria-hidden="true" className="size-3.5" />
      )}
      <span>{dark ? "Dark mode" : "Light mode"}</span>
    </button>
  );
}

function RouteFallback() {
  return (
    <main className="page-shell">
      <div className="skeleton-page" aria-hidden="true">
        <span className="skeleton skeleton-title" />
        <span className="skeleton skeleton-line" />
        <span className="skeleton skeleton-block" />
      </div>
      <p className="visually-hidden" role="status">
        Loading…
      </p>
    </main>
  );
}

interface ManagementNavState {
  signedIn: boolean;
  canManage: boolean;
  onboarding: boolean;
}

function ManagementEntry({
  onNavStateChange,
}: {
  onNavStateChange?: (state: ManagementNavState) => void;
}) {
  const [session, setSession] = useState<
    | { state: "checking" }
    | { state: "anonymous"; expired?: boolean }
    | { state: "error"; message: string }
    | { state: "authenticated"; actor: ActorState; expired?: boolean }
  >({ state: "checking" });
  const signedIn = session.state === "authenticated" && !session.expired;
  const onboarding = signedIn && session.actor.display_name === null;
  const canManage =
    signedIn &&
    !onboarding &&
    (session.actor.organizer_capable || session.actor.assignments.length > 0);
  useEffect(
    () => onNavStateChange?.({ signedIn, canManage, onboarding }),
    [signedIn, canManage, onboarding, onNavStateChange],
  );

  const expire = useCallback(() => {
    setSession((current) =>
      current.state === "authenticated"
        ? { ...current, expired: true }
        : { state: "anonymous", expired: true },
    );
  }, []);
  const signedOut = useCallback(() => setSession({ state: "anonymous" }), []);

  useEffect(
    () =>
      subscribeAccountSession((event) => {
        if (event === "expired") expire();
        if (event === "signed-out") signedOut();
      }),
    [expire, signedOut],
  );

  useEffect(() => {
    let current = true;
    currentActor()
      .then((actor) => {
        if (current) setSession({ state: "authenticated", actor });
      })
      .catch((error: unknown) => {
        if (!current) return;
        setSession(
          error instanceof ProofError && error.status === 401
            ? { state: "anonymous", expired: error.code === "SESSION_EXPIRED" }
            : { state: "error", message: accessMessage(error) },
        );
      });
    return () => {
      current = false;
    };
  }, []);

  return (
    <>
      {session.state === "checking" ? (
        <main className="page-shell">
          <p role="status">Checking your session…</p>
        </main>
      ) : session.state === "error" ? (
        <main className="page-shell">
          <h1>Access unavailable</h1>
          <p role="alert">{session.message}</p>
          <button
            type="button"
            onClick={() => {
              setSession({ state: "checking" });
              void currentActor()
                .then((actor) => setSession({ state: "authenticated", actor }))
                .catch((error: unknown) => {
                  setSession(
                    error instanceof ProofError && error.status === 401
                      ? {
                          state: "anonymous",
                          expired: error.code === "SESSION_EXPIRED",
                        }
                      : { state: "error", message: accessMessage(error) },
                  );
                });
            }}
          >
            Try again
          </button>
        </main>
      ) : session.state === "anonymous" ? (
        <ProofEntry
          expired={session.expired}
          onAccountAuthenticated={(actor) =>
            setSession({ state: "authenticated", actor })
          }
        />
      ) : (
        <>
          {session.expired && (
            <ProofEntry
              expired
              onAccountAuthenticated={(actor) =>
                setSession({ state: "authenticated", actor })
              }
            />
          )}
          <div
            hidden={session.expired}
            inert={session.expired}
            key={session.actor.user_id}
          >
            {session.actor.display_name === null ? (
              <main className="page-shell entry-layout">
                <AccountProfileForm
                  actor={session.actor}
                  onComplete={(actor) =>
                    setSession({ state: "authenticated", actor })
                  }
                />
              </main>
            ) : session.actor.organizer_capable ||
              session.actor.assignments.length > 0 ? (
              <Workspace
                initialActor={session.actor}
                onSessionExpired={expire}
              />
            ) : (
              <ParticipantHome
                csrfToken={session.actor.csrf_token}
                displayName={session.actor.display_name}
                onUpgraded={(actor) =>
                  setSession({ state: "authenticated", actor })
                }
              />
            )}
          </div>
        </>
      )}
    </>
  );
}

function AccountSessionNotice() {
  const [notice, setNotice] = useState<{
    message: string;
    tone: "info" | "warning" | "critical";
  } | null>(null);

  useEffect(
    () =>
      subscribeAccountSession((event) => {
        if (event === "renewed") {
          setNotice(null);
          return;
        }
        setNotice(
          event === "expired"
            ? {
                message: "Your session has expired. Sign in again to continue.",
                tone: "warning",
              }
            : event === "unavailable"
              ? {
                  message:
                    "We couldn't verify your access right now. Please try again.",
                  tone: "critical",
                }
              : { message: "You signed out.", tone: "info" },
        );
      }),
    [],
  );

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  return notice ? (
    <div className="toast-stack" aria-label="Session notifications">
      <FloatingToastCard
        message={notice.message}
        tone={notice.tone}
        role="status"
        onDismiss={() => setNotice(null)}
      />
    </div>
  ) : null;
}

export function App({ privateEntry }: { privateEntry?: PrivateEntry } = {}) {
  const path = window.location.pathname;
  const scanner = /^\/scanner\/?$/.test(path);
  const operations = path.match(/^\/operations\/([^/]+)\/?$/)?.[1];
  const certificatesIndex = /^\/certificates\/?$/i.test(path);
  const certificates = path.match(/^\/certificates\/([0-9a-f-]+)\/?$/i)?.[1];
  const taskEvent = path.match(/^\/tasks\/([0-9a-f-]+)\/?$/i)?.[1];
  const resultEvent = path.match(/^\/results\/([0-9a-f-]+)\/?$/i)?.[1];
  const auditEvent = path.match(/^\/audit\/([0-9a-f-]+)\/?$/i)?.[1];
  const volunteerRoute = path.match(
    /^\/volunteer(?:\/([0-9a-f-]+)\/tasks(?:\/([0-9a-f-]+))?)?\/?$/i,
  );
  const staffRoute = !!(
    operations ||
    certificates ||
    certificatesIndex ||
    taskEvent ||
    resultEvent ||
    auditEvent
  );
  // Offer the scanner link only to accounts that can actually scan; the
  // scanner itself still enforces the server-side gate assignment.
  const [canScan, setCanScan] = useState(false);
  useEffect(() => {
    if (!staffRoute) return;
    let active = true;
    Promise.resolve()
      .then(() => currentActor())
      .then((actor) => {
        if (active)
          setCanScan(
            !!actor?.assignments?.some(
              (a) => a.role === "GATE_SECURITY" && a.gate_id,
            ),
          );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [staffRoute]);
  const catalog = /^\/events\/?$/.test(path);
  const privatePage = /^\/private\/?$/.test(path);
  const detail = path.match(/^\/events\/([^/]+)\/?$/);
  const registration = path.match(/^\/registrations\/([0-9a-f-]+)\/?$/i)?.[1];
  const verifyMatch = path.match(/^\/verify(?:\/([^/]+))?\/?$/);
  const verifyRoute = Boolean(verifyMatch);
  let verifyNumber = verifyMatch?.[1];
  if (verifyNumber) {
    try {
      verifyNumber = decodeURIComponent(verifyNumber);
    } catch {
      /* Malformed encoding falls back to raw value and receives clean not-found state. */
    }
  }
  let eventId = detail?.[1];
  if (eventId) {
    try {
      eventId = decodeURIComponent(eventId);
    } catch {
      /* Malformed IDs receive the same public unavailable response. */
    }
  }
  const [managementNav, setManagementNav] = useState<ManagementNavState>({
    signedIn: false,
    canManage: false,
    onboarding: false,
  });
  const managementRoute = !(
    taskEvent ||
    resultEvent ||
    auditEvent ||
    volunteerRoute ||
    certificates ||
    certificatesIndex ||
    operations ||
    scanner ||
    registration ||
    privatePage ||
    catalog ||
    verifyRoute ||
    eventId
  );
  // Signed-out visitors and first-time onboarding screens render their own focused entry chrome.
  const showHeader =
    !managementRoute || (managementNav.signedIn && !managementNav.onboarding);
  const isParticipantHome =
    managementRoute && managementNav.signedIn && !managementNav.canManage;
  useEffect(() => {
    document.title = `${taskEvent ? "Volunteer tasks" : resultEvent ? "Results" : auditEvent ? "Activity" : volunteerRoute ? "My tasks" : certificates || certificatesIndex ? "Certificates" : operations ? "Live Operations" : scanner ? "Gate scanner" : registration ? "Registration recovery" : privatePage ? "Private event detail" : catalog ? "Public events" : verifyRoute ? "Verify certificate" : eventId ? "Public event detail" : "Event workspace"} · Event Command Center`;
  }, [
    catalog,
    eventId,
    privatePage,
    registration,
    scanner,
    operations,
    certificates,
    certificatesIndex,
    taskEvent,
    resultEvent,
    auditEvent,
    verifyRoute,
    volunteerRoute?.[0],
  ]);
  return (
    <MotionConfig reducedMotion="user">
      <div className="app-frame">
        <DemoBanner />
        <button
          type="button"
          className="skip-link"
          onClick={() => {
            const main = document.querySelector("main");
            if (main) {
              main.tabIndex = -1;
              main.focus();
            }
          }}
        >
          Skip to main content
        </button>
        {showHeader && (
          <header className="topbar">
            <div className="brand">
              <span className="brand-mark" aria-hidden="true">
                <span className="brand-mark-dot" />
              </span>
              <span>Event Command Center</span>
            </div>
            <nav className="entry-nav" aria-label="Primary navigation">
              {isParticipantHome ? (
                <>
                  <a href="/" aria-current="page">
                    Home
                  </a>
                  <a href="/events">Public events</a>
                </>
              ) : (
                <>
                  <a
                    href="/events"
                    aria-current={catalog || detail ? "page" : undefined}
                  >
                    Public events
                  </a>
                  <a
                    href="/"
                    aria-current={
                      managementRoute || staffRoute ? "page" : undefined
                    }
                  >
                    Event workspace
                  </a>
                  {volunteerRoute && (
                    <a href="/volunteer" aria-current="page">
                      My tasks
                    </a>
                  )}
                  {(scanner || (staffRoute && canScan)) && (
                    <a
                      href="/scanner"
                      aria-current={scanner ? "page" : undefined}
                    >
                      Gate scanner
                    </a>
                  )}
                </>
              )}
            </nav>
            <div className="topbar-actions">
              <HeaderThemePill />
              <SettingsMenu />
            </div>
          </header>
        )}
        <AccountSessionNotice />
        <ToastHost />
        <Suspense fallback={<RouteFallback />}>
          {taskEvent ? (
            <TasksPage key={taskEvent} eventId={taskEvent} staff />
          ) : resultEvent ? (
            <ResultsPage key={resultEvent} eventId={resultEvent} />
          ) : auditEvent ? (
            <AuditPage key={auditEvent} eventId={auditEvent} />
          ) : volunteerRoute ? (
            volunteerRoute[1] ? (
              <TasksPage
                key={volunteerRoute[0]}
                eventId={volunteerRoute[1]}
                taskId={volunteerRoute[2]}
              />
            ) : (
              <VolunteerEntry />
            )
          ) : certificates || certificatesIndex ? (
            <CertificatesPage
              key={certificates ?? "studio"}
              eventId={certificates}
            />
          ) : operations ? (
            <OccupancyPage key={operations} eventId={operations} />
          ) : scanner ? (
            <GateScanner />
          ) : registration ? (
            <main className="page-shell public-page">
              <h1>View your registration</h1>
              <RegistrationPanel registrationId={registration} />
            </main>
          ) : privatePage ? (
            <PrivateEventDetail entry={privateEntry} />
          ) : catalog ? (
            <PublicCatalog />
          ) : verifyRoute ? (
            <VerifyCertificatePage
              key={verifyNumber ?? "verify"}
              initialNumber={verifyNumber}
            />
          ) : eventId ? (
            <PublicEventDetail key={eventId} eventId={eventId} />
          ) : (
            <ManagementEntry onNavStateChange={setManagementNav} />
          )}
        </Suspense>
      </div>
    </MotionConfig>
  );
}
