import { useState } from "react";
import { FileText, Maximize2, Trash2, Upload } from "lucide-react";
import {
  bytesToBase64,
  certificateMessage,
  CUSTOM_OVERLAY_KEYS,
  DEFAULT_CUSTOM_OVERLAY_FIELDS,
  deleteCertificateAsset,
  uploadCertificateAsset,
  type CustomLayoutOrientation,
  type CustomOverlayAlign,
  type CustomOverlayField,
  type CustomOverlayFieldKey,
  type CustomOverlayLayout,
  type StudioAssetDescriptor,
  type StudioAssetMime,
} from "../../services/certificates";
import { rasterizePdfFirstPageForUpload } from "../../services/pdf-background";

interface CustomTemplateSectionProps {
  eventId: string;
  csrf: string;
  savedTemplates: StudioAssetDescriptor[];
  assetPreviewUrls?: Record<string, string>;
  activeAssetId?: string | null;
  customLayout?: CustomOverlayLayout | null;
  selectedFieldKey: CustomOverlayFieldKey;
  onSelectAsset: (assetId: string) => void;
  onAssetUploaded: (
    asset: StudioAssetDescriptor,
    previewDataUrl?: string,
  ) => void;
  onAssetDeleted?: (assetId: string) => void;
  onChangeLayout: (next: CustomOverlayLayout) => void;
  onSelectFieldKey: (key: CustomOverlayFieldKey) => void;
  onOpenVisualEditor?: () => void;
}

const FIELD_LABELS: Record<CustomOverlayFieldKey, string> = {
  recipient_name: "Recipient Name",
  title: "Certificate Heading",
  subtitle: "Subtitle / Citation",
  body: "Citation Body",
  issuer: "Issuer / College",
  signatory: "Signatory & Signature",
  issued_at: "Issue Date",
  certificate_number: "Certificate ID",
  qr_seal: "Verification QR Seal",
};

const QUICK_COLORS = ["#14161C", "#1E3A5F", "#4B5563", "#FFFFFF"];

export async function prepareUploadPayload(file: File): Promise<{
  mime_type: StudioAssetMime;
  data_base64: string;
  previewDataUrl?: string;
}> {
  const name = file.name.toLowerCase();
  const isPdf = file.type === "application/pdf" || name.endsWith(".pdf");
  const isPng = file.type === "image/png" || name.endsWith(".png");
  const isJpeg =
    file.type === "image/jpeg" ||
    name.endsWith(".jpg") ||
    name.endsWith(".jpeg");

  if (!isPdf && !isPng && !isJpeg) {
    throw new Error("UNSUPPORTED_FILE");
  }

  if (isPdf) {
    if (file.size > 10 * 1024 * 1024) {
      throw new Error("PDF_TOO_LARGE");
    }
    const buf = new Uint8Array(await file.arrayBuffer());
    if (file.size <= 1_258_291) {
      return {
        mime_type: "application/pdf",
        data_base64: bytesToBase64(buf),
      };
    }
    // Auto-optimize large 1.2–10 MB single-page Canva/Illustrator PDFs into a crisp high-res JPEG
    return rasterizePdfFirstPageForUpload(buf);
  }

  const rawBuf = new Uint8Array(await file.arrayBuffer());
  const mime: StudioAssetMime = isPng ? "image/png" : "image/jpeg";
  if (rawBuf.byteLength <= 1_100_000) {
    const b64 = bytesToBase64(rawBuf);
    return {
      mime_type: mime,
      data_base64: b64,
      previewDataUrl: `data:${mime};base64,${b64}`,
    };
  }

  // Client downscale oversized raster files safely under 1.2 MiB
  const objUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("IMAGE_DECODE"));
      el.src = objUrl;
    });
    const maxEdge = 2400;
    const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
    const w = Math.max(200, Math.round(img.width * scale));
    const h = Math.max(200, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("CANVAS_UNAVAILABLE");
    ctx.drawImage(img, 0, 0, w, h);

    const outMime: StudioAssetMime = isPng ? "image/png" : "image/jpeg";
    let dataUrl = canvas.toDataURL(outMime, 0.88);
    if (dataUrl.length * 0.75 > 1_180_000) {
      dataUrl = canvas.toDataURL("image/jpeg", 0.86);
    }
    const base64 = dataUrl.split(",")[1] ?? "";
    const resolvedMime: StudioAssetMime = dataUrl.startsWith("data:image/png")
      ? "image/png"
      : "image/jpeg";
    return {
      mime_type: resolvedMime,
      data_base64: base64,
      previewDataUrl: dataUrl,
    };
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

export function resolveFieldConfig(
  layout: CustomOverlayLayout | null | undefined,
  key: CustomOverlayFieldKey,
): Required<CustomOverlayField> {
  const base = DEFAULT_CUSTOM_OVERLAY_FIELDS[key];
  const override = layout?.fields?.[key];
  return {
    enabled: override?.enabled ?? base.enabled,
    x_pct: override?.x_pct ?? base.x_pct,
    y_pct: override?.y_pct ?? base.y_pct,
    font_size_pt: override?.font_size_pt ?? base.font_size_pt,
    max_width_pct: override?.max_width_pct ?? base.max_width_pct,
    align: override?.align ?? base.align,
    color: override?.color ?? base.color,
    font_id: override?.font_id ?? base.font_id,
    font_weight: override?.font_weight ?? base.font_weight,
  };
}

export function CustomTemplateSection({
  eventId,
  csrf,
  savedTemplates,
  assetPreviewUrls = {},
  activeAssetId,
  customLayout,
  selectedFieldKey,
  onSelectAsset,
  onAssetUploaded,
  onAssetDeleted,
  onChangeLayout,
  onSelectFieldKey,
  onOpenVisualEditor,
}: CustomTemplateSectionProps) {
  const [busy, setBusy] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState("");

  async function handleFileSelect(file: File | null) {
    if (!file) return;
    setBusy(true);
    setError("");
    const controller = new AbortController();
    try {
      const prepared = await prepareUploadPayload(file);
      const asset = await uploadCertificateAsset(
        eventId,
        csrf,
        {
          kind: "CUSTOM_TEMPLATE",
          mime_type: prepared.mime_type,
          data_base64: prepared.data_base64,
        },
        controller.signal,
      );
      onAssetUploaded(asset, prepared.previewDataUrl);
      onSelectAsset(asset.asset_id);
    } catch (err) {
      if (err instanceof Error && err.message === "UNSUPPORTED_FILE") {
        setError("Upload a PNG, JPEG, or single-page PDF file.");
      } else if (err instanceof Error && err.message === "MULTI_PAGE_PDF") {
        setError("Custom PDF templates must be single-page documents.");
      } else if (err instanceof Error && err.message === "PDF_TOO_LARGE") {
        setError("PDF backgrounds must be 10 MB or smaller.");
      } else {
        setError(certificateMessage(err));
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSavedAsset(assetId: string) {
    if (deletingId) return;
    setDeletingId(assetId);
    setError("");
    const controller = new AbortController();
    try {
      await deleteCertificateAsset(eventId, csrf, assetId, controller.signal);
      onAssetDeleted?.(assetId);
    } catch (err) {
      setError(certificateMessage(err));
    } finally {
      setDeletingId(null);
    }
  }

  function applyPreset(preset: "minimal" | "name_sig_qr" | "all") {
    const nextFields: Partial<
      Record<CustomOverlayFieldKey, CustomOverlayField>
    > = {};
    for (const key of CUSTOM_OVERLAY_KEYS) {
      const current = resolveFieldConfig(customLayout, key);
      let enabled = false;
      if (preset === "minimal") {
        enabled = key === "recipient_name" || key === "qr_seal";
      } else if (preset === "name_sig_qr") {
        enabled =
          key === "recipient_name" || key === "signatory" || key === "qr_seal";
      } else {
        enabled = true;
      }
      nextFields[key] = { ...current, enabled };
    }
    onChangeLayout({
      orientation: customLayout?.orientation ?? "auto",
      fields: nextFields,
    });
  }

  function updateField(
    key: CustomOverlayFieldKey,
    patch: Partial<CustomOverlayField>,
  ) {
    const current = resolveFieldConfig(customLayout, key);
    onChangeLayout({
      orientation: customLayout?.orientation ?? "auto",
      fields: {
        ...(customLayout?.fields ?? {}),
        [key]: { ...current, ...patch },
      },
    });
  }

  const activeField = resolveFieldConfig(customLayout, selectedFieldKey);

  return (
    <div className="cert-custom-panel">
      <div
        className={`cert-custom-dropzone cert-custom-dropzone-v3${isDragging ? " is-dragging" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          void handleFileSelect(e.dataTransfer.files?.[0] ?? null);
        }}
      >
        <label
          htmlFor="cert-custom-template-input"
          className="cert-dropzone-click-area"
        >
          <span className="cert-dropzone-icon-box" aria-hidden="true">
            <Upload size={18} />
          </span>
          <span className="cert-dropzone-copy">
            <strong>
              {busy
                ? "Optimizing & uploading artwork…"
                : "Click to choose certificate artwork or drag & drop here"}
            </strong>
            <span>
              PNG, JPEG, or single-page PDF · Canva &amp; Illustrator exports up
              to 10 MB auto-fit cleanly
            </span>
          </span>
          <span className="v3-btn v3-btn-sm v3-btn-outline">
            {busy ? "Uploading…" : "Browse file"}
          </span>
          <input
            id="cert-custom-template-input"
            type="file"
            className="cert-dropzone-hidden-input"
            aria-label="Upload custom certificate template"
            accept="image/png,image/jpeg,application/pdf"
            disabled={busy}
            onChange={(event) => {
              void handleFileSelect(event.target.files?.[0] ?? null);
              event.target.value = "";
            }}
          />
        </label>

        {error && (
          <div className="field-error" role="alert">
            {error}
          </div>
        )}
      </div>

      {savedTemplates.length > 0 && (
        <div className="cert-saved-templates-block">
          <span className="team-kicker">
            SAVED EVENT BACKGROUNDS ({savedTemplates.length})
          </span>
          <div className="cert-custom-saved-grid">
            {savedTemplates.map((tpl, idx) => {
              const selected = tpl.asset_id === activeAssetId;
              const ext =
                tpl.mime_type === "application/pdf"
                  ? "PDF"
                  : tpl.mime_type.replace("image/", "").toUpperCase();
              const orientLabel =
                tpl.height > tpl.width ? "Portrait" : "Landscape";
              const thumbUrl = assetPreviewUrls[tpl.asset_id];
              return (
                <div
                  key={tpl.asset_id}
                  className={`cert-saved-tpl-card${selected ? " is-selected" : ""}`}
                >
                  <button
                    type="button"
                    aria-pressed={selected}
                    className="cert-saved-tpl-select"
                    onClick={() => onSelectAsset(tpl.asset_id)}
                  >
                    <span className="cert-saved-tpl-thumb" aria-hidden="true">
                      {thumbUrl ? (
                        <img src={thumbUrl} alt="" />
                      ) : (
                        <FileText size={16} />
                      )}
                    </span>
                    <span className="cert-saved-tpl-meta">
                      <strong>Background #{idx + 1}</strong>
                      <span>
                        {orientLabel} · {tpl.width}×{tpl.height} {ext}
                      </span>
                    </span>
                  </button>
                  {onAssetDeleted && (
                    <button
                      type="button"
                      className="cert-saved-tpl-delete"
                      aria-label={`Delete Background #${idx + 1}`}
                      title="Remove unused template"
                      disabled={deletingId === tpl.asset_id}
                      onClick={() => void handleDeleteSavedAsset(tpl.asset_id)}
                    >
                      <Trash2 aria-hidden="true" size={14} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {onOpenVisualEditor && (
        <div className="cert-visual-editor-launch-card">
          <div>
            <strong>Visual Certificate Layout Studio</strong>
            <span>
              Drag layers on a full-size A4 canvas, pick individual Google Fonts
              &amp; bold weights per layer, snap to 50% center, and check safe
              print margins.
            </span>
          </div>
          <button
            type="button"
            className="v3-btn v3-btn-md v3-btn-primary"
            onClick={onOpenVisualEditor}
          >
            <Maximize2 aria-hidden="true" size={15} />
            <span>Open Visual Layout Editor</span>
          </button>
        </div>
      )}

      <details className="cert-inline-layout-details" open>
        <summary>Quick inline layer toggles &amp; exact coordinates</summary>
        <div className="cert-inline-layout-body">
          <div className="cert-editor-grid">
            <div className="field">
              <label htmlFor="cert-custom-orientation">Page orientation</label>
              <select
                id="cert-custom-orientation"
                value={customLayout?.orientation ?? "auto"}
                onChange={(event) =>
                  onChangeLayout({
                    orientation: event.target.value as CustomLayoutOrientation,
                    fields: customLayout?.fields ?? {},
                  })
                }
              >
                <option value="auto">Auto (match uploaded size)</option>
                <option value="landscape">A4 Landscape</option>
                <option value="portrait">A4 Portrait</option>
              </select>
            </div>
            <div className="field">
              <span style={{ fontSize: "0.84rem", fontWeight: 500 }}>
                One-click overlay presets
              </span>
              <div className="cert-custom-presets">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => applyPreset("minimal")}
                >
                  Minimal: Name + QR
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => applyPreset("name_sig_qr")}
                >
                  Name + Signature + QR
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => applyPreset("all")}
                >
                  Blank Paper: All Fields
                </button>
              </div>
            </div>
          </div>

          <div style={{ display: "grid", gap: "8px" }}>
            <span className="team-kicker">
              Overlay fields — click to edit or drag on preview
            </span>
            <div className="cert-custom-field-list">
              {CUSTOM_OVERLAY_KEYS.map((key) => {
                const cfg = resolveFieldConfig(customLayout, key);
                const isSelected = selectedFieldKey === key;
                return (
                  <div
                    key={key}
                    className={`cert-custom-field-row${isSelected ? " is-active" : ""}`}
                  >
                    <label
                      className="checkbox-row"
                      style={{ margin: 0, flex: "1 1 auto" }}
                    >
                      <input
                        type="checkbox"
                        aria-label={`Include ${FIELD_LABELS[key]}`}
                        checked={cfg.enabled}
                        onChange={(event) => {
                          updateField(key, { enabled: event.target.checked });
                          onSelectFieldKey(key);
                        }}
                      />
                      <span>{FIELD_LABELS[key]}</span>
                    </label>
                    <button
                      type="button"
                      className="secondary-button"
                      style={{
                        minHeight: "34px",
                        padding: "4px 10px",
                        fontSize: "0.78rem",
                      }}
                      onClick={() => onSelectFieldKey(key)}
                    >
                      {isSelected
                        ? "Editing"
                        : `${Math.round(cfg.x_pct)}%, ${Math.round(cfg.y_pct)}%`}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div
            className="cert-custom-field-inspector"
            aria-label={`Coordinates for ${FIELD_LABELS[selectedFieldKey]}`}
          >
            <div className="field">
              <label htmlFor="cert-field-x">X position (%)</label>
              <input
                id="cert-field-x"
                type="number"
                min={4}
                max={96}
                step={0.5}
                value={activeField.x_pct}
                onChange={(event) => {
                  const v = Number(event.target.value);
                  if (Number.isFinite(v)) {
                    updateField(selectedFieldKey, {
                      x_pct: Math.max(4, Math.min(96, v)),
                    });
                  }
                }}
              />
            </div>
            <div className="field">
              <label htmlFor="cert-field-y">Y position (%)</label>
              <input
                id="cert-field-y"
                type="number"
                min={4}
                max={96}
                step={0.5}
                value={activeField.y_pct}
                onChange={(event) => {
                  const v = Number(event.target.value);
                  if (Number.isFinite(v)) {
                    updateField(selectedFieldKey, {
                      y_pct: Math.max(4, Math.min(96, v)),
                    });
                  }
                }}
              />
            </div>
            {selectedFieldKey === "qr_seal" ? (
              <div className="field">
                <label htmlFor="cert-field-qr-size">QR width (%)</label>
                <input
                  id="cert-field-qr-size"
                  type="number"
                  min={15}
                  max={30}
                  step={1}
                  value={activeField.max_width_pct}
                  onChange={(event) => {
                    const v = Number(event.target.value);
                    if (Number.isFinite(v)) {
                      updateField(selectedFieldKey, {
                        max_width_pct: Math.max(15, Math.min(30, v)),
                      });
                    }
                  }}
                />
              </div>
            ) : (
              <div className="field">
                <label htmlFor="cert-field-size">Font size (pt)</label>
                <input
                  id="cert-field-size"
                  type="number"
                  min={8}
                  max={64}
                  step={0.5}
                  value={activeField.font_size_pt}
                  onChange={(event) => {
                    const v = Number(event.target.value);
                    if (Number.isFinite(v)) {
                      updateField(selectedFieldKey, {
                        font_size_pt: Math.max(8, Math.min(64, v)),
                      });
                    }
                  }}
                />
              </div>
            )}
            {selectedFieldKey !== "qr_seal" && (
              <div className="field">
                <label htmlFor="cert-field-align">Alignment</label>
                <select
                  id="cert-field-align"
                  value={activeField.align}
                  onChange={(event) =>
                    updateField(selectedFieldKey, {
                      align: event.target.value as CustomOverlayAlign,
                    })
                  }
                >
                  <option value="left">Left</option>
                  <option value="center">Center</option>
                  <option value="right">Right</option>
                </select>
              </div>
            )}
            <div className="field cert-custom-color-field">
              <label htmlFor="cert-field-color">Text color</label>
              <div className="cert-custom-color-row">
                <input
                  id="cert-field-color"
                  type="text"
                  maxLength={7}
                  value={activeField.color}
                  onChange={(event) =>
                    updateField(selectedFieldKey, { color: event.target.value })
                  }
                />
                <div className="cert-custom-color-swatches">
                  {QUICK_COLORS.map((c) => {
                    const isActive =
                      activeField.color.toUpperCase() === c.toUpperCase();
                    return (
                      <button
                        key={c}
                        type="button"
                        aria-label={`Set field color ${c}`}
                        aria-pressed={isActive}
                        className={`cert-custom-color-swatch${isActive ? " is-active" : ""}`}
                        onClick={() =>
                          updateField(selectedFieldKey, { color: c })
                        }
                        style={{ background: c }}
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      </details>
    </div>
  );
}
