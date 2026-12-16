import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { PDFDocument } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";

export const CURATED_FONTS = [
  // Serif (14)
  {
    id: "playfair-display",
    family: "Playfair Display",
    category: "serif",
    weights: [400, 700],
  },
  {
    id: "cormorant-garamond",
    family: "Cormorant Garamond",
    category: "serif",
    weights: [400, 700],
  },
  {
    id: "merriweather",
    family: "Merriweather",
    category: "serif",
    weights: [400, 700],
  },
  { id: "lora", family: "Lora", category: "serif", weights: [400, 700] },
  {
    id: "eb-garamond",
    family: "EB Garamond",
    category: "serif",
    weights: [400, 700],
  },
  { id: "cinzel", family: "Cinzel", category: "serif", weights: [400, 700] },
  {
    id: "libre-baskerville",
    family: "Libre Baskerville",
    category: "serif",
    weights: [400, 700],
  },
  {
    id: "crimson-pro",
    family: "Crimson Pro",
    category: "serif",
    weights: [400, 700],
  },
  {
    id: "dm-serif-display",
    family: "DM Serif Display",
    category: "serif",
    weights: [400],
  },
  {
    id: "instrument-serif",
    family: "Instrument Serif",
    category: "serif",
    weights: [400],
  },
  {
    id: "bodoni-moda",
    family: "Bodoni Moda",
    category: "serif",
    weights: [400, 700],
  },
  {
    id: "spectral",
    family: "Spectral",
    category: "serif",
    weights: [400, 700],
  },
  {
    id: "source-serif-4",
    family: "Source Serif 4",
    category: "serif",
    weights: [400, 700],
  },
  { id: "cardo", family: "Cardo", category: "serif", weights: [400, 700] },
  // Sans Serif (14)
  {
    id: "plus-jakarta-sans",
    family: "Plus Jakarta Sans",
    category: "sans-serif",
    weights: [400, 700],
  },
  { id: "inter", family: "Inter", category: "sans-serif", weights: [400, 700] },
  {
    id: "poppins",
    family: "Poppins",
    category: "sans-serif",
    weights: [400, 700],
  },
  {
    id: "montserrat",
    family: "Montserrat",
    category: "sans-serif",
    weights: [400, 700],
  },
  {
    id: "outfit",
    family: "Outfit",
    category: "sans-serif",
    weights: [400, 700],
  },
  {
    id: "raleway",
    family: "Raleway",
    category: "sans-serif",
    weights: [400, 700],
  },
  {
    id: "dm-sans",
    family: "DM Sans",
    category: "sans-serif",
    weights: [400, 700],
  },
  {
    id: "work-sans",
    family: "Work Sans",
    category: "sans-serif",
    weights: [400, 700],
  },
  {
    id: "manrope",
    family: "Manrope",
    category: "sans-serif",
    weights: [400, 700],
  },
  {
    id: "nunito",
    family: "Nunito",
    category: "sans-serif",
    weights: [400, 700],
  },
  { id: "rubik", family: "Rubik", category: "sans-serif", weights: [400, 700] },
  { id: "lato", family: "Lato", category: "sans-serif", weights: [400, 700] },
  {
    id: "open-sans",
    family: "Open Sans",
    category: "sans-serif",
    weights: [400, 700],
  },
  {
    id: "urbanist",
    family: "Urbanist",
    category: "sans-serif",
    weights: [400, 700],
  },
  // Display (10)
  {
    id: "abril-fatface",
    family: "Abril Fatface",
    category: "display",
    weights: [400],
  },
  {
    id: "fraunces",
    family: "Fraunces",
    category: "display",
    weights: [400, 700],
  },
  { id: "oswald", family: "Oswald", category: "display", weights: [400, 700] },
  {
    id: "bebas-neue",
    family: "Bebas Neue",
    category: "display",
    weights: [400],
  },
  { id: "syne", family: "Syne", category: "display", weights: [400, 700] },
  {
    id: "bricolage-grotesque",
    family: "Bricolage Grotesque",
    category: "display",
    weights: [400, 700],
  },
  { id: "righteous", family: "Righteous", category: "display", weights: [400] },
  {
    id: "archivo-black",
    family: "Archivo Black",
    category: "display",
    weights: [400],
  },
  { id: "unica-one", family: "Unica One", category: "display", weights: [400] },
  {
    id: "yeseva-one",
    family: "Yeseva One",
    category: "display",
    weights: [400],
  },
  // Handwriting / Calligraphy (10)
  {
    id: "great-vibes",
    family: "Great Vibes",
    category: "handwriting",
    weights: [400],
  },
  {
    id: "dancing-script",
    family: "Dancing Script",
    category: "handwriting",
    weights: [400, 700],
  },
  {
    id: "alex-brush",
    family: "Alex Brush",
    category: "handwriting",
    weights: [400],
  },
  {
    id: "sacramento",
    family: "Sacramento",
    category: "handwriting",
    weights: [400],
  },
  { id: "allura", family: "Allura", category: "handwriting", weights: [400] },
  {
    id: "parisienne",
    family: "Parisienne",
    category: "handwriting",
    weights: [400],
  },
  {
    id: "caveat",
    family: "Caveat",
    category: "handwriting",
    weights: [400, 700],
  },
  {
    id: "pacifico",
    family: "Pacifico",
    category: "handwriting",
    weights: [400],
  },
  { id: "satisfy", family: "Satisfy", category: "handwriting", weights: [400] },
  {
    id: "tangerine",
    family: "Tangerine",
    category: "handwriting",
    weights: [400, 700],
  },
  // Monospace (6)
  {
    id: "jetbrains-mono",
    family: "JetBrains Mono",
    category: "monospace",
    weights: [400, 700],
  },
  {
    id: "fira-code",
    family: "Fira Code",
    category: "monospace",
    weights: [400, 700],
  },
  {
    id: "space-mono",
    family: "Space Mono",
    category: "monospace",
    weights: [400, 700],
  },
  {
    id: "ibm-plex-mono",
    family: "IBM Plex Mono",
    category: "monospace",
    weights: [400, 700],
  },
  {
    id: "roboto-mono",
    family: "Roboto Mono",
    category: "monospace",
    weights: [400, 700],
  },
  {
    id: "inconsolata",
    family: "Inconsolata",
    category: "monospace",
    weights: [400, 700],
  },
];

const TTF_UA = "Mozilla/4.0";
const WOFF2_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

function parseWeightUrls(css, ext) {
  const byWeight = new Map();
  const re = /@font-face\s*\{([^}]+)\}/gi;
  let match;
  while ((match = re.exec(css)) !== null) {
    const body = match[1];
    if (body.includes("unicode-range:") && !body.includes("U+0000-00FF")) {
      continue;
    }
    const weight = Number(body.match(/font-weight:\s*(\d+)/)?.[1] ?? "400");
    const url = body.match(
      new RegExp(`url\\((https://[^)]+\\.${ext})\\)`),
    )?.[1];
    if (url && !byWeight.has(weight)) byWeight.set(weight, url);
  }
  return byWeight;
}

async function fetchText(url, ua) {
  const res = await fetch(url, { headers: { "User-Agent": ua } });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res.text();
}

async function fetchBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function main() {
  const backendDir = resolve(import.meta.dirname, "../backend/assets/fonts");
  const frontendDir = resolve(import.meta.dirname, "../frontend/public/fonts");
  await mkdir(backendDir, { recursive: true });
  await mkdir(frontendDir, { recursive: true });

  const manifest = [];
  let totalTtf = 0;
  let totalWoff = 0;

  for (const entry of CURATED_FONTS) {
    const q = `${entry.family.replaceAll(" ", "+")}:wght@${entry.weights.join(";")}`;
    const cssUrl = `https://fonts.googleapis.com/css2?family=${q}`;
    const [ttfCss, woffCss] = await Promise.all([
      fetchText(cssUrl, TTF_UA),
      fetchText(cssUrl, WOFF2_UA),
    ]);
    const ttfUrls = parseWeightUrls(ttfCss, "ttf");
    const woffUrls = parseWeightUrls(woffCss, "woff2");
    if (!ttfUrls.has(400) || !woffUrls.has(400)) {
      throw new Error(`Missing 400 weight for ${entry.family}`);
    }

    const weightFiles = {};
    for (const weight of entry.weights) {
      const ttfUrl = ttfUrls.get(weight) ?? ttfUrls.get(400);
      const woffUrl = woffUrls.get(weight) ?? woffUrls.get(400);
      const [ttfBytes, woffBytes] = await Promise.all([
        fetchBytes(ttfUrl),
        fetchBytes(woffUrl),
      ]);

      // Verify fontkit + pdf-lib can embed this static TTF cleanly
      const checkDoc = await PDFDocument.create();
      checkDoc.registerFontkit(fontkit);
      const embedded = await checkDoc.embedFont(ttfBytes, { subset: true });
      const checkPage = checkDoc.addPage([200, 100]);
      checkPage.drawText("Ayush", { x: 10, y: 20, font: embedded, size: 16 });
      await checkDoc.save();

      const ttfName = `${entry.id}-${weight}.ttf`;
      const woffName = `${entry.id}-${weight}.woff2`;
      await writeFile(resolve(backendDir, ttfName), ttfBytes);
      await writeFile(resolve(frontendDir, woffName), woffBytes);

      totalTtf += ttfBytes.length;
      totalWoff += woffBytes.length;

      weightFiles[String(weight)] = {
        ttf: ttfName,
        ttfSha256: createHash("sha256").update(ttfBytes).digest("hex"),
        woff2: `/fonts/${woffName}`,
      };
    }

    manifest.push({
      font_id: entry.id,
      family: entry.family,
      category: entry.category,
      weights: entry.weights,
      files: weightFiles,
      woff2_path: weightFiles["400"].woff2,
      sample_text: "Certificate of Participation",
    });
    console.log(`Synced ${entry.id} (${entry.weights.join("/")})`);
  }

  await writeFile(
    resolve(backendDir, "manifest.json"),
    JSON.stringify({ version: 1, fonts: manifest }, null, 2) + "\n",
  );
  await writeFile(
    resolve(frontendDir, "manifest.json"),
    JSON.stringify(
      {
        version: 1,
        fonts: manifest.map(
          ({
            font_id,
            family,
            category,
            weights,
            woff2_path,
            files,
            sample_text,
          }) => ({
            font_id,
            family,
            category,
            weights,
            woff2_path,
            bold_woff2_path: files["700"]?.woff2 ?? woff2_path,
            sample_text,
          }),
        ),
      },
      null,
      2,
    ) + "\n",
  );
  console.log(
    `Done: ${manifest.length} fonts; TTF=${Math.round(totalTtf / 1024)}KB, WOFF2=${Math.round(totalWoff / 1024)}KB`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
