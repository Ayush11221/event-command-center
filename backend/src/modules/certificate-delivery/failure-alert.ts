import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { AuthDependencies } from "../auth/http.js";
import { decryptContact } from "../auth/contact.js";
import { recordAudit } from "../auth/audit.js";
import { lockEventForCommand } from "../events/private-links.js";
import { latestEmail } from "./intent.js";
import { buildFailureAlertEmail } from "./email-template.js";
import {
  createAlertEmailTransport,
  type AlertEmailTransport,
  type SendOutcome,
} from "./sender.js";

const TERMINAL_BATCH_STATUSES = ["COMPLETED", "PARTIAL_FAILED", "FAILED"];

interface AlertJob {
  kind: "batch" | "standalone";
  id: string;
  eventId: string;
  recipient: string;
  recipientHash: string;
  subject: string;
  text: string;
  html: string;
  correlationId: string;
}

export class CertificateFailureAlerts {
  constructor(
    readonly deps: AuthDependencies,
    private transport: AlertEmailTransport = createAlertEmailTransport(
      deps.config,
    ),
  ) {}

  private studioUrl(eventId: string) {
    const base = this.deps.frontendOrigin.replace(/\/+$/, "");
    return `${base}/certificates/${eventId}`;
  }

  async maybeNotifyBatch(batchId: string): Promise<void> {
    const job = await this.deps.db.$transaction(
      async (tx) => {
        const batch = await tx.certificateBatch.findUnique({
          where: { id: batchId },
        });
        if (!batch) return null;
        await lockEventForCommand(tx, batch.eventId);
        const current = await tx.certificateBatch.findUniqueOrThrow({
          where: { id: batchId },
        });
        if (
          !TERMINAL_BATCH_STATUSES.includes(current.status) ||
          current.failureAlertStatus !== null
        ) {
          return null;
        }

        const items = await tx.certificateBatchItem.findMany({
          where: { batchId },
          select: { status: true, resultCode: true, certificateId: true },
        });
        const certIds = items.flatMap((i) =>
          i.certificateId ? [i.certificateId] : [],
        );
        const deliveries = certIds.length
          ? await tx.certificateDelivery.findMany({
              where: { certificateId: { in: certIds } },
              select: { status: true, reasonCode: true },
            })
          : [];

        // Wait until all email deliveries spawned by this batch finish before
        // sending one consolidated summary alert (or marking NOT_REQUIRED).
        if (
          deliveries.some(
            (d) => d.status === "PENDING" || d.status === "SENDING",
          )
        ) {
          return null;
        }

        const counts = new Map<string, number>();
        let failedCount = 0;
        for (const item of items) {
          if (item.status === "FAILED") {
            failedCount += 1;
            const code = item.resultCode ?? "GENERATION_FAILED";
            counts.set(code, (counts.get(code) ?? 0) + 1);
          }
        }
        for (const delivery of deliveries) {
          if (delivery.status === "FAILED" || delivery.status === "UNKNOWN") {
            failedCount += 1;
            const code = delivery.reasonCode ?? `DELIVERY_${delivery.status}`;
            counts.set(code, (counts.get(code) ?? 0) + 1);
          }
        }

        if (failedCount === 0) {
          await tx.certificateBatch.update({
            where: { id: batchId },
            data: { failureAlertStatus: "NOT_REQUIRED" },
          });
          return null;
        }

        const event = await tx.event.findUniqueOrThrow({
          where: { id: current.eventId },
          select: { name: true },
        });
        const contact = await latestEmail(tx, current.requestedByUserId);
        let recipient: string | null = null;
        if (contact) {
          try {
            recipient = decryptContact(
              contact.encrypted,
              this.deps.config.contactKey,
            );
          } catch {
            recipient = null;
          }
        }
        if (!recipient) {
          await tx.certificateBatch.update({
            where: { id: batchId },
            data: { failureAlertStatus: "FAILED" },
          });
          await recordAudit(tx, {
            actorKind: "SYSTEM",
            eventId: current.eventId,
            action: "CERTIFICATE_FAILURE_ALERT_FAILED",
            outcome: "FAILED",
            correlationId: current.correlationId,
            metadata: {
              batch_id: batchId,
              reason: "ORGANIZER_EMAIL_UNAVAILABLE",
              failed_count: failedCount,
            },
          });
          return null;
        }

        const recipientHash = createHash("sha256")
          .update(recipient.toLowerCase())
          .digest("hex");
        await tx.certificateBatch.update({
          where: { id: batchId },
          data: {
            failureAlertStatus: "PENDING",
            failureAlertRecipientHash: recipientHash,
          },
        });

        const failureSummary = [...counts.entries()]
          .map(([code, count]) => ({ code, count }))
          .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
        const rendered = buildFailureAlertEmail({
          eventName: event.name,
          scopeLabel: failedCount === 1 ? "certificate" : "certificates",
          failedCount,
          failureSummary,
          studioUrl: this.studioUrl(current.eventId),
        });
        return {
          kind: "batch",
          id: batchId,
          eventId: current.eventId,
          recipient,
          recipientHash,
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
          correlationId: current.correlationId,
        } satisfies AlertJob;
      },
      { maxWait: 2000, timeout: 5000 },
    );

    if (!job) return;
    await this.dispatchAndFinalize(job);
  }

  async maybeNotifyStandaloneDelivery(deliveryId: string): Promise<void> {
    const job = await this.deps.db.$transaction(
      async (tx) => {
        const delivery = await tx.certificateDelivery.findUnique({
          where: { id: deliveryId },
        });
        if (
          !delivery ||
          (delivery.status !== "FAILED" && delivery.status !== "UNKNOWN")
        ) {
          return null;
        }
        await lockEventForCommand(tx, delivery.eventId);
        const current = await tx.certificateDelivery.findUniqueOrThrow({
          where: { id: deliveryId },
        });
        if (current.status !== "FAILED" && current.status !== "UNKNOWN") {
          return null;
        }

        // Consolidated batch alerts cover initial delivery (attemptCount <= 1) for every
        // certificate belonging to a batch. Standalone alerts only fire for non-batch
        // certificates or subsequent manual retries (attemptCount > 1).
        if (current.attemptCount <= 1) {
          const batchCount = await tx.certificateBatchItem.count({
            where: { certificateId: current.certificateId },
          });
          if (batchCount > 0) return null;
        } else {
          const batchLinks = await tx.certificateBatchItem.findMany({
            where: { certificateId: current.certificateId },
            select: { batchId: true },
          });
          if (batchLinks.length) {
            const pendingBatches = await tx.certificateBatch.count({
              where: {
                id: { in: batchLinks.map((b) => b.batchId) },
                OR: [
                  { failureAlertStatus: null },
                  { failureAlertStatus: "PENDING" },
                ],
              },
            });
            if (pendingBatches > 0) return null;
          }
        }

        const control = await tx.certificateDeliveryControl.findUnique({
          where: { deliveryId },
        });
        if (control?.failureAlertNotifiedAt) return null;

        const cert = await tx.certificate.findUniqueOrThrow({
          where: { id: current.certificateId },
          select: { issuedByUserId: true },
        });
        const event = await tx.event.findUniqueOrThrow({
          where: { id: current.eventId },
          select: { name: true },
        });
        const now = new Date();
        const contact = await latestEmail(tx, cert.issuedByUserId);
        let recipient: string | null = null;
        if (contact) {
          try {
            recipient = decryptContact(
              contact.encrypted,
              this.deps.config.contactKey,
            );
          } catch {
            recipient = null;
          }
        }
        await tx.certificateDeliveryControl.upsert({
          where: { deliveryId },
          create: {
            deliveryId,
            failureAlertNotifiedAt: now,
            updatedAt: now,
          },
          update: {
            failureAlertNotifiedAt: now,
            updatedAt: now,
          },
        });
        if (!recipient) {
          await recordAudit(tx, {
            actorKind: "SYSTEM",
            eventId: current.eventId,
            action: "CERTIFICATE_FAILURE_ALERT_FAILED",
            outcome: "FAILED",
            correlationId: randomUUID(),
            metadata: {
              delivery_id: deliveryId,
              reason: "ORGANIZER_EMAIL_UNAVAILABLE",
            },
          });
          return null;
        }

        const recipientHash = createHash("sha256")
          .update(recipient.toLowerCase())
          .digest("hex");
        const rendered = buildFailureAlertEmail({
          eventName: event.name,
          scopeLabel: "certificate delivery",
          failedCount: 1,
          failureSummary: [
            {
              code: current.reasonCode ?? `DELIVERY_${current.status}`,
              count: 1,
            },
          ],
          studioUrl: this.studioUrl(current.eventId),
        });
        return {
          kind: "standalone",
          id: deliveryId,
          eventId: current.eventId,
          recipient,
          recipientHash,
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
          correlationId: deliveryId,
        } satisfies AlertJob;
      },
      { maxWait: 2000, timeout: 5000 },
    );

    if (!job) return;
    await this.dispatchAndFinalize(job);
  }

  private async dispatchAndFinalize(job: AlertJob) {
    let outcome: SendOutcome = "FAILED";
    try {
      outcome = await this.transport.send({
        recipient: job.recipient,
        subject: job.subject,
        text: job.text,
        html: job.html,
      });
    } catch {
      outcome = "UNKNOWN";
    }

    const now = new Date();
    await this.deps.db.$transaction(
      async (tx) => {
        await lockEventForCommand(tx, job.eventId);
        if (job.kind === "batch") {
          const current = await tx.certificateBatch.findUnique({
            where: { id: job.id },
          });
          if (!current || current.failureAlertStatus !== "PENDING") return;
          const sent = outcome === "SENT";
          await tx.certificateBatch.update({
            where: { id: job.id },
            data: {
              failureAlertStatus: sent ? "SENT" : "FAILED",
              failureAlertSentAt: sent ? now : null,
            },
          });
        }
        await recordAudit(tx, {
          actorKind: "SYSTEM",
          eventId: job.eventId,
          action:
            outcome === "SENT"
              ? "CERTIFICATE_FAILURE_ALERT_SENT"
              : "CERTIFICATE_FAILURE_ALERT_FAILED",
          outcome: outcome === "SENT" ? "SUCCESS" : "FAILED",
          correlationId: job.correlationId,
          metadata: {
            ...(job.kind === "batch"
              ? { batch_id: job.id }
              : { delivery_id: job.id }),
            recipient_hash: job.recipientHash,
            transport_outcome: outcome,
          },
        });
      },
      { maxWait: 2000, timeout: 5000 },
    );
  }

  async recover() {
    const pendingBatches = await this.deps.db.certificateBatch.findMany({
      where: {
        status: { in: TERMINAL_BATCH_STATUSES },
        failureAlertStatus: null,
      },
      orderBy: [{ completedAt: "asc" }, { id: "asc" }],
      take: 10,
      select: { id: true },
    });
    for (const batch of pendingBatches) {
      await this.maybeNotifyBatch(batch.id);
    }

    const standalone = await this.deps.db.$queryRaw<{ id: string }[]>(
      Prisma.sql`
        SELECT d.id
        FROM "CertificateDelivery" d
        LEFT JOIN "CertificateDeliveryControl" ctrl ON ctrl."deliveryId" = d.id
        WHERE d.status IN ('FAILED', 'UNKNOWN')
          AND ctrl."failureAlertNotifiedAt" IS NULL
          AND (
            NOT EXISTS (
              SELECT 1
              FROM "CertificateBatchItem" i
              WHERE i."certificateId" = d."certificateId"
            )
            OR (
              d."attemptCount" > 1
              AND NOT EXISTS (
                SELECT 1
                FROM "CertificateBatchItem" i
                JOIN "CertificateBatch" b ON b.id = i."batchId"
                WHERE i."certificateId" = d."certificateId"
                  AND (b."failureAlertStatus" IS NULL OR b."failureAlertStatus" = 'PENDING')
              )
            )
          )
        ORDER BY d."updatedAt" ASC, d.id ASC
        LIMIT 10
      `,
    );
    for (const row of standalone) {
      await this.maybeNotifyStandaloneDelivery(row.id);
    }
  }
}
