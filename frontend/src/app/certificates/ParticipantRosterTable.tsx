import {
  CheckSquare,
  Download,
  MailWarning,
  RotateCw,
  Search,
  ShieldX,
  Square,
} from "lucide-react";
import type {
  CandidateRow,
  CandidatesResponse,
} from "../../services/certificates";
import { buildCsvFilename, downloadCsv } from "../../services/csv-export";

export type RosterFilter = "all" | "ready" | "issued" | "failed" | "no_name";

interface Props {
  candidates: CandidatesResponse | null;
  loading: boolean;
  filter: RosterFilter;
  query: string;
  selectedIds: Set<string>;
  overrides: Record<string, string>;
  busyActionId: string | null;
  confirmRevokeId: string | null;
  onFilterChange: (next: RosterFilter) => void;
  onQueryChange: (next: string) => void;
  onToggleId: (registrationId: string) => void;
  onSelectAllReady: () => void;
  onClearSelection: () => void;
  onOverrideName: (registrationId: string, name: string) => void;
  onLoadMore: () => void;
  onPreviewPdf: (row: CandidateRow) => void;
  onRetryDelivery: (row: CandidateRow) => void;
  onRevokeCertificate: (row: CandidateRow) => void;
}

const FILTERS: { id: RosterFilter; label: string }[] = [
  { id: "all", label: "All attended" },
  { id: "ready", label: "Ready to issue" },
  { id: "issued", label: "Issued" },
  { id: "failed", label: "Failed emails" },
  { id: "no_name", label: "Missing name" },
];

function deliveryLabel(row: CandidateRow): {
  text: string;
  tone: "ok" | "warn" | "bad" | "muted";
} {
  if (!row.email_deliverable) {
    return { text: "Portal download only", tone: "muted" };
  }
  switch (row.delivery_status) {
    case "SENT":
      return { text: "Email sent", tone: "ok" };
    case "SENDING":
      return { text: "Sending email…", tone: "muted" };
    case "PENDING":
      return row.delivery_reason_code === "RATE_LIMITED"
        ? { text: "Rate limited · queued", tone: "warn" }
        : { text: "Email queued", tone: "muted" };
    case "FAILED":
      return { text: "Email failed", tone: "bad" };
    case "UNKNOWN":
      return { text: "Delivery unconfirmed", tone: "warn" };
    case "NOT_REQUIRED":
      return { text: "Email skipped", tone: "muted" };
    default:
      return { text: "Ready to email", tone: "muted" };
  }
}

export function ParticipantRosterTable({
  candidates,
  loading,
  filter,
  query,
  selectedIds,
  overrides,
  busyActionId,
  confirmRevokeId,
  onFilterChange,
  onQueryChange,
  onToggleId,
  onSelectAllReady,
  onClearSelection,
  onOverrideName,
  onLoadMore,
  onPreviewPdf,
  onRetryDelivery,
  onRevokeCertificate,
}: Props) {
  const summary = candidates?.summary ?? {
    checked_in: 0,
    ready: 0,
    issued: 0,
    failed_delivery: 0,
    missing_name: 0,
  };
  const items = candidates?.items ?? [];

  const filterCount = (id: RosterFilter) => {
    switch (id) {
      case "all":
        return summary.checked_in;
      case "ready":
        return summary.ready;
      case "issued":
        return summary.issued;
      case "failed":
        return summary.failed_delivery;
      case "no_name":
        return summary.missing_name;
    }
  };

  const selectedCount = selectedIds.size;
  const batchChunks = Math.max(1, Math.ceil(selectedCount / 100));

  return (
    <section
      className="certificate-panel cert-roster-panel"
      aria-label="Checked-in attendee roster"
    >
      <div className="cert-roster-head">
        <div>
          <h2>1. Attendees &amp; Recipients</h2>
          <p>
            Select checked-in attendees from this event directly — no link
            pasting required.
          </p>
        </div>
        <div className="cert-roster-bulk-actions">
          <button
            type="button"
            className="secondary-button"
            disabled={loading || summary.ready === 0}
            onClick={onSelectAllReady}
          >
            Select all ready ({summary.ready})
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={loading || items.length === 0}
            onClick={() =>
              downloadCsv(
                buildCsvFilename(
                  candidates?.event.name ?? "event",
                  "attendance-roster",
                ),
                [
                  "Registration ID",
                  "Recipient Name",
                  "Name Source",
                  "Masked Email",
                  "Checked In At",
                  "Certificate Status",
                  "Certificate Number",
                  "Delivery Status",
                ],
                items.map((row) => [
                  row.registration_id,
                  overrides[row.registration_id] ??
                    row.resolved_recipient_name ??
                    "",
                  row.name_source,
                  row.masked_email ?? "",
                  row.checked_in_at,
                  row.certificate_state,
                  row.certificate_number ?? "",
                  row.delivery_status ?? "",
                ]),
              )
            }
          >
            <Download aria-hidden="true" className="size-4" />
            Export CSV
          </button>
          {selectedCount > 0 && (
            <button
              type="button"
              className="secondary-button"
              onClick={onClearSelection}
            >
              Clear ({selectedCount})
            </button>
          )}
        </div>
      </div>

      <div className="cert-roster-toolbar">
        <div className="cert-search-wrap">
          <Search aria-hidden="true" className="size-4 cert-search-icon" />
          <input
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Search attendee name, registration ID, or certificate ID…"
            aria-label="Search checked-in attendees"
          />
        </div>
        <div
          className="cert-filter-pills"
          role="tablist"
          aria-label="Filter attendees"
        >
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              className={`specimen-pill${filter === f.id ? " is-active" : ""}`}
              onClick={() => onFilterChange(f.id)}
            >
              {f.label} ({filterCount(f.id)})
            </button>
          ))}
        </div>
      </div>

      {selectedCount > 100 && (
        <p className="field-help cert-chunk-note">
          {selectedCount} recipients selected — dispatch will automatically
          queue {batchChunks} sequential batches of up to 100 certificates each.
        </p>
      )}

      {items.length === 0 ? (
        <div className="cert-empty-roster">
          {loading
            ? "Loading checked-in attendees…"
            : summary.checked_in === 0
              ? "No accepted check-ins recorded for this event yet. Attendees become eligible as soon as they check in at a gate."
              : "No attendees match the current search or filter."}
        </div>
      ) : (
        <ul className="cert-roster-list">
          {items.map((row) => {
            const isSelected = selectedIds.has(row.registration_id);
            const isRevoked = row.certificate_state === "REVOKED";
            const isIssued = row.certificate_state === "ISSUED";
            const canOverrideName =
              row.certificate_state === "ELIGIBLE" &&
              row.name_source !== "owner_set";
            const overrideVal = overrides[row.registration_id] ?? "";
            const effectiveName =
              overrideVal.trim() || row.resolved_recipient_name || "";
            const deliv = deliveryLabel(row);
            const busy = busyActionId === row.registration_id;
            const revokingThis = confirmRevokeId === row.registration_id;

            return (
              <li
                key={row.registration_id}
                className={`cert-roster-row${isSelected ? " is-selected" : ""}`}
              >
                <button
                  type="button"
                  className="cert-row-check"
                  disabled={isRevoked}
                  aria-pressed={isSelected}
                  aria-label={`Select ${effectiveName || row.registration_id}`}
                  onClick={() => onToggleId(row.registration_id)}
                >
                  {isSelected ? (
                    <CheckSquare aria-hidden="true" className="size-4" />
                  ) : (
                    <Square aria-hidden="true" className="size-4" />
                  )}
                </button>

                <div className="cert-row-main">
                  <div className="cert-row-title-line">
                    <strong className="cert-row-name">
                      {effectiveName || "Recipient name needed"}
                    </strong>
                    {overrideVal.trim() ? (
                      <span className="cert-meta-chip">Organizer override</span>
                    ) : row.name_source === "owner_set" ? (
                      <span className="cert-meta-chip">Owner pass name</span>
                    ) : row.name_source === "account_profile" ? (
                      <span className="cert-meta-chip">Profile name</span>
                    ) : (
                      <span className="cert-status-pill is-revoked">
                        Name needed
                      </span>
                    )}
                    <span
                      className={`cert-status-pill ${
                        isIssued
                          ? "is-issued"
                          : isRevoked
                            ? "is-revoked"
                            : "is-eligible"
                      }`}
                    >
                      {isIssued ? "Issued" : isRevoked ? "Revoked" : "Eligible"}
                    </span>
                  </div>

                  <div className="cert-row-sub-line">
                    <span>
                      {row.masked_email ?? "Guest pass · Portal PDF only"}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className={`cert-delivery-tag is-${deliv.tone}`}>
                      {deliv.tone === "bad" && (
                        <MailWarning aria-hidden="true" className="size-3.5" />
                      )}
                      {deliv.text}
                    </span>
                    {row.certificate_number && (
                      <>
                        <span aria-hidden="true">·</span>
                        <code className="cert-id-code">
                          {row.certificate_number.slice(0, 8)}
                        </code>
                      </>
                    )}
                  </div>

                  {canOverrideName && (
                    <div className="cert-row-override">
                      <label
                        htmlFor={`override-${row.registration_id}`}
                        className="sr-only"
                      >
                        Certificate name override for{" "}
                        {row.resolved_recipient_name ?? row.registration_id}
                      </label>
                      <input
                        id={`override-${row.registration_id}`}
                        type="text"
                        value={overrideVal}
                        maxLength={100}
                        placeholder={
                          row.resolved_recipient_name
                            ? `Override print name (default: ${row.resolved_recipient_name})`
                            : "Enter print name (e.g. Alexandria Morgan) before sending"
                        }
                        onChange={(e) =>
                          onOverrideName(row.registration_id, e.target.value)
                        }
                      />
                    </div>
                  )}
                </div>

                <div className="cert-row-actions">
                  {(isIssued || effectiveName.length >= 2) && !isRevoked && (
                    <button
                      type="button"
                      className="secondary-button cert-row-btn"
                      disabled={busy}
                      onClick={() => onPreviewPdf(row)}
                    >
                      Preview PDF
                    </button>
                  )}
                  {isIssued &&
                    (row.delivery_status === "FAILED" ||
                      row.delivery_status === "NOT_REQUIRED") &&
                    row.email_deliverable && (
                      <button
                        type="button"
                        className="secondary-button cert-row-btn"
                        disabled={busy}
                        onClick={() => onRetryDelivery(row)}
                      >
                        <RotateCw aria-hidden="true" className="size-3.5" />
                        <span>Retry email</span>
                      </button>
                    )}
                  {isIssued && (
                    <button
                      type="button"
                      className="secondary-button cert-row-btn"
                      disabled={busy}
                      onClick={() => onRevokeCertificate(row)}
                    >
                      <ShieldX aria-hidden="true" className="size-3.5" />
                      <span>{revokingThis ? "Confirm revoke" : "Revoke"}</span>
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {candidates?.next_cursor && (
        <div className="cert-roster-more">
          <button
            type="button"
            className="secondary-button"
            disabled={loading}
            onClick={onLoadMore}
          >
            Load more attendees
          </button>
        </div>
      )}
    </section>
  );
}
