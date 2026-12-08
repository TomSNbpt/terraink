import type { CSSProperties } from "react";
import { formatCoordinates } from "@/shared/geo/posterBounds";
import {
  TEXT_DIMENSION_REFERENCE_PX,
  CITY_FONT_BASE_PX,
  COUNTRY_FONT_BASE_PX,
  COORDS_FONT_BASE_PX,
  DEFAULT_POSTER_TEXT_SCALE,
  DEFAULT_POSTER_TEXT_STROKE_WIDTH,
  formatCityLabel,
  computeCityFontScale,
  computePosterTextLayout,
  posterTextStrokeWidthToEm,
  resolvePosterTextStrokeColor,
  resolvePosterTextVisibility,
} from "@/features/poster/domain/textLayout";

interface PosterTextOverlayProps {
  city: string;
  country: string;
  lat: number;
  lon: number;
  fontFamily: string;
  textColor: string;
  bgColor?: string;
  landColor?: string;
  showPosterText: boolean;
  showPosterCity?: boolean;
  showPosterCountry?: boolean;
  showPosterCoords?: boolean;
  posterTextPositionEnabled?: boolean;
  posterTextPositionY?: number;
  posterTextScale?: number;
  posterTextStrokeEnabled?: boolean;
  posterTextStrokeWidth?: number;
  posterTextStrokeColor?: string;
  includeCredits?: boolean;
  showOverlay?: boolean;
}

/**
 * DOM-based poster text overlay (sharp at any resolution, GPU-composited).
 * Renders city name, auto-hiding divider, country, and coordinates
 * positioned to match the canvas export layout exactly.
 */
export default function PosterTextOverlay({
  city,
  country,
  lat,
  lon,
  fontFamily,
  textColor,
  bgColor,
  showPosterText,
  showPosterCity,
  showPosterCountry,
  showPosterCoords,
  posterTextPositionEnabled,
  posterTextPositionY,
  posterTextScale = DEFAULT_POSTER_TEXT_SCALE,
  posterTextStrokeEnabled = false,
  posterTextStrokeWidth = DEFAULT_POSTER_TEXT_STROKE_WIDTH,
  posterTextStrokeColor = "",
}: PosterTextOverlayProps) {
  const toCqMin = (px: number) => (px / TEXT_DIMENSION_REFERENCE_PX) * 100;

  const titleFont = fontFamily
    ? `"${fontFamily}", "Space Grotesk", sans-serif`
    : '"Space Grotesk", sans-serif';
  const bodyFont = fontFamily
    ? `"${fontFamily}", "IBM Plex Mono", monospace`
    : '"IBM Plex Mono", monospace';

  const layout = computePosterTextLayout(
    resolvePosterTextVisibility(showPosterText, {
      showCity: showPosterCity,
      showCountry: showPosterCountry,
      showCoords: showPosterCoords,
    }),
    {
      enabled: Boolean(posterTextPositionEnabled),
      positionY: posterTextPositionY ?? 0,
    },
    posterTextScale,
  );

  const cityLabel = formatCityLabel(city);
  const cityFontSize = `${toCqMin(CITY_FONT_BASE_PX) * computeCityFontScale(city) * layout.fontScale}cqmin`;
  const countryFontSize = `${toCqMin(COUNTRY_FONT_BASE_PX) * layout.fontScale}cqmin`;
  const coordsFontSize = `${toCqMin(COORDS_FONT_BASE_PX) * layout.fontScale}cqmin`;

  const strokeActive = Boolean(posterTextStrokeEnabled);
  const strokeEm = strokeActive
    ? posterTextStrokeWidthToEm(posterTextStrokeWidth)
    : 0;
  const strokeColor = strokeActive
    ? resolvePosterTextStrokeColor(posterTextStrokeColor, bgColor)
    : "";
  const strokeStyle: CSSProperties = strokeActive
    ? {
        WebkitTextStroke: `${strokeEm}em ${strokeColor}`,
        paintOrder: "stroke fill",
      }
    : {};
  const strokeDataAttrs = strokeActive
    ? {
        "data-stroke-color": strokeColor,
        "data-stroke-width-em": String(strokeEm),
      }
    : {};

  return (
    <div className="poster-text-overlay" style={{ color: textColor }}>
      {layout.hasAnyText && (
        <>
          {layout.showCity && (
            <p
              className="poster-city"
              {...strokeDataAttrs}
              style={{
                fontFamily: titleFont,
                top: `${layout.cityYRatio * 100}%`,
                fontSize: cityFontSize,
                ...strokeStyle,
              }}
            >
              {cityLabel}
            </p>
          )}
          {layout.showDivider && (
            <hr
              className="poster-divider"
              style={{
                borderColor: textColor,
                borderTopWidth: `max(1px, ${toCqMin(3 * Math.sqrt(layout.fontScale))}cqmin)`,
                top: `${layout.dividerYRatio * 100}%`,
              }}
            />
          )}
          {layout.showCountry && (
            <p
              className="poster-country"
              {...strokeDataAttrs}
              style={{
                fontFamily: titleFont,
                top: `${layout.countryYRatio * 100}%`,
                fontSize: countryFontSize,
                ...strokeStyle,
              }}
            >
              {country.toUpperCase()}
            </p>
          )}
          {layout.showCoords && (
            <p
              className="poster-coords"
              {...strokeDataAttrs}
              style={{
                fontFamily: bodyFont,
                top: `${layout.coordsYRatio * 100}%`,
                fontSize: coordsFontSize,
                ...strokeStyle,
              }}
            >
              {formatCoordinates(lat, lon)}
            </p>
          )}
        </>
      )}
    </div>
  );
}
