import { createHash, randomUUID } from "node:crypto";
import { PDFDict, PDFDocument, PDFName, rgb } from "pdf-lib";
import { Prisma, type PrismaClient } from "@prisma/client";
import type { AuthContext, AuthDependencies } from "../auth/http.js";
import { ApiError } from "../auth/errors.js";
import { recordAudit } from "../auth/audit.js";
import { validateManagementEventId } from "../events/management-command.js";
import { staffScope } from "./access.js";
import { objectBody, type CertificateCustomization } from "./contract.js";
import type { RenderInput } from "./pdf.js";

export type StudioAssetKind = "CUSTOM_TEMPLATE" | "SIGNATURE";
export type StudioAssetMime = "image/png" | "image/jpeg" | "application/pdf";

export const SIGNATURE_MAX_BYTES = 524_288; // 512 KiB
export const TEMPLATE_MAX_BYTES = 1_258_291; // 1.2 MiB
const MAX_PIXEL_AREA = 16_000_000;

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function parsePngDimensions(bytes: Buffer): {
  width: number;
  height: number;
} {
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_SIG)) {
    throw new ApiError(400, "VALIDATION", "Invalid PNG file header");
  }
  const ihdrLen = bytes.readUInt32BE(8);
  const ihdrType = bytes.toString("ascii", 12, 16);
  if (ihdrLen !== 13 || ihdrType !== "IHDR") {
    throw new ApiError(400, "VALIDATION", "Invalid PNG image metadata");
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);

  // Walk PNG chunks strictly through IEND to prevent polyglot payloads trailing the image.
  let offset = 8;
  let sawIend = false;
  while (offset + 12 <= bytes.length) {
    const chunkLen = bytes.readUInt32BE(offset);
    const chunkType = bytes.toString("ascii", offset + 4, offset + 8);
    const next = offset + 12 + chunkLen;
    if (next > bytes.length || chunkLen > 0x7fffffff) {
      throw new ApiError(400, "VALIDATION", "Truncated or malformed PNG");
    }
    offset = next;
    if (chunkType === "IEND") {
      sawIend = true;
      break;
    }
  }
  if (!sawIend || offset !== bytes.length) {
    throw new ApiError(
      400,
      "VALIDATION",
      "PNG must end cleanly without trailing data",
    );
  }
  return { width, height };
}

export function parseJpegDimensions(bytes: Buffer): {
  width: number;
  height: number;
} {
  if (
    bytes.length < 4 ||
    bytes[0] !== 0xff ||
    bytes[1] !== 0xd8 ||
    bytes[2] !== 0xff
  ) {
    throw new ApiError(400, "VALIDATION", "Invalid JPEG file header");
  }
  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      throw new ApiError(400, "VALIDATION", "Corrupted JPEG marker sequence");
    }
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) break;
    const marker = bytes[offset++];
    if (marker === 0xd9 || marker === 0xda) break; // EOI or Start of Scan
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) break;
    const segmentLen = bytes.readUInt16BE(offset);
    if (segmentLen < 2 || offset + segmentLen > bytes.length) {
      throw new ApiError(400, "VALIDATION", "Malformed JPEG segment");
    }
    // SOF0, SOF1, SOF2 (Baseline, Extended, Progressive)
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (segmentLen < 7) {
        throw new ApiError(400, "VALIDATION", "Invalid JPEG frame header");
      }
      const height = bytes.readUInt16BE(offset + 3);
      const width = bytes.readUInt16BE(offset + 5);
      return { width, height };
    }
    offset += segmentLen;
  }
  throw new ApiError(400, "VALIDATION", "Could not read JPEG dimensions");
}

export async function sanitizeSinglePagePdf(bytes: Buffer): Promise<{
  bytes: Buffer;
  width: number;
  height: number;
}> {
  const head = bytes.subarray(0, 16).toString("latin1");
  if (!head.startsWith("%PDF-1.")) {
    throw new ApiError(400, "VALIDATION", "Invalid PDF header");
  }
  let src: PDFDocument;
  try {
    src = await PDFDocument.load(bytes, { ignoreEncryption: false });
  } catch {
    throw new ApiError(
      400,
      "VALIDATION",
      "Invalid or password-protected PDF file",
    );
  }
  if (src.isEncrypted || src.getPageCount() !== 1) {
    throw new ApiError(
      400,
      "VALIDATION",
      "Custom PDF templates must be unencrypted single-page documents",
    );
  }
  // Reject PDFs carrying document actions or interactive scripting objects.
  if (
    src.catalog.has(PDFName.of("OpenAction")) ||
    src.catalog.has(PDFName.of("AA")) ||
    src.catalog.has(PDFName.of("AcroForm"))
  ) {
    throw new ApiError(
      400,
      "VALIDATION",
      "Interactive actions and scripts are not allowed in PDF templates",
    );
  }
  const namesDict = src.catalog.lookupMaybe(PDFName.of("Names"), PDFDict);
  if (namesDict) {
    if (
      namesDict.has(PDFName.of("JavaScript")) ||
      namesDict.has(PDFName.of("EmbeddedFiles"))
    ) {
      throw new ApiError(
        400,
        "VALIDATION",
        "Embedded scripts and attachments are not allowed in PDF templates",
      );
    }
  }

  let cleanBytes: Uint8Array;
  let width = 0;
  let height = 0;
  try {
    const cleanDoc = await PDFDocument.create();
    const srcPage = src.getPage(0);
    if (!srcPage.node.Contents()) {
      const { width: sw, height: sh } = srcPage.getSize();
      srcPage.drawRectangle({
        x: 0,
        y: 0,
        width: sw,
        height: sh,
        color: rgb(1, 1, 1),
      });
    }
    const [embedded] = await cleanDoc.embedPdf(src, [0]);
    width = Math.round(embedded.width);
    height = Math.round(embedded.height);
    const dest = cleanDoc.addPage([embedded.width, embedded.height]);
    dest.drawPage(embedded, {
      x: 0,
      y: 0,
      width: embedded.width,
      height: embedded.height,
    });
    cleanBytes = await cleanDoc.save();
  } catch {
    throw new ApiError(
      400,
      "VALIDATION",
      "Could not normalize uploaded PDF template",
    );
  }

  return {
    bytes: Buffer.from(cleanBytes),
    width,
    height,
  };
}

export async function validateAndNormalizeAsset(
  kindRaw: unknown,
  mimeRaw: unknown,
  base64Raw: unknown,
) {
  if (kindRaw !== "CUSTOM_TEMPLATE" && kindRaw !== "SIGNATURE") {
    throw new ApiError(400, "VALIDATION", "Invalid asset kind");
  }
  const kind: StudioAssetKind = kindRaw;
  const allowedMimes: StudioAssetMime[] =
    kind === "SIGNATURE"
      ? ["image/png", "image/jpeg"]
      : ["image/png", "image/jpeg", "application/pdf"];
  if (
    typeof mimeRaw !== "string" ||
    !allowedMimes.includes(mimeRaw as StudioAssetMime)
  ) {
    throw new ApiError(400, "VALIDATION", "Unsupported file format");
  }
  const mimeType = mimeRaw as StudioAssetMime;
  if (typeof base64Raw !== "string") {
    throw new ApiError(400, "VALIDATION", "Asset binary payload is required");
  }
  const cleanB64 = base64Raw.replace(/\s+/g, "");
  if (
    !cleanB64 ||
    cleanB64.length > 1_850_000 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(cleanB64)
  ) {
    throw new ApiError(400, "VALIDATION", "Invalid encoded asset payload");
  }
  let bytes: Buffer = Buffer.from(cleanB64, "base64");
  const maxBytes =
    kind === "SIGNATURE" ? SIGNATURE_MAX_BYTES : TEMPLATE_MAX_BYTES;
  if (bytes.length === 0 || bytes.length > maxBytes) {
    throw new ApiError(
      400,
      "VALIDATION",
      kind === "SIGNATURE"
        ? "Signature must be 512 KB or smaller"
        : "Custom template must be 1.2 MiB or smaller",
    );
  }

  let width = 0;
  let height = 0;
  if (mimeType === "image/png") {
    ({ width, height } = parsePngDimensions(bytes));
  } else if (mimeType === "image/jpeg") {
    ({ width, height } = parseJpegDimensions(bytes));
  } else {
    const sanitized = await sanitizeSinglePagePdf(bytes);
    bytes = sanitized.bytes;
    width = sanitized.width;
    height = sanitized.height;
    if (bytes.length > maxBytes) {
      throw new ApiError(
        400,
        "VALIDATION",
        "Normalized PDF template exceeds 1.2 MiB",
      );
    }
  }

  const minDim = kind === "SIGNATURE" ? 32 : 200;
  const maxDim = kind === "SIGNATURE" ? 2400 : 4500;
  if (
    width < minDim ||
    height < minDim ||
    width > maxDim ||
    height > maxDim ||
    width * height > MAX_PIXEL_AREA
  ) {
    throw new ApiError(
      400,
      "VALIDATION",
      `Asset dimensions must be between ${minDim} and ${maxDim}`,
    );
  }

  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { kind, mimeType, bytes, sha256, width, height };
}

export function studioAssetView(row: {
  id: string;
  kind: string;
  mimeType: string;
  byteLength: number;
  width: number;
  height: number;
  createdAt: Date;
}) {
  return {
    asset_id: row.id,
    kind: row.kind as StudioAssetKind,
    mime_type: row.mimeType as StudioAssetMime,
    byte_length: row.byteLength,
    width: row.width,
    height: row.height,
    created_at: row.createdAt.toISOString(),
  };
}

export async function uploadStudioAsset(
  deps: AuthDependencies,
  actor: AuthContext,
  eventId: string,
  body: unknown,
  correlationId: string,
) {
  validateManagementEventId(eventId);
  const raw = objectBody(body, ["kind", "mime_type", "data_base64"]);
  const validated = await validateAndNormalizeAsset(
    raw.kind,
    raw.mime_type,
    raw.data_base64,
  );

  return deps.db.$transaction(async (tx) => {
    await staffScope(tx, actor, eventId);
    const existing = await tx.certificateStudioAsset.findUnique({
      where: {
        eventId_kind_sha256: {
          eventId,
          kind: validated.kind,
          sha256: validated.sha256,
        },
      },
      select: {
        id: true,
        kind: true,
        mimeType: true,
        byteLength: true,
        width: true,
        height: true,
        createdAt: true,
      },
    });
    if (existing) {
      return { status: 200, asset: studioAssetView(existing) };
    }
    const created = await tx.certificateStudioAsset.create({
      data: {
        id: randomUUID(),
        eventId,
        uploadedByUserId: actor.userId,
        kind: validated.kind,
        mimeType: validated.mimeType,
        sha256: validated.sha256,
        byteLength: validated.bytes.length,
        width: validated.width,
        height: validated.height,
        bytes: Uint8Array.from(validated.bytes),
      },
      select: {
        id: true,
        kind: true,
        mimeType: true,
        byteLength: true,
        width: true,
        height: true,
        createdAt: true,
      },
    });
    await recordAudit(tx, {
      actorKind: "ACCOUNT",
      actorUserId: actor.userId,
      eventId,
      action: "CERTIFICATE_STUDIO_ASSET_UPLOADED",
      outcome: "SUCCESS",
      correlationId,
      metadata: {
        asset_id: created.id,
        kind: created.kind,
        mime_type: created.mimeType,
        byte_length: created.byteLength,
      },
    });
    return { status: 201, asset: studioAssetView(created) };
  });
}

export async function listStudioAssets(
  deps: AuthDependencies,
  actor: AuthContext,
  eventId: string,
  kindQuery: unknown,
) {
  validateManagementEventId(eventId);
  let kind: StudioAssetKind | undefined;
  if (kindQuery !== undefined) {
    if (kindQuery !== "CUSTOM_TEMPLATE" && kindQuery !== "SIGNATURE") {
      throw new ApiError(400, "VALIDATION", "Invalid asset kind filter");
    }
    kind = kindQuery;
  }
  return deps.db.$transaction(async (tx) => {
    await staffScope(tx, actor, eventId);
    const rows = await tx.certificateStudioAsset.findMany({
      where: { eventId, ...(kind ? { kind } : {}) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 30,
      select: {
        id: true,
        kind: true,
        mimeType: true,
        byteLength: true,
        width: true,
        height: true,
        createdAt: true,
      },
    });
    return rows.map(studioAssetView);
  });
}

export async function readStudioAssetBytes(
  deps: AuthDependencies,
  actor: AuthContext,
  eventId: string,
  assetId: string,
) {
  validateManagementEventId(eventId);
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      assetId,
    )
  ) {
    throw new ApiError(404, "ASSET_NOT_FOUND", "Asset not found");
  }
  return deps.db.$transaction(async (tx) => {
    await staffScope(tx, actor, eventId);
    const row = await tx.certificateStudioAsset.findFirst({
      where: { id: assetId.toLowerCase(), eventId },
      select: { mimeType: true, bytes: true, sha256: true },
    });
    if (!row) throw new ApiError(404, "ASSET_NOT_FOUND", "Asset not found");
    return row;
  });
}

export async function deleteStudioAsset(
  deps: AuthDependencies,
  actor: AuthContext,
  eventId: string,
  assetId: string,
  correlationId: string,
) {
  validateManagementEventId(eventId);
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      assetId,
    )
  ) {
    throw new ApiError(404, "ASSET_NOT_FOUND", "Asset not found");
  }
  const normalizedId = assetId.toLowerCase();
  return deps.db.$transaction(async (tx) => {
    await staffScope(tx, actor, eventId);
    const row = await tx.certificateStudioAsset.findFirst({
      where: { id: normalizedId, eventId },
      select: { id: true, kind: true, mimeType: true },
    });
    if (!row) {
      throw new ApiError(404, "ASSET_NOT_FOUND", "Asset not found");
    }

    const assetFilter = [
      {
        customization: {
          path: ["custom_template_asset_id"],
          equals: normalizedId,
        },
      },
      {
        customization: {
          path: ["signature_asset_id"],
          equals: normalizedId,
        },
      },
    ];
    const [certRef, workRef, batchRef] = await Promise.all([
      tx.certificate.findFirst({
        where: { eventId, OR: assetFilter },
        select: { id: true },
      }),
      tx.certificateIssueWork.findFirst({
        where: { eventId, OR: assetFilter },
        select: { id: true },
      }),
      tx.certificateBatch.findFirst({
        where: { eventId, OR: assetFilter },
        select: { id: true },
      }),
    ]);

    if (certRef || workRef || batchRef) {
      throw new ApiError(
        409,
        "ASSET_IN_USE",
        "This asset is referenced by an issued or queued certificate and cannot be removed",
      );
    }

    await tx.certificateStudioAsset.delete({
      where: { id: normalizedId },
    });

    await recordAudit(tx, {
      actorKind: "ACCOUNT",
      actorUserId: actor.userId,
      eventId,
      action: "CERTIFICATE_STUDIO_ASSET_DELETED",
      outcome: "SUCCESS",
      correlationId,
      metadata: {
        asset_id: normalizedId,
        kind: row.kind,
        mime_type: row.mimeType,
      },
    });

    return { deleted: true, asset_id: normalizedId };
  });
}

export async function resolveStudioRenderAssets(
  db: PrismaClient | Prisma.TransactionClient,
  eventId: string,
  customization?: CertificateCustomization | null,
): Promise<{
  signatureAsset?: RenderInput["signatureAsset"];
  customTemplateAsset?: RenderInput["customTemplateAsset"];
}> {
  if (!customization) return {};
  const sigId = customization.signature_asset_id ?? null;
  const tplId = customization.custom_template_asset_id ?? null;
  if (!sigId && !tplId) return {};

  let signatureAsset: RenderInput["signatureAsset"];
  let customTemplateAsset: RenderInput["customTemplateAsset"];

  if (sigId) {
    const row = await db.certificateStudioAsset.findFirst({
      where: { id: sigId, eventId, kind: "SIGNATURE" },
      select: { mimeType: true, bytes: true, width: true, height: true },
    });
    if (!row) {
      throw new ApiError(
        400,
        "VALIDATION",
        "Referenced signature asset is unavailable for this event",
        { details: { field: "signature_asset_id" } },
      );
    }
    signatureAsset = {
      mimeType: row.mimeType as "image/png" | "image/jpeg",
      bytes: new Uint8Array(row.bytes),
      width: row.width,
      height: row.height,
    };
  }

  if (tplId) {
    const row = await db.certificateStudioAsset.findFirst({
      where: { id: tplId, eventId, kind: "CUSTOM_TEMPLATE" },
      select: { mimeType: true, bytes: true, width: true, height: true },
    });
    if (!row) {
      throw new ApiError(
        400,
        "VALIDATION",
        "Referenced custom template asset is unavailable for this event",
        { details: { field: "custom_template_asset_id" } },
      );
    }
    customTemplateAsset = {
      mimeType: row.mimeType as StudioAssetMime,
      bytes: new Uint8Array(row.bytes),
      width: row.width,
      height: row.height,
    };
  }

  return { signatureAsset, customTemplateAsset };
}
