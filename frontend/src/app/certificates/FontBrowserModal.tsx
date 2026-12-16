import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Search, X } from "lucide-react";
import type { StudioFont } from "../../services/certificates";
import {
  ensureCertificateFont,
  fontFamilyCss,
} from "../../services/certificate-fonts";

type FontCat =
  "all" | "serif" | "sans-serif" | "display" | "handwriting" | "monospace";

const CATS: { id: FontCat; label: string }[] = [
  { id: "all", label: "All fonts" },
  { id: "serif", label: "Serif" },
  { id: "sans-serif", label: "Sans Serif" },
  { id: "display", label: "Display" },
  { id: "handwriting", label: "Handwriting" },
  { id: "monospace", label: "Monospace" },
];

function FontOptionRow({
  font,
  selected,
  previewText,
  onSelect,
}: {
  font: StudioFont;
  selected: boolean;
  previewText: string;
  onSelect: () => void;
}) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const label = font.family ?? font.font_id;

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      void ensureCertificateFont(font);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void ensureCertificateFont(font);
          observer.disconnect();
        }
      },
      { rootMargin: "160px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [font]);

  return (
    <button
      ref={ref}
      type="button"
      className={`cert-font-option${selected ? " is-selected" : ""}`}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <div className="cert-font-option-head">
        <div>
          <strong>{label}</strong>
          <span className="cert-font-cat">{font.category ?? "sans-serif"}</span>
        </div>
        {selected && <Check aria-hidden="true" className="size-4" />}
      </div>
      <div
        className="cert-font-option-sample"
        style={{ fontFamily: fontFamilyCss(font) }}
      >
        {previewText || font.sample_text || "Alexandria Morgan — Excellence"}
      </div>
    </button>
  );
}

export function FontBrowserModal({
  open,
  fonts,
  selectedFontId,
  initialPreviewText,
  onSelectFont,
  onClose,
}: {
  open: boolean;
  fonts: StudioFont[];
  selectedFontId: string;
  initialPreviewText: string;
  onSelectFont: (font: StudioFont) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<FontCat>("all");
  const [previewText, setPreviewText] = useState(
    initialPreviewText || "Alexandria Morgan — Certificate of Distinction",
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return fonts.filter((f) => {
      if (category !== "all" && f.category !== category) return false;
      if (!q) return true;
      return (
        (f.family ?? f.font_id).toLowerCase().includes(q) ||
        (f.category ?? "").toLowerCase().includes(q)
      );
    });
  }, [fonts, category, search]);

  if (!open) return null;

  return (
    <div
      className="cert-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className="cert-font-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="font-browser-title"
      >
        <header className="cert-font-modal-head">
          <div>
            <span className="team-kicker">GOOGLE FONTS CATALOG</span>
            <h2 id="font-browser-title">
              Select certificate typography ({fonts.length} families)
            </h2>
          </div>
          <button
            type="button"
            className="secondary-button cert-modal-close"
            onClick={onClose}
            aria-label="Close font picker"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </header>

        <div className="cert-font-modal-controls">
          <div className="cert-search-wrap">
            <Search aria-hidden="true" className="size-4 cert-search-icon" />
            <input
              type="search"
              value={search}
              autoFocus
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Google Fonts (Playfair, Cormorant, Space Grotesk, Caveat…)"
              aria-label="Search fonts"
            />
          </div>
          <input
            type="text"
            value={previewText}
            maxLength={80}
            onChange={(e) => setPreviewText(e.target.value)}
            placeholder="Type sample text to preview…"
            aria-label="Custom font preview text"
          />
        </div>

        <div
          className="cert-filter-pills"
          role="group"
          aria-label="Filter fonts by category"
        >
          {CATS.map((cat) => (
            <button
              key={cat.id}
              type="button"
              aria-pressed={category === cat.id}
              className={`specimen-pill${category === cat.id ? " is-active" : ""}`}
              onClick={() => setCategory(cat.id)}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="cert-font-modal-list">
          {filtered.length === 0 ? (
            <div className="cert-empty-roster">
              No fonts match “{search}” in this category.
            </div>
          ) : (
            filtered.map((font) => (
              <FontOptionRow
                key={font.font_id}
                font={font}
                selected={font.font_id === selectedFontId}
                previewText={previewText}
                onSelect={() => {
                  onSelectFont(font);
                  onClose();
                }}
              />
            ))
          )}
        </div>
      </section>
    </div>
  );
}
