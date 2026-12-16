import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../auth/errors.js";
import { encryptContact } from "../auth/contact.js";
import type { AuthDependencies } from "../auth/http.js";
import { getEventShareQr } from "./share-qr.js";
import { parseReminderBody, sendEventReminder } from "./reminders.js";

describe("event share QR and pre-event reminders", () => {
  const actor = {
    userId: "11111111-1111-4111-8111-111111111111",
    sessionId: "22222222-2222-4222-8222-222222222222",
  };
  const eventId = "33333333-3333-4333-8333-333333333333";
  const contactKey = Buffer.alloc(32, 7);

  it("generates an SVG QR for published/live public events and rejects draft/private events", async () => {
    const makeDeps = (visibility: string | null, state: string) =>
      ({
        frontendOrigin: "https://app.example.test",
        db: {
          $transaction: async (
            fn: (tx: Record<string, unknown>) => Promise<unknown>,
          ) =>
            fn({
              $queryRaw: vi
                .fn()
                .mockResolvedValueOnce([{ id: eventId }])
                .mockResolvedValueOnce([
                  {
                    expiresAt: new Date(Date.now() + 60_000),
                    revokedAt: null,
                  },
                ])
                .mockResolvedValueOnce([{ organizerCapable: true }]),
              event: {
                findUniqueOrThrow: vi.fn().mockResolvedValue({
                  id: eventId,
                  ownerUserId: actor.userId,
                  visibility,
                  state,
                  gates: [],
                }),
              },
            }),
        },
      }) as unknown as AuthDependencies;

    const ok = await getEventShareQr(
      makeDeps("PUBLIC", "PUBLISHED"),
      actor,
      eventId,
    );
    expect(ok.event_id).toBe(eventId);
    expect(ok.share_url).toBe(`https://app.example.test/events/${eventId}`);
    expect(ok.qr_svg).toContain("<svg");

    await expect(
      getEventShareQr(makeDeps("PUBLIC", "DRAFT"), actor, eventId),
    ).rejects.toMatchObject({ status: 409, code: "EVENT_NOT_SHAREABLE" });

    await expect(
      getEventShareQr(makeDeps("PRIVATE", "PUBLISHED"), actor, eventId),
    ).rejects.toMatchObject({ status: 409, code: "EVENT_NOT_SHAREABLE" });
  });

  it("validates reminder body and rejects unexpected keys or oversized notes", () => {
    expect(parseReminderBody({})).toEqual({ customNote: null });
    expect(parseReminderBody({ custom_note: "  Bring college ID  " })).toEqual({
      customNote: "Bring college ID",
    });

    for (const invalid of [
      null,
      [],
      { extra: "nope" },
      { custom_note: 123 },
      { custom_note: "x".repeat(501) },
    ]) {
      expect(() => parseReminderBody(invalid)).toThrow(ApiError);
    }
  });

  it("enforces state, 1-hour cooldown, and recipient availability before sending reminder emails", async () => {
    const baseTx = (overrides: Record<string, unknown>) =>
      ({
        frontendOrigin: "https://app.example.test",
        config: { contactKey },
        db: {
          $transaction: async (
            fn: (tx: Record<string, unknown>) => Promise<unknown>,
          ) =>
            fn({
              $queryRaw: vi
                .fn()
                .mockResolvedValueOnce([{ id: eventId }])
                .mockResolvedValueOnce([
                  {
                    expiresAt: new Date(Date.now() + 60_000),
                    revokedAt: null,
                  },
                ])
                .mockResolvedValueOnce([{ organizerCapable: true }]),
              event: {
                findUniqueOrThrow: vi.fn().mockResolvedValue({
                  id: eventId,
                  name: "Winter Summit",
                  ownerUserId: actor.userId,
                  state: "PUBLISHED",
                  startAt: new Date("2026-12-20T09:00:00Z"),
                  timeZone: "Asia/Kolkata",
                  publicLocation: "Main Hall",
                  gates: [],
                }),
              },
              auditEvent: {
                findFirst: vi.fn().mockResolvedValue(null),
                create: vi.fn().mockResolvedValue({}),
              },
              registration: { findMany: vi.fn().mockResolvedValue([]) },
              verifiedContact: { findMany: vi.fn().mockResolvedValue([]) },
              ...overrides,
            }),
        },
      }) as unknown as AuthDependencies;

    await expect(
      sendEventReminder(
        baseTx({
          event: {
            findUniqueOrThrow: vi.fn().mockResolvedValue({
              id: eventId,
              name: "Draft Event",
              ownerUserId: actor.userId,
              state: "DRAFT",
              gates: [],
            }),
          },
        }),
        actor,
        eventId,
        {},
        "corr-state",
      ),
    ).rejects.toMatchObject({ status: 409, code: "EVENT_STATE_NOT_ALLOWED" });

    await expect(
      sendEventReminder(
        baseTx({
          auditEvent: {
            findFirst: vi.fn().mockResolvedValue({ createdAt: new Date() }),
            create: vi.fn(),
          },
        }),
        actor,
        eventId,
        {},
        "corr-cooldown",
      ),
    ).rejects.toMatchObject({ status: 429, code: "REMINDER_COOLDOWN" });

    await expect(
      sendEventReminder(
        baseTx({
          registration: {
            findMany: vi
              .fn()
              .mockResolvedValue([{ id: "reg-guest", userId: null }]),
          },
        }),
        actor,
        eventId,
        {},
        "corr-empty",
      ),
    ).rejects.toMatchObject({ status: 409, code: "NO_REMINDER_RECIPIENTS" });

    const auditCreate = vi.fn().mockResolvedValue({});
    const mockSend = vi
      .fn()
      .mockResolvedValueOnce("SENT")
      .mockResolvedValueOnce("FAILED");

    const ok = await sendEventReminder(
      baseTx({
        auditEvent: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: auditCreate,
        },
        registration: {
          findMany: vi.fn().mockResolvedValue([
            { id: "r1", userId: "u1" },
            { id: "r2", userId: "u2" },
            { id: "r3", userId: null },
          ]),
        },
        verifiedContact: {
          findMany: vi.fn().mockResolvedValue([
            {
              userId: "u1",
              encrypted: encryptContact("a@example.test", contactKey),
            },
            {
              userId: "u2",
              encrypted: encryptContact("b@example.test", contactKey),
            },
          ]),
        },
      }),
      actor,
      eventId,
      { custom_note: "Doors open at 08:30" },
      "corr-ok",
      { send: mockSend },
    );

    expect(ok).toEqual({
      event_id: eventId,
      total_registered: 3,
      sent_count: 1,
      skipped_count: 1,
      failed_count: 1,
    });
    expect(mockSend).toHaveBeenCalledTimes(2);
    expect(mockSend.mock.calls[0]?.[0]?.text).toContain("Doors open at 08:30");
    expect(auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "EVENT_REMINDER_SENT",
          outcome: "SUCCESS",
        }),
      }),
    );
  });
});
