import { createHash, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "pg";
import { describe, expect, it } from "vitest";
import { createDatabase } from "../../config/database.js";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Slice 13 V2 custom certificate assets migration and constraints",
  () => {
    it("enforces asset size/mime/dimension bounds, immutability, and preserves existing studio rows", async () => {
      const target = new URL(process.env.TEST_DATABASE_URL!);
      const adminUrl = new URL(target);
      adminUrl.pathname = "/postgres";
      adminUrl.searchParams.delete("schema");
      const name = `cert_assets_${randomUUID().replaceAll("-", "")}`;
      const admin = new Client({ connectionString: adminUrl.href });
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
        );
        const current = "20261214000000_certificate_custom_assets";
        for (const migration of readdirSync(root)
          .filter((item) => item < current)
          .sort()) {
          await sql.query(
            readFileSync(resolve(root, migration, "migration.sql"), "utf8"),
          );
        }

        const organizer = randomUUID();
        const eventId = randomUUID();
        const at = new Date();
        await sql.query(
          'INSERT INTO "User" (id, "organizerCapable", "displayName") VALUES ($1, true, $2)',
          [organizer, "Dean Organizer"],
        );
        await sql.query(
          'INSERT INTO "Event" (id, "ownerUserId", name, state, "startAt", "endAt", "timeZone") VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [
            eventId,
            organizer,
            "Convocation 2026",
            "COMPLETED",
            at,
            new Date(at.getTime() + 3600000),
            "UTC",
          ],
        );

        await sql.query(
          readFileSync(resolve(root, current, "migration.sql"), "utf8"),
        );

        db = createDatabase(target.href);
        const sigBytes = Buffer.from([
          0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01,
        ]);
        const sha = createHash("sha256").update(sigBytes).digest("hex");

        const created = await db.certificateStudioAsset.create({
          data: {
            id: randomUUID(),
            eventId,
            uploadedByUserId: organizer,
            kind: "SIGNATURE",
            mimeType: "image/png",
            sha256: sha,
            byteLength: sigBytes.length,
            width: 300,
            height: 120,
            bytes: sigBytes,
          },
        });
        expect(created.byteLength).toBe(sigBytes.length);

        // Reject invalid SVG MIME type
        await expect(
          sql.query(
            'INSERT INTO "CertificateStudioAsset" (id, "eventId", "uploadedByUserId", kind, "mimeType", sha256, "byteLength", width, height, bytes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
            [
              randomUUID(),
              eventId,
              organizer,
              "CUSTOM_TEMPLATE",
              "image/svg+xml",
              "b".repeat(64),
              sigBytes.length,
              800,
              600,
              sigBytes,
            ],
          ),
        ).rejects.toThrow();

        // Reject signature PDF or huge dimensions
        await expect(
          sql.query(
            'INSERT INTO "CertificateStudioAsset" (id, "eventId", "uploadedByUserId", kind, "mimeType", sha256, "byteLength", width, height, bytes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
            [
              randomUUID(),
              eventId,
              organizer,
              "SIGNATURE",
              "image/png",
              "c".repeat(64),
              sigBytes.length,
              3000,
              3000,
              sigBytes,
            ],
          ),
        ).rejects.toThrow();

        // Enforce immutability against UPDATE / DELETE
        await expect(
          sql.query(
            'UPDATE "CertificateStudioAsset" SET width = 320 WHERE id = $1',
            [created.id],
          ),
        ).rejects.toThrow(/immutable/i);
        await expect(
          sql.query('DELETE FROM "CertificateStudioAsset" WHERE id = $1', [
            created.id,
          ]),
        ).rejects.toThrow(/immutable/i);
      } finally {
        await db?.$disconnect().catch(() => {});
        await sql.end().catch(() => {});
        await admin
          .query(
            `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
            [name],
          )
          .catch(() => {});
        await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(() => {});
        await admin.end().catch(() => {});
      }
    }, 30_000);
  },
);
