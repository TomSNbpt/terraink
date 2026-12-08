import { formatCoordinates } from "@/shared/geo/posterBounds";
import {
  TEXT_DIMENSION_REFERENCE_PX,
  CITY_FONT_BASE_PX,
  COUNTRY_FONT_BASE_PX,
  COORDS_FONT_BASE_PX,
  formatCityLabel,
  computeCityFontScale,
  computePosterTextLayout,
  resolvePosterTextVisibility,
} from "@/features/poster/domain/textLayout";

interface PosterTextOverlayProps {
  city: string;
  country: string;
  lat: number;
  lon: number;
  fontFamily: string;
  textColor: string;
  landColor?: string;
  showPosterText: boolean;
  showPosterCity?: boolean;
  showPosterCountry?: boolean;
  showPosterCoords?: boolean;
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
  showPosterText,
  showPosterCity,
  showPosterCountry,
  showPosterCoords,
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
  );

  const cityLabel = formatCityLabel(city);
  const cityFontSize = `${toCqMin(CITY_FONT_BASE_PX) * computeCityFontScale(city)}cqmin`;
  const countryFontSize = `${toCqMin(COUNTRY_FONT_BASE_PX)}cqmin`;
  const coordsFontSize = `${toCqMin(COORDS_FONT_BASE_PX)}cqmin`;

  return (
    <div className="poster-text-overlay" style={{ color: textColor }}>
      {layout.hasAnyText && (
        <>
          {layout.showCity && (
            <p
              className="poster-city"
              style={{
                fontFamily: titleFont,
                top: `${layout.cityYRatio * 100}%`,
                fontSize: cityFontSize,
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
                top: `${layout.dividerYRatio * 100}%`,
              }}
            />
          )}
          {layout.showCountry && (
            <p
              className="poster-country"
              style={{
                fontFamily: titleFont,
                top: `${layout.countryYRatio * 100}%`,
                fontSize: countryFontSize,
              }}
            >
              {country.toUpperCase()}
            </p>
          )}
          {layout.showCoords && (
            <p
              className="poster-coords"
              style={{
                fontFamily: bodyFont,
                top: `${layout.coordsYRatio * 100}%`,
                fontSize: coordsFontSize,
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
