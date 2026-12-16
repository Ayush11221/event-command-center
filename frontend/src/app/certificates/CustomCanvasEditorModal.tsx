import { useEffect, useRef, useState } from "react";
import {
  AlignCenter,
  AlignHorizontalJustifyCenter,
  AlignLeft,
  AlignRight,
  AlignVerticalJustifyCenter,
  Bold,
  Check,
  Eye,
  Grid,
  PenTool,
  QrCode,
  Upload,
  X,
} from "lucide-react";
import {
  CUSTOM_OVERLAY_KEYS,
  type CertificateCustomization,
  type CustomLayoutOrientation,
  type CustomOverlayAlign,
  type CustomOverlayField,
  type CustomOverlayFieldKey,
  type CustomOverlayLayout,
  type StudioAssetDescriptor,
  type StudioFont,
} from "../../services/certificates";
import {
  ensureCertificateFont,
  fontFamilyCss,
} from "../../services/certificate-fonts";
import { formatEventTime } from "../../services/event-time";
import { resolveFieldConfig } from "./CustomTemplateSection";

interface CustomCanvasEditorModalProps {
  open: boolean;
  customization: CertificateCustomization;
  primaryFont?: StudioFont;
  allFonts: StudioFont[];
  sampleRecipientName: string;
  longestRecipientName?: string;
  eventName: string;
  eventStartAt: string | null;
  eventTimeZone: string | null;
  signaturePreviewUrl?: string | null;
  customBackgroundUrl?: string | null;
  customBackgroundAsset?: StudioAssetDescriptor | null;
  selectedFieldKey: CustomOverlayFieldKey;
  uploadBusy?: boolean;
  previewBusy?: boolean;
  onSelectFieldKey: (key: CustomOverlayFieldKey) => void;
  onChangeCustomization: (next: CertificateCustomization) => void;
  onOpenSignatureModal: () => void;
  onUploadFile: (file: File) => void;
  onRenderServerPreview: () => void;
  onClose: () => void;
}

const LAYER_LABELS: Record<CustomOverlayFieldKey, string> = {
  recipient_name: "Recipient Name",
  title: "Certificate Heading",
  subtitle: "Subtitle / Kicker",
  body: "Citation Paragraph",
  issuer: "Issuing Organization",
  signatory: "Signatory & Signature",
  issued_at: "Issue Date",
  certificate_number: "Certificate ID",
  qr_seal: "Verification QR Seal",
};

const INK_SWATCHES = [
  { hex: "#14161C", label: "Rich Ink" },
  { hex: "#363842", label: "Charcoal" },
  { hex: "#5C5D68", label: "Muted Slate" },
  { hex: "#7A5C2E", label: "Antique Gold" },
  { hex: "#1F4D3D", label: "Forest" },
  { hex: "#FFFFFF", label: "Pure White" },
];

function clampPct(value: number): number {
  return Math.round(Math.max(4, Math.min(96, value)) * 10) / 10;
}

export function CustomCanvasEditorModal({
  open,
  customization,
  primaryFont,
  allFonts,
  sampleRecipientName,
  longestRecipientName,
  eventName,
  eventStartAt,
  eventTimeZone,
  signaturePreviewUrl,
  customBackgroundUrl,
  customBackgroundAsset,
  selectedFieldKey,
  uploadBusy = false,
  previewBusy = false,
  onSelectFieldKey,
  onChangeCustomization,
  onOpenSignatureModal,
  onUploadFile,
  onRenderServerPreview,
  onClose,
}: CustomCanvasEditorModalProps) {
  const [showSafeGuide, setShowSafeGuide] = useState(true);
  const [useLongestName, setUseLongestName] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [snapGuides, setSnapGuides] = useState<{ x: boolean; y: boolean }>({
    x: false,
    y: false,
  });
  const stageRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, open]);

  useEffect(() => {
    if (!open) return;
    void ensureCertificateFont(primaryFont);
    for (const key of CUSTOM_OVERLAY_KEYS) {
      const cfg = resolveFieldConfig(customization.custom_layout, key);
      if (cfg.font_id) {
        const font = allFonts.find((f) => f.font_id === cfg.font_id);
        if (font) void ensureCertificateFont(font);
      }
    }
  }, [allFonts, customization.custom_layout, open, primaryFont]);

  if (!open) return null;

  const customLayout = customization.custom_layout;
  const orientation = customLayout?.orientation ?? "auto";
  const isPortrait =
    orientation === "portrait" ||
    (orientation === "auto" &&
      customBackgroundAsset != null &&
      customBackgroundAsset.height > customBackgroundAsset.width);
  const pageWidthPt = isPortrait ? 595.28 : 841.89;
  const stageAspect = isPortrait ? "595.28 / 841.89" : "841.89 / 595.28";

  const titleText =
    customization.title?.trim() || "Certificate of Achievement";
  const subtitleText =
    customization.subtitle?.trim() || "THIS IS TO CERTIFY THAT";
  const eventDate = eventStartAt
    ? formatEventTime(eventStartAt, eventTimeZone)
    : "Scheduled Date";
  const rawBody =
    customization.body?.trim() ||
    "has successfully participated in {{event_name}} held on {{event_date}}.";
  const resolvedBody = rawBody
    .replaceAll("{{event_name}}", eventName)
    .replaceAll("{{event_date}}", eventDate);
  const issuerText = customization.issuer?.trim() || "Event Command Center";
  const signatoryName =
    customization.signatory_name?.trim() || "Event Organizer";
  const signatoryRole =
    customization.signatory_role?.trim() || "Program Chair";

  const hasDistinctLongest = Boolean(
    longestRecipientName && longestRecipientName !== sampleRecipientName,
  );
  const displayedName =
    useLongestName && longestRecipientName
      ? longestRecipientName
      : sampleRecipientName;

  const activeField = resolveFieldConfig(customLayout, selectedFieldKey);
  const activeFieldFont = activeField.font_id
    ? allFonts.find((f) => f.font_id === activeField.font_id)
    : undefined;

  const updateLayout = (nextLayout: CustomOverlayLayout) => {
    onChangeCustomization({
      ...customization,
      custom_layout: nextLayout,
    });
  };

  const updateField = (
    key: CustomOverlayFieldKey,
    patch: Partial<CustomOverlayField>,
  ) => {
    const current = resolveFieldConfig(customLayout, key);
    updateLayout({
      orientation: customLayout?.orientation ?? "auto",
      fields: {
        ...(customLayout?.fields ?? {}),
        [key]: { ...current, ...patch },
      },
    });
  };

  const applyPreset = (preset: "minimal" | "name_sig_qr" | "all") => {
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
    updateLayout({
      orientation: customLayout?.orientation ?? "auto",
      fields: nextFields,
    });
  };

  const updateFieldPosition = (
    key: CustomOverlayFieldKey,
    xPct: number,
    yPct: number,
  ) => {
    const snapX = Math.abs(xPct - 50) <= 1.4 ? 50 : xPct;
    const snapY = Math.abs(yPct - 50) <= 1.4 ? 50 : yPct;
    setSnapGuides({
      x: snapX === 50,
      y: snapY === 50,
    });
    updateField(key, {
      x_pct: clampPct(snapX),
      y_pct: clampPct(snapY),
    });
  };

  const startPointerDrag = (
    key: CustomOverlayFieldKey,
    event: React.PointerEvent<HTMLButtonElement>,
  ) => {
    if (event.button > 0 && event.pointerType === "mouse") return;
    event.preventDefault();
    onSelectFieldKey(key);
    const stage = stageRef.current;
    if (!stage) return;

    const moveHandler = (moveEvent: PointerEvent) => {
      const rect = stage.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const xPct = ((moveEvent.clientX - rect.left) / rect.width) * 100;
      const yPct = ((moveEvent.clientY - rect.top) / rect.height) * 100;
      updateFieldPosition(key, xPct, yPct);
    };

    const upHandler = () => {
      setSnapGuides({ x: false, y: false });
      window.removeEventListener("pointermove", moveHandler);
      window.removeEventListener("pointerup", upHandler);
      window.removeEventListener("pointercancel", upHandler);
    };

    window.addEventListener("pointermove", moveHandler);
    window.addEventListener("pointerup", upHandler);
    window.addEventListener("pointercancel", upHandler);
  };

  const handleOverlayKeyDown = (
    key: CustomOverlayFieldKey,
    event: React.KeyboardEvent<HTMLButtonElement>,
  ) => {
    const step = event.shiftKey ? 2 : 0.5;
    const current = resolveFieldConfig(customLayout, key);
    let nx = current.x_pct;
    let ny = current.y_pct;
    if (event.key === "ArrowLeft") nx -= step;
    else if (event.key === "ArrowRight") nx += step;
    else if (event.key === "ArrowUp") ny -= step;
    else if (event.key === "ArrowDown") ny += step;
    else return;
    event.preventDefault();
    updateFieldPosition(key, nx, ny);
    window.setTimeout(() => setSnapGuides({ x: false, y: false }), 650);
  };

  const renderCanvasLayer = (key: CustomOverlayFieldKey) => {
    switch (key) {
      case "recipient_name":
        return displayedName;
      case "title":
        return titleText;
      case "subtitle":
        return subtitleText;
      case "body":
        return resolvedBody;
      case "issuer":
        return issuerText.toUpperCase();
      case "issued_at":
        return `Issued ${eventDate}`;
      case "certificate_number":
        return "ID CERT-PREVIEW";
      case "signatory": {
        const sigCfg = resolveFieldConfig(customLayout, "signatory");
        return (
          <span
            style={{ display: "inline-grid", gap: "2px", placeItems: "center" }}
          >
            {signaturePreviewUrl && (
              <img
                src={signaturePreviewUrl}
                alt="Signatory signature"
                style={{
                  maxHeight: "34px",
                  maxWidth: "110px",
                  objectFit: "contain",
                  display: "block",
                }}
              />
            )}
            <span
              style={{
                borderTop: "1px solid currentColor",
                paddingTop: "2px",
                fontWeight: sigCfg.font_weight === "normal" ? 400 : 700,
                display: "block",
              }}
            >
              {signatoryName}
            </span>
            <span
              style={{
                fontSize: "0.78em",
                fontWeight: 400,
                opacity: 0.78,
              }}
            >
              {signatoryRole}
            </span>
          </span>
        );
      }
      case "qr_seal":
        return (
          <span
            style={{
              display: "grid",
              placeItems: "center",
              padding: "4px",
              border: "1px solid #14161C",
              background: "#FFFFFF",
              color: "#14161C",
              borderRadius: "3px",
            }}
          >
            <QrCode className="size-7" aria-hidden="true" />
          </span>
        );
    }
  };

  return (
    <div
      className="cert-canvas-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="cert-canvas-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Visual Certificate Layout Editor"
      >
        {/* Top Toolbar */}
        <header className="cert-canvas-modal-header">
          <div>
            <span className="team-kicker">VISUAL LAYOUT STUDIO</span>
            <h2>Position &amp; Style Certificate Layers</h2>
          </div>

          <div className="cert-canvas-header-controls">
            <select
              aria-label="Canvas page orientation"
              className="cert-canvas-orient-select"
              value={orientation}
              onChange={(e) =>
                updateLayout({
                  orientation: e.target.value as CustomLayoutOrientation,
                  fields: customLayout?.fields ?? {},
                })
              }
            >
              <option value="auto">Auto Orientation</option>
              <option value="landscape">A4 Landscape</option>
              <option value="portrait">A4 Portrait</option>
            </select>

            <button
              type="button"
              className={`v3-btn v3-btn-sm v3-btn-outline${showSafeGuide ? " is-toggled" : ""}`}
              aria-pressed={showSafeGuide}
              onClick={() => setShowSafeGuide((v) => !v)}
            >
              <Grid aria-hidden="true" size={14} />
              <span>Print guide</span>
            </button>

            {hasDistinctLongest && (
              <button
                type="button"
                className={`v3-btn v3-btn-sm v3-btn-outline${useLongestName ? " is-toggled" : ""}`}
                aria-pressed={useLongestName}
                onClick={() => setUseLongestName((v) => !v)}
              >
                <span>{useLongestName ? "Longest name" : "Sample name"}</span>
              </button>
            )}

            <button
              type="button"
              className="v3-btn v3-btn-sm v3-btn-outline"
              disabled={previewBusy || !customBackgroundUrl}
              onClick={onRenderServerPreview}
            >
              <Eye aria-hidden="true" size={14} />
              <span>{previewBusy ? "Rendering…" : "Server PDF"}</span>
            </button>

            <button
              type="button"
              className="v3-btn v3-btn-sm v3-btn-primary"
              onClick={onClose}
            >
              <Check aria-hidden="true" size={14} />
              <span>Done</span>
            </button>

            <button
              type="button"
              className="v3-btn v3-btn-sm v3-btn-outline v3-btn-icon"
              aria-label="Close visual layout editor"
              onClick={onClose}
            >
              <X aria-hidden="true" size={15} />
            </button>
          </div>
        </header>

        {/* Presets + Layer Chips Bar */}
        <div className="cert-canvas-layers-strip">
          <div className="cert-canvas-preset-group">
            <span className="team-kicker">PRESETS</span>
            <button
              type="button"
              className="cert-layer-preset-btn"
              onClick={() => applyPreset("minimal")}
            >
              Name + QR
            </button>
            <button
              type="button"
              className="cert-layer-preset-btn"
              onClick={() => applyPreset("name_sig_qr")}
            >
              Name + Signatory + QR
            </button>
            <button
              type="button"
              className="cert-layer-preset-btn"
              onClick={() => applyPreset("all")}
            >
              All 9 Layers
            </button>
          </div>

          <div
            className="cert-canvas-layer-pills"
            role="group"
            aria-label="Toggle and select overlay layers"
          >
            {CUSTOM_OVERLAY_KEYS.map((key) => {
              const cfg = resolveFieldConfig(customLayout, key);
              const isSelected = selectedFieldKey === key;
              return (
                <div
                  key={key}
                  className={`cert-layer-chip${cfg.enabled ? " is-enabled" : ""}${isSelected ? " is-selected" : ""}`}
                >
                  <input
                    type="checkbox"
                    aria-label={`Toggle ${LAYER_LABELS[key]} layer`}
                    checked={cfg.enabled}
                    onChange={(e) => {
                      updateField(key, { enabled: e.target.checked });
                      onSelectFieldKey(key);
                    }}
                  />
                  <button
                    type="button"
                    className="cert-layer-chip-select"
                    onClick={() => {
                      if (!cfg.enabled) {
                        updateField(key, { enabled: true });
                      }
                      onSelectFieldKey(key);
                    }}
                  >
                    {LAYER_LABELS[key]}
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Main Workspace: Stage + Selected Layer Inspector */}
        <div className="cert-canvas-body">
          <div className="cert-canvas-stage-column">
            <div className="cert-canvas-stage-well">
              <div
                ref={stageRef}
                className={`cert-overlay-stage cert-canvas-large-stage${isPortrait ? " is-portrait" : ""}${isDraggingFile ? " is-drop-active" : ""}`}
                style={{
                  aspectRatio: stageAspect,
                  containerType: "inline-size",
                  fontFamily: fontFamilyCss(primaryFont),
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(true);
                }}
                onDragLeave={() => setIsDraggingFile(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) onUploadFile(file);
                }}
              >
                {customBackgroundUrl ? (
                  <img
                    src={customBackgroundUrl}
                    alt="Custom certificate background"
                    className="cert-overlay-bg"
                  />
                ) : (
                  <div className="cert-canvas-empty-drop">
                    <Upload aria-hidden="true" size={26} />
                    <strong>Drop your certificate artwork here</strong>
                    <span>
                      PNG, JPEG, or 1-page PDF (Canva / Illustrator exports up
                      to 10 MB auto-fit cleanly)
                    </span>
                    <button
                      type="button"
                      className="v3-btn v3-btn-sm v3-btn-primary"
                      disabled={uploadBusy}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {uploadBusy ? "Uploading…" : "Choose artwork file"}
                    </button>
                  </div>
                )}

                {showSafeGuide && (
                  <div className="cert-overlay-safe-zone" aria-hidden="true" />
                )}
                {snapGuides.x && (
                  <div className="cert-overlay-snap-v" aria-hidden="true" />
                )}
                {snapGuides.y && (
                  <div className="cert-overlay-snap-h" aria-hidden="true" />
                )}

                {CUSTOM_OVERLAY_KEYS.map((key) => {
                  const cfg = resolveFieldConfig(customLayout, key);
                  if (!cfg.enabled) return null;
                  const active = selectedFieldKey === key;
                  const layerFont = cfg.font_id
                    ? allFonts.find((f) => f.font_id === cfg.font_id)
                    : undefined;
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`cert-overlay-item${active ? " is-active" : ""}`}
                      aria-pressed={active}
                      aria-label={`Canvas layer ${LAYER_LABELS[key]} (${cfg.x_pct}%, ${cfg.y_pct}%)`}
                      onPointerDown={(e) => startPointerDrag(key, e)}
                      onFocus={() => onSelectFieldKey(key)}
                      onKeyDown={(e) => handleOverlayKeyDown(key, e)}
                      style={{
                        left: `${cfg.x_pct}%`,
                        top: `${cfg.y_pct}%`,
                        width:
                          key === "qr_seal"
                            ? `${cfg.max_width_pct}%`
                            : undefined,
                        maxWidth: `${cfg.max_width_pct}%`,
                        color: cfg.color,
                        textAlign: cfg.align,
                        touchAction: "none",
                        fontFamily: layerFont
                          ? fontFamilyCss(layerFont)
                          : fontFamilyCss(primaryFont),
                        fontWeight: cfg.font_weight === "bold" ? 700 : 400,
                        fontSize:
                          key === "qr_seal"
                            ? undefined
                            : `calc(${cfg.font_size_pt} * 100cqw / ${pageWidthPt})`,
                      }}
                    >
                      {renderCanvasLayer(key)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="cert-canvas-stage-footer">
              <span>
                Drag any active layer directly on the certificate, or nudge with
                Arrow keys (hold Shift for 2% steps). Center snap lines appear
                at 50%.
              </span>
              <input
                ref={fileInputRef}
                type="file"
                hidden
                accept="image/png,image/jpeg,application/pdf"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onUploadFile(f);
                  e.target.value = "";
                }}
              />
              {customBackgroundUrl && (
                <button
                  type="button"
                  className="v3-btn v3-btn-sm v3-btn-outline"
                  disabled={uploadBusy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload aria-hidden="true" size={13} />
                  <span>{uploadBusy ? "Uploading…" : "Replace artwork"}</span>
                </button>
              )}
            </div>
          </div>

          {/* Right Inspector Panel */}
          <aside
            className="cert-canvas-inspector"
            aria-label={`Layer inspector for ${LAYER_LABELS[selectedFieldKey]}`}
          >
            <div className="cert-inspector-head">
              <div>
                <span className="team-kicker">SELECTED LAYER</span>
                <h3>{LAYER_LABELS[selectedFieldKey]}</h3>
              </div>
              <label className="cert-inspector-toggle">
                <input
                  type="checkbox"
                  checked={activeField.enabled}
                  onChange={(e) =>
                    updateField(selectedFieldKey, { enabled: e.target.checked })
                  }
                />
                <span>{activeField.enabled ? "Visible" : "Hidden"}</span>
              </label>
            </div>

            {/* Inline Copy / Signature Shortcuts for Static Layers */}
            {selectedFieldKey === "title" && (
              <div className="cert-inspector-group">
                <label htmlFor="canvas-edit-title">Heading text</label>
                <input
                  id="canvas-edit-title"
                  type="text"
                  maxLength={80}
                  value={customization.title ?? ""}
                  placeholder="Certificate of Achievement"
                  onChange={(e) =>
                    onChangeCustomization({
                      ...customization,
                      title: e.target.value,
                    })
                  }
                />
              </div>
            )}

            {selectedFieldKey === "subtitle" && (
              <div className="cert-inspector-group">
                <label htmlFor="canvas-edit-subtitle">Subtitle text</label>
                <input
                  id="canvas-edit-subtitle"
                  type="text"
                  maxLength={80}
                  value={customization.subtitle ?? ""}
                  placeholder="THIS IS TO CERTIFY THAT"
                  onChange={(e) =>
                    onChangeCustomization({
                      ...customization,
                      subtitle: e.target.value,
                    })
                  }
                />
              </div>
            )}

            {selectedFieldKey === "body" && (
              <div className="cert-inspector-group">
                <label htmlFor="canvas-edit-body">Citation paragraph</label>
                <textarea
                  id="canvas-edit-body"
                  rows={3}
                  maxLength={280}
                  value={customization.body ?? ""}
                  placeholder="has successfully participated in {{event_name}} held on {{event_date}}."
                  onChange={(e) =>
                    onChangeCustomization({
                      ...customization,
                      body: e.target.value,
                    })
                  }
                />
              </div>
            )}

            {selectedFieldKey === "issuer" && (
              <div className="cert-inspector-group">
                <label htmlFor="canvas-edit-issuer">Issuing organization</label>
                <input
                  id="canvas-edit-issuer"
                  type="text"
                  maxLength={100}
                  value={customization.issuer ?? ""}
                  placeholder="Event Command Center"
                  onChange={(e) =>
                    onChangeCustomization({
                      ...customization,
                      issuer: e.target.value,
                    })
                  }
                />
              </div>
            )}

            {selectedFieldKey === "signatory" && (
              <div className="cert-inspector-group">
                <label htmlFor="canvas-edit-sig-name">Signatory name</label>
                <input
                  id="canvas-edit-sig-name"
                  type="text"
                  maxLength={80}
                  value={customization.signatory_name ?? ""}
                  placeholder="Event Organizer"
                  onChange={(e) =>
                    onChangeCustomization({
                      ...customization,
                      signatory_name: e.target.value,
                    })
                  }
                />
                <label htmlFor="canvas-edit-sig-role">Signatory role</label>
                <input
                  id="canvas-edit-sig-role"
                  type="text"
                  maxLength={80}
                  value={customization.signatory_role ?? ""}
                  placeholder="Program Chair"
                  onChange={(e) =>
                    onChangeCustomization({
                      ...customization,
                      signatory_role: e.target.value,
                    })
                  }
                />
                <button
                  type="button"
                  className="v3-btn v3-btn-sm v3-btn-outline"
                  onClick={onOpenSignatureModal}
                >
                  <PenTool aria-hidden="true" size={14} />
                  <span>
                    {customization.signature_asset_id
                      ? "Change drawn/uploaded signature"
                      : "Draw / upload signature"}
                  </span>
                </button>
              </div>
            )}

            {/* Quick Center Alignment */}
            <div className="cert-inspector-group">
              <span className="team-kicker">QUICK ALIGN ON PAGE</span>
              <div className="cert-inspector-btn-row">
                <button
                  type="button"
                  className="v3-btn v3-btn-sm v3-btn-outline"
                  onClick={() => updateField(selectedFieldKey, { x_pct: 50 })}
                >
                  <AlignHorizontalJustifyCenter aria-hidden="true" size={14} />
                  <span>Center X (50%)</span>
                </button>
                <button
                  type="button"
                  className="v3-btn v3-btn-sm v3-btn-outline"
                  onClick={() => updateField(selectedFieldKey, { y_pct: 50 })}
                >
                  <AlignVerticalJustifyCenter aria-hidden="true" size={14} />
                  <span>Center Y (50%)</span>
                </button>
              </div>
            </div>

            {selectedFieldKey !== "qr_seal" ? (
              <>
                {/* Per-field Font Family & Weight */}
                <div className="cert-inspector-group">
                  <label htmlFor="canvas-field-font">Layer font family</label>
                  <select
                    id="canvas-field-font"
                    value={activeField.font_id}
                    style={{
                      fontFamily: activeFieldFont
                        ? fontFamilyCss(activeFieldFont)
                        : fontFamilyCss(primaryFont),
                    }}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const fontObj = allFonts.find(
                        (f) => f.font_id === nextId,
                      );
                      if (fontObj) void ensureCertificateFont(fontObj);
                      updateField(selectedFieldKey, { font_id: nextId });
                    }}
                  >
                    <option value="">
                      Default ({primaryFont?.family ?? "Certificate font"})
                    </option>
                    {allFonts.map((f) => (
                      <option key={f.font_id} value={f.font_id}>
                        {f.family ?? f.font_id} ({f.category ?? "font"})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="cert-inspector-split">
                  <div className="cert-inspector-group">
                    <span className="team-kicker">WEIGHT</span>
                    <div className="cert-segmented-control">
                      <button
                        type="button"
                        aria-pressed={activeField.font_weight === "normal"}
                        className={
                          activeField.font_weight === "normal"
                            ? "is-active"
                            : undefined
                        }
                        onClick={() =>
                          updateField(selectedFieldKey, {
                            font_weight: "normal",
                          })
                        }
                      >
                        Regular
                      </button>
                      <button
                        type="button"
                        aria-pressed={activeField.font_weight === "bold"}
                        className={
                          activeField.font_weight === "bold"
                            ? "is-active"
                            : undefined
                        }
                        onClick={() =>
                          updateField(selectedFieldKey, { font_weight: "bold" })
                        }
                      >
                        <Bold aria-hidden="true" size={13} />
                        <span>Bold</span>
                      </button>
                    </div>
                  </div>

                  <div className="cert-inspector-group">
                    <span className="team-kicker">TEXT ALIGN</span>
                    <div className="cert-segmented-control">
                      {(
                        [
                          ["left", AlignLeft, "Left"],
                          ["center", AlignCenter, "Center"],
                          ["right", AlignRight, "Right"],
                        ] as const
                      ).map(([al, Icon, label]) => (
                        <button
                          key={al}
                          type="button"
                          aria-label={`Align ${label}`}
                          aria-pressed={activeField.align === al}
                          className={
                            activeField.align === al ? "is-active" : undefined
                          }
                          onClick={() =>
                            updateField(selectedFieldKey, {
                              align: al as CustomOverlayAlign,
                            })
                          }
                        >
                          <Icon aria-hidden="true" size={14} />
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Font Size Slider */}
                <div className="cert-inspector-group">
                  <div className="cert-slider-label-row">
                    <label htmlFor="canvas-font-size-range">Font size</label>
                    <strong>{activeField.font_size_pt} pt</strong>
                  </div>
                  <input
                    id="canvas-font-size-range"
                    type="range"
                    min={8}
                    max={64}
                    step={0.5}
                    value={activeField.font_size_pt}
                    onChange={(e) =>
                      updateField(selectedFieldKey, {
                        font_size_pt: Number(e.target.value),
                      })
                    }
                  />
                </div>

                {/* Max Text Box Width Slider */}
                <div className="cert-inspector-group">
                  <div className="cert-slider-label-row">
                    <label htmlFor="canvas-max-width-range">
                      Max text box width
                    </label>
                    <strong>{activeField.max_width_pct}%</strong>
                  </div>
                  <input
                    id="canvas-max-width-range"
                    type="range"
                    min={15}
                    max={95}
                    step={1}
                    value={activeField.max_width_pct}
                    onChange={(e) =>
                      updateField(selectedFieldKey, {
                        max_width_pct: Number(e.target.value),
                      })
                    }
                  />
                </div>
              </>
            ) : (
              <div className="cert-inspector-group">
                <div className="cert-slider-label-row">
                  <label htmlFor="canvas-qr-size-range">QR seal size</label>
                  <strong>{activeField.max_width_pct}%</strong>
                </div>
                <input
                  id="canvas-qr-size-range"
                  type="range"
                  min={15}
                  max={30}
                  step={1}
                  value={Math.max(15, Math.min(30, activeField.max_width_pct))}
                  onChange={(e) =>
                    updateField("qr_seal", {
                      max_width_pct: Number(e.target.value),
                    })
                  }
                />
              </div>
            )}

            {/* Layer Color */}
            <div className="cert-inspector-group">
              <label htmlFor="canvas-layer-color">
                {selectedFieldKey === "qr_seal" ? "QR ink color" : "Text color"}
              </label>
              <div className="cert-swatch-row">
                {INK_SWATCHES.map((sw) => {
                  const active =
                    activeField.color.toUpperCase() === sw.hex.toUpperCase();
                  return (
                    <button
                      key={sw.hex}
                      type="button"
                      aria-label={`Use ${sw.label} (${sw.hex})`}
                      aria-pressed={active}
                      className={`cert-swatch-btn${active ? " is-active" : ""}`}
                      style={{ background: sw.hex }}
                      onClick={() =>
                        updateField(selectedFieldKey, { color: sw.hex })
                      }
                    />
                  );
                })}
                <input
                  id="canvas-layer-color"
                  type="text"
                  maxLength={7}
                  className="cert-hex-input"
                  value={activeField.color}
                  onChange={(e) =>
                    updateField(selectedFieldKey, { color: e.target.value })
                  }
                />
              </div>
            </div>

            {/* Collapsible Exact X% / Y% */}
            <details className="cert-inspector-coords-disclosure">
              <summary>
                Exact coordinates ({activeField.x_pct}%, {activeField.y_pct}%)
              </summary>
              <div className="cert-inspector-coords-grid">
                <div>
                  <label htmlFor="canvas-exact-x">X (%)</label>
                  <input
                    id="canvas-exact-x"
                    type="number"
                    min={4}
                    max={96}
                    step={0.5}
                    value={activeField.x_pct}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) {
                        updateField(selectedFieldKey, { x_pct: clampPct(v) });
                      }
                    }}
                  />
                </div>
                <div>
                  <label htmlFor="canvas-exact-y">Y (%)</label>
                  <input
                    id="canvas-exact-y"
                    type="number"
                    min={4}
                    max={96}
                    step={0.5}
                    value={activeField.y_pct}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) {
                        updateField(selectedFieldKey, { y_pct: clampPct(v) });
                      }
                    }}
                  />
                </div>
              </div>
            </details>
          </aside>
        </div>
      </div>
    </div>
  );
}
