import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { PDFDocument } from "pdf-lib";
import request from "supertest";
import { makeSyntheticPng } from "./assets.test.js";
import { io as ioClient } from "socket.io-client";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { createDatabase } from "../../config/database.js";
import { createLogger } from "../../config/logger.js";
import { OtpService } from "../auth/otp.js";
import { encryptContact, normalizeContact } from "../auth/contact.js";
import { csrfToken, signAccountToken } from "../auth/tokens.js";
import { issueCredential } from "../registrations/credential.js";
import { attachOperationsRealtime } from "../occupancy/realtime.js";
import { CertificateService } from "./service.js";
import { renderDocument } from "./pdf.js";
import { CertificateBatches } from "../certificate-delivery/batches.js";
import { CertificateDeliveries } from "../certificate-delivery/delivery.js";
import { CertificateFailureAlerts } from "../certificate-delivery/failure-alert.js";
import {
  matchesSchema,
  openapi,
} from "../../../../tests/contract/slice13-schema.mjs";

const url = process.env.TEST_DATABASE_URL;
const origin = "http://127.0.0.1:5173";

describe.skipIf(!url)("Slice 13 Certificate Studio integration", () => {
  const db = createDatabase(url ?? "");
  const config = {
    databaseUrl: url ?? "",
    jwtSecret: Buffer.alloc(32, 31),
    contactKey: Buffer.alloc(32, 32),
    otpKey: Buffer.alloc(32, 33),
    cookieSecure: false,
  };
  const otp = new OtpService(db, config, {
    available: () => true,
    async send() {},
  });
  const deps = { db, config, otp, frontendOrigin: origin };
  const logger = createLogger(
    new Writable({
      write(_chunk, _encoding, done) {
        done();
      },
    }),
  );

  const alertSend = vi.fn().mockResolvedValue("SENT");
  const failureAlerts = new CertificateFailureAlerts(deps, {
    send: alertSend,
  });
  const issuer = new CertificateService(deps, renderDocument);
  const batches = new CertificateBatches(deps, failureAlerts);

  afterAll(async () => {
    await db.$disconnect();
  });

  async function makeActor(
    options: {
      organizerCapable?: boolean;
      displayName?: string | null;
      email?: string | null;
    } = {},
  ) {
    const user = await db.user.create({
      data: {
        organizerCapable: options.organizerCapable ?? false,
        displayName: options.displayName ?? null,
      },
    });
    const session = await db.session.create({
      data: { userId: user.id, expiresAt: new Date(Date.now() + 600_000) },
    });
    let rawEmail: string | null = null;
    if (options.email !== null) {
      rawEmail =
        options.email ?? `user-${randomUUID().slice(0, 8)}@example.invalid`;
      const norm = normalizeContact("EMAIL", rawEmail, config.contactKey);
      await db.verifiedContact.create({
        data: {
          userId: user.id,
          type: "EMAIL",
          lookupHash: norm.lookupHash,
          encrypted: encryptContact(norm.value, config.contactKey),
          verifiedAt: new Date(),
        },
      });
    }
    return {
      id: user.id,
      sessionId: session.id,
      email: rawEmail,
      cookie: `eoc_session=${await signAccountToken(user.id, session.id, config.jwtSecret)}`,
      csrf: csrfToken(session.id, config.jwtSecret),
      context: { userId: user.id, sessionId: session.id },
    };
  }

  async function addCheckedInRegistration(
    staffId: string,
    eventId: string,
    gateId: string,
    opts: { userId?: string; guest?: boolean; ownerSetName?: string } = {},
  ) {
    const guest = opts.guest
      ? await db.guestIdentity.create({
          data: { lookupHash: randomUUID().replaceAll("-", "").repeat(2) },
        })
      : null;
    const reg = await db.registration.create({
      data: {
        eventId,
        ...(guest ? { guestIdentityId: guest.id } : { userId: opts.userId }),
      },
    });
    const cred = await db.qRCredential.create({
      data: {
        registrationId: reg.id,
        ...issueCredential(reg.id, config.contactKey),
      },
    });
    await db.$transaction(async (tx) => {
      const at = new Date();
      const scan = await tx.scanDecision.create({
        data: {
          scanId: randomUUID(),
          eventId,
          gateId,
          operatorUserId: staffId,
          registrationId: reg.id,
          credentialId: cred.id,
          decision: "ACCEPTED",
          reason: "ACCEPTED",
          decidedAt: at,
          correlationId: randomUUID(),
        },
      });
      await tx.attendanceTransition.create({
        data: {
          eventId,
          gateId,
          operatorUserId: staffId,
          registrationId: reg.id,
          scanDecisionId: scan.id,
          acceptedAt: at,
        },
      });
    });
    if (opts.ownerSetName) {
      await db.certificateRecipientName.create({
        data: { registrationId: reg.id, eventId, name: opts.ownerSetName },
      });
    }
    return reg;
  }

  const get = (
    app: ReturnType<typeof createApp>,
    path: string,
    who: { cookie: string },
  ) => request(app).get(`/api/v1${path}`).set("Cookie", who.cookie);

  const post = (
    app: ReturnType<typeof createApp>,
    path: string,
    who: { cookie: string; csrf: string },
    body: object,
    key = randomUUID(),
  ) =>
    request(app)
      .post(`/api/v1${path}`)
      .set("Cookie", who.cookie)
      .set("Origin", origin)
      .set("X-CSRF-Token", who.csrf)
      .set("Idempotency-Key", key)
      .send(body);

  it("serves studio catalog, Completed/Live dropdown events, masked candidate roster, RBAC denials, and custom PDF preview", async () => {
    const tag = randomUUID().slice(0, 6);
    const organizer = await makeActor({
      organizerCapable: true,
      displayName: "Dr. Elena Vance",
    });
    const gateStaff = await makeActor({ organizerCapable: false });
    const outsider = await makeActor({ organizerCapable: true });

    const alice = await makeActor({
      displayName: "Alice AccountName",
      email: `alice.${tag}@university.edu`,
    });
    const bob = await makeActor({
      displayName: null,
      email: `bob.${tag}@university.edu`,
    });
    const charlie = await makeActor({
      displayName: "Charlie Fallback",
      email: `charlie.${tag}@university.edu`,
    });

    const completedEv = await db.event.create({
      data: {
        ownerUserId: organizer.id,
        name: "Annual AI Summit 2026",
        state: "COMPLETED",
        visibility: "PUBLIC",
        startAt: new Date(Date.now() - 86_400_000),
        endAt: new Date(Date.now() - 43_200_000),
        timeZone: "UTC",
        registrationCapacity: 200,
      },
    });
    const liveEv = await db.event.create({
      data: {
        ownerUserId: organizer.id,
        name: "Live Robotics Lab",
        state: "LIVE",
        visibility: "PUBLIC",
        startAt: new Date(Date.now() + 3_600_000),
        endAt: new Date(Date.now() + 7_200_000),
        timeZone: "UTC",
        registrationCapacity: 100,
      },
    });
    await db.event.create({
      data: {
        ownerUserId: organizer.id,
        name: "Hidden Draft Event",
        state: "DRAFT",
        visibility: "PUBLIC",
        registrationCapacity: 50,
      },
    });

    const gate = await db.gate.create({ data: { eventId: completedEv.id } });
    await db.eventRoleAssignment.create({
      data: {
        eventId: completedEv.id,
        userId: gateStaff.id,
        role: "GATE_SECURITY",
        gateId: gate.id,
        scopeKey: gate.id,
        grantedByUserId: organizer.id,
      },
    });

    const rAlice = await addCheckedInRegistration(
      organizer.id,
      completedEv.id,
      gate.id,
      {
        userId: alice.id,
        ownerSetName: "Alice Official",
      },
    );
    const rBob = await addCheckedInRegistration(
      organizer.id,
      completedEv.id,
      gate.id,
      {
        userId: bob.id,
      },
    );
    const rCharlie = await addCheckedInRegistration(
      organizer.id,
      completedEv.id,
      gate.id,
      {
        userId: charlie.id,
      },
    );
    const rGuest = await addCheckedInRegistration(
      organizer.id,
      completedEv.id,
      gate.id,
      {
        guest: true,
      },
    );

    const app = createApp(
      { port: 3000, frontendOrigin: origin },
      logger,
      deps,
      issuer,
    );

    const unauth = await request(app).get("/api/v1/certificate-studio/catalog");
    expect(unauth.status).toBe(401);

    const catRes = await get(app, "/certificate-studio/catalog", organizer);
    expect(catRes.status).toBe(200);
    expect(catRes.body.templates).toHaveLength(12);
    expect(catRes.body.fonts).toHaveLength(54);
    expect(
      matchesSchema(
        openapi.components.schemas.StudioCatalogResponse,
        catRes.body,
      ),
    ).toBe(true);

    const eventsRes = await get(app, "/certificates/events", organizer);
    expect(eventsRes.status).toBe(200);
    expect(
      matchesSchema(
        openapi.components.schemas.CertificateEventsResponse,
        eventsRes.body,
      ),
    ).toBe(true);
    expect(
      eventsRes.body.items.map((e: { event_id: string }) => e.event_id),
    ).toEqual([completedEv.id, liveEv.id]);
    expect(eventsRes.body.items[0].checked_in_count).toBe(4);
    expect(eventsRes.body.items[0].ready_count).toBe(4);

    // RBAC negative checks: Gate staff and non-assigned outsider cannot view candidates
    expect(
      (
        await get(
          app,
          `/events/${completedEv.id}/certificate-candidates`,
          gateStaff,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await get(
          app,
          `/events/${completedEv.id}/certificate-candidates`,
          outsider,
        )
      ).status,
    ).toBe(404);

    // Invalid query rejected
    expect(
      (
        await get(
          app,
          `/events/${completedEv.id}/certificate-candidates?email=leak`,
          organizer,
        )
      ).status,
    ).toBe(400);

    const candRes = await get(
      app,
      `/events/${completedEv.id}/certificate-candidates?limit=10`,
      organizer,
    );
    expect(candRes.status).toBe(200);
    expect(
      matchesSchema(
        openapi.components.schemas.CandidatesResponse,
        candRes.body,
      ),
    ).toBe(true);
    const serialized = JSON.stringify(candRes.body);
    expect(serialized).not.toContain(`alice.${tag}@university.edu`);
    expect(serialized).not.toContain(`bob.${tag}@university.edu`);
    expect(serialized).toContain("a***@university.edu");

    const byId = new Map(
      candRes.body.items.map((row: Record<string, unknown>) => [
        row.registration_id,
        row,
      ]),
    );
    expect(byId.get(rAlice.id)).toMatchObject({
      resolved_recipient_name: "Alice Official",
      name_source: "owner_set",
      email_deliverable: true,
      masked_email: "a***@university.edu",
    });
    expect(byId.get(rBob.id)).toMatchObject({
      resolved_recipient_name: null,
      name_source: "missing",
      email_deliverable: true,
    });
    expect(byId.get(rCharlie.id)).toMatchObject({
      resolved_recipient_name: "Charlie Fallback",
      name_source: "account_profile",
    });
    expect(byId.get(rGuest.id)).toMatchObject({
      resolved_recipient_name: null,
      name_source: "missing",
      email_deliverable: false,
      masked_email: null,
    });

    // Search + filter check
    const noNameRes = await get(
      app,
      `/events/${completedEv.id}/certificate-candidates?filter=no_name&q=`,
      organizer,
    );
    expect(noNameRes.body.items).toHaveLength(2);

    const searchRes = await get(
      app,
      `/events/${completedEv.id}/certificate-candidates?q=charlie`,
      organizer,
    );
    expect(
      searchRes.body.items.map(
        (i: { registration_id: string }) => i.registration_id,
      ),
    ).toEqual([rCharlie.id]);

    // Studio live PDF preview using new template & Google font + custom copy
    const previewRes = await post(
      app,
      `/events/${completedEv.id}/certificate-preview`,
      organizer,
      {
        template_id: "executive-navy",
        template_version: 1,
        font_id: "cormorant-garamond",
        preview_name: "Ada Lovelace",
        customization: {
          title: "Distinction in Systems Engineering",
          subtitle: "CONFERRED UPON",
          body: "For completing {{event_name}} held on {{event_date}}.",
          issuer: "School of Computing",
          signatory_name: "Dr. Elena Vance",
          signatory_role: "Program Chair",
          accent_color: "#B45309",
          show_qr_seal: true,
        },
      },
    ).buffer(true);
    expect(previewRes.status).toBe(200);
    expect(previewRes.headers["content-type"]).toContain("application/pdf");
    expect(previewRes.body.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });

  it("issues with displayName fallback & batch overrides, backs off 429 cleanly, sends personalized HTML email + idempotent failure alert, and streams Socket.IO progress", async () => {
    const tag2 = randomUUID().slice(0, 6);
    const organizer = await makeActor({
      organizerCapable: true,
      displayName: "Prof. Grace Hopper",
      email: `grace.${tag2}@college.edu`,
    });
    const accountFallbackAttendee = await makeActor({
      displayName: "Devon ProfileName",
      email: `devon.${tag2}@college.edu`,
    });
    const overrideAttendee = await makeActor({
      displayName: null,
      email: `eve.${tag2}@college.edu`,
    });
    const event = await db.event.create({
      data: {
        ownerUserId: organizer.id,
        name: "Global Systems Symposium",
        state: "COMPLETED",
        visibility: "PUBLIC",
        startAt: new Date(Date.now() - 10_000_000),
        endAt: new Date(Date.now() - 5_000_000),
        timeZone: "UTC",
        registrationCapacity: 50,
      },
    });
    const gate = await db.gate.create({ data: { eventId: event.id } });
    const regFallback = await addCheckedInRegistration(
      organizer.id,
      event.id,
      gate.id,
      {
        userId: accountFallbackAttendee.id,
      },
    );
    const regOverride = await addCheckedInRegistration(
      organizer.id,
      event.id,
      gate.id,
      {
        userId: overrideAttendee.id,
      },
    );

    const deliveredPayloads: Array<{
      recipient: string;
      subject?: string;
      text?: string;
      html?: string;
      replyTo?: { email: string; name?: string };
      pdf: Uint8Array;
    }> = [];
    let devonAttempt = 0;

    const localDeliveries = new CertificateDeliveries(
      deps,
      {
        async send(input) {
          return input.recipient.includes("devon") ? "SENT" : "FAILED";
        },
        async sendDetailed(input) {
          if (input.recipient.includes("devon")) {
            devonAttempt += 1;
            if (devonAttempt === 1) {
              return {
                outcome: "FAILED",
                statusCode: 429,
                retryAfterMs: 60_000,
              };
            }
            deliveredPayloads.push(input);
            return { outcome: "SENT", statusCode: 201 };
          }
          return { outcome: "FAILED", statusCode: 550 };
        },
      },
      failureAlerts,
    );

    const app = createApp(
      { port: 3000, frontendOrigin: origin },
      logger,
      deps,
      issuer,
      localDeliveries,
    );

    const batchRes = await post(
      app,
      `/events/${event.id}/certificate-batches`,
      organizer,
      {
        registration_ids: [regFallback.id, regOverride.id],
        template_id: "atelier-gold",
        template_version: 1,
        font_id: "dm-serif-display",
        customization: {
          title: "Certificate of Excellence",
          issuer: "Global Systems Initiative",
          signatory_name: "Prof. Grace Hopper",
          signatory_role: "Director",
        },
        email_subject: "Certificate ready: {{event_name}} — {{recipient_name}}",
        email_body:
          "Dear {{recipient_name}},\n\nAttached is {{certificate_number}} for {{event_name}}.\nBest,\n{{organizer_name}}",
        reply_to_organizer: true,
        recipient_overrides: {
          [regOverride.id]: "Eve OverrideName",
        },
      },
    );
    expect(batchRes.status).toBe(202);
    const batchId = batchRes.body.batch.batch_id as string;

    // Attach realtime Socket.IO server to verify live certificate.batch.progress stream
    const httpServer = createServer(app);
    const rt = attachOperationsRealtime(httpServer, deps, 50);
    await new Promise<void>((resolve) =>
      httpServer.listen(0, "127.0.0.1", resolve),
    );
    const port = (httpServer.address() as { port: number }).port;
    const sock = ioClient(`http://127.0.0.1:${port}`, {
      path: "/api/v1/realtime/socket.io",
      transports: ["websocket"],
      extraHeaders: { Origin: origin, Cookie: organizer.cookie },
    });
    const unauthorizedSock = ioClient(`http://127.0.0.1:${port}`, {
      path: "/api/v1/realtime/socket.io",
      transports: ["websocket"],
      extraHeaders: { Origin: origin, Cookie: overrideAttendee.cookie },
    });

    const eventsReceived: unknown[] = [];
    try {
      await Promise.all([
        new Promise<void>((res, rej) => {
          sock.once("connect", res);
          sock.once("connect_error", rej);
        }),
        new Promise<void>((res, rej) => {
          unauthorizedSock.once("connect", res);
          unauthorizedSock.once("connect_error", rej);
        }),
      ]);

      const unauthAck = await new Promise<{ ok: boolean; code?: string }>(
        (resolve) =>
          unauthorizedSock.emit(
            "certificates.subscribe",
            { event_id: event.id, batch_id: batchId },
            resolve,
          ),
      );
      expect(unauthAck).toEqual({ ok: false, code: "EVENT_NOT_FOUND" });

      sock.on("certificate.batch.progress", (msg) => eventsReceived.push(msg));
      const ack = await new Promise<{ ok: boolean }>((resolve) =>
        sock.emit(
          "certificates.subscribe",
          { event_id: event.id, batch_id: batchId },
          resolve,
        ),
      );
      expect(ack.ok).toBe(true);

      // Process batch generation workers until batch COMPLETED
      for (let i = 0; i < 6; i++) {
        await batches.recover();
        const works = await db.certificateIssueWork.findMany({
          where: { eventId: event.id, status: "PENDING" },
        });
        for (const w of works) await issuer.process(w.id);
      }
      await batches.recover();
      const settledBatch = await db.certificateBatch.findUniqueOrThrow({
        where: { id: batchId },
      });
      expect(settledBatch.status).toBe("COMPLETED");

      // Both certificates should have recipientNameRevision = 0
      const certs = await db.certificate.findMany({
        where: { eventId: event.id },
      });
      expect(certs.map((c) => c.recipientName).sort()).toEqual([
        "Devon ProfileName",
        "Eve OverrideName",
      ]);

      // First pass: Devon hits 429 (moves back to PENDING with RATE_LIMITED + nextRetryAt in future),
      // Eve permanently fails (550).
      alertSend.mockClear();
      const devonCert = certs.find(
        (c) => c.recipientName === "Devon ProfileName",
      )!;
      const eveCert = certs.find(
        (c) => c.recipientName === "Eve OverrideName",
      )!;
      const devonDeliv0 = await db.certificateDelivery.findUniqueOrThrow({
        where: { certificateId: devonCert.id },
      });
      const eveDeliv0 = await db.certificateDelivery.findUniqueOrThrow({
        where: { certificateId: eveCert.id },
      });
      await localDeliveries.process(devonDeliv0.id);
      await localDeliveries.process(eveDeliv0.id);

      const devonDeliv1 = await db.certificateDelivery.findUniqueOrThrow({
        where: { id: devonDeliv0.id },
      });
      expect(devonDeliv1.status).toBe("PENDING");
      expect(devonDeliv1.reasonCode).toBe("RATE_LIMITED");
      expect(devonDeliv1.attemptCount).toBe(1);

      // While in 429 backoff window, process() must NOT retry Devon early
      await localDeliveries.process(devonDeliv0.id);
      expect(devonAttempt).toBe(1);
      // Failure alert also waits until PENDING rate-limited delivery finishes
      expect(alertSend).not.toHaveBeenCalled();

      // Advance control.nextRetryAt into past -> process() sends Devon email with personalized HTML + Reply-To!
      await db.certificateDeliveryControl.update({
        where: { deliveryId: devonDeliv1.id },
        data: { nextRetryAt: new Date(Date.now() - 1000) },
      });
      await localDeliveries.process(devonDeliv0.id);
      await failureAlerts.maybeNotifyBatch(batchId);

      expect(deliveredPayloads).toHaveLength(1);
      expect(deliveredPayloads[0].recipient).toBe(`devon.${tag2}@college.edu`);
      expect(deliveredPayloads[0].subject).toContain("Devon ProfileName");
      expect(deliveredPayloads[0].html).toContain("Devon ProfileName");
      expect(deliveredPayloads[0].replyTo).toEqual({
        email: `grace.${tag2}@college.edu`,
        name: "Prof. Grace Hopper",
      });
      expect(
        Buffer.from(deliveredPayloads[0].pdf).subarray(0, 5).toString("latin1"),
      ).toBe("%PDF-");

      // Consolidated idempotent failure alert fired ONCE for Eve's failed delivery
      const orgAlerts = () =>
        alertSend.mock.calls.filter(
          (call) => call[0].recipient === `grace.${tag2}@college.edu`,
        );
      expect(orgAlerts()).toHaveLength(1);
      expect(orgAlerts()[0][0].subject).toContain("1 failed");
      expect(orgAlerts()[0][0].text).not.toContain(`eve.${tag2}`);

      // Repeating recovery / standalone notification does NOT send duplicate alert email
      await failureAlerts.maybeNotifyBatch(batchId);
      await failureAlerts.maybeNotifyStandaloneDelivery(eveDeliv0.id);
      await failureAlerts.recover();
      expect(orgAlerts()).toHaveLength(1);

      const finalBatch = await db.certificateBatch.findUniqueOrThrow({
        where: { id: batchId },
      });
      expect(finalBatch.failureAlertStatus).toBe("SENT");

      // Give Socket.IO poller a tick to observe settled state
      await new Promise((r) => setTimeout(r, 150));
      expect(eventsReceived.length).toBeGreaterThanOrEqual(1);
    } finally {
      sock.disconnect();
      unauthorizedSock.disconnect();
      await new Promise<void>((resolve) => rt.close(() => resolve()));
      httpServer.close();
    }
  });

  it("uploads custom template and signature assets securely, prevents cross-event IDOR, and renders/issues custom certificates", async () => {
    const orgA = await makeActor({ organizerCapable: true });
    const orgB = await makeActor({ organizerCapable: true });
    const outsider = await makeActor({ organizerCapable: false });
    const evA = await db.event.create({
      data: {
        ownerUserId: orgA.id,
        name: "College Convocation A",
        state: "COMPLETED",
        startAt: new Date(Date.now() - 86_400_000),
        endAt: new Date(Date.now() - 80_000_000),
        timeZone: "UTC",
      },
    });
    const evB = await db.event.create({
      data: {
        ownerUserId: orgB.id,
        name: "College Convocation B",
        state: "COMPLETED",
        startAt: new Date(Date.now() - 86_400_000),
        endAt: new Date(Date.now() - 80_000_000),
        timeZone: "UTC",
      },
    });
    const gateA = await db.gate.create({
      data: { eventId: evA.id },
    });
    const attendee = await makeActor({ displayName: "Ada Lovelace" });
    const reg = await addCheckedInRegistration(orgA.id, evA.id, gateA.id, {
      userId: attendee.id,
    });

    const app = createApp(
      { port: 3000, frontendOrigin: origin },
      logger,
      deps,
      issuer,
    );

    const sigPng = makeSyntheticPng(220, 80);
    const tplDoc = await PDFDocument.create();
    tplDoc.addPage([841.89, 595.28]);
    const tplPdf = Buffer.from(await tplDoc.save());

    // Outsider denied (403/404) and unauthenticated denied (401)
    await request(app)
      .post(`/api/v1/events/${evA.id}/certificate-assets`)
      .set("Origin", origin)
      .send({
        kind: "SIGNATURE",
        mime_type: "image/png",
        data_base64: sigPng.toString("base64"),
      })
      .expect(401);
    await request(app)
      .post(`/api/v1/events/${evA.id}/certificate-assets`)
      .set("Origin", origin)
      .set("Cookie", outsider.cookie)
      .set("X-CSRF-Token", outsider.csrf)
      .send({
        kind: "SIGNATURE",
        mime_type: "image/png",
        data_base64: sigPng.toString("base64"),
      })
      .expect(404);

    // Upload signature PNG + deduplication check
    const sigRes1 = await request(app)
      .post(`/api/v1/events/${evA.id}/certificate-assets`)
      .set("Origin", origin)
      .set("Cookie", orgA.cookie)
      .set("X-CSRF-Token", orgA.csrf)
      .send({
        kind: "SIGNATURE",
        mime_type: "image/png",
        data_base64: sigPng.toString("base64"),
      })
      .expect(201);
    expect(
      matchesSchema(
        openapi.components.schemas.CertificateAssetUploadResponse,
        sigRes1.body,
      ),
    ).toBe(true);
    const sigId = sigRes1.body.asset.asset_id as string;

    const sigResDup = await request(app)
      .post(`/api/v1/events/${evA.id}/certificate-assets`)
      .set("Origin", origin)
      .set("Cookie", orgA.cookie)
      .set("X-CSRF-Token", orgA.csrf)
      .send({
        kind: "SIGNATURE",
        mime_type: "image/png",
        data_base64: sigPng.toString("base64"),
      })
      .expect(200);
    expect(sigResDup.body.asset.asset_id).toBe(sigId);

    // Upload custom 1-page PDF template
    const tplRes = await request(app)
      .post(`/api/v1/events/${evA.id}/certificate-assets`)
      .set("Origin", origin)
      .set("Cookie", orgA.cookie)
      .set("X-CSRF-Token", orgA.csrf)
      .send({
        kind: "CUSTOM_TEMPLATE",
        mime_type: "application/pdf",
        data_base64: tplPdf.toString("base64"),
      })
      .expect(201);
    const tplId = tplRes.body.asset.asset_id as string;

    const listRes = await request(app)
      .get(`/api/v1/events/${evA.id}/certificate-assets`)
      .set("Cookie", orgA.cookie)
      .expect(200);
    expect(
      matchesSchema(
        openapi.components.schemas.CertificateAssetsResponse,
        listRes.body,
      ),
    ).toBe(true);
    expect(listRes.body.items).toHaveLength(2);

    // Cross-event asset access (IDOR) denied on GET asset & preview & batch creation
    await request(app)
      .get(`/api/v1/events/${evB.id}/certificate-assets/${tplId}`)
      .set("Cookie", orgB.cookie)
      .expect(404);

    await request(app)
      .post(`/api/v1/events/${evB.id}/certificate-preview`)
      .set("Origin", origin)
      .set("Cookie", orgB.cookie)
      .set("X-CSRF-Token", orgB.csrf)
      .send({
        template_id: "custom-uploaded",
        template_version: 1,
        font_id: "playfair-display",
        customization: {
          custom_template_asset_id: tplId,
        },
      })
      .expect(400);

    // Valid custom preview & batch issuance using Event A's custom PDF + signature
    const previewRes = await request(app)
      .post(`/api/v1/events/${evA.id}/certificate-preview`)
      .set("Origin", origin)
      .set("Cookie", orgA.cookie)
      .set("X-CSRF-Token", orgA.csrf)
      .send({
        template_id: "custom-uploaded",
        template_version: 1,
        font_id: "playfair-display",
        registration_id: reg.id,
        customization: {
          signatory_name: "Dean Maya Lin",
          signature_asset_id: sigId,
          custom_template_asset_id: tplId,
          custom_layout: {
            orientation: "auto",
            fields: {
              recipient_name: {
                enabled: true,
                x_pct: 50,
                y_pct: 48,
                font_size_pt: 28,
                max_width_pct: 72,
                align: "center",
                color: "#14161C",
              },
              signatory: { enabled: true, x_pct: 26, y_pct: 80 },
              qr_seal: { enabled: true, x_pct: 88, y_pct: 82 },
            },
          },
        },
      })
      .expect(200);
    expect(Buffer.from(previewRes.body).subarray(0, 4).toString()).toBe("%PDF");

    const batchRes = await request(app)
      .post(`/api/v1/events/${evA.id}/certificate-batches`)
      .set("Origin", origin)
      .set("Cookie", orgA.cookie)
      .set("X-CSRF-Token", orgA.csrf)
      .set("Idempotency-Key", `batch-custom-${randomUUID()}`)
      .send({
        template_id: "custom-uploaded",
        template_version: 1,
        font_id: "playfair-display",
        registration_ids: [reg.id],
        customization: {
          signatory_name: "Dean Maya Lin",
          signature_asset_id: sigId,
          custom_template_asset_id: tplId,
        },
      })
      .expect(202);
    expect(batchRes.body.batch.template_id).toBe("custom-uploaded");
  });
});
