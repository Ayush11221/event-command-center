import { normalizeQrSvg } from "./entry-ticket";

export interface EventPosterInput {
  qrSvg: string;
  shareUrl: string;
  eventName: string;
  eventTime?: string | null;
  location?: string | null;
}

const POSTER_WIDTH = 900;
const POSTER_HEIGHT = 1200;

/** Builds a slugified `<name>-registration-poster.png` download filename. */
export function buildPosterFilename(eventName?: string | null): string {
  const slug = (eventName ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return `${slug || "event"}-registration-poster.png`;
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

function truncateToWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out.trimEnd()}…`;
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

function rasterizeQrSvg(
  svgMarkup: string,
  sizePx: number,
): Promise<HTMLImageElement> {
  const normalized = normalizeQrSvg(svgMarkup, sizePx);
  const blob = new Blob([normalized], { type: "image/svg+xml;charset=utf-8" });
  const svgUrl = URL.createObjectURL(blob);

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      URL.revokeObjectURL(svgUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(svgUrl);
      reject(new Error("Could not rasterize event QR graphic."));
    };
    img.src = svgUrl;
  });
}

/** Renders a monochrome print-ready PNG event registration poster. */
export async function renderEventPosterPng(
  input: EventPosterInput,
): Promise<Blob> {
  const qrSize = 420;
  const qrImage = await rasterizeQrSvg(input.qrSvg, qrSize);

  const canvas = document.createElement("canvas");
  canvas.width = POSTER_WIDTH;
  canvas.height = POSTER_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas rendering context is unavailable.");

  ctx.fillStyle = "#F4F4F1";
  ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);

  const cardX = 56;
  const cardY = 56;
  const cardW = POSTER_WIDTH - 112;
  const cardH = POSTER_HEIGHT - 112;

  ctx.save();
  traceRoundedRect(ctx, cardX, cardY, cardW, cardH, 28);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#DCDCD6";
  ctx.stroke();
  ctx.restore();

  const centerX = POSTER_WIDTH / 2;
  const contentWidth = cardW - 112;

  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = "#5C5D68";
  ctx.font =
    '700 18px "Inter", "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText("EVENT COMMAND CENTER", centerX, cardY + 52);

  ctx.fillStyle = "#14161C";
  ctx.font =
    '700 44px "Inter", "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const titleLines = wrapTextLines(ctx, input.eventName, contentWidth, 2);
  let cursorY = cardY + 96;
  for (const line of titleLines) {
    ctx.fillText(line, centerX, cursorY);
    cursorY += 54;
  }

  cursorY += 10;
  ctx.fillStyle = "#52535D";
  ctx.font =
    '500 22px "Inter", "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  if (input.eventTime) {
    ctx.fillText(
      truncateToWidth(ctx, input.eventTime, contentWidth),
      centerX,
      cursorY,
    );
    cursorY += 32;
  }
  if (input.location) {
    ctx.fillText(
      truncateToWidth(ctx, input.location, contentWidth),
      centerX,
      cursorY,
    );
    cursorY += 32;
  }

  const qrBoxSize = 480;
  const qrBoxX = (POSTER_WIDTH - qrBoxSize) / 2;
  const qrBoxY = Math.max(cursorY + 28, cardY + 330);

  ctx.save();
  traceRoundedRect(ctx, qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 24);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#DCDCD6";
  ctx.stroke();
  ctx.restore();

  const qrOffset = (qrBoxSize - qrSize) / 2;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(qrImage, qrBoxX + qrOffset, qrBoxY + qrOffset, qrSize, qrSize);
  ctx.imageSmoothingEnabled = true;

  const ctaY = qrBoxY + qrBoxSize + 40;
  ctx.fillStyle = "#14161C";
  ctx.font =
    '700 26px "Inter", "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText("Scan to register & get your entry QR pass", centerX, ctaY);

  ctx.fillStyle = "#6B6D78";
  ctx.font =
    "500 18px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
  ctx.fillText(
    truncateToWidth(ctx, input.shareUrl, contentWidth),
    centerX,
    ctaY + 42,
  );

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Could not encode registration poster PNG."));
        return;
      }
      resolve(blob);
    }, "image/png");
  });
}

/** Renders the shareable event registration QR poster PNG and triggers download. */
export async function downloadEventPosterPng(
  input: EventPosterInput,
): Promise<string> {
  const blob = await renderEventPosterPng(input);
  const filename = buildPosterFilename(input.eventName);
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
