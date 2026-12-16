import type { StudioFont } from "./certificates";

const loadedFaces = new Map<string, Promise<void>>();

export function fontFallbackStack(category?: StudioFont["category"]): string {
  switch (category) {
    case "serif":
      return 'Georgia, "Times New Roman", serif';
    case "handwriting":
      return '"Brush Script MT", Georgia, cursive';
    case "monospace":
      return 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
    case "display":
      return "var(--font-display-stack), Georgia, serif";
    default:
      return "var(--font-ui), system-ui, sans-serif";
  }
}

export function fontFamilyCss(font?: StudioFont | null): string {
  if (!font?.family) {
    return fontFallbackStack(font?.category);
  }
  const safeName = font.family.replaceAll('"', "");
  return `"${safeName}", ${fontFallbackStack(font.category)}`;
}

async function registerWeight(
  family: string,
  url: string,
  weight: "400" | "700",
): Promise<void> {
  if (
    typeof FontFace === "undefined" ||
    typeof document === "undefined" ||
    !("fonts" in document)
  ) {
    return;
  }
  const cacheKey = `${family}::${weight}::${url}`;
  const existing = loadedFaces.get(cacheKey);
  if (existing) return existing;

  const task = (async () => {
    try {
      const face = new FontFace(family, `url("${url}")`, {
        weight,
        style: "normal",
        display: "swap",
      });
      const loaded = await face.load();
      document.fonts.add(loaded);
    } catch {
      // Fall back to system stack quietly if offline/test environment blocks font bytes.
    }
  })();
  loadedFaces.set(cacheKey, task);
  return task;
}

export async function ensureCertificateFont(
  font?: Pick<
    StudioFont,
    "font_id" | "family" | "weights" | "woff2_path"
  > | null,
): Promise<void> {
  if (!font?.family || !font.woff2_path) return;
  const tasks: Promise<void>[] = [
    registerWeight(font.family, font.woff2_path, "400"),
  ];
  if (font.weights?.includes(700) && font.woff2_path.endsWith("-400.woff2")) {
    const boldPath = font.woff2_path.replace(/-400\.woff2$/, "-700.woff2");
    tasks.push(registerWeight(font.family, boldPath, "700"));
  }
  await Promise.all(tasks);
}
