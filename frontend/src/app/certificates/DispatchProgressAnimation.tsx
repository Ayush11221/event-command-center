import { motion } from "motion/react";
import {
  AlertTriangle,
  CheckCircle2,
  MailCheck,
  RefreshCw,
  Send,
} from "lucide-react";
import type { Batch } from "../../services/certificate-delivery";

interface Props {
  batches: Batch[];
  submitting: boolean;
  onRefresh: () => void;
}

export function DispatchProgressAnimation({
  batches,
  submitting,
  onRefresh,
}: Props) {
  if (!submitting && batches.length === 0) return null;

  const totals = batches.reduce(
    (acc, b) => {
      acc.selected += b.selected_count;
      acc.issued += b.successful_count;
      acc.issueFailed += b.failed_count;
      acc.issuePending += b.pending_count;
      acc.sent += b.delivery_counts.sent;
      acc.sending += b.delivery_counts.pending + b.delivery_counts.sending;
      acc.deliveryFailed += b.delivery_counts.failed;
      acc.deliveryUnknown += b.delivery_counts.unknown;
      acc.portalOnly += b.delivery_counts.not_required;
      return acc;
    },
    {
      selected: 0,
      issued: 0,
      issueFailed: 0,
      issuePending: 0,
      sent: 0,
      sending: 0,
      deliveryFailed: 0,
      deliveryUnknown: 0,
      portalOnly: 0,
    },
  );

  const completedUnits =
    totals.issueFailed +
    totals.sent +
    totals.deliveryFailed +
    totals.deliveryUnknown +
    totals.portalOnly;
  const pct =
    totals.selected > 0
      ? Math.min(100, Math.round((completedUnits / totals.selected) * 100))
      : submitting
        ? 8
        : 100;

  const isActive = submitting || totals.issuePending > 0 || totals.sending > 0;
  const totalFailed =
    totals.issueFailed + totals.deliveryFailed + totals.deliveryUnknown;

  const alertStatuses = batches.map((b) => b.failure_alert_status ?? null);
  const anyAlertSent = alertStatuses.includes("SENT");
  const anyAlertPending = alertStatuses.includes("PENDING");
  const anyAlertFailed = alertStatuses.includes("FAILED");

  return (
    <section
      className="certificate-panel cert-dispatch-progress"
      aria-label="Live distribution progress"
      aria-live="polite"
    >
      <div className="cert-dispatch-head">
        <div className="cert-dispatch-title-row">
          <motion.span
            className={`cert-dispatch-icon${
              isActive
                ? " is-sending"
                : totalFailed > 0
                  ? " is-warn"
                  : " is-done"
            }`}
            animate={
              isActive
                ? { scale: [1, 1.08, 1], opacity: [0.85, 1, 0.85] }
                : { scale: 1, opacity: 1 }
            }
            transition={{
              duration: 1.4,
              repeat: isActive ? Infinity : 0,
              ease: "easeInOut",
            }}
          >
            {isActive ? (
              <Send aria-hidden="true" className="size-4" />
            ) : totalFailed > 0 ? (
              <AlertTriangle aria-hidden="true" className="size-4" />
            ) : (
              <CheckCircle2 aria-hidden="true" className="size-4" />
            )}
          </motion.span>
          <div>
            <h3>
              {submitting
                ? "Queueing certificate distribution…"
                : isActive
                  ? "Sending certificates & emails in real time"
                  : totalFailed > 0
                    ? `Distribution settled with ${totalFailed} item(s) needing attention`
                    : "Distribution complete"}
            </h3>
            <p className="field-help">
              {totals.selected > 0
                ? `${completedUnits} of ${totals.selected} processed (${pct}%) across ${batches.length} batch(es).`
                : "Accepting batch jobs safely on the server."}
            </p>
          </div>
        </div>
        <button type="button" className="secondary-button" onClick={onRefresh}>
          <RefreshCw aria-hidden="true" className="size-3.5" />
          <span>Sync progress</span>
        </button>
      </div>

      <div
        className="cert-progress-track"
        role="progressbar"
        aria-label="Certificate distribution progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <motion.div
          className={`cert-progress-fill${
            totalFailed > 0 && !isActive ? " has-warning" : ""
          }`}
          initial={{ width: "0%" }}
          animate={{ width: `${Math.max(4, pct)}%` }}
          transition={{ type: "spring", stiffness: 120, damping: 20 }}
        />
      </div>

      <dl className="cert-dispatch-stats">
        <div>
          <dt>Issued PDFs</dt>
          <dd>{totals.issued}</dd>
        </div>
        <div>
          <dt>Emails delivered</dt>
          <dd className="is-good">{totals.sent}</dd>
        </div>
        <div>
          <dt>Sending / Queue</dt>
          <dd>{totals.issuePending + totals.sending}</dd>
        </div>
        <div>
          <dt>Failed / Attention</dt>
          <dd className={totalFailed > 0 ? "is-bad" : ""}>{totalFailed}</dd>
        </div>
      </dl>

      {totalFailed > 0 && (
        <div
          className={`cert-alert-banner ${
            anyAlertSent
              ? "is-sent"
              : anyAlertFailed
                ? "is-failed"
                : "is-pending"
          }`}
        >
          <MailCheck aria-hidden="true" className="size-4" />
          <div>
            {anyAlertSent
              ? "Failure alert emailed to your verified organizer account with a summary of affected items (no participant PII exposed)."
              : anyAlertFailed
                ? "Organizer failure alert could not be emailed. Check that your organizer account has a verified email and email transport is configured."
                : anyAlertPending || isActive
                  ? "Consolidated failure alert will be emailed automatically once remaining email attempts settle."
                  : "Failures recorded above. Retry failed attendee deliveries directly in the attendee roster."}
          </div>
        </div>
      )}
    </section>
  );
}
