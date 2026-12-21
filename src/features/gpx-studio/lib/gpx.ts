import type { ExportOptions, LatLng } from '../types/studio';
import { interpolateDistanceMarkers, polylineDistanceMeters } from './geo';

export interface ParsedGpxResult {
  name: string;
  points: LatLng[];
  waypoints: Array<{ lat: number; lng: number; name?: string }>;
  rawDistanceMeters: number;
  startPoint: LatLng | null;
  endPoint: LatLng | null;
  sourceKind: 'track' | 'route' | 'waypoints';
}

function parsePointElement(el: Element): LatLng | null {
  const latStr = el.getAttribute('lat');
  const lonStr = el.getAttribute('lon');
  if (!latStr || !lonStr) return null;
  const lat = Number.parseFloat(latStr);
  const lng = Number.parseFloat(lonStr);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;

  let ele: number | null = null;
  const eleNode = el.getElementsByTagName('ele')[0];
  if (eleNode?.textContent) {
    const parsedEle = Number.parseFloat(eleNode.textContent.trim());
    if (Number.isFinite(parsedEle)) ele = parsedEle;
  }
  return { lat, lng, ele };
}

/**
 * Client-side GPX parser supporting <trkpt>, <rtept>, and <wpt>.
 */
export function parseGpxXml(xmlText: string, fallbackName: string): ParsedGpxResult {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    throw new Error('Could not parse GPX file: invalid XML structure.');
  }

  const trkName =
    doc.querySelector('trk > name')?.textContent?.trim() ||
    doc.querySelector('metadata > name')?.textContent?.trim() ||
    doc.querySelector('rte > name')?.textContent?.trim() ||
    fallbackName.replace(/\.gpx$/i, '');

  const trkpts = Array.from(doc.getElementsByTagName('trkpt'))
    .map(parsePointElement)
    .filter((p): p is LatLng => p !== null);

  const rtepts = Array.from(doc.getElementsByTagName('rtept'))
    .map(parsePointElement)
    .filter((p): p is LatLng => p !== null);

  const wptEls = Array.from(doc.getElementsByTagName('wpt'));
  const waypoints: Array<{ lat: number; lng: number; name?: string }> = [];
  for (const el of wptEls) {
    const pt = parsePointElement(el);
    if (!pt) continue;
    const wptName = el.getElementsByTagName('name')[0]?.textContent?.trim();
    waypoints.push({ lat: pt.lat, lng: pt.lng, name: wptName || undefined });
  }

  let points: LatLng[] = [];
  let sourceKind: ParsedGpxResult['sourceKind'] = 'track';

  if (trkpts.length >= 2) {
    points = trkpts;
    sourceKind = 'track';
  } else if (rtepts.length >= 2) {
    points = rtepts;
    sourceKind = 'route';
  } else if (waypoints.length >= 2) {
    points = waypoints.map((w) => ({ lat: w.lat, lng: w.lng }));
    sourceKind = 'waypoints';
  } else if (trkpts.length === 1) {
    points = trkpts;
  } else if (rtepts.length === 1) {
    points = rtepts;
    sourceKind = 'route';
  } else if (waypoints.length === 1) {
    points = [{ lat: waypoints[0].lat, lng: waypoints[0].lng }];
    sourceKind = 'waypoints';
  } else {
    throw new Error('No valid <trkpt>, <rtept>, or <wpt> coordinates found in this GPX file.');
  }

  return {
    name: trkName,
    points,
    waypoints,
    rawDistanceMeters: polylineDistanceMeters(points),
    startPoint: points[0] ?? null,
    endPoint: points[points.length - 1] ?? null,
    sourceKind,
  };
}

function escapeXml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface Gpx11BuildParams {
  courseName: string;
  points: LatLng[];
  elevations: Array<number | null>;
  options: ExportOptions;
}

/**
 * Builds clean, QGIS-ready GPX 1.1 XML.
 */
export function buildGpx11Xml({ courseName, points, elevations, options }: Gpx11BuildParams): string {
  const safeName = escapeXml(courseName.trim() || 'Marathon Course');
  const safeDesc = escapeXml(
    options.description.trim() || 'Road-snapped course exported from Marathon GPX Studio'
  );
  const nowIso = new Date().toISOString();

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Marathon GPX Studio" xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">',
    '  <metadata>',
    `    <name>${safeName}</name>`,
    `    <desc>${safeDesc}</desc>`,
    `    <time>${nowIso}</time>`,
    '  </metadata>',
  ];

  // Optional Start & Finish waypoints
  if (options.includeStartFinishWpts && points.length >= 1) {
    const start = points[0];
    const startEle = options.includeElevation ? elevations[0] : null;
    lines.push(`  <wpt lat="${start.lat.toFixed(6)}" lon="${start.lng.toFixed(6)}">`);
    if (typeof startEle === 'number' && Number.isFinite(startEle)) {
      lines.push(`    <ele>${startEle.toFixed(1)}</ele>`);
    }
    lines.push('    <name>Start</name>');
    lines.push('    <sym>Flag, Green</sym>');
    lines.push('  </wpt>');

    if (points.length >= 2) {
      const end = points[points.length - 1];
      const endEle = options.includeElevation ? elevations[points.length - 1] : null;
      lines.push(`  <wpt lat="${end.lat.toFixed(6)}" lon="${end.lng.toFixed(6)}">`);
      if (typeof endEle === 'number' && Number.isFinite(endEle)) {
        lines.push(`    <ele>${endEle.toFixed(1)}</ele>`);
      }
      lines.push('    <name>Finish</name>');
      lines.push('    <sym>Flag, Red</sym>');
      lines.push('  </wpt>');
    }
  }

  // Optional Mile / KM marker waypoints
  if (options.distanceMarkers !== 'none' && points.length >= 2) {
    const markers = interpolateDistanceMarkers(points, elevations, options.distanceMarkers);
    for (const m of markers) {
      lines.push(`  <wpt lat="${m.lat.toFixed(6)}" lon="${m.lng.toFixed(6)}">`);
      if (options.includeElevation && typeof m.ele === 'number' && Number.isFinite(m.ele)) {
        lines.push(`    <ele>${m.ele.toFixed(1)}</ele>`);
      }
      lines.push(`    <name>${escapeXml(m.label)}</name>`);
      lines.push(`    <type>${options.distanceMarkers === 'miles' ? 'mile_marker' : 'km_marker'}</type>`);
      lines.push('  </wpt>');
    }
  }

  // Track geometry
  lines.push('  <trk>');
  lines.push(`    <name>${safeName}</name>`);
  lines.push('    <trkseg>');

  const baseEpoch = Date.now();
  let cumSeconds = 0;

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    const ele = options.includeElevation ? elevations[i] : null;
    const hasEle = typeof ele === 'number' && Number.isFinite(ele);

    if (options.includeTimestamps && i > 0) {
      // Synthetic 5:00/km running pace (~3.33 m/s) strictly when user opts in
      const d = polylineDistanceMeters([points[i - 1], pt]);
      cumSeconds += Math.max(1, Math.round(d / 3.33));
    }

    if (!hasEle && !options.includeTimestamps) {
      lines.push(`      <trkpt lat="${pt.lat.toFixed(6)}" lon="${pt.lng.toFixed(6)}" />`);
    } else {
      lines.push(`      <trkpt lat="${pt.lat.toFixed(6)}" lon="${pt.lng.toFixed(6)}">`);
      if (hasEle) {
        lines.push(`        <ele>${(ele as number).toFixed(1)}</ele>`);
      }
      if (options.includeTimestamps) {
        lines.push(`        <time>${new Date(baseEpoch + cumSeconds * 1000).toISOString()}</time>`);
      }
      lines.push('      </trkpt>');
    }
  }

  lines.push('    </trkseg>');
  lines.push('  </trk>');
  lines.push('</gpx>');
  return lines.join('\n');
}

export function downloadGpxFile(
  courseName: string,
  xmlContent: string,
  explicitFilename?: string,
): string {
  const cleanedExplicit = (explicitFilename ?? '')
    .trim()
    .split(/[\\/]/)
    .pop()
    ?.replace(/\.gpx$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const slug =
    cleanedExplicit ||
    courseName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') ||
    'marathon-course';
  const downloadFilename = `${slug}.gpx`;
  const blob = new Blob([xmlContent], { type: 'application/gpx+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = downloadFilename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return downloadFilename;
}
