import { RotateCcw, Type } from "lucide-react";
import {
  CUSTOM_TEMPLATE_ID,
  DEFAULT_CUSTOM_OVERLAY_FIELDS,
} from "../../services/certificates";
import type {
  CertificateCustomization,
  CustomOverlayFieldKey,
  StudioFont,
  StudioTemplate,
} from "../../services/certificates";
import { fontFamilyCss } from "../../services/certificate-fonts";

const ACCENT_SWATCHES = [
  { hex: "#3B60D1", label: "Cobalt" },
  { hex: "#0F172A", label: "Obsidian" },
  { hex: "#9A7B3E", label: "Gilded Gold" },
  { hex: "#1F4D3D", label: "Botanical" },
  { hex: "#7F1D1D", label: "Burgundy" },
  { hex: "#475569", label: "Slate" },
];

interface Props {
  selectedTemplate?: StudioTemplate;
  selectedFont?: StudioFont;
  fontCount: number;
  customization: CertificateCustomization;
  signaturePreviewUrl?: string | null;
  onChange: (next: CertificateCustomization) => void;
  onOpenFontBrowser: () => void;
  onOpenSignatureModal: () => void;
  onClearSignature?: () => void;
  onResetDefaults: () => void;
}

export function CertificateEditorForm({
  selectedTemplate,
  selectedFont,
  fontCount,
  customization,
  signaturePreviewUrl,
  onChange,
  onOpenFontBrowser,
  onOpenSignatureModal,
  onClearSignature,
  onResetDefaults,
}: Props) {
  const isCustom = selectedTemplate?.template_id === CUSTOM_TEMPLATE_ID;
  const update = (patch: Partial<CertificateCustomization>) =>
    onChange({ ...customization, ...patch });

  const isFieldEnabled = (key: CustomOverlayFieldKey) => {
    if (!isCustom) return true;
    return (
      customization.custom_layout?.fields?.[key]?.enabled ??
      DEFAULT_CUSTOM_OVERLAY_FIELDS[key].enabled
    );
  };

  const showTitle = isFieldEnabled("title");
  const showSubtitle = isFieldEnabled("subtitle");
  const showBody = isFieldEnabled("body");
  const showIssuer = isFieldEnabled("issuer");
  const showSignatory = isFieldEnabled("signatory");
  const hiddenCustomFieldsCount = isCustom
    ? [showTitle, showSubtitle, showBody, showIssuer, showSignatory].filter(
        (v) => !v,
      ).length
    : 0;

  const insertBodyVar = (token: string) => {
    const current = customization.body ?? selectedTemplate?.default_body ?? "";
    update({
      body: current ? `${current} ${token}` : token,
    });
  };

  return (
    <div className="cert-editor-form">
      <div className="cert-editor-head cert-step-header-row">
        <div>
          <h3>
            {isCustom
              ? "Default Font, Signature & Active Layer Copy"
              : "Typography & Certificate Copy"}
          </h3>
          <p className="field-help">
            {isCustom
              ? "Choose the base Google Font (individual layers can also use their own font inside the Visual Layout Editor) and edit text for enabled overlay layers."
              : "Customize headings, citation wording, signatory credit, accent color, and verification QR seal before distributing."}
          </p>
        </div>
        <button
          type="button"
          className="v3-btn v3-btn-sm v3-btn-outline"
          onClick={onResetDefaults}
        >
          <RotateCcw aria-hidden="true" size={14} />
          <span>Reset defaults</span>
        </button>
      </div>

      <div className="cert-font-trigger-row">
        <div>
          <span className="team-kicker">
            {isCustom
              ? "DEFAULT CERTIFICATE FONT FAMILY"
              : "CERTIFICATE FONT FAMILY"}
          </span>
          <div
            className="cert-active-font-preview"
            style={{ fontFamily: fontFamilyCss(selectedFont) }}
          >
            {selectedFont?.family ??
              selectedFont?.font_id ??
              "Plus Jakarta Sans"}
          </div>
        </div>
        <button
          type="button"
          className="secondary-button cert-browse-fonts-btn"
          onClick={onOpenFontBrowser}
        >
          <Type aria-hidden="true" className="size-4" />
          <span>Browse Google Fonts ({fontCount})</span>
        </button>
      </div>

      {hiddenCustomFieldsCount > 0 && (
        <div className="cert-contextual-hint">
          <span>
            {hiddenCustomFieldsCount} pre-printed text{" "}
            {hiddenCustomFieldsCount === 1 ? "layer is" : "layers are"} hidden
            to keep this form clean. Turn on any extra layer in the Visual
            Layout Editor to customize its text.
          </span>
        </div>
      )}

      {(showTitle || showSubtitle) && (
        <div className="cert-editor-grid">
          {showTitle && (
            <div>
              <label htmlFor="cert-custom-title">Certificate heading</label>
              <input
                id="cert-custom-title"
                type="text"
                maxLength={80}
                value={customization.title ?? ""}
                placeholder={
                  selectedTemplate?.default_title ??
                  "Certificate of Participation"
                }
                onChange={(e) => update({ title: e.target.value })}
              />
            </div>
          )}
          {showSubtitle && (
            <div>
              <label htmlFor="cert-custom-subtitle">Pre-title kicker</label>
              <input
                id="cert-custom-subtitle"
                type="text"
                maxLength={80}
                value={customization.subtitle ?? ""}
                placeholder={
                  selectedTemplate?.default_subtitle ??
                  "THIS IS TO CERTIFY THAT"
                }
                onChange={(e) => update({ subtitle: e.target.value })}
              />
            </div>
          )}
        </div>
      )}

      {showBody && (
        <div>
          <div className="cert-label-with-chips">
            <label htmlFor="cert-custom-body">Citation paragraph</label>
            <div className="cert-token-chips">
              <button
                type="button"
                className="specimen-pill"
                onClick={() => insertBodyVar("{{event_name}}")}
              >
                + {"{{event_name}}"}
              </button>
              <button
                type="button"
                className="specimen-pill"
                onClick={() => insertBodyVar("{{event_date}}")}
              >
                + {"{{event_date}}"}
              </button>
            </div>
          </div>
          <textarea
            id="cert-custom-body"
            rows={3}
            maxLength={280}
            value={customization.body ?? ""}
            placeholder={
              selectedTemplate?.default_body ??
              "attended {{event_name}} held on {{event_date}}."
            }
            onChange={(e) => update({ body: e.target.value })}
          />
        </div>
      )}

      {showIssuer && (
        <div>
          <label htmlFor="cert-custom-issuer">Issuing organization</label>
          <input
            id="cert-custom-issuer"
            type="text"
            maxLength={100}
            value={customization.issuer ?? ""}
            placeholder="Event Command Center"
            onChange={(e) => update({ issuer: e.target.value })}
          />
        </div>
      )}

      {showSignatory && (
        <div className="cert-editor-grid">
          <div>
            <label htmlFor="cert-custom-sig-name">Signatory name</label>
            <input
              id="cert-custom-sig-name"
              type="text"
              maxLength={80}
              value={customization.signatory_name ?? ""}
              placeholder="Event Organizer"
              onChange={(e) => update({ signatory_name: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor="cert-custom-sig-role">Signatory role</label>
            <input
              id="cert-custom-sig-role"
              type="text"
              maxLength={80}
              value={customization.signatory_role ?? ""}
              placeholder="Program Chair"
              onChange={(e) => update({ signatory_role: e.target.value })}
            />
          </div>
        </div>
      )}

      {(!isCustom ||
        showSignatory ||
        Boolean(customization.signature_asset_id)) && (
        <div className="cert-sig-inline">
          <div className="cert-sig-inline-preview">
            {signaturePreviewUrl ? (
              <div className="cert-sig-inline-thumb">
                <img
                  src={signaturePreviewUrl}
                  alt="Selected signatory signature"
                />
              </div>
            ) : customization.signature_asset_id ? (
              <div className="cert-sig-inline-thumb">
                <span style={{ fontSize: "0.72rem", color: "#14161C" }}>
                  Saved
                </span>
              </div>
            ) : null}
            <div>
              <strong style={{ display: "block", fontSize: "0.86rem" }}>
                Signatory signature image
              </strong>
              <span style={{ fontSize: "0.76rem", color: "var(--muted)" }}>
                {customization.signature_asset_id
                  ? "Embedded cleanly above the signatory line in PDF exports"
                  : "Draw on a blank screen or upload a scanned PNG / JPEG"}
              </span>
            </div>
          </div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="secondary-button"
              onClick={onOpenSignatureModal}
            >
              {customization.signature_asset_id
                ? "Change signature"
                : "Draw / upload signature"}
            </button>
            {customization.signature_asset_id && onClearSignature && (
              <button
                type="button"
                className="secondary-button"
                onClick={onClearSignature}
              >
                Remove
              </button>
            )}
          </div>
        </div>
      )}

      {!isCustom && (
        <div className="cert-accent-and-seal-row">
          <div className="cert-accent-control">
            <span className="team-kicker">ACCENT COLOR</span>
            <div className="cert-swatch-row">
              {ACCENT_SWATCHES.map((sw) => {
                const active =
                  (
                    customization.accent_color ??
                    selectedTemplate?.accent_color ??
                    ""
                  ).toUpperCase() === sw.hex;
                return (
                  <button
                    key={sw.hex}
                    type="button"
                    aria-label={`Use ${sw.label} accent (${sw.hex})`}
                    aria-pressed={active}
                    className={`cert-swatch-btn${active ? " is-active" : ""}`}
                    style={{ background: sw.hex }}
                    onClick={() => update({ accent_color: sw.hex })}
                  />
                );
              })}
              <input
                type="text"
                aria-label="Custom hex accent color"
                maxLength={7}
                className="cert-hex-input"
                value={customization.accent_color ?? ""}
                placeholder={selectedTemplate?.accent_color ?? "#3B60D1"}
                onChange={(e) => update({ accent_color: e.target.value })}
              />
            </div>
          </div>

          <label className="cert-checkbox-row">
            <input
              type="checkbox"
              checked={customization.show_qr_seal !== false}
              onChange={(e) => update({ show_qr_seal: e.target.checked })}
            />
            <span>Include verification QR seal on PDF</span>
          </label>
        </div>
      )}
    </div>
  );
}
