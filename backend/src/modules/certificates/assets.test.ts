import { deflateSync } from "node:zlib";
import { PDFDocument, PDFName } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import type { AuthContext, AuthDependencies } from "../auth/http.js";
import * as auditMod from "../auth/audit.js";
import * as accessMod from "./access.js";
import { deleteStudioAsset, validateAndNormalizeAsset } from "./assets.js";

vi.mock("./access.js", async (orig) => ({
  ...(await orig<typeof import("./access.js")>()),
  staffScope: vi.fn(),
}));

vi.mock("../auth/audit.js", async (orig) => ({
  ...(await orig<typeof import("../auth/audit.js")>()),
  recordAudit: vi.fn(),
}));

function crc32(buf: Buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

export function makeSyntheticPng(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  // Minimal compressed scanline data for unit rendering/validation
  const rowStride = 1 + Math.min(width, 400) * 4;
  const rows = Buffer.alloc(rowStride);
  rows[0] = 0;
  rows[1] = 20;
  rows[2] = 30;
  rows[3] = 45;
  rows[4] = 255;
  const idat = deflateSync(Buffer.alloc(height * (1 + width * 4), 255));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("Certificate Studio asset upload validation & PDF sanitization", () => {
  it("accepts clean PNG signatures and rejects SVG, HTML polyglots, and pixel bombs", async () => {
    const validSig = makeSyntheticPng(220, 80);
    const ok = await validateAndNormalizeAsset(
      "SIGNATURE",
      "image/png",
      validSig.toString("base64"),
    );
    expect(ok.width).toBe(220);
    expect(ok.height).toBe(80);
    expect(ok.kind).toBe("SIGNATURE");

    // Reject SVG XSS
    await expect(
      validateAndNormalizeAsset(
        "SIGNATURE",
        "image/svg+xml",
        Buffer.from("<svg onload=alert(1)/>").toString("base64"),
      ),
    ).rejects.toMatchObject({ status: 400, code: "VALIDATION" });

    // Reject PNG + trailing HTML polyglot after IEND
    const polyglot = Buffer.concat([
      validSig,
      Buffer.from("<script>alert(1)</script>"),
    ]);
    await expect(
      validateAndNormalizeAsset(
        "SIGNATURE",
        "image/png",
        polyglot.toString("base64"),
      ),
    ).rejects.toMatchObject({ status: 400, code: "VALIDATION" });

    // Reject oversized IHDR pixel-bomb dimensions without allocating pixel buffer
    const bombIhdr = Buffer.alloc(13);
    bombIhdr.writeUInt32BE(4200, 0);
    bombIhdr.writeUInt32BE(4200, 4);
    bombIhdr[8] = 8;
    bombIhdr[9] = 6;
    const bombPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk("IHDR", bombIhdr),
      pngChunk("IEND", Buffer.alloc(0)),
    ]);
    await expect(
      validateAndNormalizeAsset(
        "CUSTOM_TEMPLATE",
        "image/png",
        bombPng.toString("base64"),
      ),
    ).rejects.toMatchObject({ status: 400, code: "VALIDATION" });
  });

  it("sanitizes single-page PDF templates and rejects multi-page or scripted PDFs", async () => {
    const onePage = await PDFDocument.create();
    onePage.addPage([841.89, 595.28]);
    const cleanPdf = Buffer.from(await onePage.save());
    const stored = await validateAndNormalizeAsset(
      "CUSTOM_TEMPLATE",
      "application/pdf",
      cleanPdf.toString("base64"),
    );
    expect(stored.mimeType).toBe("application/pdf");
    expect(stored.width).toBe(842);
    expect(stored.height).toBe(595);

    // Reject multi-page PDF
    const twoPages = await PDFDocument.create();
    twoPages.addPage([841.89, 595.28]);
    twoPages.addPage([841.89, 595.28]);
    const multiBytes = Buffer.from(await twoPages.save());
    await expect(
      validateAndNormalizeAsset(
        "CUSTOM_TEMPLATE",
        "application/pdf",
        multiBytes.toString("base64"),
      ),
    ).rejects.toMatchObject({ status: 400, code: "VALIDATION" });

    // Reject OpenAction / AcroForm triggers in PDF catalog
    const activePdf = await PDFDocument.create();
    activePdf.addPage([841.89, 595.28]);
    activePdf.catalog.set(PDFName.of("OpenAction"), activePdf.context.obj({}));
    const activeBytes = Buffer.from(await activePdf.save());
    await expect(
      validateAndNormalizeAsset(
        "CUSTOM_TEMPLATE",
        "application/pdf",
        activeBytes.toString("base64"),
      ),
    ).rejects.toMatchObject({ status: 400, code: "VALIDATION" });
  });
});

describe("deleteStudioAsset", () => {
  const eventId = "11111111-1111-4111-8111-111111111111";
  const assetId = "22222222-2222-4222-8222-222222222222";
  const actor: AuthContext = {
    userId: "33333333-3333-4333-8333-333333333333",
    sessionId: "44444444-4444-4444-8444-444444444444",
  };

  function makeDeps(tx: Record<string, unknown>) {
    return {
      db: {
        $transaction: async (fn: (client: unknown) => Promise<unknown>) =>
          fn(tx),
      },
    } as unknown as AuthDependencies;
  }

  it("deletes an unreferenced asset and records audit event", async () => {
    vi.mocked(accessMod.staffScope).mockResolvedValue({ event: {} as never });
    vi.mocked(auditMod.recordAudit).mockResolvedValue(undefined as never);

    const deleteMock = vi.fn().mockResolvedValue({ id: assetId });
    const tx = {
      certificateStudioAsset: {
        findFirst: vi.fn().mockResolvedValue({
          id: assetId,
          kind: "CUSTOM_TEMPLATE",
          mimeType: "image/png",
        }),
        delete: deleteMock,
      },
      certificate: { findFirst: vi.fn().mockResolvedValue(null) },
      certificateIssueWork: { findFirst: vi.fn().mockResolvedValue(null) },
      certificateBatch: { findFirst: vi.fn().mockResolvedValue(null) },
    };

    const result = await deleteStudioAsset(
      makeDeps(tx),
      actor,
      eventId,
      assetId,
      "corr-delete-1",
    );

    expect(result).toEqual({ deleted: true, asset_id: assetId });
    expect(deleteMock).toHaveBeenCalledWith({ where: { id: assetId } });
    expect(auditMod.recordAudit).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: "CERTIFICATE_STUDIO_ASSET_DELETED",
        eventId,
        outcome: "SUCCESS",
        correlationId: "corr-delete-1",
      }),
    );
  });

  it("rejects deletion with 409 ASSET_IN_USE when referenced by a certificate, work item, or batch", async () => {
    vi.mocked(accessMod.staffScope).mockResolvedValue({ event: {} as never });

    for (const refTarget of [
      "certificate",
      "certificateIssueWork",
      "certificateBatch",
    ] as const) {
      const deleteMock = vi.fn();
      const tx = {
        certificateStudioAsset: {
          findFirst: vi.fn().mockResolvedValue({
            id: assetId,
            kind: "CUSTOM_TEMPLATE",
            mimeType: "image/png",
          }),
          delete: deleteMock,
        },
        certificate: {
          findFirst: vi
            .fn()
            .mockResolvedValue(
              refTarget === "certificate" ? { id: "ref-1" } : null,
            ),
        },
        certificateIssueWork: {
          findFirst: vi
            .fn()
            .mockResolvedValue(
              refTarget === "certificateIssueWork" ? { id: "ref-2" } : null,
            ),
        },
        certificateBatch: {
          findFirst: vi
            .fn()
            .mockResolvedValue(
              refTarget === "certificateBatch" ? { id: "ref-3" } : null,
            ),
        },
      };

      await expect(
        deleteStudioAsset(makeDeps(tx), actor, eventId, assetId, "corr-in-use"),
      ).rejects.toMatchObject({ status: 409, code: "ASSET_IN_USE" });
      expect(deleteMock).not.toHaveBeenCalled();
    }
  });

  it("rejects invalid UUIDs and missing assets with 404 ASSET_NOT_FOUND", async () => {
    vi.mocked(accessMod.staffScope).mockResolvedValue({ event: {} as never });

    const tx = {
      certificateStudioAsset: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };

    await expect(
      deleteStudioAsset(makeDeps(tx), actor, eventId, "not-a-uuid", "corr-bad"),
    ).rejects.toMatchObject({ status: 404, code: "ASSET_NOT_FOUND" });

    await expect(
      deleteStudioAsset(makeDeps(tx), actor, eventId, assetId, "corr-missing"),
    ).rejects.toMatchObject({ status: 404, code: "ASSET_NOT_FOUND" });
  });
});
