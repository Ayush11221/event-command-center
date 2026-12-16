import { ArrowLeft } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { currentActor, ProofError, type ActorState } from "../services/proof";
import { reviewMessage } from "../services/event-review";
import { ProofEntry } from "./ProofEntry";
export function ReviewEntry({
  title,
  subtitle,
  backHref,
  backLabel = "Back to event workspace",
  hideHero = false,
  children,
}: {
  title: string;
  subtitle?: string;
  backHref?: string;
  backLabel?: string;
  hideHero?: boolean;
  children: (actor: ActorState, fail: (error: unknown) => void) => ReactNode;
}) {
  const [actor, setActor] = useState<ActorState | null>(null),
    [message, setMessage] = useState(""),
    [verify, setVerify] = useState(false),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setActor(null);
    setMessage("");
    void currentActor()
      .then((a) => {
        if (current) {
          setActor(a);
          setVerify(false);
        }
      })
      .catch((e) => {
        if (current) {
          setMessage(reviewMessage(e));
          setVerify(e instanceof ProofError && e.status === 401);
        }
      });
    return () => {
      current = false;
    };
  }, [attempt]);
  function fail(e: unknown) {
    if (e instanceof ProofError && [401, 403, 404].includes(e.status)) {
      setActor(null);
      setMessage(reviewMessage(e));
      setVerify(e.status === 401);
    }
  }
  return (
    <main className="page-shell public-page review-page">
      {backHref && (
        <div className="cert-topbar">
          <a href={backHref} className="back-link">
            <ArrowLeft aria-hidden="true" className="size-4" />
            {backLabel}
          </a>
        </div>
      )}
      {!hideHero && (
        <div className="review-hero">
          <h1>{title}</h1>
          {subtitle && <p className="review-lead-sub">{subtitle}</p>}
        </div>
      )}
      {actor ? (
        children(actor, fail)
      ) : (
        <>
          {message ? (
            <p role="alert">{message}</p>
          ) : (
            <p role="status">Checking your session…</p>
          )}
          {verify ? (
            <ProofEntry
              onAccountAuthenticated={() => setAttempt((a) => a + 1)}
            />
          ) : message ? (
            <button onClick={() => setAttempt((a) => a + 1)}>
              Retry access
            </button>
          ) : null}
        </>
      )}
    </main>
  );
}
