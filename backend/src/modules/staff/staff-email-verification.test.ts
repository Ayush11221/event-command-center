import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { OtpService } from "../auth/otp.js";

interface MemContact {
  id: string;
  userId: string;
  type: "EMAIL" | "PHONE";
  lookupHash: string;
  encrypted: string;
  verifiedAt: Date;
}

interface MemChallenge {
  id: string;
  contactType: "EMAIL" | "PHONE";
  contactLookupHash: string;
  purpose: "ACCOUNT" | "GUEST_OWNERSHIP";
  contextEventId: string | null;
  codeHash: string;
  attempts: number;
  createdAt: Date;
  expiresAt: Date;
  lastSentAt: Date;
  deliveredAt: Date | null;
  consumedAt: Date | null;
  lockedAt: Date | null;
}

function createMemoryHarness() {
  const users: Array<{ id: string; organizerCapable: boolean }> = [];
  const contacts: MemContact[] = [];
  const challenges: MemChallenge[] = [];
  const sessions: unknown[] = [];
  const audits: Array<{ action: string; eventId?: string; outcome: string }> =
    [];
  const sent: Array<{ type: string; value: string; code: string }> = [];

  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => {
      const sql = strings.join(" ");
      if (sql.includes("clock_timestamp")) return [{ now: new Date() }];
      if (sql.includes("OtpRateLimitBucket")) return [{ count: 1 }];
      return [{ locked: "1" }];
    },
    $executeRaw: async () => 0,
    otpRateLimitBucket: {
      findUnique: async () => null,
      upsert: async () => ({ count: 1 }),
    },
    verifiedContact: {
      findUnique: async ({
        where,
      }: {
        where: { type_lookupHash: { type: string; lookupHash: string } };
      }) => {
        const hit = contacts.find(
          (c) =>
            c.type === where.type_lookupHash.type &&
            c.lookupHash === where.type_lookupHash.lookupHash,
        );
        return hit ? { ...hit } : null;
      },
      create: async ({ data }: { data: Omit<MemContact, "id"> }) => {
        const row: MemContact = { id: randomUUID(), ...data };
        contacts.push(row);
        return row;
      },
    },
    otpChallenge: {
      findFirst: async ({
        where,
      }: {
        where: { contactType: string; contactLookupHash: string };
      }) => {
        const list = challenges
          .filter(
            (c) =>
              c.contactType === where.contactType &&
              c.contactLookupHash === where.contactLookupHash,
          )
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return list[0] ? { ...list[0] } : null;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: {
          contactType: string;
          contactLookupHash: string;
          consumedAt: null;
        };
        data: { consumedAt: Date };
      }) => {
        let count = 0;
        for (const c of challenges) {
          if (
            c.contactType === where.contactType &&
            c.contactLookupHash === where.contactLookupHash &&
            c.consumedAt === null
          ) {
            c.consumedAt = data.consumedAt;
            count++;
          }
        }
        return { count };
      },
      create: async ({ data }: { data: Partial<MemChallenge> & { id: string } }) => {
        const row: MemChallenge = {
          contactType: data.contactType!,
          contactLookupHash: data.contactLookupHash!,
          purpose: data.purpose!,
          contextEventId: data.contextEventId ?? null,
          codeHash: data.codeHash!,
          attempts: data.attempts ?? 0,
          createdAt: data.createdAt ?? new Date(),
          expiresAt: data.expiresAt!,
          lastSentAt: data.lastSentAt!,
          deliveredAt: null,
          consumedAt: data.consumedAt ?? null,
          lockedAt: null,
          id: data.id,
        };
        challenges.push(row);
        return row;
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<MemChallenge>;
      }) => {
        const row = challenges.find((c) => c.id === where.id)!;
        Object.assign(row, data);
        return row;
      },
    },
    user: {
      create: async ({
        data,
      }: {
        data: { organizerCapable?: boolean };
      }) => {
        const row = {
          id: randomUUID(),
          organizerCapable: Boolean(data.organizerCapable),
        };
        users.push(row);
        return row;
      },
    },
    session: {
      create: async (args: unknown) => {
        sessions.push(args);
        return {};
      },
    },
    auditEvent: {
      create: async ({
        data,
      }: {
        data: { action: string; eventId?: string; outcome: string };
      }) => {
        audits.push(data);
        return data;
      },
    },
  };

  const db = {
    $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx),
  };

  const config = {
    databaseUrl: "",
    jwtSecret: Buffer.alloc(32, 11),
    contactKey: Buffer.alloc(32, 22),
    otpKey: Buffer.alloc(32, 33),
    cookieSecure: false,
  };

  const otp = new OtpService(db as never, config, {
    available: () => true,
    send: async (type, value, code) => {
      sent.push({ type, value, code });
    },
  });

  return { otp, users, contacts, challenges, sessions, audits, sent };
}

describe("Staff inline email OTP verification", () => {
  const actorUserId = "11111111-1111-4111-8111-111111111111";
  const eventA = "22222222-2222-4222-8222-222222222222";
  const eventB = "33333333-3333-4333-8333-333333333333";

  it("verifies an unverified team member OTP cleanly without creating a login session or granting organizer capability", async () => {
    const h = createMemoryHarness();
    const email = "Volunteer.One@College.edu";

    const req = await h.otp.requestStaffEmailVerification(
      email,
      eventA,
      actorUserId,
      "corr-1",
    );
    expect(req.status).toBe("pending");
    if (req.status !== "pending") throw new Error("expected pending");
    await req.deliver();

    expect(h.sent).toHaveLength(1);
    const code = h.sent[0]!.code;

    // Cross-purpose login check: staff OTP must NOT log in via normal OtpService.verify (contextEventId: null)
    await expect(
      h.otp.verify("ACCOUNT", "EMAIL", email, code, "corr-login"),
    ).rejects.toMatchObject({ status: 401, code: "INVALID_PROOF" });

    // Cross-event check: OTP requested for eventA must fail on eventB
    await expect(
      h.otp.confirmStaffEmailVerification(
        email,
        code,
        eventB,
        actorUserId,
        "corr-wrong-ev",
      ),
    ).rejects.toMatchObject({ status: 401, code: "INVALID_PROOF" });

    // Correct confirmation succeeds, provisions non-organizer User + VerifiedContact, and creates zero sessions
    const verified = await h.otp.confirmStaffEmailVerification(
      email,
      code,
      eventA,
      actorUserId,
      "corr-confirm",
    );
    expect(verified.email).toBe("volunteer.one@college.edu");
    expect(h.users).toHaveLength(1);
    expect(h.users[0]!.organizerCapable).toBe(false);
    expect(h.contacts).toHaveLength(1);
    expect(h.sessions).toHaveLength(0);
    expect(
      h.audits.some(
        (a) => a.action === "STAFF_EMAIL_VERIFIED" && a.eventId === eventA,
      ),
    ).toBe(true);

    // Repeating request now returns already_verified without sending an email
    const repeat = await h.otp.requestStaffEmailVerification(
      email,
      eventA,
      actorUserId,
      "corr-2",
    );
    expect(repeat).toEqual({
      status: "already_verified",
      account: verified,
    });
    expect(h.sent).toHaveLength(1);
  });

  it("enforces delivery gate, resend cooldown, 5-attempt lockout, and self-assignment rejection", async () => {
    const h = createMemoryHarness();

    // Self-assignment rejected on request when contact already belongs to actor
    const selfReq = await h.otp.requestStaffEmailVerification(
      "self@college.edu",
      eventA,
      "99999999-9999-4999-8999-999999999999",
      "corr-s",
    );
    if (selfReq.status !== "pending") throw new Error("expected pending");
    await selfReq.deliver();
    const selfVerified = await h.otp.confirmStaffEmailVerification(
      "self@college.edu",
      h.sent[0]!.code,
      eventA,
      "99999999-9999-4999-8999-999999999999",
      "corr-s2",
    );
    await expect(
      h.otp.requestStaffEmailVerification(
        "self@college.edu",
        eventA,
        selfVerified.user_id,
        "corr-s3",
      ),
    ).rejects.toMatchObject({ status: 403, code: "SELF_ASSIGNMENT" });

    // Undelivered OTP cannot be verified
    const fresh = await h.otp.requestStaffEmailVerification(
      "newmember@college.edu",
      eventA,
      actorUserId,
      "corr-n1",
    );
    expect(fresh.status).toBe("pending");

    // Cooldown triggers 429 before 60s
    await expect(
      h.otp.requestStaffEmailVerification(
        "newmember@college.edu",
        eventA,
        actorUserId,
        "corr-n2",
      ),
    ).rejects.toMatchObject({ status: 429, code: "RATE_LIMITED" });

    if (fresh.status !== "pending") throw new Error("expected pending");
    await fresh.deliver();

    // Wrong code 5 times locks challenge with 429 RATE_LIMITED
    for (let i = 0; i < 4; i++) {
      await expect(
        h.otp.confirmStaffEmailVerification(
          "newmember@college.edu",
          "000000",
          eventA,
          actorUserId,
          `corr-fail-${i}`,
        ),
      ).rejects.toMatchObject({ status: 401, code: "INVALID_PROOF" });
    }
    await expect(
      h.otp.confirmStaffEmailVerification(
        "newmember@college.edu",
        "000000",
        eventA,
        actorUserId,
        "corr-lock",
      ),
    ).rejects.toMatchObject({ status: 429, code: "RATE_LIMITED" });

    // Invalid input validation
    await expect(
      h.otp.confirmStaffEmailVerification(
        "newmember@college.edu",
        "12ab",
        eventA,
        actorUserId,
        "corr-bad-code",
      ),
    ).rejects.toMatchObject({ status: 400, code: "VALIDATION" });
  });
});
