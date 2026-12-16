import { describe, expect, it, vi } from "vitest";
import { ApiError } from "./errors.js";
import {
  checkoutInput,
  checkoutOrganizerPlan,
  saveWorkspaceDefaults,
  workspaceDefaultsInput,
} from "./billing.js";
import type { AuthDependencies } from "./http.js";

describe("sandbox organizer billing & workspace defaults", () => {
  const actor = { userId: "user-1", sessionId: "session-1" };

  it("validates CARD and UPI inputs while rejecting extra fields or full card numbers", () => {
    expect(
      checkoutInput({
        plan_code: "ORGANIZER_PRO",
        payment_method: "CARD",
        card_last4: "4242",
      }),
    ).toEqual({
      plan_code: "ORGANIZER_PRO",
      payment_method: "CARD",
      card_last4: "4242",
      simulate_outcome: "SUCCESS",
    });

    expect(
      checkoutInput({
        plan_code: "ORGANIZER_CAMPUS",
        payment_method: "UPI",
        upi_handle: "dept@upi",
        simulate_outcome: "DECLINED",
      }),
    ).toEqual({
      plan_code: "ORGANIZER_CAMPUS",
      payment_method: "UPI",
      upi_handle: "dept@upi",
      simulate_outcome: "DECLINED",
    });

    for (const invalid of [
      null,
      [],
      {
        plan_code: "ORGANIZER_PRO",
        payment_method: "CARD",
        card_last4: "4242424242424242",
      },
      {
        plan_code: "ORGANIZER_PRO",
        payment_method: "CARD",
        card_last4: "4242",
        cvv: "424",
      },
      {
        plan_code: "FREE",
        payment_method: "CARD",
        card_last4: "4242",
      },
      {
        plan_code: "ORGANIZER_PRO",
        payment_method: "UPI",
        upi_handle: "not-a-upi",
      },
    ]) {
      expect(() => checkoutInput(invalid)).toThrow(ApiError);
    }
  });

  it("records audit and throws 402 PAYMENT_DECLINED without granting organizer capability when declined", async () => {
    const auditEvent = { create: vi.fn().mockResolvedValue({}) };
    const userUpdate = vi.fn();
    const deps = {
      db: {
        $transaction: async (
          fn: (tx: Record<string, unknown>) => Promise<unknown>,
        ) =>
          fn({
            $queryRaw: vi.fn().mockResolvedValue([{ id: "session-1" }]),
            user: { update: userUpdate },
            auditEvent,
          }),
      },
    } as unknown as AuthDependencies;

    await expect(
      checkoutOrganizerPlan(
        deps,
        actor,
        {
          plan_code: "ORGANIZER_PRO",
          payment_method: "CARD",
          card_last4: "4242",
          simulate_outcome: "DECLINED",
        },
        "idem-1",
        "corr-decline",
      ),
    ).rejects.toMatchObject({ status: 402, code: "PAYMENT_DECLINED" });

    expect(userUpdate).not.toHaveBeenCalled();
    expect(auditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "ORGANIZER_CHECKOUT_DECLINED",
          outcome: "REJECTED",
        }),
      }),
    );
  });

  it("activates organizer capability, creates masked receipt, and replays same-plan checkout idempotently", async () => {
    const existingRow = {
      id: "sub-1",
      userId: "user-1",
      planCode: "ORGANIZER_PRO",
      status: "ACTIVE",
      amountInr: 499,
      currency: "INR",
      paymentMethod: "UPI",
      paymentLast4: "de***@upi",
      receiptNumber: "ECC-INV-2026-ABCDEF",
      idempotencyKeyHash: "a".repeat(64),
      workspaceBrandName: "State University",
      defaultSignatoryName: null,
      defaultSignatoryRole: null,
      activatedAt: new Date("2026-12-16T10:00:00Z"),
      updatedAt: new Date("2026-12-16T10:00:00Z"),
    };

    const userUpdate = vi.fn().mockResolvedValue({});
    const auditCreate = vi.fn().mockResolvedValue({});
    const subCreate = vi.fn().mockResolvedValue(existingRow);

    const firstDeps = {
      db: {
        $transaction: async (
          fn: (tx: Record<string, unknown>) => Promise<unknown>,
        ) =>
          fn({
            $queryRaw: vi.fn().mockResolvedValue([{ id: "session-1" }]),
            user: {
              findUniqueOrThrow: vi.fn().mockResolvedValue({
                organizerCapable: false,
                organization: "State University",
              }),
              update: userUpdate,
            },
            organizerSubscription: {
              findUnique: vi.fn().mockResolvedValue(null),
              create: subCreate,
            },
            auditEvent: { create: auditCreate },
          }),
      },
    } as unknown as AuthDependencies;

    const first = await checkoutOrganizerPlan(
      firstDeps,
      actor,
      {
        plan_code: "ORGANIZER_PRO",
        payment_method: "UPI",
        upi_handle: "dean@upi",
        simulate_outcome: "SUCCESS",
      },
      "idem-2",
      "corr-ok",
    );

    expect(first.organizer_capable).toBe(true);
    expect(first.subscription?.receipt_number).toBe("ECC-INV-2026-ABCDEF");
    expect(subCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          paymentMethod: "UPI",
          paymentLast4: "de***@upi",
        }),
      }),
    );
    expect(userUpdate).toHaveBeenCalledTimes(1);
    expect(auditCreate).toHaveBeenCalledTimes(2);

    // Same-plan replay for active organizer returns cleanly without mutating
    const replayDeps = {
      db: {
        $transaction: async (
          fn: (tx: Record<string, unknown>) => Promise<unknown>,
        ) =>
          fn({
            $queryRaw: vi.fn().mockResolvedValue([{ id: "session-1" }]),
            user: {
              findUniqueOrThrow: vi.fn().mockResolvedValue({
                organizerCapable: true,
                organization: "State University",
              }),
              update: userUpdate,
            },
            organizerSubscription: {
              findUnique: vi.fn().mockResolvedValue(existingRow),
              create: vi.fn(),
              update: vi.fn(),
            },
            auditEvent: { create: vi.fn() },
          }),
      },
    } as unknown as AuthDependencies;

    const replayed = await checkoutOrganizerPlan(
      replayDeps,
      actor,
      {
        plan_code: "ORGANIZER_PRO",
        payment_method: "UPI",
        upi_handle: "dean@upi",
        simulate_outcome: "SUCCESS",
      },
      "idem-2",
      "corr-replay",
    );
    expect(replayed.subscription?.receipt_number).toBe("ECC-INV-2026-ABCDEF");
  });

  it("forbids non-organizers from saving workspace brand defaults and persists organizer defaults", async () => {
    expect(
      workspaceDefaultsInput({
        workspace_brand_name: "  Tech Club  ",
        default_signatory_name: "Dr. Alan",
        default_signatory_role: "",
      }),
    ).toEqual({
      workspace_brand_name: "Tech Club",
      default_signatory_name: "Dr. Alan",
      default_signatory_role: null,
    });

    const nonOrgDeps = {
      db: {
        $transaction: async (
          fn: (tx: Record<string, unknown>) => Promise<unknown>,
        ) =>
          fn({
            $queryRaw: vi.fn().mockResolvedValue([{ id: "session-1" }]),
            user: {
              findUniqueOrThrow: vi
                .fn()
                .mockResolvedValue({ organizerCapable: false }),
            },
          }),
      },
    } as unknown as AuthDependencies;

    await expect(
      saveWorkspaceDefaults(
        nonOrgDeps,
        actor,
        {
          workspace_brand_name: "Tech Club",
          default_signatory_name: null,
          default_signatory_role: null,
        },
        "corr-deny",
      ),
    ).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });

    const updatedSub = {
      id: "sub-1",
      userId: "user-1",
      planCode: "ORGANIZER_PRO",
      status: "ACTIVE",
      amountInr: 499,
      currency: "INR",
      paymentMethod: "CARD",
      paymentLast4: "4242",
      receiptNumber: "ECC-INV-2026-123456",
      idempotencyKeyHash: "b".repeat(64),
      workspaceBrandName: "Tech Club",
      defaultSignatoryName: "Dr. Alan",
      defaultSignatoryRole: "Chair",
      activatedAt: new Date("2026-12-16T10:00:00Z"),
      updatedAt: new Date("2026-12-16T10:05:00Z"),
    };
    const orgDeps = {
      db: {
        $transaction: async (
          fn: (tx: Record<string, unknown>) => Promise<unknown>,
        ) =>
          fn({
            $queryRaw: vi.fn().mockResolvedValue([{ id: "session-1" }]),
            user: {
              findUniqueOrThrow: vi
                .fn()
                .mockResolvedValue({ organizerCapable: true }),
            },
            organizerSubscription: {
              findUnique: vi.fn().mockResolvedValue(updatedSub),
              update: vi.fn().mockResolvedValue(updatedSub),
            },
            auditEvent: { create: vi.fn().mockResolvedValue({}) },
          }),
      },
    } as unknown as AuthDependencies;

    const saved = await saveWorkspaceDefaults(
      orgDeps,
      actor,
      {
        workspace_brand_name: "Tech Club",
        default_signatory_name: "Dr. Alan",
        default_signatory_role: "Chair",
      },
      "corr-save",
    );
    expect(saved.subscription?.brand_defaults.workspace_brand_name).toBe(
      "Tech Club",
    );
    expect(saved.subscription?.brand_defaults.default_signatory_role).toBe(
      "Chair",
    );
  });
});
