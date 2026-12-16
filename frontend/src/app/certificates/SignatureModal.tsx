import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Eraser, PenTool, RotateCcw, Upload, X } from "lucide-react";
import {
  bytesToBase64,
  certificateMessage,
  uploadCertificateAsset,
  type StudioAssetDescriptor,
} from "../../services/certificates";

interface SignatureModalProps {
  open: boolean;
  eventId: string;
  csrf: string;
  activeSignatureId?: string | null;
  savedSignatures: StudioAssetDescriptor[];
  assetPreviewUrls: Record<string, string>;
  onUploaded: (asset: StudioAssetDescriptor, previewDataUrl: string) => void;
  onSelectSignature: (assetId: string) => void;
  onClose: () => void;
}

interface StrokePoint {
  x: number;
  y: number;
  t: number;
}

interface Stroke {
  color: string;
  width: number;
  points: StrokePoint[];
}

const INK_COLORS = [
  { label: "Obsidian Black", hex: "#14161C" },
  { label: "Royal Navy", hex: "#1E3A5F" },
  { label: "Deep Cobalt", hex: "#1D4ED8" },
];

const PEN_WIDTHS = [
  { label: "Fine", width: 2 },
  { label: "Medium", width: 3.4 },
  { label: "Bold", width: 5 },
];

function drawSmoothStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: Stroke[],
  dpr = 1,
) {
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (const stroke of strokes) {
    const pts = stroke.points;
    if (pts.length === 0) continue;
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;

    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, stroke.width / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }

    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1];
      const p1 = pts[i];
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const dist = Math.hypot(dx, dy);
      const dt = Math.max(1, p1.t - p0.t);
      const velocity = dist / dt;
      const factor = Math.max(0.62, Math.min(1.18, 1.15 - velocity * 0.18));

      ctx.beginPath();
      if (i === 1) {
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo((p0.x + p1.x) / 2, (p0.y + p1.y) / 2);
      } else {
        const prev = pts[i - 2];
        const midPrevX = (prev.x + p0.x) / 2;
        const midPrevY = (prev.y + p0.y) / 2;
        const midCurrX = (p0.x + p1.x) / 2;
        const midCurrY = (p0.y + p1.y) / 2;
        ctx.moveTo(midPrevX, midPrevY);
        ctx.quadraticCurveTo(p0.x, p0.y, midCurrX, midCurrY);
      }
      ctx.lineWidth = Math.max(1.2, stroke.width * factor);
      ctx.stroke();
    }
    const last = pts[pts.length - 1];
    const prev = pts[pts.length - 2];
    ctx.beginPath();
    ctx.moveTo((prev.x + last.x) / 2, (prev.y + last.y) / 2);
    ctx.lineTo(last.x, last.y);
    ctx.lineWidth = Math.max(1.2, stroke.width * 0.85);
    ctx.stroke();
  }
  ctx.restore();
}

function exportTrimmedSignaturePng(canvas: HTMLCanvasElement): {
  dataUrl: string;
  base64: string;
} {
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas context unavailable");
  }
  const { width, height } = canvas;
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha > 10) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    throw new Error("EMPTY_SIGNATURE");
  }

  const pad = 16;
  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const sw = Math.min(width - sx, maxX - minX + 1 + pad * 2);
  const sh = Math.min(height - sy, maxY - minY + 1 + pad * 2);

  const scale = Math.min(1, 900 / Math.max(sw, 1));
  const targetW = Math.max(64, Math.round(sw * scale));
  const targetH = Math.max(36, Math.round(sh * scale));

  const out = document.createElement("canvas");
  out.width = targetW;
  out.height = targetH;
  const outCtx = out.getContext("2d");
  if (!outCtx) throw new Error("Canvas context unavailable");
  outCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, targetW, targetH);

  const dataUrl = out.toDataURL("image/png");
  const base64 = dataUrl.split(",")[1] ?? "";
  return { dataUrl, base64 };
}

async function processUploadedSignatureImage(
  file: File,
  knockoutWhitePaper: boolean,
  inkTone: "original" | "dark" | "light",
): Promise<{ dataUrl: string; base64: string }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image"));
      el.src = objectUrl;
    });

    const maxW = 900;
    const maxH = 380;
    const scale = Math.min(1, maxW / img.width, maxH / img.height);
    const w = Math.max(40, Math.round(img.width * scale));
    const h = Math.max(36, Math.round(img.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");

    ctx.drawImage(img, 0, 0, w, h);
    const frame = ctx.getImageData(0, 0, w, h);
    const px = frame.data;

    for (let i = 0; i < px.length; i += 4) {
      const r = px[i];
      const g = px[i + 1];
      const b = px[i + 2];
      let a = px[i + 3];

      if (knockoutWhitePaper && a > 0) {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        if (lum >= 225 && sat < 36) {
          a = 0;
        } else if (lum > 180 && sat < 36) {
          const factor = 1 - (lum - 180) / (225 - 180);
          a = Math.round(a * Math.max(0, Math.min(1, factor)));
        }
      }

      if (a > 0) {
        if (inkTone === "dark") {
          px[i] = 20;
          px[i + 1] = 22;
          px[i + 2] = 28;
        } else if (inkTone === "light") {
          px[i] = 247;
          px[i + 1] = 248;
          px[i + 2] = 250;
        }
      }
      px[i + 3] = a;
    }

    ctx.putImageData(frame, 0, 0);
    return exportTrimmedSignaturePng(canvas);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function SignatureModal({
  open,
  eventId,
  csrf,
  activeSignatureId,
  savedSignatures,
  assetPreviewUrls,
  onUploaded,
  onSelectSignature,
  onClose,
}: SignatureModalProps) {
  const [mode, setMode] = useState<"draw" | "upload">("draw");
  const [inkColor, setInkColor] = useState("#14161C");
  const [penWidth, setPenWidth] = useState(3.4);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [knockoutWhite, setKnockoutWhite] = useState(true);
  const [inkTone, setInkTone] = useState<"original" | "dark" | "light">(
    "original",
  );
  const [processedUpload, setProcessedUpload] = useState<{
    dataUrl: string;
    base64: string;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const drawingRef = useRef(false);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setError("");
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const timer = window.setTimeout(() => closeBtnRef.current?.focus(), 20);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
      previousFocusRef.current?.focus?.();
    };
  }, [open, onClose]);

  const redrawCanvas = useCallback((strokeList: Stroke[]) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(300, Math.round(rect.width || 560));
    const cssH = Math.max(180, Math.round(rect.height || 220));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (
      canvas.width !== Math.round(cssW * dpr) ||
      canvas.height !== Math.round(cssH * dpr)
    ) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawSmoothStrokes(ctx, strokeList, dpr);
  }, []);

  useEffect(() => {
    if (!open || mode !== "draw") return;
    redrawCanvas(strokes);
  }, [open, mode, strokes, redrawCanvas]);

  useEffect(() => {
    if (!uploadFile) {
      setProcessedUpload(null);
      return;
    }
    let cancelled = false;
    void processUploadedSignatureImage(uploadFile, knockoutWhite, inkTone)
      .then((res) => {
        if (!cancelled) {
          setError("");
          setProcessedUpload(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setProcessedUpload(null);
          setError(
            err instanceof Error && err.message === "EMPTY_SIGNATURE"
              ? "No visible ink detected after background removal. Try unchecking background removal."
              : "Could not read that image. Upload a valid PNG or JPEG signature.",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [uploadFile, knockoutWhite, inkTone]);

  function pointerPoint(
    event: React.PointerEvent<HTMLCanvasElement>,
  ): StrokePoint {
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const cssW = rect.width || canvas.width || 560;
    const cssH = rect.height || canvas.height || 220;
    return {
      x: Math.max(0, Math.min(cssW, event.clientX - rect.left)),
      y: Math.max(0, Math.min(cssH, event.clientY - rect.top)),
      t: performance.now(),
    };
  }

  function handlePointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    if (event.button > 0 && event.pointerType === "mouse") return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drawingRef.current = true;
    setError("");
    const pt = pointerPoint(event);
    const nextStroke: Stroke = {
      color: inkColor,
      width: penWidth,
      points: [pt],
    };
    activeStrokeRef.current = nextStroke;
    redrawCanvas([...strokes, nextStroke]);
  }

  function handlePointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current || !activeStrokeRef.current) return;
    activeStrokeRef.current.points.push(pointerPoint(event));
    redrawCanvas([...strokes, activeStrokeRef.current]);
  }

  function finishStroke() {
    if (!drawingRef.current || !activeStrokeRef.current) return;
    drawingRef.current = false;
    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;
    setStrokes((prev) => [...prev, finished]);
  }

  async function saveDrawnSignature() {
    const canvas = canvasRef.current;
    if (!canvas || strokes.length === 0) {
      setError("Draw a signature on the blank pad first.");
      return;
    }
    setBusy(true);
    setError("");
    const controller = new AbortController();
    try {
      const { dataUrl, base64 } = exportTrimmedSignaturePng(canvas);
      const byteCheck = (base64.length * 3) / 4;
      if (byteCheck > 524288) {
        const fallbackBytes = bytesToBase64(
          Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)),
        );
        if ((fallbackBytes.length * 3) / 4 > 524288) {
          setError("Signature image exceeds 512 KiB limit.");
          return;
        }
      }
      const asset = await uploadCertificateAsset(
        eventId,
        csrf,
        { kind: "SIGNATURE", mime_type: "image/png", data_base64: base64 },
        controller.signal,
      );
      onUploaded(asset, dataUrl);
      onSelectSignature(asset.asset_id);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error && err.message === "EMPTY_SIGNATURE"
          ? "Draw a signature on the pad before saving."
          : certificateMessage(err),
      );
    } finally {
      setBusy(false);
    }
  }

  async function saveUploadedSignature() {
    if (!processedUpload) {
      setError("Choose a PNG or JPEG signature image first.");
      return;
    }
    setBusy(true);
    setError("");
    const controller = new AbortController();
    try {
      const asset = await uploadCertificateAsset(
        eventId,
        csrf,
        {
          kind: "SIGNATURE",
          mime_type: "image/png",
          data_base64: processedUpload.base64,
        },
        controller.signal,
      );
      onUploaded(asset, processedUpload.dataUrl);
      onSelectSignature(asset.asset_id);
      onClose();
    } catch (err) {
      setError(certificateMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  return (
    <div
      className="cert-modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="cert-signature-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cert-sig-modal-title"
      >
        <header className="cert-font-modal-head">
          <div>
            <span className="team-kicker">SIGNATORY SIGNATURE</span>
            <h2 id="cert-sig-modal-title">Add organizer or dean signature</h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="secondary-button cert-modal-close"
            onClick={onClose}
            aria-label="Close signature dialog"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </header>

        <div
          className="view-switch"
          role="tablist"
          aria-label="Signature input method"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "draw"}
            onClick={() => {
              setMode("draw");
              setError("");
            }}
          >
            <PenTool className="size-3.5" aria-hidden="true" />
            <span>Draw on blank screen</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "upload"}
            onClick={() => {
              setMode("upload");
              setError("");
            }}
          >
            <Upload className="size-3.5" aria-hidden="true" />
            <span>Upload PNG / JPEG</span>
          </button>
        </div>

        {error && (
          <div className="field-error" role="alert">
            {error}
          </div>
        )}

        {mode === "draw" ? (
          <>
            <div className="cert-sig-controls">
              <div className="cert-sig-swatch-group" aria-label="Ink colors">
                {INK_COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    aria-pressed={inkColor === c.hex}
                    className={`cert-sig-ink-chip${inkColor === c.hex ? " is-active" : ""}`}
                    onClick={() => setInkColor(c.hex)}
                  >
                    <span
                      className="cert-sig-ink-dot"
                      style={{ background: c.hex }}
                      aria-hidden="true"
                    />
                    <span>{c.label.split(" ")[1]}</span>
                  </button>
                ))}
              </div>
              <div className="cert-sig-swatch-group" aria-label="Pen thickness">
                {PEN_WIDTHS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    aria-pressed={penWidth === p.width}
                    className={`cert-sig-ink-chip${penWidth === p.width ? " is-active" : ""}`}
                    onClick={() => setPenWidth(p.width)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="cert-sig-pad-wrap">
              <canvas
                ref={canvasRef}
                className="cert-sig-canvas"
                aria-label="Blank signature drawing canvas"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={finishStroke}
                onPointerCancel={finishStroke}
              />
              <div className="cert-sig-baseline" aria-hidden="true" />
              {strokes.length === 0 && (
                <span className="cert-sig-hint">
                  Sign cleanly above this line (mouse, trackpad, or touch)
                </span>
              )}
            </div>

            <div className="cert-sig-controls">
              <div className="cert-sig-swatch-group">
                <button
                  type="button"
                  className="secondary-button"
                  disabled={strokes.length === 0 || busy}
                  onClick={() => setStrokes((prev) => prev.slice(0, -1))}
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  <span>Undo</span>
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={strokes.length === 0 || busy}
                  onClick={() => {
                    setStrokes([]);
                    setError("");
                  }}
                >
                  <Eraser className="size-3.5" aria-hidden="true" />
                  <span>Clear</span>
                </button>
              </div>
              <button
                type="button"
                disabled={busy || strokes.length === 0}
                onClick={() => void saveDrawnSignature()}
              >
                <Check className="size-4" aria-hidden="true" />
                <span>{busy ? "Saving…" : "Use Signature"}</span>
              </button>
            </div>
          </>
        ) : (
          <div className="cert-sig-upload-box">
            <label htmlFor="cert-sig-file-input">
              Select a PNG or JPEG signature scan (automatically normalized to
              transparent PNG)
            </label>
            <input
              id="cert-sig-file-input"
              type="file"
              accept="image/png,image/jpeg"
              onChange={(event) => {
                const file = event.target.files?.[0] ?? null;
                setUploadFile(file);
              }}
            />

            <div className="cert-sig-controls">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={knockoutWhite}
                  onChange={(event) => setKnockoutWhite(event.target.checked)}
                />
                <span>Clean white paper background</span>
              </label>

              <div className="cert-sig-swatch-group" aria-label="Ink tint">
                {(["original", "dark", "light"] as const).map((tone) => (
                  <button
                    key={tone}
                    type="button"
                    aria-pressed={inkTone === tone}
                    className={`cert-sig-ink-chip${inkTone === tone ? " is-active" : ""}`}
                    onClick={() => setInkTone(tone)}
                  >
                    {tone === "original"
                      ? "Original ink"
                      : tone === "dark"
                        ? "Dark ink"
                        : "White ink"}
                  </button>
                ))}
              </div>
            </div>

            {processedUpload && (
              <div
                className={`cert-sig-upload-preview${inkTone === "light" ? " is-dark-paper" : ""}`}
              >
                <img
                  src={processedUpload.dataUrl}
                  alt="Processed signature preview"
                />
              </div>
            )}

            <div
              className="cert-sig-controls"
              style={{ justifyContent: "flex-end" }}
            >
              <button
                type="button"
                disabled={busy || !processedUpload}
                onClick={() => void saveUploadedSignature()}
              >
                <Check className="size-4" aria-hidden="true" />
                <span>{busy ? "Uploading…" : "Use Uploaded Signature"}</span>
              </button>
            </div>
          </div>
        )}

        {savedSignatures.length > 0 && (
          <div
            style={{
              display: "grid",
              gap: "8px",
              paddingTop: "8px",
              borderTop: "1px solid var(--hairline)",
            }}
          >
            <span className="team-kicker">
              SAVED EVENT SIGNATURES ({savedSignatures.length})
            </span>
            <div className="cert-custom-saved-list">
              {savedSignatures.map((sig, idx) => {
                const selected = sig.asset_id === activeSignatureId;
                const url = assetPreviewUrls[sig.asset_id];
                return (
                  <button
                    key={sig.asset_id}
                    type="button"
                    className={`cert-custom-saved-pill${selected ? " is-selected" : ""}`}
                    aria-pressed={selected}
                    onClick={() => {
                      onSelectSignature(sig.asset_id);
                      onClose();
                    }}
                  >
                    {url ? (
                      <img
                        src={url}
                        alt={`Saved signature ${idx + 1}`}
                        style={{
                          height: "22px",
                          width: "54px",
                          objectFit: "contain",
                          background: "#fff",
                          borderRadius: "4px",
                          padding: "1px 4px",
                        }}
                      />
                    ) : (
                      <span>Signature #{idx + 1}</span>
                    )}
                    <span>
                      {sig.width}×{sig.height}px
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
