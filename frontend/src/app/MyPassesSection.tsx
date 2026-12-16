import { useEffect, useState } from "react";
import {
  Award,
  CalendarPlus,
  Check,
  Download,
  ExternalLink,
  Ticket,
} from "lucide-react";
import { AutoFadeNotice } from "../components/common/ToastRegion";
import {
  certificateRequest,
  ownerCertificatePath,
} from "../services/certificates";
import { downloadEventIcs } from "../services/calendar";
import { downloadEntryTicketPng } from "../services/entry-ticket";
import {
  listMyRegistrations,
  registrationRequest,
  type Credential,
  type MyRegistrationItem,
} from "../services/registrations";
import { publicEventTime } from "./PublicEventInfo";

function stateBadgeLabel(state: string): string {
  switch (state) {
    case "LIVE":
      return "Live";
    case "PUBLISHED":
      return "Upcoming";
    case "COMPLETED":
      return "Completed";
    case "CANCELLED":
      return "Cancelled";
    default:
      return state;
  }
}

function stateBadgeClass(state: string): string {
  if (state === "LIVE") return "reg-chip is-registered is-live-status";
  if (state === "PUBLISHED") return "reg-chip is-registered";
  if (state === "CANCELLED") return "reg-chip is-cancelled";
  return "reg-chip is-neutral";
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function MyPassesSection() {
  const [items, setItems] = useState<MyRegistrationItem[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    id: string;
    message: string;
    tone: "success" | "warning";
  } | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    Promise.resolve()
      .then(() => listMyRegistrations(abort.signal))
      .then((rows) => {
        if (!abort.signal.aborted && Array.isArray(rows)) {
          setItems(rows);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) setItems([]);
      });
    return () => abort.abort();
  }, []);

  async function handleDownloadTicket(item: MyRegistrationItem) {
    const key = `ticket:${item.registration_id}`;
    setBusyId(key);
    setNotice(null);
    const abort = new AbortController();
    try {
      const cred = await registrationRequest<Credential>(
        `/registrations/${encodeURIComponent(item.registration_id)}/credential`,
        abort.signal,
      );
      const eventTime = item.event.start_at
        ? publicEventTime(item.event.start_at, item.event.time_zone)
        : null;
      await downloadEntryTicketPng({
        qrSvg: cred.qr_svg,
        credentialId: cred.credential_id,
        eventName: item.event.name,
        eventTime,
        location: item.event.public_location,
        expiresAt: cred.expires_at,
      });
      setNotice({
        id: item.registration_id,
        message: "Entry ticket downloaded.",
        tone: "success",
      });
    } catch {
      setNotice({
        id: item.registration_id,
        message:
          "Could not prepare ticket PNG right now. Open your pass to try again.",
        tone: "warning",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDownloadCertificate(item: MyRegistrationItem) {
    if (!item.certificate) return;
    const key = `cert:${item.registration_id}`;
    setBusyId(key);
    setNotice(null);
    const abort = new AbortController();
    try {
      const blob = await certificateRequest<Blob>(
        ownerCertificatePath(item.registration_id) + "/artifact",
        abort.signal,
      );
      triggerBlobDownload(
        blob,
        `certificate-${item.certificate.certificate_number}.pdf`,
      );
      setNotice({
        id: item.registration_id,
        message: "Certificate PDF downloaded.",
        tone: "success",
      });
    } catch {
      setNotice({
        id: item.registration_id,
        message: "Could not download certificate PDF right now.",
        tone: "warning",
      });
    } finally {
      setBusyId(null);
    }
  }

  if (items.length === 0) {
    return (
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
              Open your event page and choose View my registration to display
              your signed QR pass, or open a saved registration link.
            </p>
          </div>
          <a className="secondary-button-link" href="/events">
            Find event<span aria-hidden="true"> →</span>
          </a>
        </div>
      </section>
    );
  }

  return (
    <section
      className="participant-help-section my-passes-section"
      aria-labelledby="saved-passes-heading"
    >
      <div className="my-passes-section-head">
        <h2 id="saved-passes-heading" className="eyebrow">
          MY PASSES &amp; CERTIFICATES
        </h2>
        <span className="my-passes-count">{items.length}</span>
      </div>
      <div className="my-passes-list">
        {items.map((item) => {
          const isTicketBusy = busyId === `ticket:${item.registration_id}`;
          const isCertBusy = busyId === `cert:${item.registration_id}`;
          const cancelled = item.event.event_state === "CANCELLED";
          return (
            <article key={item.registration_id} className="my-pass-card">
              <div className="my-pass-head">
                <div className="my-pass-title-group">
                  <strong>{item.event.name}</strong>
                  <div className="my-pass-meta">
                    {item.event.start_at && (
                      <span>
                        {publicEventTime(
                          item.event.start_at,
                          item.event.time_zone,
                        )}
                      </span>
                    )}
                    {item.event.public_location && (
                      <span> · {item.event.public_location}</span>
                    )}
                  </div>
                </div>
                <div className="my-pass-badges">
                  <span className={stateBadgeClass(item.event.event_state)}>
                    {stateBadgeLabel(item.event.event_state)}
                  </span>
                  {item.checked_in && (
                    <span className="reg-chip is-registered">
                      <Check size={12} aria-hidden="true" /> Checked in
                    </span>
                  )}
                </div>
              </div>

              <div className="my-pass-actions">
                <a
                  className="v3-btn v3-btn-sm v3-btn-primary"
                  href={`/registrations/${item.registration_id}`}
                >
                  <Ticket size={14} aria-hidden="true" />
                  <span>View pass</span>
                </a>
                <button
                  type="button"
                  className="v3-btn v3-btn-sm v3-btn-outline"
                  disabled={cancelled || isTicketBusy}
                  onClick={() => void handleDownloadTicket(item)}
                >
                  <Download size={14} aria-hidden="true" />
                  <span>{isTicketBusy ? "Preparing…" : "Ticket PNG"}</span>
                </button>
                {item.event.start_at && (
                  <button
                    type="button"
                    className="v3-btn v3-btn-sm v3-btn-outline"
                    onClick={() =>
                      downloadEventIcs({
                        eventId: item.event_id,
                        name: item.event.name,
                        startAt: item.event.start_at!,
                        endAt: item.event.end_at,
                        location: item.event.public_location,
                        url: `${window.location.origin}/events/${item.event_id}`,
                      })
                    }
                  >
                    <CalendarPlus size={14} aria-hidden="true" />
                    <span>Add to calendar</span>
                  </button>
                )}
                {item.certificate?.status === "ISSUED" && (
                  <>
                    <button
                      type="button"
                      className="v3-btn v3-btn-sm v3-btn-outline"
                      disabled={isCertBusy}
                      onClick={() => void handleDownloadCertificate(item)}
                    >
                      <Award size={14} aria-hidden="true" />
                      <span>
                        {isCertBusy ? "Downloading…" : "Certificate PDF"}
                      </span>
                    </button>
                    <a
                      className="verify-inline-link"
                      href={`/verify/${encodeURIComponent(item.certificate.certificate_number)}`}
                    >
                      <span>Verify</span>
                      <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  </>
                )}
              </div>

              {notice && notice.id === item.registration_id && (
                <AutoFadeNotice
                  message={notice.message}
                  tone={notice.tone}
                  role="status"
                  onClear={() => setNotice(null)}
                />
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
