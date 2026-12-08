/**
 * Captures a pixel-accurate 2D canvas snapshot of the live poster preview
 * (MapLibre WebGL canvas + gradient fades + GPX routes + markers + poster text)
 * so the in-app eyedropper loupe can sample colors across both map tiles and
 * poster overlays at 60fps without WebGL readback stalls.
 */

export interface PosterSnapshot {
  canvas: HTMLCanvasElement;
  imageData: ImageData;
  /** Viewport bounding rect corresponding to (0,0)..(canvas.width, canvas.height). */
  bounds: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
  dpr: number;
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

export function sampleSnapshotColor(
  snapshot: PosterSnapshot,
  clientX: number,
  clientY: number,
): { hex: string; pixelX: number; pixelY: number } | null {
  const { bounds, dpr, imageData } = snapshot;
  if (
    clientX < bounds.left ||
    clientX > bounds.left + bounds.width ||
    clientY < bounds.top ||
    clientY > bounds.top + bounds.height
  ) {
    return null;
  }

  const pixelX = Math.max(
    0,
    Math.min(imageData.width - 1, Math.floor((clientX - bounds.left) * dpr)),
  );
  const pixelY = Math.max(
    0,
    Math.min(imageData.height - 1, Math.floor((clientY - bounds.top) * dpr)),
  );
  const offset = (pixelY * imageData.width + pixelX) * 4;
  const r = imageData.data[offset];
  const g = imageData.data[offset + 1];
  const b = imageData.data[offset + 2];

  return {
    hex: rgbToHex(r, g, b),
    pixelX,
    pixelY,
  };
}

interface ParsedGradientStop {
  color: string;
  offset: number | null;
}

function parseLinearGradientBackground(
  backgroundImage: string,
): { direction: "to-bottom" | "to-top"; stops: ParsedGradientStop[] } | null {
  if (!backgroundImage || !backgroundImage.includes("linear-gradient(")) {
    return null;
  }
  const startIdx = backgroundImage.indexOf("linear-gradient(");
  const inner = backgroundImage.slice(startIdx + "linear-gradient(".length, -1);

  // Split top-level comma-separated arguments (preserving rgba(...) commas).
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  if (parts.length < 2) return null;

  let direction: "to-bottom" | "to-top" = "to-bottom";
  let stopStartIndex = 0;
  const firstLower = parts[0].toLowerCase();
  if (firstLower.includes("to top") || firstLower.includes("0deg")) {
    direction = "to-top";
    stopStartIndex = 1;
  } else if (firstLower.includes("to bottom") || firstLower.includes("180deg")) {
    direction = "to-bottom";
    stopStartIndex = 1;
  }

  const rawStops = parts.slice(stopStartIndex);
  if (rawStops.length < 2) return null;

  const stops: ParsedGradientStop[] = rawStops.map((raw) => {
    const pctMatch = raw.match(/(-?\d+(?:\.\d+)?)%\s*$/);
    if (pctMatch) {
      const color = raw.slice(0, pctMatch.index).trim();
      const offset = Math.max(0, Math.min(1, Number(pctMatch[1]) / 100));
      return { color, offset };
    }
    return { color: raw.trim(), offset: null };
  });

  // Fill implicit stop positions evenly.
  const lastIndex = stops.length - 1;
  return {
    direction,
    stops: stops.map((stop, index) => ({
      color: stop.color,
      offset:
        stop.offset !== null
          ? stop.offset
          : lastIndex > 0
            ? index / lastIndex
            : 0,
    })),
  };
}

function drawGradientFadeElement(
  ctx: CanvasRenderingContext2D,
  el: HTMLElement,
  originLeft: number,
  originTop: number,
  dpr: number,
) {
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const computed = window.getComputedStyle(el);
  const parsed = parseLinearGradientBackground(computed.backgroundImage);
  if (!parsed) return;

  const x = (rect.left - originLeft) * dpr;
  const y = (rect.top - originTop) * dpr;
  const w = rect.width * dpr;
  const h = rect.height * dpr;

  const gradient =
    parsed.direction === "to-top"
      ? ctx.createLinearGradient(x, y + h, x, y)
      : ctx.createLinearGradient(x, y, x, y + h);

  for (const stop of parsed.stops) {
    if (stop.offset !== null && stop.color) {
      try {
        gradient.addColorStop(stop.offset, stop.color);
      } catch {
        // Ignore malformed stop color
      }
    }
  }

  ctx.save();
  ctx.fillStyle = gradient;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function drawSvgElement(
  ctx: CanvasRenderingContext2D,
  svg: SVGSVGElement,
  originLeft: number,
  originTop: number,
  dpr: number,
) {
  const rect = svg.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const computed = window.getComputedStyle(svg);
  const resolvedColor = computed.color || "#000000";

  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(Math.max(1, Math.round(rect.width * dpr))));
  clone.setAttribute("height", String(Math.max(1, Math.round(rect.height * dpr))));
  if (!clone.getAttribute("color")) {
    clone.setAttribute("color", resolvedColor);
  }
  clone.style.color = resolvedColor;

  const serialized = new XMLSerializer()
    .serializeToString(clone)
    .replace(/currentColor/gi, resolvedColor);
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
  const img = await loadImage(dataUrl);
  if (!img) return;

  ctx.save();
  const opacity = Number.parseFloat(computed.opacity);
  if (Number.isFinite(opacity) && opacity < 1) {
    ctx.globalAlpha = opacity;
  }
  ctx.drawImage(
    img,
    (rect.left - originLeft) * dpr,
    (rect.top - originTop) * dpr,
    rect.width * dpr,
    rect.height * dpr,
  );
  ctx.restore();
}

async function drawTintedMaskElement(
  ctx: CanvasRenderingContext2D,
  el: HTMLElement,
  originLeft: number,
  originTop: number,
  dpr: number,
) {
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const computed = window.getComputedStyle(el);
  const maskImage =
    computed.maskImage && computed.maskImage !== "none"
      ? computed.maskImage
      : computed.webkitMaskImage;
  const urlMatch = maskImage?.match(/url\(["']?([^"')]+)["']?\)/i);
  if (!urlMatch) return;

  const maskImg = await loadImage(urlMatch[1]);
  if (!maskImg) return;

  const w = Math.max(1, Math.round(rect.width * dpr));
  const h = Math.max(1, Math.round(rect.height * dpr));
  const scratch = document.createElement("canvas");
  scratch.width = w;
  scratch.height = h;
  const sctx = scratch.getContext("2d");
  if (!sctx) return;

  sctx.drawImage(maskImg, 0, 0, w, h);
  sctx.globalCompositeOperation = "source-in";
  sctx.fillStyle = computed.backgroundColor || computed.color || "#000000";
  sctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.drawImage(
    scratch,
    (rect.left - originLeft) * dpr,
    (rect.top - originTop) * dpr,
    w,
    h,
  );
  ctx.restore();
}

function drawTextOverlayElements(
  ctx: CanvasRenderingContext2D,
  textOverlay: HTMLElement,
  originLeft: number,
  originTop: number,
  dpr: number,
) {
  const divider = textOverlay.querySelector<HTMLElement>(".poster-divider");
  if (divider) {
    const rect = divider.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const style = window.getComputedStyle(divider);
      ctx.save();
      ctx.fillStyle = style.borderTopColor || style.color || "#ffffff";
      ctx.fillRect(
        (rect.left - originLeft) * dpr,
        (rect.top - originTop) * dpr,
        rect.width * dpr,
        Math.max(1, rect.height * dpr),
      );
      ctx.restore();
    }
  }

  const textNodes = textOverlay.querySelectorAll<HTMLElement>(
    ".poster-city, .poster-country, .poster-coords",
  );
  for (const el of textNodes) {
    const text = el.textContent?.trim();
    if (!text) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;

    const style = window.getComputedStyle(el);
    const fontSizePx = Number.parseFloat(style.fontSize) || 14;
    const fontWeight = style.fontWeight || "400";
    const fontFamily = style.fontFamily || "sans-serif";
    const letterSpacingPx = Number.parseFloat(style.letterSpacing) || 0;

    const strokeColor = el.dataset.strokeColor || "";
    const strokeWidthEm = Number.parseFloat(el.dataset.strokeWidthEm || "0");
    const hasStroke = Boolean(strokeColor) && Number.isFinite(strokeWidthEm) && strokeWidthEm > 0;

    ctx.save();
    ctx.fillStyle = style.color || "#ffffff";
    ctx.font = `${fontWeight} ${fontSizePx * dpr}px ${fontFamily}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    if (hasStroke) {
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = strokeWidthEm * fontSizePx * dpr;
      ctx.lineJoin = "round";
      ctx.miterLimit = 2;
    }

    const centerX = (rect.left + rect.width / 2 - originLeft) * dpr;
    const centerY = (rect.top + rect.height / 2 - originTop) * dpr;

    if (Math.abs(letterSpacingPx) > 0.25 && text.length > 1) {
      const chars = Array.from(text);
      const spacing = letterSpacingPx * dpr;
      const charWidths = chars.map((ch) => ctx.measureText(ch).width);
      const totalWidth =
        charWidths.reduce((sum, w) => sum + w, 0) + spacing * (chars.length - 1);
      let cursorX = centerX - totalWidth / 2;
      ctx.textAlign = "left";
      for (let i = 0; i < chars.length; i += 1) {
        if (hasStroke) ctx.strokeText(chars[i], cursorX, centerY);
        ctx.fillText(chars[i], cursorX, centerY);
        cursorX += charWidths[i] + spacing;
      }
    } else {
      if (hasStroke) ctx.strokeText(text, centerX, centerY);
      ctx.fillText(text, centerX, centerY);
    }
    ctx.restore();
  }
}

/**
 * Composites the live poster preview (map WebGL canvas + all poster overlays)
 * into an offscreen 2D canvas and extracts its ImageData for instant sampling.
 */
export async function capturePosterSnapshot(): Promise<PosterSnapshot | null> {
  if (typeof document === "undefined") return null;

  const frameEl = document.querySelector<HTMLElement>(".poster-frame");
  if (!frameEl) return null;

  const mapStageEl = frameEl.querySelector<HTMLElement>(".poster-map-stage");
  const frameRect = frameEl.getBoundingClientRect();
  const stageRect = mapStageEl?.getBoundingClientRect();

  // Include bleed extension when bleed preview is active.
  const isBleedActive = Boolean(
    frameEl.querySelector(".poster-zoom-surface.is-bleed-preview"),
  );
  const rawLeft =
    isBleedActive && stageRect
      ? Math.min(frameRect.left, stageRect.left)
      : frameRect.left;
  const rawTop =
    isBleedActive && stageRect
      ? Math.min(frameRect.top, stageRect.top)
      : frameRect.top;
  const rawRight =
    isBleedActive && stageRect
      ? Math.max(frameRect.right, stageRect.right)
      : frameRect.right;
  const rawBottom =
    isBleedActive && stageRect
      ? Math.max(frameRect.bottom, stageRect.bottom)
      : frameRect.bottom;

  // Clamp to visible viewport so the snapshot stays bounded even when zoomed in.
  const left = Math.max(0, rawLeft);
  const top = Math.max(0, rawTop);
  const right = Math.min(window.innerWidth, rawRight);
  const bottom = Math.min(window.innerHeight, rawBottom);
  const width = Math.max(0, right - left);
  const height = Math.max(0, bottom - top);

  if (width < 4 || height < 4) return null;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const canvasWidth = Math.max(1, Math.round(width * dpr));
  const canvasHeight = Math.max(1, Math.round(height * dpr));

  const canvas = document.createElement("canvas");
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  // 1. Fill base poster frame background color.
  const frameBg = window.getComputedStyle(frameEl).backgroundColor;
  ctx.fillStyle =
    frameBg && frameBg !== "rgba(0, 0, 0, 0)" ? frameBg : "#0c1822";
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  // 2. Draw MapLibre WebGL canvas (preserveDrawingBuffer: true).
  const mapCanvas = frameEl.querySelector<HTMLCanvasElement>(
    "canvas.maplibregl-canvas",
  );
  if (mapCanvas && mapCanvas.width > 0 && mapCanvas.height > 0) {
    const mapRect = mapCanvas.getBoundingClientRect();
    try {
      ctx.drawImage(
        mapCanvas,
        (mapRect.left - left) * dpr,
        (mapRect.top - top) * dpr,
        mapRect.width * dpr,
        mapRect.height * dpr,
      );
    } catch {
      // Fallback: leave base background if canvas is temporarily unavailable.
    }
  }

  // 3. Draw top/bottom poster gradient fades.
  const fadeElements = frameEl.querySelectorAll<HTMLElement>(".poster-fade");
  for (const fadeEl of fadeElements) {
    drawGradientFadeElement(ctx, fadeEl, left, top, dpr);
  }

  // 4. Draw GPX route overlay canvas.
  const routeCanvas = frameEl.querySelector<HTMLCanvasElement>(
    "canvas.poster-route-canvas",
  );
  if (routeCanvas && routeCanvas.width > 0 && routeCanvas.height > 0) {
    const routeRect = routeCanvas.getBoundingClientRect();
    try {
      ctx.drawImage(
        routeCanvas,
        (routeRect.left - left) * dpr,
        (routeRect.top - top) * dpr,
        routeRect.width * dpr,
        routeRect.height * dpr,
      );
    } catch {
      // Ignore route canvas errors
    }
  }

  // 5. Draw route endpoint markers & custom markers (SVGs, images, tinted masks).
  const markerVisuals = frameEl.querySelectorAll<HTMLElement>(
    ".poster-route-endpoints .marker-visual, .poster-marker-overlay .marker-visual",
  );
  for (const visual of markerVisuals) {
    const svgs = visual.querySelectorAll<SVGSVGElement>("svg");
    for (const svg of svgs) {
      await drawSvgElement(ctx, svg, left, top, dpr);
    }

    const imgs = visual.querySelectorAll<HTMLImageElement>("img");
    for (const img of imgs) {
      const rect = img.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || !img.complete) continue;
      try {
        ctx.drawImage(
          img,
          (rect.left - left) * dpr,
          (rect.top - top) * dpr,
          rect.width * dpr,
          rect.height * dpr,
        );
      } catch {
        // Ignore tainted external image if any
      }
    }

    const maskedIcons = visual.querySelectorAll<HTMLElement>(
      ".marker-visual__image-mask",
    );
    for (const masked of maskedIcons) {
      await drawTintedMaskElement(ctx, masked, left, top, dpr);
    }
  }

  // 6. Draw poster text overlay (city, divider, country, coordinates).
  const textOverlay = frameEl.querySelector<HTMLElement>(".poster-text-overlay");
  if (textOverlay) {
    drawTextOverlayElements(ctx, textOverlay, left, top, dpr);
  }

  try {
    const imageData = ctx.getImageData(0, 0, canvasWidth, canvasHeight);
    return {
      canvas,
      imageData,
      bounds: { left, top, width, height },
      dpr,
    };
  } catch {
    return null;
  }
}
