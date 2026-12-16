import { Accent } from "../components/common/Iso";
import { AutoFadeNotice } from "../components/common/ToastRegion";
import { ArrowRight, RefreshCw, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  DiscoveryApiError,
  getPublicCatalog,
  type PublicCatalogResponse,
} from "../services/discovery";
import { publicEventTime, PublicPolicy, PublicTags } from "./PublicEventInfo";

function formatCompactSlot(iso: string | null, timeZone: string | null) {
  if (!iso) return { monthDay: "TBD", time: "Schedule" };
  try {
    const date = new Date(iso);
    const tz = timeZone || undefined;
    const monthDay = new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "2-digit",
      timeZone: tz,
    })
      .format(date)
      .toUpperCase();
    const time = new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      minute: "2-digit",
      timeZone: tz,
    }).format(date);
    return { monthDay, time };
  } catch {
    return { monthDay: "EVENT", time: publicEventTime(iso, timeZone) };
  }
}

type State =
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "ready"; page: PublicCatalogResponse };
function failure(error: unknown) {
  const reference =
    error instanceof DiscoveryApiError && error.correlationId
      ? ` Reference: ${error.correlationId}.`
      : "";
  return `Public events could not be loaded. Retry to check the current catalog.${reference}`;
}
export function PublicCatalog() {
  const [state, setState] = useState<State>({ phase: "loading" });
  const [retry, setRetry] = useState(0),
    [busy, setBusy] = useState(false),
    [moreError, setMoreError] = useState("");
  const [moreStatus, setMoreStatus] = useState("");
  const [filter, setFilter] = useState<"all" | "live" | "published">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const controller = useRef<AbortController | null>(null),
    heading = useRef<HTMLHeadingElement>(null);

  const visibleItems = useMemo(() => {
    if (state.phase !== "ready") return [];
    const q = searchQuery.trim().toLowerCase();
    return state.page.items.filter((event) => {
      if (filter === "live" && event.event_state !== "LIVE") return false;
      if (filter === "published" && event.event_state === "LIVE") return false;
      if (!q) return true;
      return `${event.name} ${event.public_location ?? ""} ${event.category ?? ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [state, filter, searchQuery]);
  useEffect(() => {
    controller.current = new AbortController();
    const signal = controller.current.signal;
    setState({ phase: "loading" });
    setMoreStatus("");
    setMoreError("");
    setBusy(false);
    void getPublicCatalog(undefined, signal)
      .then((page) => {
        if (!signal.aborted) setState({ phase: "ready", page });
      })
      .catch((error: unknown) => {
        if (!signal.aborted)
          setState({ phase: "error", message: failure(error) });
      });
    return () => controller.current?.abort();
  }, [retry]);
  useEffect(() => {
    if (state.phase === "ready") heading.current?.focus();
  }, [state.phase]);
  async function more() {
    if (busy || state.phase !== "ready" || !state.page.next_cursor) return;
    controller.current = new AbortController();
    const signal = controller.current.signal;
    setBusy(true);
    setMoreStatus("");
    setMoreError("");
    try {
      const page = await getPublicCatalog(state.page.next_cursor, signal);
      if (signal.aborted) return;
      const items = [
        ...new Map(
          [...state.page.items, ...page.items].map((item) => [
            item.event_id,
            item,
          ]),
        ).values(),
      ];
      setState({ phase: "ready", page: { ...page, items } });
      setMoreStatus(
        page.items.length
          ? "More public events loaded."
          : "No additional public events are available.",
      );
    } catch (error) {
      if (!signal.aborted) setMoreError(failure(error));
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  return (
    <main className="page-shell public-page">
      <div className="page-heading">
        <div>
          <h1 ref={heading} tabIndex={-1}>
            Explore <Accent>events</Accent>
          </h1>
          <p>
            Find live events to open your entry QR, or browse published events
            to register.
          </p>
        </div>
        {state.phase === "ready" && (
          <button
            type="button"
            className="v3-btn v3-btn-sm v3-btn-outline v3-btn-icon"
            aria-label="Refresh catalog"
            title="Refresh catalog"
            disabled={busy}
            onClick={() => setRetry((value) => value + 1)}
          >
            <RefreshCw aria-hidden="true" size={14} />
          </button>
        )}
      </div>
      {state.phase === "loading" ? (
        <p role="status" className="notice is-loading">
          Loading public events…
        </p>
      ) : state.phase === "error" ? (
        <div role="alert" className="notice critical">
          <p>{state.message}</p>
          <button type="button" onClick={() => setRetry((value) => value + 1)}>
            Retry catalog
          </button>
        </div>
      ) : (
        <>
          {state.page.items.length === 0 ? (
            <section className="empty-state">
              <h2>No public events available</h2>
              <p>Check back for newly published events.</p>
            </section>
          ) : (
            <>
              <div className="catalog-toolbar">
                <div
                  className="catalog-filter-tabs"
                  role="tablist"
                  aria-label="Filter events"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={filter === "all"}
                    className={`catalog-filter-tab${filter === "all" ? " is-active" : ""}`}
                    onClick={() => setFilter("all")}
                  >
                    All events ({state.page.items.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={filter === "live"}
                    className={`catalog-filter-tab${filter === "live" ? " is-active" : ""}`}
                    onClick={() => setFilter("live")}
                  >
                    Live now
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={filter === "published"}
                    className={`catalog-filter-tab${filter === "published" ? " is-active" : ""}`}
                    onClick={() => setFilter("published")}
                  >
                    Published
                  </button>
                </div>
                <label className="catalog-search-field">
                  <Search aria-hidden="true" className="size-4" />
                  <input
                    type="search"
                    aria-label="Search events or halls"
                    placeholder="Search events or halls…"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </label>
              </div>
              {(["LIVE", "PUBLISHED"] as const).map((lifecycle) => {
                const hasBothSections =
                  visibleItems.some((e) => e.event_state === "LIVE") &&
                  visibleItems.some((e) => e.event_state !== "LIVE");
                const events = visibleItems.filter((event) =>
                  lifecycle === "LIVE"
                    ? event.event_state === "LIVE"
                    : event.event_state !== "LIVE",
                );
                if (!events.length) return null;
                return (
                  <section
                    key={lifecycle}
                    aria-label={
                      lifecycle === "LIVE" ? "Live events" : "Published events"
                    }
                  >
                    <h2
                      className={`event-section-title${hasBothSections ? "" : " sr-only"}`}
                    >
                      {lifecycle === "LIVE"
                        ? "Live events"
                        : "Published events"}
                    </h2>
                    <ul className="public-event-list">
                      {events.map((event) => {
                        const slot = formatCompactSlot(
                          event.start_at,
                          event.time_zone,
                        );
                        const detailHref = `/events/${encodeURIComponent(event.event_id)}`;
                        return (
                          <li key={event.event_id}>
                            <article className="public-event-row">
                              <div
                                className="catalog-date-col"
                                aria-hidden="true"
                              >
                                <span className="catalog-date-day">
                                  {slot.monthDay}
                                </span>
                                <span className="catalog-date-time">
                                  {slot.time}
                                </span>
                              </div>
                              <div className="catalog-main-col">
                                <PublicTags event={event} />
                                <h2>
                                  <a href={detailHref}>{event.name}</a>
                                </h2>
                                <p className="event-meta-line">
                                  {event.public_location && (
                                    <>
                                      <span>{event.public_location}</span>
                                      <span>·</span>
                                    </>
                                  )}
                                  <span>
                                    {publicEventTime(
                                      event.start_at,
                                      event.time_zone,
                                    )}{" "}
                                    –{" "}
                                    {publicEventTime(
                                      event.end_at,
                                      event.time_zone,
                                    )}
                                    {event.time_zone && ` · ${event.time_zone}`}
                                  </span>
                                </p>
                              </div>
                              <div className="public-event-access">
                                <PublicPolicy event={event} compact />
                                <a
                                  className={`catalog-row-cta${
                                    event.event_state === "LIVE"
                                      ? " is-live"
                                      : event.availability.policy_status ===
                                          "OPEN"
                                        ? " is-open"
                                        : ""
                                  }`}
                                  href={detailHref}
                                >
                                  {event.event_state === "LIVE"
                                    ? "View my registration"
                                    : "View details"}
                                  <ArrowRight aria-hidden="true" size={14} />
                                </a>
                              </div>
                            </article>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
              {visibleItems.length === 0 && (
                <section className="empty-state">
                  <h2>No matching events</h2>
                  <p>Clear your filter or search query to see all events.</p>
                </section>
              )}
              <aside className="catalog-invite-footer">
                <div>
                  <strong>Have an invitation link or code?</strong>
                  <p>
                    Open an invitation-only session URL or return to the
                    workspace.
                  </p>
                </div>
                <div className="catalog-invite-actions">
                  <a
                    className="v3-btn v3-btn-md v3-btn-outline"
                    href="/private"
                  >
                    Open invite link
                  </a>
                  <a className="v3-btn v3-btn-md v3-btn-primary" href="/">
                    <span>Workspace</span>
                    <ArrowRight aria-hidden="true" size={14} />
                  </a>
                </div>
              </aside>
            </>
          )}
          <AutoFadeNotice
            message={moreError}
            tone="critical"
            role="alert"
            className="notice critical"
            onClear={() => setMoreError("")}
          />
          {busy && <p role="status">Loading more events…</p>}
          <AutoFadeNotice
            message={moreStatus}
            tone="success"
            role="status"
            onClear={() => setMoreStatus("")}
          />
          {state.page.next_cursor && (
            <button type="button" disabled={busy} onClick={() => void more()}>
              {moreError ? "Retry loading more events" : "Load more events"}
            </button>
          )}
        </>
      )}
    </main>
  );
}
