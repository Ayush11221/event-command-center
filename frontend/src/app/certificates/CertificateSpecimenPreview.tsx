import { useEffect, useRef, useState } from "react";
import { Eye, FileDown, Maximize2, QrCode, Upload } from "lucide-react";
import {
  CUSTOM_OVERLAY_KEYS,
  CUSTOM_TEMPLATE_ID,
  type CertificateCustomization,
  type CustomOverlayFieldKey,
  type CustomOverlayLayout,
  type StudioAssetDescriptor,
  type StudioFont,
  type StudioTemplate,
} from "../../services/certificates";
import {
  ensureCertificateFont,
  fontFamilyCss,
} from "../../services/certificate-fonts";
import { formatEventTime } from "../../services/event-time";
import { resolveFieldConfig } from "./CustomTemplateSection";

interface Props {
  templateId: string;
  templateDescriptor?: StudioTemplate;
  fontDescriptor?: StudioFont;
  allFonts?: StudioFont[];
  customization: CertificateCustomization;
  sampleRecipientName: string;
  longestRecipientName?: string;
  eventName: string;
  eventStartAt: string | null;
  eventTimeZone: string | null;
  certificateNumber?: string | null;
  previewBlobUrl: string | null;
  previewBusy: boolean;
  signaturePreviewUrl?: string | null;
  customBackgroundUrl?: string | null;
  customBackgroundAsset?: StudioAssetDescriptor | null;
  selectedFieldKey?: CustomOverlayFieldKey;
  onSelectFieldKey?: (key: CustomOverlayFieldKey) => void;
  onChangeCustomLayout?: (next: CustomOverlayLayout) => void;
  onOpenVisualEditor?: () => void;
  onGenerateServerPreview: () => void;
}

const OVERLAY_LABELS: Record<CustomOverlayFieldKey, string> = {
  recipient_name: "Recipient Name",
  title: "Heading",
  subtitle: "Subtitle",
  body: "Citation Body",
  issuer: "Issuer",
  signatory: "Signatory",
  issued_at: "Issue Date",
  certificate_number: "Certificate ID",
  qr_seal: "Verification QR Seal",
};

function clampPct(value: number): number {
  return Math.round(Math.max(4, Math.min(96, value)) * 10) / 10;
}

export function CertificateSpecimenPreview({
  templateId,
  templateDescriptor,
  fontDescriptor,
  allFonts = [],
  customization,
  sampleRecipientName,
  longestRecipientName,
  eventName,
  eventStartAt,
  eventTimeZone,
  certificateNumber,
  previewBlobUrl,
  previewBusy,
  signaturePreviewUrl,
  customBackgroundUrl,
  customBackgroundAsset,
  selectedFieldKey = "recipient_name",
  onSelectFieldKey,
  onChangeCustomLayout,
  onOpenVisualEditor,
  onGenerateServerPreview,
}: Props) {
  const [previewLongest, setPreviewLongest] = useState(false);
  const [snapGuides, setSnapGuides] = useState<{ x: boolean; y: boolean }>({
    x: false,
    y: false,
  });
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void ensureCertificateFont(fontDescriptor);
    if (templateId === CUSTOM_TEMPLATE_ID && allFonts.length > 0) {
      for (const key of CUSTOM_OVERLAY_KEYS) {
        const cfg = resolveFieldConfig(customization.custom_layout, key);
        if (cfg.enabled && cfg.font_id) {
          const overrideFont = allFonts.find((f) => f.font_id === cfg.font_id);
          if (overrideFont) void ensureCertificateFont(overrideFont);
        }
      }
    }
  }, [
    allFonts,
    customization.custom_layout,
    fontDescriptor,
    templateId,
  ]);

  const accent =
    (customization.accent_color &&
    /^#[0-9a-fA-F]{6}$/.test(customization.accent_color.trim())
      ? customization.accent_color.trim()
      : null) ??
    templateDescriptor?.accent_color ??
    "#3B60D1";

  const title =
    customization.title?.trim() ||
    templateDescriptor?.default_title ||
    "Certificate of Participation";
  const subtitle =
    customization.subtitle?.trim() ||
    templateDescriptor?.default_subtitle ||
    "THIS IS TO CERTIFY THAT";
  const rawBody =
    customization.body?.trim() ||
    templateDescriptor?.default_body ||
    "attended and completed verified sessions at {{event_name}} held on {{event_date}}.";
  const eventDate = eventStartAt
    ? formatEventTime(eventStartAt, eventTimeZone)
    : "Scheduled Date";
  const resolvedBody = rawBody
    .replaceAll("{{event_name}}", eventName)
    .replaceAll("{{event_date}}", eventDate);

  const issuer = customization.issuer?.trim() || "Event Command Center";
  const signatoryName =
    customization.signatory_name?.trim() || "Event Organizer";
  const signatoryRole =
    customization.signatory_role?.trim() || "Organizer Chair";
  const showQr = customization.show_qr_seal !== false;

  const showLongestToggle = Boolean(
    longestRecipientName && longestRecipientName !== sampleRecipientName,
  );
  const displayedRecipientName =
    previewLongest && longestRecipientName
      ? longestRecipientName
      : sampleRecipientName;

  const isCustom = templateId === CUSTOM_TEMPLATE_ID;
  const orientationSetting = customization.custom_layout?.orientation ?? "auto";
  const isPortrait =
    isCustom &&
    (orientationSetting === "portrait" ||
      (orientationSetting === "auto" &&
        customBackgroundAsset != null &&
        customBackgroundAsset.height > customBackgroundAsset.width));
  const pageWidthPt = isPortrait ? 595.28 : 841.89;
  const stageAspect = isPortrait ? "595.28 / 841.89" : "841.89 / 595.28";

  const isFramed = [
    "classic",
    "atelier-gold",
    "honor-scroll",
    "botanical-sage",
  ].includes(templateId);
  const hasSpine = templateId === "modern";
  const hasDarkHeader = templateId === "executive-navy";

  function updateFieldPosition(
    key: CustomOverlayFieldKey,
    xPct: number,
    yPct: number,
  ) {
    if (!onChangeCustomLayout) return;
    const snapX = Math.abs(xPct - 50) <= 1.2 ? 50 : xPct;
    const snapY = Math.abs(yPct - 50) <= 1.2 ? 50 : yPct;
    setSnapGuides({
      x: snapX === 50,
      y: snapY === 50,
    });
    const current = resolveFieldConfig(customization.custom_layout, key);
    onChangeCustomLayout({
      orientation: customization.custom_layout?.orientation ?? "auto",
      fields: {
        ...(customization.custom_layout?.fields ?? {}),
        [key]: {
          ...current,
          x_pct: clampPct(snapX),
          y_pct: clampPct(snapY),
        },
      },
    });
  }

  function startPointerDrag(
    key: CustomOverlayFieldKey,
    event: React.PointerEvent<HTMLButtonElement>,
  ) {
    if (event.button > 0 && event.pointerType === "mouse") return;
    event.preventDefault();
    onSelectFieldKey?.(key);
    const stage = stageRef.current;
    if (!stage || !onChangeCustomLayout) return;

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
  }

  function handleOverlayKeyDown(
    key: CustomOverlayFieldKey,
    event: React.KeyboardEvent<HTMLButtonElement>,
  ) {
    if (!onChangeCustomLayout) return;
    const step = event.shiftKey ? 2 : 0.5;
    const current = resolveFieldConfig(customization.custom_layout, key);
    let nx = current.x_pct;
    let ny = current.y_pct;
    if (event.key === "ArrowLeft") nx -= step;
    else if (event.key === "ArrowRight") nx += step;
    else if (event.key === "ArrowUp") ny -= step;
    else if (event.key === "ArrowDown") ny += step;
    else return;
    event.preventDefault();
    updateFieldPosition(key, nx, ny);
    window.setTimeout(() => setSnapGuides({ x: false, y: false }), 700);
  }

  function renderFieldContent(key: CustomOverlayFieldKey) {
    switch (key) {
      case "recipient_name":
        return displayedRecipientName;
      case "title":
        return title;
      case "subtitle":
        return subtitle;
      case "body":
        return resolvedBody;
      case "issuer":
        return issuer.toUpperCase();
      case "issued_at":
        return `Issued ${eventDate}`;
      case "certificate_number":
        return certificateNumber
          ? `ID ${certificateNumber.slice(0, 12)}`
          : "ID CERT-PREVIEW";
      case "signatory": {
        const sigCfg = resolveFieldConfig(
          customization.custom_layout,
          "signatory",
        );
        return (
          <span
            style={{ display: "inline-grid", gap: "2px", placeItems: "center" }}
          >
            {signaturePreviewUrl && (
              <img
                src={signaturePreviewUrl}
                alt="Signatory signature"
                style={{
                  maxHeight: "28px",
                  maxWidth: "96px",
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
  }

  return (
    <aside
      className="certificate-specimen-aside"
      aria-label="Live A4 certificate specimen preview"
    >
      <div className="specimen-header-bar">
        <span className="eyebrow">
          LIVE SPECIMEN ·{" "}
          {(isCustom
            ? "CUSTOM UPLOADED LAYOUT"
            : (templateDescriptor?.name ?? templateId)
          ).toUpperCase()}
        </span>
        <span className="team-kicker">
          {fontDescriptor?.family ?? fontDescriptor?.font_id ?? "Font"} ·{" "}
          {isPortrait ? "A4 Portrait" : "A4 Landscape"}
        </span>
      </div>

      {(showLongestToggle || isCustom) && (
        <div className="cert-preview-controls-row">
          {showLongestToggle && (
            <label
              className="cert-checkbox-row"
              title="Preview how the longest attendee name from your roster fits on this certificate layout"
            >
              <input
                type="checkbox"
                checked={previewLongest}
                onChange={(event) => setPreviewLongest(event.target.checked)}
              />
              <span>Preview longest roster name ({longestRecipientName})</span>
            </label>
          )}
          {isCustom && (
            <span className="cert-preview-drag-hint">
              <span>Drag fields or use Arrow keys</span>
              {onOpenVisualEditor && (
                <button
                  type="button"
                  className="v3-btn v3-btn-sm v3-btn-outline"
                  onClick={onOpenVisualEditor}
                >
                  <Maximize2 aria-hidden="true" size={13} />
                  <span>Full editor</span>
                </button>
              )}
            </span>
          )}
        </div>
      )}

      {isCustom ? (
        <div
          ref={stageRef}
          className="cert-overlay-stage"
          style={{
            aspectRatio: stageAspect,
            containerType: "inline-size",
            fontFamily: fontFamilyCss(fontDescriptor),
          }}
        >
          {customBackgroundUrl ? (
            <img
              src={customBackgroundUrl}
              alt="Custom certificate artwork preview"
              className="cert-overlay-bg"
            />
          ) : (
            <div
              style={{
                position: "absolute",
                inset: 0,
                display: "grid",
                placeItems: "center",
                gap: "8px",
                color: "#5c5d68",
                padding: "24px",
                textAlign: "center",
              }}
            >
              <div
                style={{ display: "grid", gap: "6px", placeItems: "center" }}
              >
                <Upload className="size-6" aria-hidden="true" />
                <strong style={{ color: "#14161C" }}>
                  No custom template uploaded yet
                </strong>
                <span style={{ fontSize: "0.84rem" }}>
                  Upload your PNG, JPEG, or 1-page PDF background in Step 2 to
                  position overlay fields directly on top.
                </span>
              </div>
            </div>
          )}

          <div className="cert-overlay-safe-zone" aria-hidden="true" />
          {snapGuides.x && (
            <div className="cert-overlay-snap-v" aria-hidden="true" />
          )}
          {snapGuides.y && (
            <div className="cert-overlay-snap-h" aria-hidden="true" />
          )}

          {CUSTOM_OVERLAY_KEYS.map((key) => {
            const cfg = resolveFieldConfig(customization.custom_layout, key);
            if (!cfg.enabled) return null;
            const active = selectedFieldKey === key;
            const fieldFont =
              cfg.font_id && allFonts.length > 0
                ? allFonts.find((f) => f.font_id === cfg.font_id)
                : undefined;
            return (
              <button
                key={key}
                type="button"
                className={`cert-overlay-item${active ? " is-active" : ""}`}
                aria-pressed={active}
                aria-label={`Position ${OVERLAY_LABELS[key]} (${cfg.x_pct}%, ${cfg.y_pct}%)`}
                onPointerDown={(event) => startPointerDrag(key, event)}
                onFocus={() => onSelectFieldKey?.(key)}
                onKeyDown={(event) => handleOverlayKeyDown(key, event)}
                style={{
                  left: `${cfg.x_pct}%`,
                  top: `${cfg.y_pct}%`,
                  width:
                    key === "qr_seal" ? `${cfg.max_width_pct}%` : undefined,
                  maxWidth: `${cfg.max_width_pct}%`,
                  color: cfg.color,
                  textAlign: cfg.align,
                  touchAction: "none",
                  fontFamily: fieldFont
                    ? fontFamilyCss(fieldFont)
                    : fontFamilyCss(fontDescriptor),
                  fontWeight: cfg.font_weight === "bold" ? 700 : 400,
                  fontSize:
                    key === "qr_seal"
                      ? undefined
                      : `calc(${cfg.font_size_pt} * 100cqw / ${pageWidthPt})`,
                }}
              >
                {renderFieldContent(key)}
              </button>
            );
          })}
        </div>
      ) : (
        <div
          className={`cert-specimen-sheet is-${templateId}${isFramed ? " is-framed" : ""}`}
          style={{
            fontFamily: fontFamilyCss(fontDescriptor),
            borderColor: accent,
          }}
        >
          {hasSpine && (
            <div className="cert-modern-spine" aria-hidden="true">
              <span
                className="cert-spine-mark"
                style={{ background: accent }}
              />
              <span>2026</span>
            </div>
          )}

          <div className="cert-specimen-body">
            {hasDarkHeader && (
              <div
                className="cert-exec-banner"
                style={{ borderBottomColor: accent }}
                aria-hidden="true"
              >
                <span>{issuer.toUpperCase()}</span>
                <span className="cert-exec-banner-tag">
                  OFFICIAL CREDENTIAL
                </span>
              </div>
            )}

            <div
              className={isFramed ? "cert-classic-inner" : "cert-sheet-inner"}
              style={isFramed ? { borderColor: accent } : undefined}
            >
              {!hasDarkHeader && (
                <div className="cert-specimen-top">
                  <span>{issuer.toUpperCase()}</span>
                  <span
                    className="cert-specimen-badge"
                    style={{ color: accent }}
                  >
                    • VERIFIED
                  </span>
                </div>
              )}

              <div className="cert-classic-center">
                <p className="cert-specimen-kind" style={{ color: accent }}>
                  {title}
                </p>
                <p className="cert-classic-sub">{subtitle}</p>
                <p className="cert-specimen-name">{displayedRecipientName}</p>
                <p className="cert-specimen-desc">{resolvedBody}</p>
              </div>

              <div className="cert-specimen-foot cert-classic-foot">
                <div>
                  {signaturePreviewUrl && (
                    <img
                      src={signaturePreviewUrl}
                      alt="Signatory signature"
                      style={{
                        maxHeight: "34px",
                        maxWidth: "120px",
                        objectFit: "contain",
                        display: "block",
                        marginBottom: "4px",
                      }}
                    />
                  )}
                  <strong>{signatoryName}</strong>
                  <span>{signatoryRole}</span>
                </div>
                {showQr ? (
                  <div
                    className="cert-qr-seal-box"
                    style={{ borderColor: accent }}
                    title="Verification QR seal encodes certificate UUID without PII"
                  >
                    <QrCode aria-hidden="true" className="size-6" />
                  </div>
                ) : (
                  <span
                    className="cert-gilt-seal"
                    style={{ borderColor: accent, color: accent }}
                    aria-hidden="true"
                  >
                    ECC
                  </span>
                )}
                <div>
                  <strong>Certificate ID</strong>
                  <span>
                    {certificateNumber
                      ? certificateNumber.slice(0, 12)
                      : "CERT-PREVIEW"}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="cert-specimen-actions-bar">
        <button
          type="button"
          className="secondary-button"
          disabled={previewBusy}
          onClick={onGenerateServerPreview}
        >
          <Eye aria-hidden="true" className="size-4" />
          <span>
            {previewBusy ? "Rendering server PDF…" : "Render exact server PDF"}
          </span>
        </button>
        {previewBlobUrl && (
          <a
            href={previewBlobUrl}
            download="certificate-studio-preview.pdf"
            className="secondary-button-link"
          >
            <FileDown aria-hidden="true" className="size-4" />
            <span>Open preview PDF</span>
          </a>
        )}
      </div>

      {previewBlobUrl && (
        <div className="cert-pdf-embed-wrap">
          <object
            className="certificate-preview"
            data={previewBlobUrl}
            type="application/pdf"
            aria-label="Rendered certificate server PDF preview"
          >
            <p className="field-help">
              PDF generated cleanly. Use the Open preview PDF link above if your
              browser blocks inline PDF embeds.
            </p>
          </object>
        </div>
      )}
    </aside>
  );
}
