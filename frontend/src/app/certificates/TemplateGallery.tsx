import { LayoutTemplate, Upload } from "lucide-react";
import {
  CUSTOM_TEMPLATE_ID,
  type StudioAssetDescriptor,
  type StudioTemplate,
} from "../../services/certificates";

interface TemplateGalleryProps {
  templates: StudioTemplate[];
  selectedTemplateId: string;
  customAsset?: StudioAssetDescriptor | null;
  onOpenBrowser: () => void;
  onSelectCustom?: () => void;
}

export function TemplateGallery({
  templates,
  selectedTemplateId,
  customAsset,
  onOpenBrowser,
  onSelectCustom,
}: TemplateGalleryProps) {
  const isCustom = selectedTemplateId === CUSTOM_TEMPLATE_ID;
  const active = templates.find(
    (item) => item.template_id === selectedTemplateId,
  );
  const title = isCustom
    ? "Custom College / Org Template"
    : (active?.name ?? selectedTemplateId);
  const meta = isCustom
    ? customAsset
      ? `${customAsset.width}×${customAsset.height}px (${customAsset.mime_type === "application/pdf" ? "PDF" : customAsset.mime_type.replace("image/", "").toUpperCase()})`
      : "Upload PNG, JPEG, or 1-page PDF background"
    : `${active?.category ?? "studio"} · ${active?.description ?? "A4 precision layout"}`;
  const accent = isCustom ? "#14161C" : (active?.accent_color ?? "#1F2937");

  return (
    <div className="cert-template-trigger">
      <div className="cert-template-trigger-info">
        <div
          className="cert-template-trigger-swatch"
          aria-hidden="true"
          style={{ borderColor: accent }}
        >
          {isCustom ? (
            <Upload className="size-4" />
          ) : (
            <span
              style={{
                width: "28px",
                height: "18px",
                border: `1.5px solid ${accent}`,
                borderRadius: "2px",
                display: "block",
              }}
            />
          )}
        </div>
        <div className="cert-template-trigger-text">
          <strong>{title}</strong>
          <span>{meta}</span>
        </div>
      </div>

      <div className="cert-template-trigger-actions">
        {!isCustom && onSelectCustom && (
          <button
            type="button"
            className="secondary-button"
            onClick={onSelectCustom}
          >
            <Upload aria-hidden="true" className="size-4" />
            <span>Upload custom</span>
          </button>
        )}
        <button
          type="button"
          className="secondary-button"
          onClick={onOpenBrowser}
        >
          <LayoutTemplate aria-hidden="true" className="size-4" />
          <span>Browse templates ({templates.length} + Custom)</span>
        </button>
      </div>
    </div>
  );
}
