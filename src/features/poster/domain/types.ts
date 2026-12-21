import type { ResolvedTheme } from "@/features/theme/domain/types";
import type {
  MarkerIconDefinition,
  MarkerItem,
  MarkerProjectionInput,
} from "@/features/markers/domain/types";
import type { Route } from "@/features/routes/domain/types";
import type { TrimRect } from "@/features/layout/domain/bleed";
import type { OverlayGradientsConfig } from "./overlayGradient";
import type {
  ElevationProfileConfig,
  ElevationProfileData,
} from "./elevationProfile";
import type { PosterTextBox, PosterTextMode } from "./textBoxes";

export interface CanvasSize {
  width: number;
  height: number;
  requestedWidth: number;
  requestedHeight: number;
  downscaleFactor: number;
}

export type ExportPointProjector = (
  lat: number,
  lon: number,
  options?: { checkOcclusion?: boolean },
) => { x: number; y: number } | null;

/** Options passed to the export compositor (map snapshot + text overlay). */
export interface ExportOptions {
  theme: ResolvedTheme;
  center: { lat: number; lon: number };
  widthInches: number;
  heightInches: number;
  displayCity: string;
  displayCountry: string;
  displayContinent?: string;
  fontFamily: string;
  posterTextMode?: PosterTextMode;
  textBoxes?: PosterTextBox[];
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
  showOverlay?: boolean;
  overlayGradients?: OverlayGradientsConfig;
  elevationProfile?: ElevationProfileConfig;
  elevationProfileData?: ElevationProfileData | null;
  elevationPrimaryRoute?: Route | null;
  includeCredits?: boolean;
  markers?: MarkerItem[];
  markerIcons?: MarkerIconDefinition[];
  markerProjection?: MarkerProjectionInput;
  markerScaleX?: number;
  markerScaleY?: number;
  markerSizeScale?: number;
  projectPoint?: ExportPointProjector;
  routes?: Route[];
  routesRenderedInMap?: boolean;
  routesOverlayCanvas?: HTMLCanvasElement;
  trimRect?: TrimRect;
}

export interface Typography {
  displayCity: string;
  displayCountry: string;
  displayContinent?: string;
  fontFamily: string;
  posterTextMode?: PosterTextMode;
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
}
