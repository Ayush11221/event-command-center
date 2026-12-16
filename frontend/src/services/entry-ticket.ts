export interface EntryTicketInput {
  qrSvg: string;
  credentialId: string;
  eventName?: string | null;
  eventTime?: string | null;
  location?: string | null;
  expiresAt?: string | null;
}

const TICKET_WIDTH = 900;
const TICKET_HEIGHT = 1240;

/**
 * Ensures the backend QR SVG carries an XML namespace and explicit pixel
 * dimensions so browsers rasterize it crisply onto an HTML5 canvas.
 */
export function normalizeQrSvg(qrSvg: string, sizePx: number): string {
  const trimmed = qrSvg.trim();
  if (!trimmed.toLowerCase().includes("<svg")) {
    throw new Error("Invalid QR SVG markup.");
  }
  return trimmed.replace(/<svg\b([^>]*)>/i, (_match, rawAttrs: string) => {
    const cleaned = rawAttrs
      .replace(/\s+(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      .trim();
    const hasXmlns = /\bxmlns\s*=/i.test(cleaned);
    const attrs = [
      cleaned,
      hasXmlns ? "" : 'xmlns="http://www.w3.org/2000/svg"',
      `width="${sizePx}"`,
      `height="${sizePx}"`,
    ]
      .filter(Boolean)
      .join(" ");
    return `<svg ${attrs}>`;
  });
}

/** Builds a clean kebab-case PNG download filename from the event title. */
export function buildTicketFilename(eventName?: string | null): string {
  const normalized = (eventName ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return `${normalized || "event"}-entry-ticket.png`;
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length === maxLines - 1) {
        const rest = [current, ...words.slice(i + 1)].join(" ");
        lines.push(truncateToWidth(ctx, rest, maxWidth));
        return lines;
      }
    }
  }
  lines.push(truncateToWidth(ctx, current, maxWidth));
  return lines.slice(0, maxLines);
}

function truncateToWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let truncated = text;
  while (
    truncated.length > 1 &&
    ctx.measureText(`${truncated}…`).width > maxWidth
  ) {
    truncated = truncated.slice(0, -1).trimEnd();
  }
  return `${truncated}…`;
}

async function loadQrSvgImage(svgMarkup: string): Promise<HTMLImageElement> {
  const normalized = normalizeQrSvg(svgMarkup, 600);
  const canUseObjectUrl =
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function" &&
    typeof Blob !== "undefined";

  let objectUrl: string | null = null;
  const src = canUseObjectUrl
    ? (objectUrl = URL.createObjectURL(
        new Blob([normalized], { type: "image/svg+xml;charset=utf-8" }),
      ))
    : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(normalized)}`;

  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Could not decode entry QR SVG."));
      img.src = src;
    });
  } finally {
    if (objectUrl && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

/**
 * Renders the Official Entry Pass (non-secret event metadata + QR SVG) into a
 * scannable 900x1240 monochrome PNG ticket blob.
 */
export async function renderEntryTicketPng(
  input: EntryTicketInput,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = TICKET_WIDTH;
  canvas.height = TICKET_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D canvas context unavailable.");
  }

  const qrImg = await loadQrSvgImage(input.qrSvg);

  const fontSans =
    '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Helvetica, Arial, sans-serif';
  const fontMono =
    'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace';

  // Canvas backdrop
  ctx.fillStyle = "#F4F4F1";
  ctx.fillRect(0, 0, TICKET_WIDTH, TICKET_HEIGHT);

  const cardX = 36;
  const cardY = 36;
  const cardW = TICKET_WIDTH - 72; // 828
  const cardH = TICKET_HEIGHT - 72; // 1168
  const cardR = 28;

  // Outer ticket card surface
  ctx.save();
  traceRoundedRect(ctx, cardX, cardY, cardW, cardH, cardR);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#DCDCD6";
  ctx.stroke();

  // Clip interior to rounded card bounds
  traceRoundedRect(ctx, cardX, cardY, cardW, cardH, cardR);
  ctx.clip();

  // Prepare wrapped header copy so height adapts cleanly for 1- or 2-line titles
  const eventTitle = input.eventName?.trim() || "Event Entry Pass";
  const subtitleText =
    [input.eventTime?.trim(), input.location?.trim()]
      .filter(Boolean)
      .join(" · ") || "Single-use entry QR";

  const padX = cardX + 44; // 80
  const badgeW = 114;
  const badgeH = 38;
  const badgeX = cardX + cardW - 44 - badgeW;
  const badgeY = cardY + 34;
  const titleMaxWidth = badgeX - padX - 24;

  ctx.font = `700 36px ${fontSans}`;
  const titleLines = wrapTextLines(ctx, eventTitle, titleMaxWidth, 2);

  ctx.font = `400 18px ${fontSans}`;
  const subMaxWidth = cardW - 88;
  const subLines = wrapTextLines(ctx, subtitleText, subMaxWidth, 2);

  const headerHeight =
    88 + titleLines.length * 44 + 14 + subLines.length * 25 + 34;

  // Header band (#0C0C0A)
  ctx.fillStyle = "#0C0C0A";
  ctx.fillRect(cardX, cardY, cardW, headerHeight);

  // Header kicker
  ctx.font = `600 14px ${fontMono}`;
  ctx.fillStyle = "#A1A1AA";
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillText("O F F I C I A L   E N T R Y   P A S S", padX, cardY + 38);

  // Header right VALID pill
  traceRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 19);
  ctx.fillStyle = "#152E1E";
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#254A34";
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(badgeX + 20, badgeY + badgeH / 2, 5, 0, Math.PI * 2);
  ctx.fillStyle = "#4ADE80";
  ctx.fill();

  ctx.font = `600 16px ${fontSans}`;
  ctx.fillStyle = "#4ADE80";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText("VALID", badgeX + 34, badgeY + badgeH / 2 + 0.5);

  // Event title lines
  ctx.font = `700 36px ${fontSans}`;
  ctx.fillStyle = "#FFFFFF";
  ctx.textBaseline = "top";
  let cursorY = cardY + 78;
  for (const line of titleLines) {
    ctx.fillText(line, padX, cursorY);
    cursorY += 44;
  }

  // Event time & venue subtitle lines
  cursorY += 8;
  ctx.font = `400 18px ${fontSans}`;
  ctx.fillStyle = "#B4B4BC";
  for (const line of subLines) {
    ctx.fillText(line, padX, cursorY);
    cursorY += 25;
  }

  // QR stage
  const qrFrameSize = 500;
  const qrFrameX = (TICKET_WIDTH - qrFrameSize) / 2;
  const stageTop = cardY + headerHeight;
  const tearY = 980;
  const qrFrameY = Math.max(
    stageTop + 36,
    Math.round(stageTop + (tearY - stageTop - 620) / 2 + 12),
  );

  traceRoundedRect(ctx, qrFrameX, qrFrameY, qrFrameSize, qrFrameSize, 22);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#E2E2DC";
  ctx.stroke();

  const qrSize = 448;
  const qrX = (TICKET_WIDTH - qrSize) / 2;
  const qrY = qrFrameY + (qrFrameSize - qrSize) / 2;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);
  ctx.imageSmoothingEnabled = true;

  // Stage caption below QR
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.font = `600 23px ${fontSans}`;
  ctx.fillStyle = "#0C0C0A";
  ctx.fillText(
    "Show this QR at the event entrance",
    TICKET_WIDTH / 2,
    qrFrameY + qrFrameSize + 30,
  );

  ctx.font = `400 18px ${fontSans}`;
  ctx.fillStyle = "#5C5C64";
  ctx.fillText(
    "Single-use entry pass · Keep this ticket private",
    TICKET_WIDTH / 2,
    qrFrameY + qrFrameSize + 64,
  );

  // Bottom stub perforated divider line (within clipped card)
  ctx.save();
  ctx.beginPath();
  ctx.setLineDash([8, 8]);
  ctx.moveTo(cardX + 24, tearY);
  ctx.lineTo(cardX + cardW - 24, tearY);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#D4D4CE";
  ctx.stroke();
  ctx.restore();

  // Bottom metadata stub
  const refValue = `#${(input.credentialId || "PASS").slice(0, 8).toUpperCase()}`;
  const stubRowY = tearY + 38;

  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `600 13px ${fontMono}`;
  ctx.fillStyle = "#71717A";
  ctx.fillText("PASS REFERENCE", padX, stubRowY);

  ctx.font = `700 22px ${fontMono}`;
  ctx.fillStyle = "#0C0C0A";
  ctx.fillText(refValue, padX, stubRowY + 24);

  const rightX = cardX + cardW - 44;
  ctx.textAlign = "right";
  ctx.font = `600 13px ${fontMono}`;
  ctx.fillStyle = "#71717A";
  ctx.fillText("PASS TYPE", rightX, stubRowY);

  ctx.font = `600 20px ${fontSans}`;
  ctx.fillStyle = "#0C0C0A";
  ctx.fillText("SINGLE-USE QR", rightX, stubRowY + 24);

  ctx.textAlign = "center";
  ctx.font = `400 15px ${fontSans}`;
  ctx.fillStyle = "#71717A";
  ctx.fillText(
    "Event Command Center · Present bright screen or printed copy at gate",
    TICKET_WIDTH / 2,
    cardY + cardH - 42,
  );

  ctx.restore();

  // Perforated semicircular side notches carved cleanly on left & right card borders
  for (const notchX of [cardX, cardX + cardW]) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(notchX, tearY, 18, 0, Math.PI * 2);
    ctx.fillStyle = "#F4F4F1";
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "#DCDCD6";
    ctx.stroke();
    ctx.restore();

    // Clear the outside half of the notch border stroke cleanly with backdrop
    ctx.fillStyle = "#F4F4F1";
    if (notchX === cardX) {
      ctx.fillRect(0, tearY - 22, cardX, 44);
    } else {
      ctx.fillRect(
        cardX + cardW + 1,
        tearY - 22,
        TICKET_WIDTH - (cardX + cardW),
        44,
      );
    }
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Could not encode ticket PNG."));
        return;
      }
      resolve(blob);
    }, "image/png");
  });
}

/** Renders the entry ticket PNG and triggers a browser file download. */
export async function downloadEntryTicketPng(
  input: EntryTicketInput,
): Promise<string> {
  const blob = await renderEntryTicketPng(input);
  const filename = buildTicketFilename(input.eventName);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return filename;
}
