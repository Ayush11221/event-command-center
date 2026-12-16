import { useEffect, useMemo, useRef, useState } from "react";
import { Check, LayoutTemplate, Search, Upload, X } from "lucide-react";
import {
  CUSTOM_TEMPLATE_ID,
  type StudioTemplate,
} from "../../services/certificates";

interface TemplateBrowserModalProps {
  open: boolean;
  templates: StudioTemplate[];
  selectedTemplateId: string;
  onSelectTemplate: (template: StudioTemplate) => void;
  onClose: () => void;
}

const CATEGORIES: Array<{ id: string; label: string }> = [
  { id: "all", label: "All" },
  { id: "academic", label: "Academic" },
  { id: "modern", label: "Modern" },
  { id: "executive", label: "Executive" },
  { id: "editorial", label: "Editorial" },
  { id: "minimal", label: "Minimal" },
  { id: "custom", label: "Custom Upload" },
];

export const CUSTOM_TEMPLATE_OPTION: StudioTemplate = {
  template_id: CUSTOM_TEMPLATE_ID,
  template_version: 1,
  name: "Custom College / Org Template",
  category: "custom",
  description:
    "Upload your institution's PNG, JPEG, or 1-page PDF artwork and drag dynamic fields cleanly on top.",
  accent_color: "#14161C",
};

function TemplateMiniFrame({ template }: { template: StudioTemplate }) {
  if (template.template_id === CUSTOM_TEMPLATE_ID) {
    return (
      <div className="cert-template-modal-card-thumb" aria-hidden="true">
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "6px",
            color: "var(--text-muted)",
            fontSize: "0.72rem",
            fontWeight: 600,
          }}
        >
          <Upload className="size-4" />
          <span>PNG · JPG · PDF</span>
        </div>
      </div>
    );
  }

  const accent = template.accent_color ?? "#1F2937";
  return (
    <div className="cert-template-modal-card-thumb" aria-hidden="true">
      <div
        style={{
          width: "100%",
          maxWidth: "164px",
          height: "100%",
          boxSizing: "border-box",
          border: `1.5px solid ${accent}`,
          borderRadius: "3px",
          padding: "8px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: "#fff",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            gap: "6px",
          }}
        >
          <span
            style={{
              width: "36%",
              height: "4px",
              borderRadius: "2px",
              background: accent,
              opacity: 0.78,
            }}
          />
          <span
            style={{
              width: "10px",
              height: "10px",
              borderRadius: "999px",
              border: `1.5px solid ${accent}`,
            }}
          />
        </div>
        <div style={{ display: "grid", gap: "4px", placeItems: "center" }}>
          <span
            style={{
              width: "68%",
              height: "6px",
              borderRadius: "2px",
              background: "#14161C",
            }}
          />
          <span
            style={{
              width: "46%",
              height: "3px",
              borderRadius: "2px",
              background: "#9ca3af",
            }}
          />
        </div>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-end",
          }}
        >
          <span
            style={{
              width: "26%",
              height: "2px",
              background: "#6b7280",
            }}
          />
          <span
            style={{
              width: "10px",
              height: "10px",
              border: "1px solid #14161C",
            }}
          />
        </div>
      </div>
    </div>
  );
}

export function TemplateBrowserModal({
  open,
  templates,
  selectedTemplateId,
  onSelectTemplate,
  onClose,
}: TemplateBrowserModalProps) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const searchRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const timer = window.setTimeout(() => searchRef.current?.focus(), 20);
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

  const allOptions = useMemo(
    () => [...templates, CUSTOM_TEMPLATE_OPTION],
    [templates],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allOptions.filter((item) => {
      const cat = item.category ?? "modern";
      if (category !== "all" && cat !== category) return false;
      if (!q) return true;
      return (
        (item.name ?? item.template_id).toLowerCase().includes(q) ||
        (item.description ?? "").toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q)
      );
    });
  }, [allOptions, category, search]);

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
        className="cert-template-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cert-template-modal-title"
      >
        <header className="cert-font-modal-head">
          <div>
            <span className="team-kicker">A4 CERTIFICATE GALLERY</span>
            <h2 id="cert-template-modal-title">
              Choose certificate layout ({templates.length} + Custom)
            </h2>
          </div>
          <button
            type="button"
            className="secondary-button cert-modal-close"
            onClick={onClose}
            aria-label="Close template gallery"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </header>

        <div className="cert-font-modal-controls">
          <div className="cert-search-wrap">
            <Search aria-hidden="true" className="size-4 cert-search-icon" />
            <input
              ref={searchRef}
              type="search"
              aria-label="Search certificate templates"
              placeholder="Search layouts (Summit, Academic, Minimal, Custom)…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </div>

        <div
          className="cert-filter-pills"
          role="tablist"
          aria-label="Template categories"
        >
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={category === cat.id}
              className={`specimen-pill${category === cat.id ? " is-active" : ""}`}
              onClick={() => setCategory(cat.id)}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="cert-template-modal-grid">
          {filtered.map((item) => {
            const selected = item.template_id === selectedTemplateId;
            const isCustom = item.template_id === CUSTOM_TEMPLATE_ID;
            return (
              <button
                key={item.template_id}
                type="button"
                className={`cert-template-modal-card${
                  selected ? " is-selected" : ""
                }${isCustom ? " is-custom-spotlight" : ""}`}
                aria-pressed={selected}
                onClick={() => {
                  onSelectTemplate(item);
                  onClose();
                }}
              >
                <TemplateMiniFrame template={item} />
                <div className="cert-template-modal-card-meta">
                  <span>
                    {isCustom ? "Custom Upload" : (item.category ?? "studio")}
                  </span>
                  {selected && (
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "4px",
                        color: "var(--text)",
                        fontWeight: 600,
                      }}
                    >
                      <Check className="size-3.5" aria-hidden="true" />
                      Active
                    </span>
                  )}
                </div>
                <strong className="cert-template-modal-card-title">
                  {item.name ?? item.template_id}
                </strong>
                <span className="cert-template-modal-card-desc">
                  {item.description ??
                    "Precision A4 vector certificate layout."}
                </span>
              </button>
            );
          })}
          {filtered.length === 0 && (
            <div className="cert-empty-roster" style={{ gridColumn: "1 / -1" }}>
              <LayoutTemplate className="size-6" aria-hidden="true" />
              <p>No certificate layouts matched "{search}".</p>
            </div>
          )}
        </div>

        <footer className="cert-modal-footer">
          <span>
            Showing {filtered.length} of {allOptions.length} certificate layouts
          </span>
          <button type="button" className="secondary-button" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}
