import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { AuthContext, AuthDependencies } from "../auth/http.js";
import { ApiError } from "../auth/errors.js";
import { decryptContact, normalizeContact } from "../auth/contact.js";
import { recordAudit } from "../auth/audit.js";
import { staffScope, ownerScope } from "../certificates/access.js";
import type { Identity } from "../registrations/identity.js";
import { lockEventForCommand } from "../events/private-links.js";
import { durableCommand } from "./command.js";
import { ensureDelivery, deliveryView, latestEmail } from "./intent.js";
import {
  createCertificateSender,
  type CertificateSender,
  type DetailedSendResult,
  type SendOutcome,
} from "./sender.js";
import { renderCertificateEmail } from "./email-template.js";
import type { CertificateFailureAlerts } from "./failure-alert.js";

export class CertificateDeliveries {
  private processing = false;
  private sender: CertificateSender;
  constructor(
    readonly deps: AuthDependencies,
    sender?: CertificateSender,
    private failureAlerts?: CertificateFailureAlerts,
  ) {
    this.sender = sender ?? createCertificateSender(deps.config);
  }
  private tx<T>(action: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.deps.db.$transaction(action, { maxWait: 2000, timeout: 5000 });
  }
  async read(
    actor: AuthContext | Identity,
    eventId: string | null,
    id: string,
  ) {
    return this.tx(async (tx) => {
      if (eventId) await staffScope(tx, actor as AuthContext, eventId, id);
      else await ownerScope(tx, this.deps, actor as Identity, id);
      const cert = await tx.certificate.findUnique({
        where: { registrationId: id },
        select: { id: true },
      });
      const delivery = cert
        ? await tx.certificateDelivery.findUnique({
            where: { certificateId: cert.id },
          })
        : null;
      return delivery ? deliveryView(delivery) : null;
    });
  }
  enroll(
    actor: AuthContext,
    eventId: string,
    id: string,
    key: string,
    correlationId: string,
  ) {
    return durableCommand(
      this.deps,
      actor,
      eventId,
      "CERTIFICATE_DELIVERY",
      key,
      { registration_id: id },
      async (tx) => {
        await staffScope(tx, actor, eventId, id);
        const cert = await tx.certificate.findUnique({
          where: { registrationId: id },
          select: { id: true, status: true },
        });
        if (!cert || cert.status !== "ISSUED")
          throw new ApiError(
            409,
            "NOT_ISSUED",
            "An issued certificate is required",
          );
        const result = await ensureDelivery(tx, cert.id, correlationId);
        return {
          status: result.created ? 201 : 200,
          body: { delivery: deliveryView(result.delivery) },
        };
      },
    );
  }
  retry(
    actor: AuthContext,
    eventId: string,
    id: string,
    key: string,
    correlationId: string,
  ) {
    return durableCommand(
      this.deps,
      actor,
      eventId,
      "CERTIFICATE_DELIVERY_RETRY",
      key,
      { registration_id: id },
      async (tx) => {
        await staffScope(tx, actor, eventId, id);
        const cert = await tx.certificate.findUnique({
          where: { registrationId: id },
          select: { id: true, status: true },
        });
        const delivery = cert
          ? await tx.certificateDelivery.findUnique({
              where: { certificateId: cert.id },
            })
          : null;
        if (
          !delivery ||
          cert?.status !== "ISSUED" ||
          delivery.status !== "FAILED"
        )
          throw new ApiError(
            409,
            "DELIVERY_NOT_RETRYABLE",
            "Only a failed delivery for an issued certificate can be retried",
          );
        if (delivery.attemptCount >= 3)
          throw new ApiError(
            409,
            "ATTEMPT_LIMIT_REACHED",
            "Delivery attempt limit reached",
          );
        const updated = await tx.certificateDelivery.update({
          where: { id: delivery.id },
          data: {
            status: "PENDING",
            reasonCode: null,
            attemptCount: { increment: 1 },
            updatedAt: new Date(),
          },
        });
        await tx.certificateDeliveryAttempt.create({
          data: {
            deliveryId: delivery.id,
            attemptNumber: updated.attemptCount,
          },
        });
        await tx.certificateDeliveryControl.updateMany({
          where: { deliveryId: delivery.id },
          data: {
            nextRetryAt: null,
            failureAlertNotifiedAt: null,
            updatedAt: new Date(),
          },
        });
        await recordAudit(tx, {
          actorKind: "ACCOUNT",
          actorUserId: actor.userId,
          eventId,
          action: "CERTIFICATE_DELIVERY_RETRY_REQUESTED",
          outcome: "SUCCESS",
          correlationId,
          metadata: {
            delivery_id: delivery.id,
            attempt_number: updated.attemptCount,
          },
        });
        return { status: 202, body: { delivery: deliveryView(updated) } };
      },
    );
  }
  async process(id: string) {
    if (this.processing) return;
    this.processing = true;
    try {
      const initial = await this.deps.db.certificateDelivery.findUnique({
        where: { id },
      });
      if (!initial || !["PENDING", "SENDING"].includes(initial.status)) return;
      const claimed = await this.tx(async (tx) => {
        await lockEventForCommand(tx, initial.eventId);
        const delivery = await tx.certificateDelivery.findUniqueOrThrow({
          where: { id },
        });
        const attempt = await tx.certificateDeliveryAttempt.findUniqueOrThrow({
          where: {
            deliveryId_attemptNumber: {
              deliveryId: id,
              attemptNumber: delivery.attemptCount,
            },
          },
        });
        const [clock] = await tx.$queryRaw<
          { now: Date }[]
        >`SELECT clock_timestamp() AS now`;
        const now = clock.now;
        if (delivery.status === "SENDING") {
          if (attempt.leaseExpiresAt && attempt.leaseExpiresAt <= now)
            await this.finish(
              tx,
              initial.eventId,
              attempt.id,
              id,
              "UNKNOWN",
              "SUBMISSION_OUTCOME_UNKNOWN",
              now,
            );
          return null;
        }
        if (delivery.status !== "PENDING") return null;
        const control = await tx.certificateDeliveryControl.findUnique({
          where: { deliveryId: id },
        });
        if (control?.nextRetryAt && control.nextRetryAt > now) {
          return null;
        }
        const cert = await tx.certificate.findUniqueOrThrow({
          where: { id: delivery.certificateId },
        });
        const row = await tx.registration.findUniqueOrThrow({
          where: { id: cert.registrationId },
        });
        const email = await latestEmail(tx, row.userId);
        let recipient: string | undefined;
        let reason =
          cert.status === "REVOKED"
            ? "CERTIFICATE_REVOKED"
            : !email
              ? "NOT_DELIVERABLE"
              : null;
        if (!reason && email) {
          await tx.$queryRaw`SELECT id FROM "VerifiedContact" WHERE id=${email.id}::uuid AND "userId"=${row.userId}::uuid FOR SHARE`;
          try {
            recipient = normalizeContact(
              "EMAIL",
              decryptContact(email.encrypted, this.deps.config.contactKey),
              this.deps.config.contactKey,
            ).value;
          } catch {
            reason = "RECIPIENT_UNAVAILABLE";
          }
        }
        if (reason) {
          await this.finish(
            tx,
            initial.eventId,
            attempt.id,
            id,
            reason === "RECIPIENT_UNAVAILABLE" ? "FAILED" : "NOT_REQUIRED",
            reason,
            now,
          );
          return {
            shortCircuited: true as const,
            certificateId: cert.id,
            terminalStatus:
              reason === "RECIPIENT_UNAVAILABLE"
                ? ("FAILED" as const)
                : ("NOT_REQUIRED" as const),
          };
        }
        const work = await tx.certificateIssueWork.findFirst({
          where: { registrationId: cert.registrationId },
          select: {
            emailSubject: true,
            emailBody: true,
            replyToOrganizer: true,
          },
        });
        const event = await tx.event.findUniqueOrThrow({
          where: { id: cert.eventId },
          select: { name: true },
        });
        const organizer = await tx.user.findUnique({
          where: { id: cert.issuedByUserId },
          select: { displayName: true },
        });
        const organizerName =
          organizer?.displayName?.trim() || "Event Organizer";
        let replyTo: { email: string; name?: string } | undefined;
        if (work?.replyToOrganizer) {
          const orgContact = await latestEmail(tx, cert.issuedByUserId);
          if (orgContact) {
            try {
              const orgEmail = normalizeContact(
                "EMAIL",
                decryptContact(
                  orgContact.encrypted,
                  this.deps.config.contactKey,
                ),
                this.deps.config.contactKey,
              ).value;
              replyTo = {
                email: orgEmail,
                ...(organizer?.displayName?.trim()
                  ? { name: organizer.displayName.trim() }
                  : {}),
              };
            } catch {
              replyTo = undefined;
            }
          }
        }
        const composed = renderCertificateEmail({
          subject: work?.emailSubject,
          body: work?.emailBody,
          recipientName: cert.recipientName,
          eventName: event.name,
          certificateNumber: cert.certificateNumber,
          organizerName,
        });
        const token = randomUUID();
        await tx.certificateDeliveryAttempt.update({
          where: { id: attempt.id },
          data: {
            status: "SENDING",
            recipientUserId: row.userId,
            recipientContactId: email!.id,
            encryptedRecipient: email!.encrypted,
            claimToken: token,
            fencingToken: { increment: 1 },
            leaseExpiresAt: new Date(now.getTime() + 30000),
            startedAt: now,
          },
        });
        await tx.certificateDelivery.update({
          where: { id },
          data: {
            status: "SENDING",
            reasonCode: null,
            lastAttemptAt: now,
            updatedAt: now,
          },
        });
        await recordAudit(tx, {
          actorKind: "SYSTEM",
          eventId: initial.eventId,
          action: "CERTIFICATE_DELIVERY_SUBMISSION_AUTHORIZED",
          outcome: "SUCCESS",
          correlationId: attempt.id,
          metadata: {
            delivery_id: id,
            attempt_id: attempt.id,
            attempt_number: attempt.attemptNumber,
          },
        });
        return {
          shortCircuited: false as const,
          certificateId: cert.id,
          attemptId: attempt.id,
          token,
          fence: attempt.fencingToken + 1n,
          recipient: recipient!,
          certificateNumber: cert.certificateNumber,
          pdf: cert.pdfBytes,
          subject: composed.subject,
          text: composed.text,
          html: composed.html,
          replyTo,
        };
      });
      if (!claimed) return;
      if (claimed.shortCircuited) {
        await this.notifyAfterDelivery(
          id,
          claimed.certificateId,
          claimed.terminalStatus,
        );
        return;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      let result: DetailedSendResult;
      const sendPayload = {
        attemptId: claimed.attemptId,
        recipient: claimed.recipient,
        certificateNumber: claimed.certificateNumber,
        pdf: claimed.pdf,
        subject: claimed.subject,
        text: claimed.text,
        html: claimed.html,
        ...(claimed.replyTo ? { replyTo: claimed.replyTo } : {}),
      };
      try {
        const call = this.sender.sendDetailed
          ? this.sender.sendDetailed(sendPayload)
          : this.sender
              .send(sendPayload)
              .then((outcome): DetailedSendResult => ({ outcome }));
        result = await Promise.race([
          call.catch((): DetailedSendResult => ({ outcome: "UNKNOWN" })),
          new Promise<DetailedSendResult>((resolve) => {
            timer = setTimeout(() => resolve({ outcome: "UNKNOWN" }), 15000);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      // SENDING is the durable authorization boundary. Revocation after that
      // commit must not suppress the actual outcome or authorize another send.
      let finishedStatus: SendOutcome | null = null;
      await this.tx(async (tx) => {
        await lockEventForCommand(tx, initial.eventId);
        const current = await tx.certificateDeliveryAttempt.findUniqueOrThrow({
          where: { id: claimed.attemptId },
        });
        if (
          current.status !== "SENDING" ||
          current.claimToken !== claimed.token ||
          current.fencingToken !== claimed.fence
        )
          return;
        const [clockRow] = await tx.$queryRaw<
          { now: Date }[]
        >`SELECT clock_timestamp() AS now`;
        const now = clockRow.now;

        if (result.statusCode === 429) {
          const control = await tx.certificateDeliveryControl.findUnique({
            where: { deliveryId: id },
          });
          const limitedCount = control?.rateLimitedCount ?? 0;
          if (limitedCount < 5) {
            const backoffMs =
              result.retryAfterMs ??
              Math.min(120_000, 15_000 * 2 ** limitedCount);
            const nextRetryAt = new Date(now.getTime() + backoffMs);
            await tx.certificateDeliveryControl.upsert({
              where: { deliveryId: id },
              create: {
                deliveryId: id,
                nextRetryAt,
                rateLimitedCount: 1,
                updatedAt: now,
              },
              update: {
                nextRetryAt,
                rateLimitedCount: { increment: 1 },
                updatedAt: now,
              },
            });
            await tx.certificateDeliveryAttempt.update({
              where: { id: claimed.attemptId },
              data: {
                status: "PENDING",
                reasonCode: "RATE_LIMITED",
                claimToken: null,
                leaseExpiresAt: null,
              },
            });
            await tx.certificateDelivery.update({
              where: { id },
              data: {
                status: "PENDING",
                reasonCode: "RATE_LIMITED",
                updatedAt: now,
              },
            });
            await recordAudit(tx, {
              actorKind: "SYSTEM",
              eventId: initial.eventId,
              action: "CERTIFICATE_DELIVERY_RATE_LIMITED",
              outcome: "FAILED",
              correlationId: claimed.attemptId,
              metadata: {
                delivery_id: id,
                attempt_id: claimed.attemptId,
                retry_after_ms: backoffMs,
              },
            });
            return;
          }
          await this.finish(
            tx,
            initial.eventId,
            claimed.attemptId,
            id,
            "FAILED",
            "PROVIDER_RATE_LIMITED",
            now,
          );
          finishedStatus = "FAILED";
          return;
        }

        await this.finish(
          tx,
          initial.eventId,
          claimed.attemptId,
          id,
          result.outcome,
          result.outcome === "SENT"
            ? null
            : result.outcome === "FAILED"
              ? "SUBMISSION_REJECTED"
              : "SUBMISSION_OUTCOME_UNKNOWN",
          now,
        );
        finishedStatus = result.outcome;
      });
      if (finishedStatus) {
        await this.notifyAfterDelivery(
          id,
          claimed.certificateId,
          finishedStatus,
        );
      }
    } finally {
      this.processing = false;
    }
  }
  private async notifyAfterDelivery(
    deliveryId: string,
    certificateId: string,
    status: string,
  ) {
    if (!this.failureAlerts) return;
    const links = await this.deps.db.certificateBatchItem.findMany({
      where: { certificateId },
      select: { batchId: true },
    });
    for (const link of links) {
      await this.failureAlerts.maybeNotifyBatch(link.batchId).catch(() => {});
    }
    if (status === "FAILED" || status === "UNKNOWN") {
      await this.failureAlerts
        .maybeNotifyStandaloneDelivery(deliveryId)
        .catch(() => {});
    }
  }
  private async finish(
    tx: Prisma.TransactionClient,
    eventId: string,
    attemptId: string,
    id: string,
    status: string,
    reasonCode: string | null,
    now: Date,
  ) {
    await tx.certificateDeliveryAttempt.update({
      where: { id: attemptId },
      data: {
        status,
        reasonCode,
        claimToken: null,
        leaseExpiresAt: null,
        completedAt: now,
      },
    });
    await tx.certificateDelivery.update({
      where: { id },
      data: {
        status,
        reasonCode,
        updatedAt: now,
        sentAt: status === "SENT" ? now : null,
      },
    });
    await tx.certificateDeliveryControl.updateMany({
      where: { deliveryId: id },
      data: { nextRetryAt: null, updatedAt: now },
    });
    await recordAudit(tx, {
      actorKind: "SYSTEM",
      eventId,
      action: "CERTIFICATE_DELIVERY_OUTCOME",
      outcome: status,
      correlationId: attemptId,
      metadata: {
        delivery_id: id,
        attempt_id: attemptId,
        reason_code: reasonCode,
      },
    });
  }
  async recover() {
    const expired = await this.deps.db.certificateDeliveryAttempt.findFirst({
      where: { status: "SENDING", leaseExpiresAt: { lte: new Date() } },
      orderBy: { leaseExpiresAt: "asc" },
    });
    const pending = await this.deps.db.$queryRaw<{ id: string }[]>(
      Prisma.sql`
        SELECT d.id
        FROM "CertificateDelivery" d
        LEFT JOIN "CertificateDeliveryControl" ctrl ON ctrl."deliveryId" = d.id
        WHERE d.status = 'PENDING'
          AND (ctrl."nextRetryAt" IS NULL OR ctrl."nextRetryAt" <= clock_timestamp())
        ORDER BY d."createdAt" ASC, d.id ASC
        LIMIT 1
      `,
    );
    if (expired) await this.process(expired.deliveryId);
    if (pending[0]) await this.process(pending[0].id);
  }
}
