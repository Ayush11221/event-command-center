import { describe, expect, it, vi } from "vitest";
import { ApiError } from "./errors.js";
import {
  enableOrganizerCapability,
  organizerEnableInput,
  profileInput,
} from "./profile.js";
import type { AuthDependencies } from "./http.js";
describe("profile input boundary", () => {
  it("accepts and trims Unicode names and self-reported contact details", () =>
    expect(
      profileInput({
        display_name: "  आशा Rao  ",
        phone_number: "+91 98765 43210",
        organization: " College ",
        affiliation_id: " ST-1 ",
      }),
    ).toEqual({
      display_name: "आशा Rao",
      phone_number: "+919876543210",
      organization: "College",
      affiliation_id: "ST-1",
    }));
  it.each([null, [], {}, { display_name: 1 }])(
    "rejects malformed input %#",
    (body) => expect(() => profileInput(body)).toThrow(),
  );
  it.each([
    { display_name: " " },
    { display_name: "x".repeat(101) },
    { display_name: "a\u0000b" },
    { display_name: "a\u202Eb" },
    { role: "ADMIN" },
    { phone_number: "123" },
    { phone_number: "9".repeat(16) },
    { phone_number: "555-abc-defg" },
    { organization: " " },
    { organization: "x".repeat(121) },
    { affiliation_id: "x".repeat(65) },
    { affiliation_id: "a\u0000b" },
  ])("rejects invalid or privileged values %#", (change) =>
    expect(() =>
      profileInput({
        display_name: "Name",
        phone_number: "9876543210",
        organization: "College",
        ...change,
      }),
    ).toThrow(),
  );
});

describe("self-serve organizer activation", () => {
  const actor = {
    userId: "11111111-1111-4111-8111-111111111111",
    sessionId: "22222222-2222-4222-8222-222222222222",
  };

  it("accepts empty payloads and rejects unexpected or malformed bodies", () => {
    expect(() => organizerEnableInput(undefined)).not.toThrow();
    expect(() => organizerEnableInput({})).not.toThrow();
    for (const invalid of [
      null,
      [],
      "organizer",
      123,
      { organizer_capable: true },
      { role: "ADMIN" },
      { user_id: actor.userId },
    ]) {
      expect(() => organizerEnableInput(invalid)).toThrow(ApiError);
    }
  });

  it("enables organizer capability once and records an audit event", async () => {
    const update = vi.fn().mockResolvedValue({});
    const auditCreate = vi.fn().mockResolvedValue({});
    const findUniqueOrThrow = vi
      .fn()
      .mockResolvedValue({ organizerCapable: false });
    const deps = {
      db: {
        $transaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
          fn({
            $queryRaw: vi.fn().mockResolvedValue([{ id: actor.sessionId }]),
            user: { findUniqueOrThrow, update },
            auditEvent: { create: auditCreate },
          }),
      },
    } as unknown as AuthDependencies;

    await expect(
      enableOrganizerCapability(deps, actor, "corr-1"),
    ).resolves.toEqual({
      organizer_capable: true,
      correlation_id: "corr-1",
    });
    expect(update).toHaveBeenCalledWith({
      where: { id: actor.userId },
      data: { organizerCapable: true },
    });
    expect(auditCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actorKind: "ACCOUNT",
        actorUserId: actor.userId,
        targetUserId: actor.userId,
        action: "ORGANIZER_CAPABILITY_GRANTED",
        outcome: "ACCEPTED",
        correlationId: "corr-1",
      }),
    });
  });

  it("is idempotent when already enabled and rejects missing live sessions", async () => {
    const update = vi.fn();
    const auditCreate = vi.fn();
    const alreadyEnabledDeps = {
      db: {
        $transaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
          fn({
            $queryRaw: vi.fn().mockResolvedValue([{ id: actor.sessionId }]),
            user: {
              findUniqueOrThrow: vi
                .fn()
                .mockResolvedValue({ organizerCapable: true }),
              update,
            },
            auditEvent: { create: auditCreate },
          }),
      },
    } as unknown as AuthDependencies;

    await expect(
      enableOrganizerCapability(alreadyEnabledDeps, actor, "corr-2"),
    ).resolves.toEqual({
      organizer_capable: true,
      correlation_id: "corr-2",
    });
    expect(update).not.toHaveBeenCalled();
    expect(auditCreate).not.toHaveBeenCalled();

    const expiredSessionDeps = {
      db: {
        $transaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
          fn({
            $queryRaw: vi.fn().mockResolvedValue([]),
          }),
      },
    } as unknown as AuthDependencies;

    await expect(
      enableOrganizerCapability(expiredSessionDeps, actor, "corr-3"),
    ).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
  });
});
