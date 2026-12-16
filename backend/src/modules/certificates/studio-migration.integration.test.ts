import { randomUUID, createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "pg";
import { describe, expect, it } from "vitest";
import { createDatabase } from "../../config/database.js";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Slice 13 certificate studio migration and triggers",
  () => {
    it("preserves prior data while enabling studio templates/fonts, fallback names, alert stamps, and rate-limit resets", async () => {
      const target = new URL(process.env.TEST_DATABASE_URL!),
        adminUrl = new URL(target);
      adminUrl.pathname = "/postgres";
      adminUrl.searchParams.delete("schema");
      const name = `slice13_upgrade_${randomUUID().replaceAll("-", "")}`,
        admin = new Client({ connectionString: adminUrl.href });
      await admin.connect();
      await admin.query(`CREATE DATABASE "${name}"`);
      target.pathname = `/${name}`;
      target.searchParams.delete("schema");
      const sql = new Client({ connectionString: target.href });
      let db: ReturnType<typeof createDatabase> | undefined;
      try {
        await sql.connect();
        const root = resolve(
            import.meta.dirname,
            "../../../../database/prisma/migrations",
          ),
          current = "20261213000000_certificate_studio";
        for (const migration of readdirSync(root)
          .filter((item) => item < current)
          .sort())
          await sql.query(
            readFileSync(resolve(root, migration, "migration.sql"), "utf8"),
          );

        const organizer = randomUUID(),
          attendee = randomUUID(),
          event = randomUUID(),
          reg1 = randomUUID(),
          reg2 = randomUUID(),
          gate = randomUUID(),
          cred1 = randomUUID(),
          cred2 = randomUUID(),
          scan1 = randomUUID(),
          scan2 = randomUUID(),
          att1 = randomUUID(),
          att2 = randomUUID(),
          replay1 = randomUUID(),
          work1 = randomUUID(),
          contactId = randomUUID(),
          at = new Date(),
          pdf = Buffer.from("%PDF-1.4 legacy fixture");

        await sql.query(
          'INSERT INTO "User" (id, "organizerCapable", "displayName") VALUES ($1, true, $2), ($3, false, $4)',
          [organizer, "Organizer One", attendee, "Attendee Profile Name"],
        );
        const contactOrgId = randomUUID();
        await sql.query(
          'INSERT INTO "VerifiedContact" (id, "userId", type, "lookupHash", encrypted, "verifiedAt") VALUES ($1, $2, $3, $4, $5, $6), ($7, $8, $3, $9, $10, $6)',
          [
            contactId,
            attendee,
            "EMAIL",
            "a".repeat(64),
            "enc-email",
            at,
            contactOrgId,
            organizer,
            "1".repeat(64),
            "enc-org-email",
          ],
        );
        await sql.query(
          'INSERT INTO "Event" (id, "ownerUserId", name, state, "startAt", "endAt", "timeZone") VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [
            event,
            organizer,
            "Annual Tech",
            "COMPLETED",
            at,
            new Date(at.getTime() + 3600000),
            "UTC",
          ],
        );
        await sql.query('INSERT INTO "Gate" (id, "eventId") VALUES ($1, $2)', [
          gate,
          event,
        ]);
        await sql.query(
          'INSERT INTO "Registration" (id, "eventId", "userId", state) VALUES ($1, $2, $3, $4), ($5, $2, $6, $4)',
          [reg1, event, attendee, "REGISTERED", reg2, organizer],
        );
        await sql.query(
          'INSERT INTO "QRCredential" (id, "registrationId", "verifierHash", "protectedRepresentation") VALUES ($1, $2, $3, $4), ($5, $6, $7, $4)',
          [
            cred1,
            reg1,
            "b".repeat(64),
            Buffer.from("qr-rep"),
            cred2,
            reg2,
            "c".repeat(64),
          ],
        );
        await sql.query("BEGIN");
        await sql.query(
          'INSERT INTO "ScanDecision" (id, "scanId", "eventId", "gateId", "operatorUserId", "registrationId", "credentialId", decision, reason, "decidedAt", "correlationId") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11), ($12, $13, $3, $4, $5, $14, $15, $8, $9, $10, $11)',
          [
            scan1,
            randomUUID(),
            event,
            gate,
            organizer,
            reg1,
            cred1,
            "ACCEPTED",
            "ACCEPTED",
            at,
            "c1",
            scan2,
            randomUUID(),
            reg2,
            cred2,
          ],
        );
        await sql.query(
          'INSERT INTO "AttendanceTransition" (id, "eventId", "gateId", "operatorUserId", "registrationId", "scanDecisionId", "acceptedAt") VALUES ($1, $2, $3, $4, $5, $6, $7), ($8, $2, $3, $4, $9, $10, $7)',
          [att1, event, gate, organizer, reg1, scan1, at, att2, reg2, scan2],
        );
        await sql.query("COMMIT");
        await sql.query(
          'INSERT INTO "CertificateRecipientName" ("registrationId", "eventId", name) VALUES ($1, $2, $3)',
          [reg1, event, "Legacy Named"],
        );
        await sql.query("BEGIN");
        await sql.query(
          'INSERT INTO "CommandReplay" (id, "actorUserId", action, "resourceKey", "idempotencyKeyHash", "requestFingerprint", status, "createdAt", "expiresAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
          [
            replay1,
            organizer,
            "CERTIFICATE_ISSUE",
            event,
            "d".repeat(64),
            "e".repeat(64),
            "PENDING",
            at,
            new Date(at.getTime() + 60000),
          ],
        );
        await sql.query(
          'INSERT INTO "CertificateIssueWork" (id, "registrationId", "eventId", status, "commandReplayId", "requestedByUserId", "executionByUserId", "executionSessionId", "correlationId", "templateId", "templateVersion", "fontId", "eligibilityRuleVersion", "attendanceTransitionId", "firstAcceptedCheckInAt", "recipientName", "recipientNameRevision", "eventName", "eventStartAt", "eventTimeZone", "retryAt", "generationStartedAt") VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, 1, $10, $11, $12, $13, $14, 1, $15, $13, $16, $13, $13)',
          [
            work1,
            reg1,
            event,
            "PENDING",
            replay1,
            organizer,
            randomUUID(),
            "c1",
            "classic",
            "sans",
            "CERT_ELIGIBILITY_V1",
            att1,
            at,
            "Legacy Named",
            "Annual Tech",
            "UTC",
          ],
        );
        await sql.query(
          'INSERT INTO "Certificate" (id, "registrationId", "eventId", "certificateNumber", "recipientName", "templateId", "templateVersion", "fontId", "eligibilityRuleVersion", "attendanceTransitionId", "firstAcceptedCheckInAt", "pdfBytes", "pdfSha256", "issuedByUserId", "issuedAt") VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $8, $9, $10, $11, $12, $13, $10)',
          [
            work1,
            reg1,
            event,
            work1,
            "Legacy Named",
            "classic",
            "sans",
            "CERT_ELIGIBILITY_V1",
            att1,
            at,
            pdf,
            createHash("sha256").update(pdf).digest("hex"),
            organizer,
          ],
        );
        await sql.query(
          'UPDATE "CertificateIssueWork" SET status=$2, "completedCertificateId"=$1, "completedAt"=$3, "retryAt"=NULL WHERE id=$1',
          [work1, "COMPLETED", at],
        );
        await sql.query(
          'UPDATE "CommandReplay" SET status=$2, "responseStatus"=201, "responseBody"=$3, "completedAt"=$4 WHERE id=$1',
          [
            replay1,
            "COMPLETED",
            JSON.stringify({ certificate: { certificate_id: work1 } }),
            at,
          ],
        );
        await sql.query("COMMIT");

        // Apply Slice 13 migration cleanly
        await sql.query(
          readFileSync(resolve(root, current, "migration.sql"), "utf8"),
        );

        db = createDatabase(target.href);

        // 1. Legacy Certificate preserved & readable
        const legacyCert = await db.certificate.findUniqueOrThrow({
          where: { id: work1 },
        });
        expect(legacyCert.templateId).toBe("classic");
        expect(Buffer.from(legacyCert.pdfBytes)).toEqual(pdf);

        // 2. Fallback name / profile issuance (reg2 has NO CertificateRecipientName) with extended template/font & customization
        const replay2 = randomUUID(),
          work2 = randomUUID(),
          batchReplay = randomUUID(),
          batchId = randomUUID(),
          pdf2 = Buffer.from("%PDF-1.4 studio pdf");
        await db.$transaction(async (tx) => {
          await tx.commandReplay.create({
            data: {
              id: replay2,
              actorUserId: organizer,
              action: "CERTIFICATE_ISSUE",
              resourceKey: event,
              idempotencyKeyHash: "f".repeat(64),
              requestFingerprint: "0".repeat(64),
              status: "PENDING",
              createdAt: at,
              expiresAt: new Date(at.getTime() + 60000),
            },
          });
          await tx.certificateIssueWork.create({
            data: {
              id: work2,
              registrationId: reg2,
              eventId: event,
              status: "PENDING",
              commandReplayId: replay2,
              requestedByUserId: organizer,
              executionByUserId: organizer,
              executionSessionId: randomUUID(),
              correlationId: "c2",
              templateId: "editorial-serif",
              templateVersion: 1,
              fontId: "playfair-display",
              customization: { title: "Honors Citation" },
              recipientNameSource: "ACCOUNT_PROFILE",
              emailSubject: "Your event certificate",
              emailBody: "Congrats!",
              replyToOrganizer: true,
              eligibilityRuleVersion: "CERT_ELIGIBILITY_V1",
              attendanceTransitionId: att2,
              firstAcceptedCheckInAt: at,
              recipientName: "Organizer One",
              recipientNameRevision: 0,
              eventName: "Annual Tech",
              eventStartAt: at,
              eventTimeZone: "UTC",
              retryAt: at,
              generationStartedAt: at,
            },
          });
          await tx.certificate.create({
            data: {
              id: work2,
              registrationId: reg2,
              eventId: event,
              certificateNumber: work2,
              recipientName: "Organizer One",
              templateId: "editorial-serif",
              templateVersion: 1,
              fontId: "playfair-display",
              customization: { title: "Honors Citation" },
              eligibilityRuleVersion: "CERT_ELIGIBILITY_V1",
              attendanceTransitionId: att2,
              firstAcceptedCheckInAt: at,
              pdfBytes: Uint8Array.from(pdf2),
              pdfSha256: createHash("sha256").update(pdf2).digest("hex"),
              issuedByUserId: organizer,
              issuedAt: at,
            },
          });
          await tx.certificateIssueWork.update({
            where: { id: work2 },
            data: {
              status: "COMPLETED",
              completedCertificateId: work2,
              completedAt: at,
              retryAt: null,
            },
          });
          await tx.commandReplay.update({
            where: { id: replay2 },
            data: {
              status: "COMPLETED",
              responseStatus: 201,
              responseBody: { certificate: { certificate_id: work2 } },
              completedAt: at,
            },
          });

          // 3. Batch creation + failure alert lifecycle transitions
          await tx.commandReplay.create({
            data: {
              id: batchReplay,
              actorUserId: organizer,
              action: "CERTIFICATE_BATCH",
              resourceKey: event,
              idempotencyKeyHash: "1".repeat(64),
              requestFingerprint: "2".repeat(64),
              status: "PENDING",
              expiresAt: new Date(at.getTime() + 60000),
            },
          });
          await tx.certificateBatch.create({
            data: {
              id: batchId,
              eventId: event,
              requestedByUserId: organizer,
              acceptanceSessionId: randomUUID(),
              commandReplayId: batchReplay,
              correlationId: "b1",
              templateId: "executive-navy",
              templateVersion: 1,
              fontId: "cormorant-garamond",
              emailSubject: "Custom subject",
              emailBody: "Dear {{recipient_name}}",
              replyToOrganizer: true,
            },
          });
          await tx.certificateBatchItem.create({
            data: {
              batchId,
              eventId: event,
              registrationId: reg2,
              eligibleAtCreation: true,
            },
          });
        });

        await db.certificateBatch.update({
          where: { id: batchId },
          data: {
            failureAlertStatus: "PENDING",
            failureAlertRecipientHash: "3".repeat(64),
          },
        });
        await db.certificateBatch.update({
          where: { id: batchId },
          data: {
            failureAlertStatus: "SENT",
            failureAlertSentAt: new Date(),
          },
        });

        // Verify CertificateDelivery + CertificateDeliveryControl + RATE_LIMITED reset
        const deliv = await db.$transaction(async (tx) => {
          const d = await tx.certificateDelivery.create({
            data: {
              certificateId: work2,
              eventId: event,
              status: "PENDING",
              attemptCount: 1,
            },
          });
          await tx.certificateDeliveryAttempt.create({
            data: { deliveryId: d.id, attemptNumber: 1 },
          });
          await tx.certificateDeliveryControl.create({
            data: {
              deliveryId: d.id,
              nextRetryAt: new Date(Date.now() + 5000),
              rateLimitedCount: 1,
            },
          });
          return d;
        });
        await db.$transaction(async (tx) => {
          await tx.certificateDelivery.update({
            where: { id: deliv.id },
            data: { status: "SENDING" },
          });
          await tx.certificateDeliveryAttempt.updateMany({
            where: { deliveryId: deliv.id, attemptNumber: 1 },
            data: {
              status: "SENDING",
              recipientUserId: organizer,
              recipientContactId: contactOrgId,
              encryptedRecipient: "enc-org-email",
              claimToken: randomUUID(),
              fencingToken: 1,
              leaseExpiresAt: new Date(Date.now() + 30000),
              startedAt: at,
            },
          });
        });
        await db.$transaction(async (tx) => {
          await tx.certificateDelivery.update({
            where: { id: deliv.id },
            data: { status: "PENDING", reasonCode: "RATE_LIMITED" },
          });
          await tx.certificateDeliveryAttempt.updateMany({
            where: { deliveryId: deliv.id, attemptNumber: 1 },
            data: {
              status: "PENDING",
              claimToken: null,
              leaseExpiresAt: null,
              startedAt: null,
              reasonCode: "RATE_LIMITED",
            },
          });
        });

        // 4. Reject invalid transitions and invalid template slugs
        await expect(
          db.certificateBatch.update({
            where: { id: batchId },
            data: { emailSubject: "Tampered" },
          }),
        ).rejects.toThrow(/Invalid batch transition/);
        await expect(
          sql.query(
            'INSERT INTO "Certificate" (id, "registrationId", "eventId", "certificateNumber", "recipientName", "templateId", "templateVersion", "fontId", "eligibilityRuleVersion", "attendanceTransitionId", "firstAcceptedCheckInAt", "pdfBytes", "pdfSha256", "issuedByUserId", "issuedAt") VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $8, $9, $10, $11, $12, $13, $10)',
            [
              randomUUID(),
              reg1,
              event,
              randomUUID(),
              "Tampered Name",
              "BAD SLUG!",
              "sans",
              "CERT_ELIGIBILITY_V1",
              att1,
              at,
              pdf,
              createHash("sha256").update(pdf).digest("hex"),
              organizer,
            ],
          ),
        ).rejects.toThrow();
      } finally {
        if (db) await db.$disconnect();
        await sql.query("ROLLBACK").catch(() => {});
        await sql.end();
        await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
        await admin.end();
      }
    }, 20000);
  },
);
