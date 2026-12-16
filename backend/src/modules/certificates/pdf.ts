import { PDFDocument, rgb, degrees, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import QRCode from "qrcode";
import { ApiError } from "../auth/errors.js";
import {
  DEFAULT_CUSTOM_OVERLAY_FIELDS,
  PDF_LIMIT,
  issueDate,
  type CertificateCustomization,
  type CustomOverlayField,
  type CustomOverlayFieldKey,
  type Selection,
} from "./contract.js";
import { loadFontBytes } from "./font-catalog.js";
import { findTemplate } from "./template-catalog.js";

export interface RenderAssetBinary {
  mimeType: "image/png" | "image/jpeg" | "application/pdf";
  bytes: Uint8Array;
  width: number;
  height: number;
}

export interface RenderInput extends Selection {
  recipientName: string;
  eventName: string;
  eventStartAt: string;
  eventTimeZone: string;
  issuedAt: string;
  certificateNumber: string;
  preview: boolean;
  customization?: CertificateCustomization;
  signatureAsset?: Omit<RenderAssetBinary, "mimeType"> & {
    mimeType: "image/png" | "image/jpeg";
  };
  customTemplateAsset?: RenderAssetBinary;
}

function hexToRgb(hex: string) {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return rgb(r, g, b);
}

function interpolateBody(
  template: string,
  eventName: string,
  formattedDate: string,
) {
  return template
    .replaceAll("{{event_name}}", eventName)
    .replaceAll("{{event_date}}", formattedDate);
}

function assertRenderable(
  font: PDFFont,
  fkFont: ReturnType<typeof fontkit.create>,
  checks: readonly [field: string, text: string][],
) {
  for (const [field, text] of checks) {
    const clean = text.replaceAll("\n", " ");
    try {
      for (const ch of clean) {
        const cp = ch.codePointAt(0)!;
        if (!fkFont.hasGlyphForCodePoint(cp)) {
          throw new Error("Missing glyph");
        }
      }
      font.encodeText(clean);
    } catch {
      throw new ApiError(
        422,
        field === "recipient_name" ? "NAME_NOT_RENDERABLE" : "VALIDATION",
        "Certificate text cannot be rendered",
        { details: { field } },
      );
    }
  }
}

function drawQrBadge(
  page: PDFPage,
  certificateNumber: string,
  qrX: number,
  qrY: number,
  badgeSize: number,
  borderColor: ReturnType<typeof rgb>,
  ink: ReturnType<typeof rgb>,
) {
  const qrPayload =
    certificateNumber === "PREVIEW"
      ? "https://event-command-center.invalid/preview"
      : `cert:${certificateNumber}`;
  const qr = QRCode.create(qrPayload, { errorCorrectionLevel: "M" });
  const count = qr.modules.size;
  const cell = badgeSize / count;
  page.drawRectangle({
    x: qrX - 5,
    y: qrY - 5,
    width: badgeSize + 10,
    height: badgeSize + 10,
    color: rgb(1, 1, 1),
    borderWidth: 0.6,
    borderColor,
  });
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.modules.get(r, c)) {
        page.drawRectangle({
          x: qrX + c * cell,
          y: qrY + (count - 1 - r) * cell,
          width: cell + 0.15,
          height: cell + 0.15,
          color: ink,
        });
      }
    }
  }
}

async function drawSignatureAssetImage(
  doc: PDFDocument,
  page: PDFPage,
  sigAsset: NonNullable<RenderInput["signatureAsset"]>,
  centerX: number,
  bottomY: number,
  maxW = 132,
  maxH = 40,
) {
  const embedded =
    sigAsset.mimeType === "image/png"
      ? await doc.embedPng(sigAsset.bytes)
      : await doc.embedJpg(sigAsset.bytes);
  const scale = Math.min(maxW / embedded.width, maxH / embedded.height, 1);
  const w = embedded.width * scale;
  const h = embedded.height * scale;
  page.drawImage(embedded, {
    x: centerX - w / 2,
    y: bottomY,
    width: w,
    height: h,
  });
}

function wrapTextLines(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
  maxLines: number,
) {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        if (font.widthOfTextAtSize(word, size) <= maxWidth) {
          current = word;
        } else {
          // Break oversized single word proportionally
          let chunk = "";
          for (const ch of word) {
            if (chunk && font.widthOfTextAtSize(chunk + ch, size) > maxWidth) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        }
      }
    }
    if (current) lines.push(current);
  }
  return lines.slice(0, maxLines);
}

async function renderCustomDocument(
  doc: PDFDocument,
  regularFont: PDFFont,
  boldFont: PDFFont,
  fkRegular: ReturnType<typeof fontkit.create>,
  fkBold: ReturnType<typeof fontkit.create>,
  input: RenderInput,
  eventDateStr: string,
  issueDateStr: string,
) {
  const bgAsset = input.customTemplateAsset;
  if (!bgAsset) {
    throw new ApiError(
      400,
      "VALIDATION",
      "Custom certificate template asset is required",
      { details: { field: "custom_template_asset_id" } },
    );
  }

  const layout = input.customization?.custom_layout;
  const orient = layout?.orientation ?? "auto";
  const landscape =
    orient === "landscape"
      ? true
      : orient === "portrait"
        ? false
        : bgAsset.width >= bgAsset.height;
  const pageW = landscape ? 841.89 : 595.28;
  const pageH = landscape ? 595.28 : 841.89;

  const mergedFields: Record<
    CustomOverlayFieldKey,
    Required<CustomOverlayField>
  > = {
    recipient_name: {
      ...DEFAULT_CUSTOM_OVERLAY_FIELDS.recipient_name,
      ...layout?.fields?.recipient_name,
    },
    title: {
      ...DEFAULT_CUSTOM_OVERLAY_FIELDS.title,
      ...layout?.fields?.title,
    },
    subtitle: {
      ...DEFAULT_CUSTOM_OVERLAY_FIELDS.subtitle,
      ...layout?.fields?.subtitle,
    },
    body: {
      ...DEFAULT_CUSTOM_OVERLAY_FIELDS.body,
      ...layout?.fields?.body,
    },
    issuer: {
      ...DEFAULT_CUSTOM_OVERLAY_FIELDS.issuer,
      ...layout?.fields?.issuer,
    },
    signatory: {
      ...DEFAULT_CUSTOM_OVERLAY_FIELDS.signatory,
      ...layout?.fields?.signatory,
    },
    issued_at: {
      ...DEFAULT_CUSTOM_OVERLAY_FIELDS.issued_at,
      ...layout?.fields?.issued_at,
    },
    certificate_number: {
      ...DEFAULT_CUSTOM_OVERLAY_FIELDS.certificate_number,
      ...layout?.fields?.certificate_number,
    },
    qr_seal: {
      ...DEFAULT_CUSTOM_OVERLAY_FIELDS.qr_seal,
      ...layout?.fields?.qr_seal,
    },
  };

  const titleText = input.customization?.title ?? "Certificate of Achievement";
  const subtitleText =
    input.customization?.subtitle ?? "THIS IS TO CERTIFY THAT";
  const bodyRaw =
    input.customization?.body ??
    "has successfully participated in {{event_name}} held on {{event_date}}.";
  const bodyText = interpolateBody(bodyRaw, input.eventName, eventDateStr);
  const issuerText = input.customization?.issuer ?? "Event Command Center";
  const signatoryName = input.customization?.signatory_name ?? null;
  const signatoryRole = input.customization?.signatory_role ?? null;

  type EmbeddedFontPair = {
    pdfFont: PDFFont;
    fkFont: ReturnType<typeof fontkit.create>;
  };
  const fontCache = new Map<string, EmbeddedFontPair>([
    [`${input.font_id}:normal`, { pdfFont: regularFont, fkFont: fkRegular }],
    [`${input.font_id}:bold`, { pdfFont: boldFont, fkFont: fkBold }],
  ]);

  const resolveFontByIdAndWeight = async (
    rawFontId: string | undefined,
    weight: "normal" | "bold",
  ): Promise<EmbeddedFontPair> => {
    const effectiveId =
      rawFontId && rawFontId.trim().length > 0
        ? rawFontId.trim()
        : input.font_id;
    const cacheKey = `${effectiveId}:${weight}`;
    const hit = fontCache.get(cacheKey);
    if (hit) return hit;

    const { regularBytes: rb, boldBytes: bb } = loadFontBytes(effectiveId);
    const fkReg = fontkit.create(rb);
    const fkBld = bb === rb ? fkReg : fontkit.create(bb);
    const pdfReg = await doc.embedFont(rb, { subset: true });
    const pdfBld =
      bb === rb ? pdfReg : await doc.embedFont(bb, { subset: true });

    fontCache.set(`${effectiveId}:normal`, { pdfFont: pdfReg, fkFont: fkReg });
    fontCache.set(`${effectiveId}:bold`, { pdfFont: pdfBld, fkFont: fkBld });
    return fontCache.get(cacheKey)!;
  };

  const resolveFieldFont = (
    spec: Required<CustomOverlayField>,
    defaultWeight: "normal" | "bold",
  ) =>
    resolveFontByIdAndWeight(spec.font_id, spec.font_weight ?? defaultWeight);

  const [
    issuerFont,
    titleFont,
    subtitleFont,
    recipientFont,
    bodyFont,
    issuedAtFont,
    certNumFont,
    signatoryNameFont,
    signatoryRoleFont,
  ] = await Promise.all([
    resolveFieldFont(mergedFields.issuer, "bold"),
    resolveFieldFont(mergedFields.title, "bold"),
    resolveFieldFont(mergedFields.subtitle, "normal"),
    resolveFieldFont(mergedFields.recipient_name, "bold"),
    resolveFieldFont(mergedFields.body, "normal"),
    resolveFieldFont(mergedFields.issued_at, "normal"),
    resolveFieldFont(mergedFields.certificate_number, "normal"),
    resolveFieldFont(mergedFields.signatory, "bold"),
    resolveFontByIdAndWeight(mergedFields.signatory.font_id, "normal"),
  ]);

  assertRenderable(recipientFont.pdfFont, recipientFont.fkFont, [
    ["recipient_name", input.recipientName],
  ]);
  if (mergedFields.title.enabled) {
    assertRenderable(titleFont.pdfFont, titleFont.fkFont, [
      ["title", titleText],
    ]);
  }
  if (mergedFields.subtitle.enabled) {
    assertRenderable(subtitleFont.pdfFont, subtitleFont.fkFont, [
      ["subtitle", subtitleText],
    ]);
  }
  if (mergedFields.body.enabled) {
    assertRenderable(bodyFont.pdfFont, bodyFont.fkFont, [
      ["event_name", input.eventName],
      ["body", bodyText],
    ]);
  }
  if (mergedFields.issuer.enabled) {
    assertRenderable(issuerFont.pdfFont, issuerFont.fkFont, [
      ["issuer", issuerText],
    ]);
  }
  if (mergedFields.signatory.enabled && signatoryName) {
    assertRenderable(signatoryNameFont.pdfFont, signatoryNameFont.fkFont, [
      ["signatory_name", signatoryName],
    ]);
  }
  if (mergedFields.signatory.enabled && signatoryRole) {
    assertRenderable(signatoryRoleFont.pdfFont, signatoryRoleFont.fkFont, [
      ["signatory_role", signatoryRole],
    ]);
  }

  const page = doc.addPage([pageW, pageH]);
  page.drawRectangle({
    x: 0,
    y: 0,
    width: pageW,
    height: pageH,
    color: rgb(1, 1, 1),
  });

  if (bgAsset.mimeType === "application/pdf") {
    const srcDoc = await PDFDocument.load(bgAsset.bytes);
    const [embeddedPage] = await doc.embedPdf(srcDoc, [0]);
    const scale = Math.min(
      pageW / embeddedPage.width,
      pageH / embeddedPage.height,
    );
    const drawW = embeddedPage.width * scale;
    const drawH = embeddedPage.height * scale;
    page.drawPage(embeddedPage, {
      x: (pageW - drawW) / 2,
      y: (pageH - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  } else {
    const embeddedImg =
      bgAsset.mimeType === "image/png"
        ? await doc.embedPng(bgAsset.bytes)
        : await doc.embedJpg(bgAsset.bytes);
    const scale = Math.min(
      pageW / embeddedImg.width,
      pageH / embeddedImg.height,
    );
    const drawW = embeddedImg.width * scale;
    const drawH = embeddedImg.height * scale;
    page.drawImage(embeddedImg, {
      x: (pageW - drawW) / 2,
      y: (pageH - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }

  const drawSingleOverlay = (
    spec: Required<CustomOverlayField>,
    text: string,
    font: PDFFont,
    uppercase = false,
  ) => {
    if (!spec.enabled || !text.trim()) return;
    const renderStr = uppercase ? text.toUpperCase() : text;
    const cx = (spec.x_pct / 100) * pageW;
    const cy = pageH - (spec.y_pct / 100) * pageH;
    const maxW = (spec.max_width_pct / 100) * pageW;
    let size = spec.font_size_pt;
    while (size > 9 && font.widthOfTextAtSize(renderStr, size) > maxW) {
      size -= 0.5;
    }
    const lineW = font.widthOfTextAtSize(renderStr, size);
    const capH = font.heightAtSize(size, { descender: false });
    const x =
      spec.align === "left"
        ? cx - maxW / 2
        : spec.align === "right"
          ? cx + maxW / 2 - lineW
          : cx - lineW / 2;
    page.drawText(renderStr, {
      x: Math.max(12, Math.min(pageW - lineW - 12, x)),
      y: cy - capH / 2,
      size,
      font,
      color: hexToRgb(spec.color),
    });
  };

  drawSingleOverlay(mergedFields.issuer, issuerText, issuerFont.pdfFont, true);
  drawSingleOverlay(mergedFields.title, titleText, titleFont.pdfFont);
  drawSingleOverlay(mergedFields.subtitle, subtitleText, subtitleFont.pdfFont);
  drawSingleOverlay(
    mergedFields.recipient_name,
    input.recipientName,
    recipientFont.pdfFont,
  );
  drawSingleOverlay(
    mergedFields.issued_at,
    `Issued ${issueDateStr}`,
    issuedAtFont.pdfFont,
  );
  drawSingleOverlay(
    mergedFields.certificate_number,
    `ID ${input.certificateNumber}`,
    certNumFont.pdfFont,
  );

  if (mergedFields.body.enabled && bodyText.trim()) {
    const spec = mergedFields.body;
    const activeBodyFont = bodyFont.pdfFont;
    const cx = (spec.x_pct / 100) * pageW;
    const cy = pageH - (spec.y_pct / 100) * pageH;
    const maxW = (spec.max_width_pct / 100) * pageW;
    let size = spec.font_size_pt;
    let lines = wrapTextLines(bodyText, activeBodyFont, size, maxW, 4);
    while (
      size > 9 &&
      lines.some((l) => activeBodyFont.widthOfTextAtSize(l, size) > maxW)
    ) {
      size -= 0.5;
      lines = wrapTextLines(bodyText, activeBodyFont, size, maxW, 4);
    }
    const lineHeight = size * 1.3;
    const totalH = lines.length * lineHeight;
    lines.forEach((line, idx) => {
      const lw = activeBodyFont.widthOfTextAtSize(line, size);
      const x =
        spec.align === "left"
          ? cx - maxW / 2
          : spec.align === "right"
            ? cx + maxW / 2 - lw
            : cx - lw / 2;
      const y = cy + totalH / 2 - (idx + 0.8) * lineHeight;
      page.drawText(line, {
        x: Math.max(12, Math.min(pageW - lw - 12, x)),
        y,
        size,
        font: activeBodyFont,
        color: hexToRgb(spec.color),
      });
    });
  }

  if (
    mergedFields.signatory.enabled &&
    (input.signatureAsset || signatoryName || signatoryRole)
  ) {
    const spec = mergedFields.signatory;
    const cx = (spec.x_pct / 100) * pageW;
    const cy = pageH - (spec.y_pct / 100) * pageH;
    const lineW = Math.min((spec.max_width_pct / 100) * pageW, 210);
    const sigInk = hexToRgb(spec.color);
    const lineY = cy - 4;
    if (input.signatureAsset) {
      await drawSignatureAssetImage(
        doc,
        page,
        input.signatureAsset,
        cx,
        lineY + 4,
        Math.min(136, lineW * 0.85),
        40,
      );
    }
    page.drawLine({
      start: { x: cx - lineW / 2, y: lineY },
      end: { x: cx + lineW / 2, y: lineY },
      color: sigInk,
      thickness: 0.7,
    });
    const sigSize = spec.font_size_pt || 11;
    const roleSize = Math.max(8, sigSize - 1.5);
    if (signatoryName) {
      const nw = signatoryNameFont.pdfFont.widthOfTextAtSize(
        signatoryName,
        sigSize,
      );
      page.drawText(signatoryName, {
        x: cx - nw / 2,
        y: lineY - (sigSize + 3),
        size: sigSize,
        font: signatoryNameFont.pdfFont,
        color: sigInk,
      });
    }
    if (signatoryRole) {
      const rw = signatoryRoleFont.pdfFont.widthOfTextAtSize(
        signatoryRole,
        roleSize,
      );
      page.drawText(signatoryRole, {
        x: cx - rw / 2,
        y: lineY - (sigSize + roleSize + 6),
        size: roleSize,
        font: signatoryRoleFont.pdfFont,
        color: rgb(0.36, 0.37, 0.41),
      });
    }
  }

  if (mergedFields.qr_seal.enabled) {
    const spec = mergedFields.qr_seal;
    const badgeSize = Math.max(
      38,
      Math.min(76, (spec.max_width_pct / 100) * pageW * 0.52),
    );
    const cx = (spec.x_pct / 100) * pageW;
    const cy = pageH - (spec.y_pct / 100) * pageH;
    drawQrBadge(
      page,
      input.certificateNumber,
      Math.max(12, Math.min(pageW - badgeSize - 12, cx - badgeSize / 2)),
      Math.max(12, Math.min(pageH - badgeSize - 12, cy - badgeSize / 2)),
      badgeSize,
      rgb(0.84, 0.84, 0.82),
      hexToRgb(spec.color),
    );
  }

  if (input.preview) {
    page.drawText("PREVIEW", {
      x: landscape ? 210 : 120,
      y: landscape ? 150 : 280,
      size: landscape ? 80 : 68,
      font: boldFont,
      rotate: degrees(25),
      opacity: 0.14,
      color: rgb(0.08, 0.09, 0.11),
    });
  }

  doc.setTitle(input.preview ? "Certificate preview" : titleText);
  const bytes = await doc.save();
  if (bytes.byteLength > PDF_LIMIT) {
    throw new ApiError(422, "VALIDATION", "PDF exceeds the size limit");
  }
  return bytes;
}

export async function renderDocument(input: RenderInput) {
  const tpl = findTemplate(input.template_id);
  if (!tpl) {
    throw new ApiError(400, "VALIDATION", "Unsupported template");
  }

  const { regularBytes, boldBytes } = loadFontBytes(input.font_id);
  const fkRegular = fontkit.create(regularBytes);
  const fkBold = fontkit.create(boldBytes);

  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);

  const regularFont = await doc.embedFont(regularBytes, { subset: true });
  const boldFont =
    boldBytes === regularBytes
      ? regularFont
      : await doc.embedFont(boldBytes, { subset: true });

  const eventDateStr = issueDate(input.eventStartAt, input.eventTimeZone);
  const issueDateStr = issueDate(input.issuedAt, input.eventTimeZone);

  if (input.template_id === "custom-uploaded") {
    return renderCustomDocument(
      doc,
      regularFont,
      boldFont,
      fkRegular,
      fkBold,
      input,
      eventDateStr,
      issueDateStr,
    );
  }

  const titleText = input.customization?.title ?? tpl.default_title;
  const customBodyRaw = input.customization?.body ?? null;
  const customBodyText = customBodyRaw
    ? interpolateBody(customBodyRaw, input.eventName, eventDateStr)
    : null;
  const subtitleText =
    input.customization?.subtitle ??
    (customBodyText ? tpl.default_subtitle : "attended");
  const issuerText = input.customization?.issuer ?? "Event Command Center";
  const signatoryName = input.customization?.signatory_name ?? null;
  const signatoryRole = input.customization?.signatory_role ?? null;
  const accentHex = input.customization?.accent_color ?? tpl.accent_color;
  const showQrSeal = input.customization?.show_qr_seal ?? true;

  const textChecks: [string, string][] = [
    ["recipient_name", input.recipientName],
    ["event_name", input.eventName],
    ["title", titleText],
    ["subtitle", subtitleText],
    ["issuer", issuerText],
  ];
  if (customBodyText) textChecks.push(["body", customBodyText]);
  if (signatoryName) textChecks.push(["signatory_name", signatoryName]);
  if (signatoryRole) textChecks.push(["signatory_role", signatoryRole]);

  assertRenderable(regularFont, fkRegular, textChecks);
  assertRenderable(boldFont, fkBold, textChecks);

  const page = doc.addPage([841.89, 595.28]);
  const accent = hexToRgb(accentHex);
  const ink = rgb(0.08, 0.09, 0.11);
  const muted = rgb(0.36, 0.37, 0.41);
  const hairline = rgb(0.86, 0.86, 0.84);

  // Template vector backgrounds & framing
  switch (input.template_id) {
    case "classic": {
      page.drawRectangle({
        x: 0,
        y: 0,
        width: 841.89,
        height: 595.28,
        color: rgb(0.988, 0.976, 0.949),
      });
      page.drawRectangle({
        x: 24,
        y: 24,
        width: 793.89,
        height: 547.28,
        borderWidth: 2,
        borderColor: accent,
      });
      page.drawRectangle({
        x: 32,
        y: 32,
        width: 777.89,
        height: 531.28,
        borderWidth: 0.6,
        borderColor: ink,
      });
      page.drawCircle({
        x: 420.95,
        y: 58,
        size: 18,
        borderWidth: 1,
        borderColor: accent,
        color: rgb(0.96, 0.93, 0.84),
      });
      break;
    }
    case "modern": {
      page.drawRectangle({
        x: 0,
        y: 0,
        width: 28,
        height: 595.28,
        color: rgb(0.07, 0.09, 0.13),
      });
      page.drawRectangle({
        x: 52,
        y: 536,
        width: 16,
        height: 16,
        color: accent,
        borderWidth: 0,
      });
      page.drawLine({
        start: { x: 52, y: 452 },
        end: { x: 785, y: 452 },
        color: ink,
        thickness: 1.5,
      });
      break;
    }
    case "minimal": {
      page.drawRectangle({
        x: 34,
        y: 34,
        width: 773.89,
        height: 527.28,
        borderWidth: 0.75,
        borderColor: hairline,
      });
      page.drawLine({
        start: { x: 72, y: 458 },
        end: { x: 770, y: 458 },
        color: hairline,
        thickness: 0.75,
      });
      page.drawLine({
        start: { x: 72, y: 102 },
        end: { x: 770, y: 102 },
        color: hairline,
        thickness: 0.75,
      });
      break;
    }
    case "editorial-serif": {
      page.drawRectangle({
        x: 0,
        y: 0,
        width: 841.89,
        height: 595.28,
        color: rgb(0.992, 0.984, 0.968),
      });
      page.drawLine({
        start: { x: 48, y: 552 },
        end: { x: 794, y: 552 },
        color: ink,
        thickness: 2.5,
      });
      page.drawLine({
        start: { x: 48, y: 454 },
        end: { x: 240, y: 454 },
        color: accent,
        thickness: 2,
      });
      page.drawLine({
        start: { x: 48, y: 96 },
        end: { x: 794, y: 96 },
        color: hairline,
        thickness: 0.8,
      });
      break;
    }
    case "executive-navy": {
      page.drawRectangle({
        x: 0,
        y: 0,
        width: 841.89,
        height: 595.28,
        color: rgb(0.075, 0.125, 0.22),
      });
      page.drawRectangle({
        x: 18,
        y: 18,
        width: 805.89,
        height: 559.28,
        color: rgb(0.996, 0.996, 0.992),
      });
      page.drawRectangle({
        x: 28,
        y: 28,
        width: 785.89,
        height: 539.28,
        borderWidth: 1,
        borderColor: accent,
      });
      break;
    }
    case "swiss-grid": {
      page.drawRectangle({
        x: 0,
        y: 520,
        width: 841.89,
        height: 75.28,
        color: rgb(0.955, 0.96, 0.97),
      });
      page.drawLine({
        start: { x: 0, y: 520 },
        end: { x: 841.89, y: 520 },
        color: accent,
        thickness: 2,
      });
      page.drawLine({
        start: { x: 56, y: 104 },
        end: { x: 786, y: 104 },
        color: ink,
        thickness: 0.8,
      });
      break;
    }
    case "summit-badge": {
      page.drawRectangle({
        x: 0,
        y: 579,
        width: 841.89,
        height: 16.28,
        color: accent,
      });
      page.drawRectangle({
        x: 36,
        y: 36,
        width: 769.89,
        height: 520,
        borderWidth: 1,
        borderColor: hairline,
      });
      page.drawLine({
        start: { x: 70, y: 456 },
        end: { x: 772, y: 456 },
        color: accent,
        thickness: 1,
      });
      break;
    }
    case "atelier-gold": {
      page.drawRectangle({
        x: 0,
        y: 0,
        width: 841.89,
        height: 595.28,
        color: rgb(0.99, 0.98, 0.955),
      });
      page.drawRectangle({
        x: 34,
        y: 34,
        width: 773.89,
        height: 527.28,
        borderWidth: 0.75,
        borderColor: accent,
      });
      for (const [cx, cy, dx, dy] of [
        [24, 24, 28, 28],
        [818, 24, -28, 28],
        [24, 571, 28, -28],
        [818, 571, -28, -28],
      ]) {
        page.drawLine({
          start: { x: cx, y: cy },
          end: { x: cx + dx, y: cy },
          color: accent,
          thickness: 2.2,
        });
        page.drawLine({
          start: { x: cx, y: cy },
          end: { x: cx, y: cy + dy },
          color: accent,
          thickness: 2.2,
        });
      }
      break;
    }
    case "botanical-sage": {
      page.drawRectangle({
        x: 0,
        y: 0,
        width: 841.89,
        height: 595.28,
        color: rgb(0.957, 0.969, 0.953),
      });
      page.drawRectangle({
        x: 28,
        y: 28,
        width: 785.89,
        height: 539.28,
        borderWidth: 1.2,
        borderColor: accent,
      });
      page.drawLine({
        start: { x: 140, y: 456 },
        end: { x: 702, y: 456 },
        color: accent,
        thickness: 0.75,
      });
      break;
    }
    case "monochrome-press": {
      page.drawRectangle({
        x: 0,
        y: 583,
        width: 841.89,
        height: 12.28,
        color: ink,
      });
      page.drawLine({
        start: { x: 48, y: 462 },
        end: { x: 794, y: 462 },
        color: ink,
        thickness: 1.5,
      });
      page.drawLine({
        start: { x: 48, y: 100 },
        end: { x: 794, y: 100 },
        color: ink,
        thickness: 0.8,
      });
      break;
    }
    case "horizon-slate": {
      page.drawRectangle({
        x: 0,
        y: 464,
        width: 841.89,
        height: 131.28,
        color: rgb(0.933, 0.949, 0.992),
      });
      page.drawLine({
        start: { x: 0, y: 464 },
        end: { x: 841.89, y: 464 },
        color: accent,
        thickness: 1.5,
      });
      break;
    }
    case "honor-scroll": {
      page.drawRectangle({
        x: 24,
        y: 24,
        width: 793.89,
        height: 547.28,
        borderWidth: 1.5,
        borderColor: accent,
      });
      page.drawCircle({
        x: 420.95,
        y: 60,
        size: 22,
        borderWidth: 1.2,
        borderColor: accent,
      });
      page.drawCircle({
        x: 420.95,
        y: 60,
        size: 16,
        borderWidth: 0.5,
        borderColor: ink,
      });
      break;
    }
  }

  const drawWrapped = (
    text: string,
    y: number,
    initial: number,
    font: PDFFont,
    color = ink,
    maximumLines = 1,
    minimumY = 0,
    maxWidth = 700,
    align: "center" | "left" = "center",
    leftX = 64,
  ) => {
    const paragraphs = text.split("\n");
    const wrap = (size: number) => {
      const lines: string[] = [];
      for (const para of paragraphs) {
        let line = "";
        for (const character of para) {
          if (
            line &&
            font.widthOfTextAtSize(line + character, size) > maxWidth
          ) {
            lines.push(line);
            line = "";
          }
          line += character;
        }
        lines.push(line);
      }
      return lines;
    };
    let size = initial;
    let lines = wrap(size);
    const fits = () =>
      lines.length <= maximumLines &&
      y - (lines.length - 1) * (size + 4) >= minimumY;
    while (!fits() && size > 9) {
      size--;
      lines = wrap(size);
    }
    if (!fits()) {
      throw new ApiError(
        422,
        "VALIDATION",
        "Certificate text exceeds the template bounds",
      );
    }
    lines.forEach((line, index) => {
      const w = font.widthOfTextAtSize(line, size);
      page.drawText(line, {
        x: align === "left" ? leftX : (841.89 - w) / 2,
        y: y - index * (size + 4),
        size,
        font,
        color,
      });
    });
  };

  const leftLayout =
    input.template_id === "modern" ||
    input.template_id === "swiss-grid" ||
    input.template_id === "editorial-serif";
  const align = leftLayout ? "left" : "center";
  const leftX = input.template_id === "modern" ? 64 : 56;
  const maxW = leftLayout ? 680 : 700;

  // Issuer / Kicker line top
  drawWrapped(
    issuerText.toUpperCase(),
    540,
    10,
    boldFont,
    muted,
    1,
    520,
    maxW,
    align,
    leftX,
  );

  // Main Certificate Title
  drawWrapped(titleText, 488, 28, boldFont, ink, 1, 456, maxW, align, leftX);

  // Recipient Name (fit cleanly above y=318 so "attended" at y=300 never overlaps)
  drawWrapped(
    input.recipientName,
    382,
    36,
    boldFont,
    ink,
    3,
    326,
    maxW,
    align,
    leftX,
  );

  // Subtitle or "attended" separator
  drawWrapped(
    subtitleText,
    300,
    15,
    regularFont,
    muted,
    1,
    282,
    maxW,
    align,
    leftX,
  );

  // Event name or custom citation paragraph
  if (customBodyText) {
    drawWrapped(
      customBodyText,
      255,
      16,
      regularFont,
      ink,
      3,
      210,
      maxW,
      align,
      leftX,
    );
  } else {
    drawWrapped(
      input.eventName,
      255,
      24,
      boldFont,
      ink,
      3,
      214,
      maxW,
      align,
      leftX,
    );
  }

  // Event Date
  drawWrapped(
    `Event date: ${eventDateStr}`,
    190,
    13,
    regularFont,
    muted,
    1,
    165,
    maxW,
    align,
    leftX,
  );

  // Footer signature if text or drawn/uploaded signature asset is provided
  if (signatoryName || signatoryRole || input.signatureAsset) {
    const sigX = leftLayout ? leftX : 120;
    if (input.signatureAsset) {
      await drawSignatureAssetImage(
        doc,
        page,
        input.signatureAsset,
        sigX + 95,
        124,
        132,
        40,
      );
    }
    page.drawLine({
      start: { x: sigX, y: 120 },
      end: { x: sigX + 190, y: 120 },
      color: muted,
      thickness: 0.7,
    });
    if (signatoryName) {
      page.drawText(signatoryName, {
        x: sigX,
        y: 105,
        size: 11,
        font: boldFont,
        color: ink,
      });
    }
    if (signatoryRole) {
      page.drawText(signatoryRole, {
        x: sigX,
        y: 92,
        size: 9.5,
        font: regularFont,
        color: muted,
      });
    }
  }

  // Metadata footer (Certificate number + Issue date)
  const metaX = leftLayout ? leftX : 280;
  page.drawText(`Certificate number: ${input.certificateNumber}`, {
    x: leftLayout
      ? metaX
      : (841.89 -
          regularFont.widthOfTextAtSize(
            `Certificate number: ${input.certificateNumber}`,
            10,
          )) /
        2,
    y: 135,
    size: 10,
    font: regularFont,
    color: muted,
  });
  page.drawText(`Issue date: ${issueDateStr}`, {
    x: leftLayout
      ? metaX
      : (841.89 -
          regularFont.widthOfTextAtSize(`Issue date: ${issueDateStr}`, 10)) /
        2,
    y: 115,
    size: 10,
    font: regularFont,
    color: muted,
  });

  // Vector non-PII QR verification badge bottom-right
  if (showQrSeal) {
    drawQrBadge(page, input.certificateNumber, 752, 42, 54, hairline, ink);
  }

  if (input.preview) {
    page.drawText("PREVIEW", {
      x: 210,
      y: 150,
      size: 80,
      font: boldFont,
      rotate: degrees(25),
      opacity: 0.16,
      color: ink,
    });
  }

  doc.setTitle(input.preview ? "Certificate preview" : titleText);
  const bytes = await doc.save();
  if (bytes.byteLength > PDF_LIMIT) {
    throw new ApiError(422, "VALIDATION", "PDF exceeds the size limit");
  }
  return bytes;
}
