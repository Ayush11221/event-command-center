export type TemplateCategory =
  "academic" | "modern" | "editorial" | "executive" | "minimal" | "custom";

export interface CertificateTemplateDescriptor {
  template_id: string;
  template_version: 1;
  name: string;
  category: TemplateCategory;
  description: string;
  default_title: string;
  default_subtitle: string;
  default_body: string;
  accent_color: string;
  default_font_id: string;
}

export const TEMPLATE_CATALOG: readonly CertificateTemplateDescriptor[] = [
  {
    template_id: "classic",
    template_version: 1,
    name: "Classic Parchment",
    category: "academic",
    description:
      "Warm cream parchment paper with double gilded hairline border and bottom seal.",
    default_title: "Certificate of Participation",
    default_subtitle: "THIS IS TO CERTIFY THAT",
    default_body:
      "attended and completed all verified sessions of {{event_name}} held on {{event_date}}.",
    accent_color: "#9A7B3E",
    default_font_id: "playfair-display",
  },
  {
    template_id: "modern",
    template_version: 1,
    name: "Modern Architectural",
    category: "modern",
    description:
      "Bold obsidian structural left spine with cobalt verification mark and crisp grid.",
    default_title: "Certificate of Completion",
    default_subtitle: "AWARDED TO",
    default_body:
      "For verified attendance and gate completion at {{event_name}} on {{event_date}}.",
    accent_color: "#3B60D1",
    default_font_id: "plus-jakarta-sans",
  },
  {
    template_id: "minimal",
    template_version: 1,
    name: "Minimal Gallery Edition",
    category: "minimal",
    description:
      "Restrained Swiss paper aesthetic with clean horizontal rules and wide whitespace.",
    default_title: "Certificate of Attendance",
    default_subtitle: "VERIFIED ATTENDEE",
    default_body:
      "Verified participant of {{event_name}}, presented on {{event_date}}.",
    accent_color: "#1F2937",
    default_font_id: "inter",
  },
  {
    template_id: "editorial-serif",
    template_version: 1,
    name: "Editorial Monograph",
    category: "editorial",
    description:
      "Asymmetrical magazine masthead with thin pull-quotes and wide margins.",
    default_title: "Official Recognition",
    default_subtitle: "PRESENTED IN RECOGNITION OF",
    default_body:
      "Active contribution and verified attendance throughout {{event_name}} ({{event_date}}).",
    accent_color: "#7C2D12",
    default_font_id: "cormorant-garamond",
  },
  {
    template_id: "executive-navy",
    template_version: 1,
    name: "Executive Midnight",
    category: "executive",
    description:
      "Deep navy outer frame paired with crisp gold inner rule and formal crest.",
    default_title: "Certificate of Achievement",
    default_subtitle: "PROUDLY PRESENTED TO",
    default_body:
      "In recognition of verified participation in {{event_name}} on {{event_date}}.",
    accent_color: "#1E3A5F",
    default_font_id: "cinzel",
  },
  {
    template_id: "swiss-grid",
    template_version: 1,
    name: "International Grid",
    category: "modern",
    description:
      "Sharp architectural top header bar, tabular coordinates, and left-aligned scale.",
    default_title: "Attendance Record",
    default_subtitle: "CREDENTIAL HOLDER",
    default_body:
      "Officially checked in and verified at {{event_name}} · {{event_date}}.",
    accent_color: "#0F766E",
    default_font_id: "outfit",
  },
  {
    template_id: "summit-badge",
    template_version: 1,
    name: "Summit & Tech Conference",
    category: "modern",
    description:
      "Conference lanyard-inspired slate header with crisp verification pill.",
    default_title: "Summit Credential",
    default_subtitle: "DELEGATE",
    default_body:
      "Completed verified registration and check-in at {{event_name}} held {{event_date}}.",
    accent_color: "#2563EB",
    default_font_id: "montserrat",
  },
  {
    template_id: "atelier-gold",
    template_version: 1,
    name: "Atelier Foil Corners",
    category: "academic",
    description:
      "Corner bracket embellishments with balanced calligraphy header spacing.",
    default_title: "Certificate of Honor",
    default_subtitle: "THIS DISTINCTION IS CONFERRED UPON",
    default_body:
      "For distinguished attendance and engagement during {{event_name}} on {{event_date}}.",
    accent_color: "#B45309",
    default_font_id: "eb-garamond",
  },
  {
    template_id: "botanical-sage",
    template_version: 1,
    name: "Campus & Botanical",
    category: "editorial",
    description:
      "Soft sage frame and airy spacing suited for workshops, retreats, and summits.",
    default_title: "Workshop Completion",
    default_subtitle: "CONGRATULATIONS TO",
    default_body:
      "Completed hands-on curriculum and verified attendance at {{event_name}} ({{event_date}}).",
    accent_color: "#3F6212",
    default_font_id: "lora",
  },
  {
    template_id: "monochrome-press",
    template_version: 1,
    name: "Monochrome Broadsheet",
    category: "minimal",
    description:
      "High-contrast obsidian top rule, archival typography, and sharp column rules.",
    default_title: "Statement of Attendance",
    default_subtitle: "ISSUED TO",
    default_body:
      "Confirmed attendee of {{event_name}}, convened on {{event_date}}.",
    accent_color: "#111827",
    default_font_id: "libre-baskerville",
  },
  {
    template_id: "horizon-slate",
    template_version: 1,
    name: "Horizon Band",
    category: "executive",
    description:
      "Cool slate top wash ribbon with structured footer metadata alignment.",
    default_title: "Certificate of Merit",
    default_subtitle: "AWARDED WITH APPRECIATION TO",
    default_body:
      "For verified attendance and participation in {{event_name}} on {{event_date}}.",
    accent_color: "#4338CA",
    default_font_id: "dm-sans",
  },
  {
    template_id: "honor-scroll",
    template_version: 1,
    name: "Honors Citation",
    category: "academic",
    description:
      "Classical centered medallion outline designed for convocation and awards.",
    default_title: "Diploma of Participation",
    default_subtitle: "BE IT KNOWN THAT",
    default_body:
      "has duly attended {{event_name}} conducted on {{event_date}}.",
    accent_color: "#881337",
    default_font_id: "crimson-pro",
  },
] as const;

export const CUSTOM_TEMPLATE_ID = "custom-uploaded";

export const CUSTOM_TEMPLATE_DESCRIPTOR: CertificateTemplateDescriptor = {
  template_id: CUSTOM_TEMPLATE_ID,
  template_version: 1,
  name: "Custom College / Org Template",
  category: "custom",
  description:
    "Upload your institution's own PNG, JPEG, or 1-page PDF letterhead and position dynamic fields.",
  default_title: "Certificate of Achievement",
  default_subtitle: "THIS IS TO CERTIFY THAT",
  default_body:
    "has successfully participated in {{event_name}} held on {{event_date}}.",
  accent_color: "#0F172A",
  default_font_id: "playfair-display",
};

export const templateIds = [
  ...TEMPLATE_CATALOG.map((t) => t.template_id),
  CUSTOM_TEMPLATE_ID,
] as readonly string[];

export function findTemplate(templateId: string) {
  if (templateId === CUSTOM_TEMPLATE_ID) return CUSTOM_TEMPLATE_DESCRIPTOR;
  return TEMPLATE_CATALOG.find((t) => t.template_id === templateId);
}
