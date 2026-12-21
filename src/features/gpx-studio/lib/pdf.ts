import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfPageThumb {
  pageNumber: number;
  dataUrl: string;
  width: number;
  height: number;
}

export interface LoadedPdfSession {
  fileName: string;
  pageCount: number;
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  thumbnails: PdfPageThumb[];
}

export async function loadPdfWithThumbnails(file: File): Promise<LoadedPdfSession> {
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: buffer });
  const pdfDoc = await loadingTask.promise;
  const pageCount = pdfDoc.numPages;

  const thumbnails: PdfPageThumb[] = [];
  const maxPagesToThumb = Math.min(pageCount, 24);

  for (let p = 1; p <= maxPagesToThumb; p++) {
    const page = await pdfDoc.getPage(p);
    const baseViewport = page.getViewport({ scale: 1 });
    const targetThumbWidth = 260;
    const scale = Math.min(1.2, targetThumbWidth / Math.max(1, baseViewport.width));
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    }

    thumbnails.push({
      pageNumber: p,
      dataUrl: canvas.toDataURL('image/jpeg', 0.8),
      width: canvas.width,
      height: canvas.height,
    });
  }

  return {
    fileName: file.name,
    pageCount,
    pdfDoc,
    thumbnails,
  };
}

export async function renderPdfPageHighRes(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  maxDimension = 2100
): Promise<{ dataUrl: string; width: number; height: number }> {
  const page = await pdfDoc.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const longest = Math.max(baseViewport.width, baseViewport.height, 1);
  const scale = Math.min(3.0, Math.max(1.4, maxDimension / longest));
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas to render PDF page.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport, canvas }).promise;

  // Export as crisp high-quality JPEG (good fidelity & compact for Vision API payloads)
  const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  return {
    dataUrl,
    width: canvas.width,
    height: canvas.height,
  };
}
