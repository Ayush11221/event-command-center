import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  Award,
  BarChart3,
  Check,
  ChevronDown,
  ClipboardList,
  History,
  LayoutGrid,
  Radio,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";

export type EventShellTab =
  | "overview"
  | "setup"
  | "team"
  | "registrations"
  | "operations"
  | "tasks"
  | "certificates"
  | "results"
  | "audit";

export interface EventContextShellProps {
  eventId: string;
  eventName: string;
  title?: string;
  subtitle?: string;
  statusLabel?: string;
  statusTone?: "live" | "published" | "draft" | "completed" | "cancelled";
  activeTab: EventShellTab;
  /** When provided (inside Workspace), workspace tabs switch inline instead of navigating */
  onSelectWorkspaceTab?: (
    tab: "overview" | "setup" | "team" | "registrations",
  ) => void;
  /** When provided (inside Workspace), ← All events switches back to My events inline */
  onBackToAllEvents?: () => void;
  onRefresh?: () => void;
  refreshLabel?: string;
  refreshBusy?: boolean;
  headerActions?: ReactNode;
  showRegistrations?: boolean;
  showOperations?: boolean;
  showTasks?: boolean;
  showCertificates?: boolean;
  showResults?: boolean;
  showAudit?: boolean;
}

function workspaceTabHref(eventId: string, tab: string) {
  return `/?event=${encodeURIComponent(eventId)}&section=${encodeURIComponent(tab)}`;
}

interface SectionItem {
  id: EventShellTab;
  label: string;
  Icon: LucideIcon;
  group: "primary" | "secondary";
  workspaceTab?: "overview" | "setup" | "team" | "registrations";
  href: string;
}

export function EventContextShell({
  eventId,
  eventName,
  title,
  subtitle,
  statusLabel,
  statusTone = "draft",
  activeTab,
  onSelectWorkspaceTab,
  onBackToAllEvents,
  onRefresh,
  refreshLabel = "Refresh",
  refreshBusy = false,
  headerActions,
  showRegistrations = true,
  showOperations = true,
  showTasks = true,
  showCertificates = true,
  showResults = true,
  showAudit = true,
}: EventContextShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const encodedId = encodeURIComponent(eventId);
  const displayTitle = title ?? eventName;

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileMenuOpen]);

  const sections: SectionItem[] = [
    {
      id: "overview",
      label: "Overview",
      Icon: LayoutGrid,
      group: "primary",
      workspaceTab: "overview",
      href: workspaceTabHref(eventId, "overview"),
    },
    {
      id: "setup",
      label: "Setup",
      Icon: SlidersHorizontal,
      group: "primary",
      workspaceTab: "setup",
      href: workspaceTabHref(eventId, "setup"),
    },
    {
      id: "team",
      label: "Team & Gates",
      Icon: ShieldCheck,
      group: "primary",
      workspaceTab: "team",
      href: workspaceTabHref(eventId, "team"),
    },
    ...(showRegistrations
      ? [
          {
            id: "registrations" as const,
            label: "Registrations",
            Icon: Users,
            group: "primary" as const,
            workspaceTab: "registrations" as const,
            href: workspaceTabHref(eventId, "registrations"),
          },
        ]
      : []),
    ...(showOperations
      ? [
          {
            id: "operations" as const,
            label: "Live Ops",
            Icon: Radio,
            group: "primary" as const,
            href: `/operations/${encodedId}`,
          },
        ]
      : []),
    ...(showTasks
      ? [
          {
            id: "tasks" as const,
            label: "Tasks",
            Icon: ClipboardList,
            group: "primary" as const,
            href: `/tasks/${encodedId}`,
          },
        ]
      : []),
    ...(showCertificates
      ? [
          {
            id: "certificates" as const,
            label: "Certificates",
            Icon: Award,
            group: "primary" as const,
            href: `/certificates/${encodedId}`,
          },
        ]
      : []),
    ...(showResults
      ? [
          {
            id: "results" as const,
            label: "Results",
            Icon: BarChart3,
            group: "secondary" as const,
            href: `/results/${encodedId}`,
          },
        ]
      : []),
    ...(showAudit
      ? [
          {
            id: "audit" as const,
            label: "Activity log",
            Icon: History,
            group: "secondary" as const,
            href: `/audit/${encodedId}`,
          },
        ]
      : []),
  ];

  const primarySections = sections.filter((s) => s.group === "primary");
  const secondarySections = sections.filter((s) => s.group === "secondary");
  const currentSection =
    sections.find((s) => s.id === activeTab) ?? sections[0];
  const CurrentIcon = currentSection.Icon;

  const renderDesktopItem = (item: SectionItem, classNameBase: string) => {
    const isActive = activeTab === item.id;
    const cls = `${classNameBase}${isActive ? " is-active" : ""}`;
    if (item.workspaceTab && onSelectWorkspaceTab) {
      const wsTab = item.workspaceTab;
      return (
        <button
          key={item.id}
          type="button"
          className={cls}
          aria-current={isActive ? "page" : undefined}
          onClick={() => onSelectWorkspaceTab(wsTab)}
        >
          {item.label}
        </button>
      );
    }
    return (
      <a
        key={item.id}
        href={item.href}
        className={cls}
        aria-current={isActive ? "page" : undefined}
      >
        {item.label}
      </a>
    );
  };

  return (
    <section className="v3-event-shell-bar" aria-label="Event navigation">
      <div className="v3-event-breadcrumb-row">
        <div className="v3-event-breadcrumb-left">
          {onBackToAllEvents ? (
            <button
              type="button"
              className="v3-btn v3-btn-sm v3-btn-outline"
              onClick={onBackToAllEvents}
            >
              <ArrowLeft aria-hidden="true" size={14} />
              <span>All events</span>
            </button>
          ) : (
            <a href="/" className="v3-btn v3-btn-sm v3-btn-outline">
              <ArrowLeft aria-hidden="true" size={14} />
              <span>All events</span>
            </a>
          )}
          <span className="v3-breadcrumb-trail" aria-hidden="true">
            <span>Workspace</span>
            {title && title !== eventName && (
              <>
                <span>/</span>
                <strong>{eventName}</strong>
              </>
            )}
          </span>
        </div>
        <div className="v3-event-breadcrumb-right">
          {statusLabel && (
            <span className={`v3-status-pill is-${statusTone}`}>
              <span className="v3-status-dot" aria-hidden="true" />
              {statusLabel}
            </span>
          )}
          {onRefresh && (
            <button
              type="button"
              className="v3-btn v3-btn-sm v3-btn-outline v3-btn-icon"
              aria-label={refreshLabel}
              title={refreshLabel}
              disabled={refreshBusy}
              onClick={onRefresh}
            >
              <RefreshCw
                aria-hidden="true"
                size={14}
                className={refreshBusy ? "v3-spin" : undefined}
              />
            </button>
          )}
        </div>
      </div>

      <div className="v3-event-title-row">
        <div className="v3-event-title-copy">
          <h1>{displayTitle}</h1>
          {subtitle && <p className="v3-event-subtitle">{subtitle}</p>}
        </div>
        {headerActions && (
          <div className="v3-event-header-actions">{headerActions}</div>
        )}
      </div>

      {/* Desktop (> 900px): Single-row flat monochrome underline tabs */}
      <div className="v3-event-tabs-row">
        <nav className="v3-event-tabs" aria-label="Event sections">
          {primarySections.map((item) =>
            renderDesktopItem(item, "v3-event-tab"),
          )}
        </nav>

        {secondarySections.length > 0 && (
          <nav className="v3-event-secondary-links" aria-label="Event reports">
            {secondarySections.map((item) =>
              renderDesktopItem(item, "v3-event-secondary-link"),
            )}
          </nav>
        )}
      </div>

      {/* Mobile & Tablet (<= 900px): Zero-scroll 1-tap Section Switcher */}
      <div className="v3-mobile-section-switcher">
        <button
          type="button"
          className="v3-mobile-section-trigger"
          aria-expanded={mobileMenuOpen}
          aria-haspopup="dialog"
          onClick={() => setMobileMenuOpen((open) => !open)}
        >
          <span className="v3-mobile-section-trigger-left">
            <CurrentIcon aria-hidden="true" size={16} />
            <span className="v3-mobile-section-kicker">Section</span>
            <strong>{currentSection.label}</strong>
          </span>
          <span className="v3-mobile-section-trigger-right">
            <span>Jump to</span>
            <ChevronDown
              aria-hidden="true"
              size={16}
              className={mobileMenuOpen ? "is-rotated" : undefined}
            />
          </span>
        </button>

        {mobileMenuOpen && (
          <div
            className="v3-mobile-section-backdrop"
            role="presentation"
            onClick={(e) => {
              if (e.target === e.currentTarget) setMobileMenuOpen(false);
            }}
          >
            <div
              className="v3-mobile-section-sheet"
              role="dialog"
              aria-modal="true"
              aria-label="Switch event section"
            >
              <div className="v3-mobile-section-sheet-head">
                <div>
                  <span className="team-kicker">EVENT NAVIGATION</span>
                  <strong>{eventName}</strong>
                </div>
                <button
                  type="button"
                  className="v3-btn v3-btn-sm v3-btn-outline v3-btn-icon"
                  aria-label="Close section menu"
                  onClick={() => setMobileMenuOpen(false)}
                >
                  <X aria-hidden="true" size={15} />
                </button>
              </div>
              <div className="v3-mobile-section-grid">
                {sections.map((item) => {
                  const Icon = item.Icon;
                  const isActive = activeTab === item.id;
                  const cellClass = `v3-mobile-section-cell${isActive ? " is-active" : ""}`;
                  if (item.workspaceTab && onSelectWorkspaceTab) {
                    const wsTab = item.workspaceTab;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={cellClass}
                        aria-current={isActive ? "page" : undefined}
                        onClick={() => {
                          setMobileMenuOpen(false);
                          onSelectWorkspaceTab(wsTab);
                        }}
                      >
                        <div className="v3-mobile-cell-top">
                          <Icon aria-hidden="true" size={17} />
                          {isActive && <Check aria-hidden="true" size={14} />}
                        </div>
                        <span>{item.label}</span>
                      </button>
                    );
                  }
                  return (
                    <a
                      key={item.id}
                      href={item.href}
                      className={cellClass}
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => setMobileMenuOpen(false)}
                    >
                      <div className="v3-mobile-cell-top">
                        <Icon aria-hidden="true" size={17} />
                        {isActive && <Check aria-hidden="true" size={14} />}
                      </div>
                      <span>{item.label}</span>
                    </a>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
