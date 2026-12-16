import request from "supertest";
import pino from "pino";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import type { AuthDependencies } from "../auth/http.js";
import { listOwnRegistrations } from "./service.js";

describe("GET /api/v1/registrations/mine", () => {
  const actor = { userId: "user-1111", sessionId: "sess-1111" };

  it("lists active owned registrations with event details, check-in status, and certificate summary", async () => {
    const findManyRegistrations = vi.fn().mockResolvedValue([
      {
        id: "reg-1",
        eventId: "evt-1",
        state: "REGISTERED",
        createdAt: new Date("2026-12-01T10:00:00Z"),
        firstAcceptedCheckInAt: new Date("2026-12-02T09:15:00Z"),
        event: {
          id: "evt-1",
          name: "Winter Summit",
          state: "COMPLETED",
          startAt: new Date("2026-12-02T09:00:00Z"),
          endAt: new Date("2026-12-02T17:00:00Z"),
          timeZone: "Asia/Kolkata",
          publicLocation: "Main Auditorium",
          visibility: "PUBLIC",
        },
      },
      {
        id: "reg-2",
        eventId: "evt-2",
        state: "REGISTERED",
        createdAt: new Date("2026-12-03T10:00:00Z"),
        firstAcceptedCheckInAt: null,
        event: {
          id: "evt-2",
          name: "AI Workshop",
          state: "PUBLISHED",
          startAt: new Date("2026-12-10T10:00:00Z"),
          endAt: null,
          timeZone: "UTC",
          publicLocation: null,
          visibility: "PUBLIC",
        },
      },
    ]);
    const findManyCertificates = vi.fn().mockResolvedValue([
      {
        registrationId: "reg-1",
        status: "ISSUED",
        certificateNumber: "11111111-2222-4333-8444-555555555555",
        issuedAt: new Date("2026-12-03T12:00:00Z"),
      },
    ]);

    const deps = {
      db: {
        $transaction: async (
          fn: (tx: Record<string, unknown>) => Promise<unknown>,
        ) =>
          fn({
            $queryRaw: vi
              .fn()
              .mockResolvedValue([
                { id: actor.sessionId, organizerCapable: false },
              ]),
            registration: { findMany: findManyRegistrations },
            certificate: { findMany: findManyCertificates },
          }),
      },
    } as unknown as AuthDependencies;

    const result = await listOwnRegistrations(deps, actor);

    expect(findManyRegistrations).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: actor.userId, state: "REGISTERED" },
        take: 50,
      }),
    );
    expect(result.items).toEqual([
      {
        registration_id: "reg-1",
        event_id: "evt-1",
        state: "REGISTERED",
        created_at: "2026-12-01T10:00:00.000Z",
        checked_in: true,
        checked_in_at: "2026-12-02T09:15:00.000Z",
        event: {
          event_id: "evt-1",
          name: "Winter Summit",
          event_state: "COMPLETED",
          start_at: "2026-12-02T09:00:00.000Z",
          end_at: "2026-12-02T17:00:00.000Z",
          time_zone: "Asia/Kolkata",
          public_location: "Main Auditorium",
          visibility: "PUBLIC",
        },
        certificate: {
          status: "ISSUED",
          certificate_number: "11111111-2222-4333-8444-555555555555",
          issued_at: "2026-12-03T12:00:00.000Z",
        },
      },
      {
        registration_id: "reg-2",
        event_id: "evt-2",
        state: "REGISTERED",
        created_at: "2026-12-03T10:00:00.000Z",
        checked_in: false,
        checked_in_at: null,
        event: {
          event_id: "evt-2",
          name: "AI Workshop",
          event_state: "PUBLISHED",
          start_at: "2026-12-10T10:00:00.000Z",
          end_at: null,
          time_zone: "UTC",
          public_location: null,
          visibility: "PUBLIC",
        },
        certificate: null,
      },
    ]);
  });

  it("rejects unauthenticated requests with 401 and records denial audit", async () => {
    const auditCreate = vi.fn().mockResolvedValue({});
    const deps = {
      config: {
        frontendOrigin: "https://app.example.test",
        jwtSecret: "test-secret-0123456789abcdef0123456789abcdef",
        contactKey:
          "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      },
      db: {
        $transaction: async (
          fn: (tx: Record<string, unknown>) => Promise<unknown>,
        ) =>
          fn({
            auditEvent: { create: auditCreate },
          }),
      },
    } as unknown as AuthDependencies;

    const app = createApp(
      {
        port: 0,
        databaseUrl: "postgres://localhost/test",
        frontendOrigin: "https://app.example.test",
        jwtSecret: "test-secret-0123456789abcdef0123456789abcdef",
        contactKey:
          "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        otpChannel: "console",
        demoMode: false,
      } as never,
      pino({ level: "silent" }),
      deps,
    );

    const res = await request(app).get("/api/v1/registrations/mine");
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHENTICATED");
    expect(auditCreate).toHaveBeenCalled();
  });

  it("rejects unexpected query parameters with 400 VALIDATION", async () => {
    const auditCreate = vi.fn().mockResolvedValue({});
    const { signAccountToken } = await import("../auth/tokens.js");
    const jwtSecret = new TextEncoder().encode(
      "test-secret-0123456789abcdef0123456789abcdef",
    );
    const token = await signAccountToken(
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      jwtSecret,
    );
    const deps = {
      config: {
        frontendOrigin: "https://app.example.test",
        jwtSecret,
        contactKey:
          "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      },
      db: {
        session: {
          findUnique: vi.fn().mockResolvedValue({
            id: "22222222-2222-4222-8222-222222222222",
            userId: "11111111-1111-4111-8111-111111111111",
            renewalVersion: 0,
            expiresAt: new Date(Date.now() + 60_000),
            revokedAt: null,
          }),
        },
        $transaction: async (
          fn: (tx: Record<string, unknown>) => Promise<unknown>,
        ) =>
          fn({
            $queryRaw: vi.fn().mockResolvedValue([
              {
                id: "22222222-2222-4222-8222-222222222222",
                userId: "11111111-1111-4111-8111-111111111111",
                renewalVersion: 0,
                expiresAt: new Date(Date.now() + 60_000),
                revokedAt: null,
              },
            ]),
            auditEvent: { create: auditCreate },
          }),
      },
    } as unknown as AuthDependencies;

    const app = createApp(
      {
        port: 0,
        databaseUrl: "postgres://localhost/test",
        frontendOrigin: "https://app.example.test",
        jwtSecret,
        contactKey:
          "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        otpChannel: "console",
        demoMode: false,
      } as never,
      pino({ level: "silent" }),
      deps,
    );

    const res = await request(app)
      .get("/api/v1/registrations/mine?user_id=other")
      .set("Cookie", [`eoc_session=${token}`]);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION");
  });
});
