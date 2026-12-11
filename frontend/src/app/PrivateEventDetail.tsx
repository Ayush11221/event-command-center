import { useEffect, useRef, useState } from "react";
import {
  DiscoveryApiError,
  getPrivateDetail,
  type PublicDetail,
} from "../services/discovery";
import { extractPrivateAccessToken, type PrivateEntry } from "./private-entry";
import { PublishedEventContent } from "./PublishedEventContent";

type State =
  | { phase: "loading" }
  | { phase: "unavailable" }
  | { phase: "error" }
  | { phase: "ready"; detail: PublicDetail };
export function PrivateEventDetail({ entry }: { entry?: PrivateEntry }) {
  const [state, setState] = useState<State>({ phase: "loading" }),
    [retry, setRetry] = useState(0),
    [inviteValue, setInviteValue] = useState(""),
    [inviteError, setInviteError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null),
    inviteInputRef = useRef<HTMLInputElement>(null);
  useEffect(
    () =>
      entry?.subscribe?.(() => {
        setState({ phase: "loading" });
        setRetry((value) => value + 1);
      }),
    [entry],
  );
  useEffect(() => {
    const controller = new AbortController(),
      { signal } = controller;
    const discard = () => {
      controller.abort();
      setInviteValue("");
      setInviteError("");
      setState({ phase: "unavailable" });
    };
    window.addEventListener("pagehide", discard);
    setState({ phase: "loading" });
    void getPrivateDetail(entry?.read() ?? null, signal)
      .then((detail) => {
        if (!signal.aborted) setState({ phase: "ready", detail });
      })
      .catch((error: unknown) => {
        if (!signal.aborted)
          setState(
            error instanceof DiscoveryApiError && error.status === 404
              ? { phase: "unavailable" }
              : { phase: "error" },
          );
      });
    return () => {
      controller.abort();
      window.removeEventListener("pagehide", discard);
    };
  }, [entry, retry]);
  useEffect(() => {
    if (state.phase !== "loading") heading.current?.focus();
  }, [state.phase]);
  function submitInvite(event: React.FormEvent) {
    event.preventDefault();
    const token = extractPrivateAccessToken(inviteValue);
    if (!token) {
      setInviteError(
        "Paste an invitation URL ending in #access=… or a 43-character invite code.",
      );
      inviteInputRef.current?.focus();
      return;
    }
    setInviteError("");
    setInviteValue("");
    if (entry?.subscribe) {
      window.history.replaceState(
        null,
        "",
        `/private#access=${encodeURIComponent(token)}`,
      );
      window.dispatchEvent(new Event("hashchange"));
    } else {
      window.location.assign(`/private#access=${encodeURIComponent(token)}`);
    }
  }

  return (
    <main className="page-shell public-page">
      {state.phase !== "ready" && (
        <a href="/events" className="catalog-back">
          Browse public events
        </a>
      )}
      {state.phase === "loading" ? (
        <p role="status" className="notice is-loading">
          Loading private event detail…
        </p>
      ) : state.phase === "ready" ? (
        <>
          <PublishedEventContent
            detail={state.detail}
            heading={heading}
            onRefresh={() => setRetry((value) => value + 1)}
            accessLabel="PRIVATE PUBLISHED EVENT"
            refreshLabel="Refresh private detail"
            privateProof={() => entry?.read() ?? null}
            backHref="/events"
            backLabel="Browse public events"
            topBanner={
              <p className="notice">
                PRIVATE access · This controlled link grants event detail
                viewing only.
              </p>
            }
          />
        </>
      ) : (
        <section
          className={
            state.phase === "error" ? "notice critical" : "empty-state"
          }
        >
          <h1 ref={heading} tabIndex={-1}>
            {state.phase === "error"
              ? "Private detail could not be loaded"
              : "Private event unavailable"}
          </h1>
          <p role={state.phase === "error" ? "alert" : undefined}>
            {state.phase === "error"
              ? "Check your connection and retry."
              : "This controlled link is unavailable. Contact the event organizer for access."}
          </p>
          {state.phase === "unavailable" && (
            <form
              className="invite-inline-form private-invite-form"
              onSubmit={submitInvite}
            >
              <input
                ref={inviteInputRef}
                type="text"
                aria-label="Invitation link or access code"
                placeholder="Paste /private#access=… or 43-character code"
                value={inviteValue}
                aria-invalid={inviteError ? "true" : undefined}
                onChange={(e) => {
                  setInviteValue(e.target.value);
                  if (inviteError) setInviteError("");
                }}
              />
              <button type="submit">Open invitation</button>
              {inviteError && (
                <p className="field-error" role="alert">
                  {inviteError}
                </p>
              )}
            </form>
          )}
          <button type="button" onClick={() => setRetry((value) => value + 1)}>
            Retry private detail
          </button>
        </section>
      )}
    </main>
  );
}
