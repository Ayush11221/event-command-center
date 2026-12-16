export interface RenderedPdfBackground {
  dataUrl: string;
  width: number;
  height: number;
}

let workerInitialized = false;

export async function renderPdfFirstPageToDataUrl(
  bytes: Uint8Array,
): Promise<RenderedPdfBackground> {
  const [pdfjs, workerModule] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);

  if (!workerInitialized && pdfjs.GlobalWorkerOptions) {
    pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
    workerInitialized = true;
  }

  const loadingTask = pdfjs.getDocument({
    data: bytes.slice(),
    useWorkerFetch: false,
    isEvalSupported: false,
  });

  const doc = await loadingTask.promise;
  try {
    const page = await doc.getPage(1);
    const baseViewport = page.getViewport({ scale: 1 });
    const targetWidth = 1400;
    const scale = Math.max(
      1,
      Math.min(2.5, targetWidth / Math.max(baseViewport.width, 1)),
    );
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas 2D context unavailable for PDF background.");
    }

    await page.render({
      canvas,
      canvasContext: ctx,
      viewport,
    }).promise;

    return {
      dataUrl: canvas.toDataURL("image/png"),
      width: Math.max(1, Math.round(baseViewport.width)),
      height: Math.max(1, Math.round(baseViewport.height)),
    };
  } finally {
    await doc.destroy();
  }
}

export async function rasterizePdfFirstPageForUpload(
  bytes: Uint8Array,
): Promise<{
  mime_type: "image/jpeg";
  data_base64: string;
  previewDataUrl: string;
}> {
  const [pdfjs, workerModule] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);

  if (!workerInitialized && pdfjs.GlobalWorkerOptions) {
    pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
    workerInitialized = true;
  }

  const loadingTask = pdfjs.getDocument({
    data: bytes.slice(),
    useWorkerFetch: false,
    isEvalSupported: false,
  });

  const doc = await loadingTask.promise;
  try {
    if (doc.numPages !== 1) {
      throw new Error("MULTI_PAGE_PDF");
    }
    const page = await doc.getPage(1);
    const baseViewport = page.getViewport({ scale: 1 });
    const maxLongEdge = 2300;
    const longEdge = Math.max(baseViewport.width, baseViewport.height, 1);
    const scale = Math.max(1, Math.min(3.2, maxLongEdge / longEdge));
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(200, Math.round(viewport.width));
    canvas.height = Math.max(200, Math.round(viewport.height));
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("CANVAS_UNAVAILABLE");
    }

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvas,
      canvasContext: ctx,
      viewport,
    }).promise;

    let dataUrl = canvas.toDataURL("image/jpeg", 0.88);
    for (const q of [0.82, 0.75, 0.68]) {
      const approxBytes = Math.ceil(
        ((dataUrl.split(",")[1] ?? "").length * 3) / 4,
      );
      if (approxBytes <= 1_120_000) break;
      dataUrl = canvas.toDataURL("image/jpeg", q);
    }

    const base64 = dataUrl.split(",")[1] ?? "";
    if (Math.ceil((base64.length * 3) / 4) > 1_240_000) {
      throw new Error("PDF_TOO_LARGE");
    }

    return {
      mime_type: "image/jpeg",
      data_base64: base64,
      previewDataUrl: dataUrl,
    };
  } finally {
    await doc.destroy();
  }
}
