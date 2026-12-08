import { useMemo } from "react";
import type { ResolvedTheme } from "@/features/theme/domain/types";
import type { Route } from "@/features/routes/domain/types";
import {
  computeElevationProfileLayout,
  resolveElevationProfileColors,
  type ElevationProfileConfig,
} from "@/features/poster/domain/elevationProfile";
import { useElevationProfileData } from "@/features/poster/application/useElevationProfileData";

interface ElevationProfileOverlayProps {
  config: ElevationProfileConfig;
  routes: Route[];
  theme: ResolvedTheme;
  fontFamily: string;
  aspect: number;
}

function formatNum(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/**
 * Live SVG elevation profile overlay rendered over the poster preview
 * whenever the Elevation profile toggle is ON.
 * Shares exact geometry math with Canvas PNG/PDF and Vector SVG exports.
 */
export default function ElevationProfileOverlay({
  config,
  routes,
  theme,
  fontFamily,
  aspect,
}: ElevationProfileOverlayProps) {
  const isVisible = config.enabled;
  const { primaryRoute, data } = useElevationProfileData(
    routes,
    config,
    isVisible,
  );

  const safeAspect = Number.isFinite(aspect) && aspect > 0.1 ? aspect : 0.75;
  const vbWidth = 1000;
  const vbHeight = Math.round((vbWidth / safeAspect) * 100) / 100;

  const layout = useMemo(() => {
    if (!isVisible || !data) return null;
    return computeElevationProfileLayout(vbWidth, vbHeight, config, data);
  }, [isVisible, data, vbWidth, vbHeight, config]);

  if (!isVisible || !data || !layout) {
    return null;
  }

  const { fillColor, lineColor, textColor, dotFillColor } =
    resolveElevationProfileColors(config, theme, primaryRoute);

  const labelFont = fontFamily
    ? `"${fontFamily}", "Space Grotesk", sans-serif`
    : '"Space Grotesk", sans-serif';
  const monoFont = fontFamily
    ? `"${fontFamily}", "IBM Plex Mono", monospace`
    : '"IBM Plex Mono", monospace';

  const linePath = layout.curvePoints
    .map(
      (pt, idx) =>
        `${idx === 0 ? "M" : "L"}${formatNum(pt.x)} ${formatNum(pt.y)}`,
    )
    .join(" ");

  const firstPt = layout.curvePoints[0]!;
  const lastPt = layout.curvePoints[layout.curvePoints.length - 1]!;
  const areaPath = `${linePath} L${formatNum(lastPt.x)} ${formatNum(layout.baselineY)} L${formatNum(firstPt.x)} ${formatNum(layout.baselineY)} Z`;

  return (
    <div className="poster-elevation-overlay" aria-hidden="true">
      <svg
        className="poster-elevation-svg"
        viewBox={`0 0 ${formatNum(vbWidth)} ${formatNum(vbHeight)}`}
        preserveAspectRatio="none"
      >
        {/* Subtle horizontal axis gridlines & Y-axis ticks */}
        {config.showAxis ? (
          <g>
            {layout.ticks.map((tick, idx) => (
              <g key={`${tick.label}-${idx}`}>
                <line
                  x1={layout.plotX}
                  y1={tick.y}
                  x2={layout.plotX + layout.plotWidth}
                  y2={tick.y}
                  stroke={textColor}
                  strokeOpacity={idx === 0 ? 0.45 : 0.14}
                  strokeWidth={layout.axisStrokeWidth}
                />
                <text
                  x={layout.plotX - layout.tickFontSize * 0.55}
                  y={tick.y}
                  dy="0.35em"
                  textAnchor="end"
                  fill={textColor}
                  fillOpacity={0.85}
                  fontFamily={monoFont}
                  fontSize={layout.tickFontSize}
                  fontWeight={500}
                >
                  {tick.label}
                </text>
              </g>
            ))}
            <line
              x1={layout.plotX}
              y1={layout.plotY}
              x2={layout.plotX}
              y2={layout.baselineY}
              stroke={textColor}
              strokeOpacity={0.55}
              strokeWidth={layout.axisStrokeWidth}
            />
          </g>
        ) : null}

        {/* Filled elevation silhouette */}
        <path d={areaPath} fill={fillColor} fillOpacity={config.fillOpacity} />

        {/* Baseline stroke */}
        <line
          x1={layout.plotX}
          y1={layout.baselineY}
          x2={layout.plotX + layout.plotWidth}
          y2={layout.baselineY}
          stroke={lineColor}
          strokeOpacity={0.85}
          strokeWidth={layout.axisStrokeWidth * 1.15}
        />

        {/* Crisp top elevation line */}
        <path
          d={linePath}
          fill="none"
          stroke={lineColor}
          strokeWidth={layout.lineStrokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Mile / km marker dots along the profile curve */}
        {config.showMileDots ? (
          <g>
            {layout.dotPoints.map((dot) => (
              <circle
                key={dot.index}
                cx={dot.x}
                cy={dot.y}
                r={layout.dotRadius}
                fill={dotFillColor}
                stroke={lineColor}
                strokeWidth={Math.max(1, layout.lineStrokeWidth * 0.65)}
              />
            ))}
          </g>
        ) : null}

        {/* Start & Finish elevation callouts */}
        {config.showStartFinish ? (
          <g fill={textColor} fontFamily={labelFont}>
            <text
              x={layout.plotX}
              y={layout.footerTopY}
              textAnchor="start"
              fontSize={layout.labelFontSize}
              fontWeight={600}
              letterSpacing="0.06em"
              fillOpacity={0.82}
            >
              {layout.startLabel}
            </text>
            <text
              x={layout.plotX}
              y={layout.footerSubY}
              textAnchor="start"
              fontSize={layout.valueFontSize}
              fontWeight={700}
            >
              {layout.startValue}
            </text>

            <text
              x={layout.plotX + layout.plotWidth}
              y={layout.footerTopY}
              textAnchor="end"
              fontSize={layout.labelFontSize}
              fontWeight={600}
              letterSpacing="0.06em"
              fillOpacity={0.82}
            >
              {layout.finishLabel}
            </text>
            <text
              x={layout.plotX + layout.plotWidth}
              y={layout.footerSubY}
              textAnchor="end"
              fontSize={layout.valueFontSize}
              fontWeight={700}
            >
              {layout.finishValue}
            </text>
          </g>
        ) : null}

        {/* Total elevation gain & max elevation stats (aligned with Start & Finish rows) */}
        {config.showStats ? (
          <g fill={textColor} fontFamily={labelFont}>
            <text
              x={layout.gainCenterX}
              y={layout.footerTopY}
              textAnchor="middle"
              fontSize={layout.labelFontSize}
              fontWeight={600}
              letterSpacing="0.06em"
              fillOpacity={0.82}
            >
              {layout.gainLabel}
            </text>
            <text
              x={layout.gainCenterX}
              y={layout.footerSubY}
              textAnchor="middle"
              fontSize={layout.valueFontSize}
              fontWeight={700}
            >
              {layout.gainValue}
            </text>

            <text
              x={layout.maxCenterX}
              y={layout.footerTopY}
              textAnchor="middle"
              fontSize={layout.labelFontSize}
              fontWeight={600}
              letterSpacing="0.06em"
              fillOpacity={0.82}
            >
              {layout.maxLabel}
            </text>
            <text
              x={layout.maxCenterX}
              y={layout.footerSubY}
              textAnchor="middle"
              fontSize={layout.valueFontSize}
              fontWeight={700}
            >
              {layout.maxValue}
            </text>
          </g>
        ) : null}
      </svg>
    </div>
  );
}
