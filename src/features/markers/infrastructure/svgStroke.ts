export interface StrokedSvgResult {
  svgMarkup: string;
  viewBox: string;
  innerMarkup: string;
  boxSize: number;
}

const SHAPE_SELECTOR =
  "path, circle, rect, polygon, polyline, ellipse, line";

function fmt(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function stripInlinePaint(node: Element): void {
  const styleAttr = node.getAttribute("style");
  if (!styleAttr) return;
  const cleanedStyle = styleAttr
    .replace(/fill\s*:\s*[^;]+;?/gi, "")
    .replace(/stroke\s*:\s*[^;]+;?/gi, "")
    .replace(/stroke-width\s*:\s*[^;]+;?/gi, "");
  if (cleanedStyle.trim()) {
    node.setAttribute("style", cleanedStyle);
  } else {
    node.removeAttribute("style");
  }
}

function parseViewBox(svgEl: SVGSVGElement): [number, number, number, number] {
  const raw = svgEl.getAttribute("viewBox");
  if (raw) {
    const parts = raw
      .trim()
      .split(/[\s,]+/)
      .map((n) => Number(n));
    if (
      parts.length === 4 &&
      parts.every((n) => Number.isFinite(n)) &&
      parts[2] > 0 &&
      parts[3] > 0
    ) {
      return [parts[0], parts[1], parts[2], parts[3]];
    }
  }
  const w = Number(svgEl.getAttribute("width")) || 24;
  const h = Number(svgEl.getAttribute("height")) || 24;
  return [0, 0, w > 0 ? w : 24, h > 0 ? h : 24];
}

function buildStrokeLayerMarkup(
  svgEl: SVGSVGElement,
  serializer: XMLSerializer,
  strokeColor: string,
  vbStrokeFull: number,
): string {
  const strokeRoot = svgEl.cloneNode(true) as SVGSVGElement;
  for (const def of Array.from(strokeRoot.querySelectorAll("defs"))) {
    def.remove();
  }
  for (const node of Array.from(strokeRoot.querySelectorAll(SHAPE_SELECTOR))) {
    stripInlinePaint(node);
    node.setAttribute("fill", "none");
    node.setAttribute("stroke", strokeColor);
    node.setAttribute("stroke-width", fmt(vbStrokeFull));
    node.setAttribute("stroke-linejoin", "round");
    node.setAttribute("stroke-linecap", "round");
  }

  const strokeInner = Array.from(strokeRoot.childNodes)
    .map((child) => serializer.serializeToString(child))
    .join("")
    .split("currentColor")
    .join(strokeColor);

  return `<g fill="none" stroke="${escapeXmlAttr(strokeColor)}" stroke-width="${fmt(vbStrokeFull)}" stroke-linejoin="round" stroke-linecap="round">${strokeInner}</g>`;
}

export function buildStrokedSvgIcon(
  rawSvg: string,
  size: number,
  fillColor: string | null,
  strokeColor?: string,
  strokeWidthPx?: number,
  outerStrokeColor?: string,
  outerStrokeWidthPx?: number,
): StrokedSvgResult | null {
  if (typeof DOMParser === "undefined" || typeof XMLSerializer === "undefined") {
    return null;
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(rawSvg, "image/svg+xml");
  const svgEl = doc.querySelector("svg");
  if (!svgEl) return null;

  const [minX, minY, vbW, vbH] = parseViewBox(svgEl);
  const serializer = new XMLSerializer();

  const fillRoot = svgEl.cloneNode(true) as SVGSVGElement;
  if (fillColor) {
    for (const def of Array.from(fillRoot.querySelectorAll("defs"))) {
      def.remove();
    }
    for (const node of Array.from(fillRoot.querySelectorAll(SHAPE_SELECTOR))) {
      stripInlinePaint(node);
      const existingFill = node.getAttribute("fill");
      if (existingFill !== "none") {
        node.setAttribute("fill", fillColor);
      }
      const existingStroke = node.getAttribute("stroke");
      if (existingStroke && existingStroke !== "none") {
        node.setAttribute("stroke", fillColor);
      }
    }
  }

  const fillInner = Array.from(fillRoot.childNodes)
    .map((child) => serializer.serializeToString(child))
    .join("")
    .split("currentColor")
    .join(fillColor ?? "#000000");

  const hasStroke =
    Boolean(strokeColor) &&
    typeof strokeWidthPx === "number" &&
    Number.isFinite(strokeWidthPx) &&
    strokeWidthPx > 0 &&
    size > 0;

  if (!hasStroke) {
    const viewBox = `${fmt(minX)} ${fmt(minY)} ${fmt(vbW)} ${fmt(vbH)}`;
    const colorAttrs = fillColor
      ? ` color="${escapeXmlAttr(fillColor)}" fill="${escapeXmlAttr(fillColor)}"`
      : "";
    const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(size)}" height="${fmt(size)}" viewBox="${escapeXmlAttr(viewBox)}"${colorAttrs}>${fillInner}</svg>`;
    return {
      svgMarkup,
      viewBox,
      innerMarkup: fillInner,
      boxSize: size,
    };
  }

  const hasOuterStroke =
    Boolean(outerStrokeColor) &&
    typeof outerStrokeWidthPx === "number" &&
    Number.isFinite(outerStrokeWidthPx) &&
    outerStrokeWidthPx > 0;

  const vbMax = Math.max(vbW, vbH);
  const vbPerPx = vbMax / size;
  const vbStrokeHalf = strokeWidthPx! * vbPerPx;
  const vbOuterHalf = hasOuterStroke ? outerStrokeWidthPx! * vbPerPx : 0;
  const vbTotalHalf = vbStrokeHalf + vbOuterHalf;
  const vbStrokeFull = vbStrokeHalf * 2;
  const vbOuterFull = vbTotalHalf * 2;
  const padVb = vbTotalHalf * 1.25;

  const expandedViewBox = `${fmt(minX - padVb)} ${fmt(minY - padVb)} ${fmt(vbW + padVb * 2)} ${fmt(vbH + padVb * 2)}`;
  const boxSize = size + 2 * (padVb / vbPerPx);

  const outerLayer = hasOuterStroke
    ? buildStrokeLayerMarkup(svgEl, serializer, outerStrokeColor!, vbOuterFull)
    : "";
  const innerStrokeLayer = buildStrokeLayerMarkup(
    svgEl,
    serializer,
    strokeColor!,
    vbStrokeFull,
  );
  const fillLayer = `<g${fillColor ? ` fill="${escapeXmlAttr(fillColor)}" color="${escapeXmlAttr(fillColor)}"` : ""}>${fillInner}</g>`;

  const innerMarkup = `${outerLayer}${innerStrokeLayer}${fillLayer}`;
  const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(boxSize)}" height="${fmt(boxSize)}" viewBox="${escapeXmlAttr(expandedViewBox)}">${innerMarkup}</svg>`;

  return {
    svgMarkup,
    viewBox: expandedViewBox,
    innerMarkup,
    boxSize,
  };
}

export function buildNumberedCircleSvg(options: {
  size: number;
  fillColor: string;
  labelText: string;
  labelColor: string;
  strokeColor?: string;
  strokeWidthPx?: number;
  outerStrokeColor?: string;
  outerStrokeWidthPx?: number;
}): StrokedSvgResult {
  const {
    size,
    fillColor,
    labelText,
    labelColor,
    strokeColor,
    strokeWidthPx,
    outerStrokeColor,
    outerStrokeWidthPx,
  } = options;

  const safeSize = Math.max(1, size);
  const hasStroke =
    Boolean(strokeColor) &&
    typeof strokeWidthPx === "number" &&
    Number.isFinite(strokeWidthPx) &&
    strokeWidthPx > 0;
  const hasOuterStroke =
    hasStroke &&
    Boolean(outerStrokeColor) &&
    typeof outerStrokeWidthPx === "number" &&
    Number.isFinite(outerStrokeWidthPx) &&
    outerStrokeWidthPx > 0;

  const vbPerPx = 100 / safeSize;
  const vbStrokeHalf = hasStroke ? strokeWidthPx! * vbPerPx : 0;
  const vbOuterHalf = hasOuterStroke ? outerStrokeWidthPx! * vbPerPx : 0;
  const vbTotalHalf = vbStrokeHalf + vbOuterHalf;
  const padVb = hasStroke ? vbTotalHalf * 1.25 : 0;

  const viewBox = `${fmt(-padVb)} ${fmt(-padVb)} ${fmt(100 + padVb * 2)} ${fmt(100 + padVb * 2)}`;
  const boxSize = safeSize + 2 * (padVb / vbPerPx);

  const outerRing = hasOuterStroke
    ? `<circle cx="50" cy="50" r="${fmt(50 + vbTotalHalf)}" fill="${escapeXmlAttr(outerStrokeColor!)}" />`
    : "";
  const innerRing = hasStroke
    ? `<circle cx="50" cy="50" r="${fmt(50 + vbStrokeHalf)}" fill="${escapeXmlAttr(strokeColor!)}" />`
    : "";
  const fillCircle = `<circle cx="50" cy="50" r="50" fill="${escapeXmlAttr(fillColor)}" />`;

  const textLen = labelText.length;
  const fontSize =
    textLen <= 1 ? 62 : textLen === 2 ? 52 : textLen === 3 ? 38 : 30;
  const letterSpacing = textLen >= 2 ? ` letter-spacing="-1.5"` : "";
  const textEl = `<text x="50" y="50" dy="0.36em" text-anchor="middle" fill="${escapeXmlAttr(labelColor)}" font-family="'Space Grotesk', 'Inter', system-ui, -apple-system, sans-serif" font-size="${fmt(fontSize)}" font-weight="700"${letterSpacing}>${escapeXmlAttr(labelText)}</text>`;

  const innerMarkup = `${outerRing}${innerRing}${fillCircle}${textEl}`;
  const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(boxSize)}" height="${fmt(boxSize)}" viewBox="${escapeXmlAttr(viewBox)}">${innerMarkup}</svg>`;

  return {
    svgMarkup,
    viewBox,
    innerMarkup,
    boxSize,
  };
}

