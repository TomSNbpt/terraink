import { useCallback, useRef } from "react";
import { ensureFont } from "@/core/services";
import type { PosterForm } from "@/features/poster/application/posterReducer";
import type { ResolvedTheme } from "@/features/theme/domain/types";
import type { Route } from "@/features/routes/domain/types";
import type { OverlayGradientsConfig } from "@/features/poster/domain/overlayGradient";
import type { ElevationProfileConfig } from "@/features/poster/domain/elevationProfile";
import type { FontOption } from "@/core/config";
import {
  PLACEHOLDER_EXAMPLE_CITY,
  PLACEHOLDER_EXAMPLE_COUNTRY,
} from "@/features/location/ui/constants";
import OverlayGradientEditor from "./OverlayGradientEditor";
import ElevationProfileEditor from "./ElevationProfileEditor";

interface TypographySectionProps {
  form: PosterForm;
  effectiveTheme: ResolvedTheme;
  routes: Route[];
  onChange: (
    event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ) => void;
  onOverlayGradientsChange: (next: OverlayGradientsConfig) => void;
  onElevationProfileChange: (next: ElevationProfileConfig) => void;
  fontOptions: FontOption[];
}


export default function TypographySection({
  form,
  effectiveTheme,
  routes,
  onChange,
  onOverlayGradientsChange,
  onElevationProfileChange,
  fontOptions,
}: TypographySectionProps) {
  const previewsRequested = useRef(false);

  // Each <option> previews itself in its own typeface, which means every family
  // has to be loaded for the dropdown to look right. That is a lot of bytes for
  // the many users who never change the font, so hold off until they actually
  // reach for the control rather than paying it on mount.
  const preloadFontPreviews = useCallback(() => {
    if (previewsRequested.current) return;
    previewsRequested.current = true;

    const families = fontOptions
      .map((option) => String(option.value || "").trim())
      .filter(Boolean);

    void Promise.allSettled(families.map((family) => ensureFont(family)));
  }, [fontOptions]);

  return (
    <>
      <section className="panel-block">
        <p className="section-summary-label">LAYOUT</p>
        <label className="toggle-field">
          <span>City</span>
          <span className="theme-switch">
            <input
              type="checkbox"
              name="showPosterCity"
              checked={Boolean(form.showPosterCity)}
              onChange={onChange}
            />
            <span className="theme-switch-track" aria-hidden="true" />
          </span>
        </label>
        <label className="toggle-field">
          <span>State / country</span>
          <span className="theme-switch">
            <input
              type="checkbox"
              name="showPosterCountry"
              checked={Boolean(form.showPosterCountry)}
              onChange={onChange}
            />
            <span className="theme-switch-track" aria-hidden="true" />
          </span>
        </label>
        <label className="toggle-field">
          <span>Coordinates (Lat / Lon)</span>
          <span className="theme-switch">
            <input
              type="checkbox"
              name="showPosterCoords"
              checked={Boolean(form.showPosterCoords)}
              onChange={onChange}
            />
            <span className="theme-switch-track" aria-hidden="true" />
          </span>
        </label>
        <label className="toggle-field">
          <span>Elevation profile</span>
          <span className="theme-switch">
            <input
              type="checkbox"
              checked={Boolean(form.elevationProfile.enabled)}
              onChange={(event) =>
                onElevationProfileChange({
                  ...form.elevationProfile,
                  enabled: event.target.checked,
                })
              }
            />
            <span className="theme-switch-track" aria-hidden="true" />
          </span>
        </label>

        {form.elevationProfile.enabled ? (
          <ElevationProfileEditor
            value={form.elevationProfile}
            effectiveTheme={effectiveTheme}
            routes={routes}
            showPosterText={Boolean(form.showPosterText)}
            onChange={onElevationProfileChange}
          />
        ) : null}

        <label className="toggle-field">
          <span>Overlay layer</span>
          <span className="theme-switch">
            <input
              type="checkbox"
              name="showMarkers"
              checked={Boolean(form.showMarkers)}
              onChange={onChange}
            />
            <span className="theme-switch-track" aria-hidden="true" />
          </span>
        </label>

        {form.showMarkers ? (
          <OverlayGradientEditor
            value={form.overlayGradients}
            effectiveTheme={effectiveTheme}
            onChange={onOverlayGradientsChange}
          />
        ) : null}

        <div className="field-grid keep-two-mobile">
          <label>
            Display city
            <input
              className="form-control-tall"
              name="displayCity"
              value={form.displayCity}
              onChange={onChange}
              placeholder={PLACEHOLDER_EXAMPLE_CITY}
            />
          </label>
          <label>
            Display state / country
            <input
              className="form-control-tall"
              name="displayCountry"
              value={form.displayCountry}
              onChange={onChange}
              placeholder={PLACEHOLDER_EXAMPLE_COUNTRY}
            />
          </label>
        </div>
        <label>
          Font
          <select
            className="form-control-tall"
            name="fontFamily"
            value={form.fontFamily}
            onChange={onChange}
            onFocus={preloadFontPreviews}
            onMouseDown={preloadFontPreviews}
            onTouchStart={preloadFontPreviews}
          >
            {fontOptions.map((fontOption) => (
              <option
                key={fontOption.value || "default"}
                value={fontOption.value}
                style={{
                  fontFamily: fontOption.value
                    ? `"${fontOption.value}", "Space Grotesk", sans-serif`
                    : `"Space Grotesk", sans-serif`,
                }}
              >
                {fontOption.label}
              </option>
            ))}
          </select>
        </label>

      </section>
    </>
  );
}
