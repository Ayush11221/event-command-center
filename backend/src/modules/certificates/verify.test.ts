import request from "supertest";
import pino from "pino";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import type { AuthDependencies } from "../auth/http.js";
import type { CertificateService } from "./service.js";

function makeTestApp(deps: AuthDependencies) {
  return createApp(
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
    {} as CertificateService,
  );
}

describe("GET /api/v1/public/certificates/verify/:certificateNumber", () => {
  const validId = "11111111-2222-4333-8444-555555555555";

  it("returns verified non-PII facts for an ISSUED certificate", async () => {
    const findCert = vi.fn().mockResolvedValue({
      status: "ISSUED",
      certificateNumber: `${validId} `,
      recipientName: "Asha Rao",
      eventId: "evt-1",
      customization: { issuer: "Institute of Technology" },
      issuedAt: new Date("2026-12-03T12:00:00Z"),
      revokedAt: null,
    });
    const findEvent = vi.fn().mockResolvedValue({
      name: "Winter Summit",
      startAt: new Date("2026-12-02T09:00:00Z"),
      timeZone: "Asia/Kolkata",
    });
    const deps = {
      config: { frontendOrigin: "https://app.example.test" },
      db: {
        certificate: { findUnique: findCert },
        event: { findUnique: findEvent },
      },
    } as unknown as AuthDependencies;

    const app = makeTestApp(deps);
    const res = await request(app).get(
      `/api/v1/public/certificates/verify/${validId.toUpperCase()}`,
    );

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(findCert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { certificateNumber: validId } }),
    );
    expect(res.body).toEqual({
      verified: true,
      status: "ISSUED",
      certificate_number: validId,
      recipient_name: "Asha Rao",
      event_name: "Winter Summit",
      event_start_at: "2026-12-02T09:00:00.000Z",
      event_time_zone: "Asia/Kolkata",
      issued_at: "2026-12-03T12:00:00.000Z",
      revoked_at: null,
      issuer_organization: "Institute of Technology",
      correlation_id: expect.any(String),
    });
    expect(res.body).not.toHaveProperty("email");
    expect(res.body).not.toHaveProperty("phone");
    expect(res.body).not.toHaveProperty("user_id");
    expect(res.body).not.toHaveProperty("registration_id");
    expect(res.body).not.toHaveProperty("revoke_reason");
  });

  it("returns verified: false for a REVOKED certificate and omits revoke_reason", async () => {
    const deps = {
      config: { frontendOrigin: "https://app.example.test" },
      db: {
        certificate: {
          findUnique: vi.fn().mockResolvedValue({
            status: "REVOKED",
            certificateNumber: validId,
            recipientName: "Asha Rao",
            eventId: "evt-1",
            customization: null,
            issuedAt: new Date("2026-12-03T12:00:00Z"),
            revokedAt: new Date("2026-12-04T08:00:00Z"),
          }),
        },
        event: {
          findUnique: vi.fn().mockResolvedValue({
            name: "Winter Summit",
            startAt: null,
            timeZone: null,
          }),
        },
      },
    } as unknown as AuthDependencies;

    const app = makeTestApp(deps);
    const res = await request(app).get(
      `/api/v1/public/certificates/verify/${validId}`,
    );

    expect(res.status).toBe(200);
    expect(res.body.verified).toBe(false);
    expect(res.body.status).toBe("REVOKED");
    expect(res.body.revoked_at).toBe("2026-12-04T08:00:00.000Z");
    expect(res.body.issuer_organization).toBeNull();
    expect(res.body).not.toHaveProperty("revoke_reason");
  });

  it("returns 404 CERTIFICATE_NOT_FOUND for unknown or malformed numbers", async () => {
    const findUnique = vi.fn().mockResolvedValue(null);
    const deps = {
      config: { frontendOrigin: "https://app.example.test" },
      db: { certificate: { findUnique } },
    } as unknown as AuthDependencies;

    const app = makeTestApp(deps);

    const malformed = await request(app).get(
      "/api/v1/public/certificates/verify/not-a-uuid",
    );
    expect(malformed.status).toBe(404);
    expect(malformed.body.code).toBe("CERTIFICATE_NOT_FOUND");
    expect(findUnique).not.toHaveBeenCalled();

    const unknown = await request(app).get(
      `/api/v1/public/certificates/verify/${validId}`,
    );
    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe("CERTIFICATE_NOT_FOUND");
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it("rejects query parameters with 400 VALIDATION", async () => {
    const deps = {
      config: { frontendOrigin: "https://app.example.test" },
      db: { certificate: { findUnique: vi.fn() } },
    } as unknown as AuthDependencies;

    const app = makeTestApp(deps);
    const res = await request(app).get(
      `/api/v1/public/certificates/verify/${validId}?raw=1`,
    );
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION");
  });
});
