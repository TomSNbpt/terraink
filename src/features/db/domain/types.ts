import type { ThemeColors } from "@/features/theme/domain/types";
import type { PresetSnapshot } from "@/features/presets/domain/types";

export type DbEntityKind =
  | "products"
  | "themes"
  | "layouts"
  | "gpxRoutes"
  | "markers"
  | "dataSources";

export type DbDataSourceCategory = "bathymetry" | "elevation";
export type DbDataSourceProviderType =
  | "arcgis_polygons"
  | "arcgis_image"
  | "xyz_terrarium"
  | "reference";
export type DbDataSourceDepthUnit = "feet" | "meters";

export interface DbDataSourceRecord {
  id: string;
  name: string;
  category: DbDataSourceCategory;
  providerType: DbDataSourceProviderType;
  endpointUrl: string;
  regionLabel: string;
  bboxWest: number;
  bboxSouth: number;
  bboxEast: number;
  bboxNorth: number;
  depthUnit: DbDataSourceDepthUnit;
  minField: string;
  maxField: string;
  priority: number;
  enabled: boolean;
  isBuiltin: boolean;
  notes: string;
  isLocked: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DbThemeRecord {
  id: string;
  name: string;
  description: string;
  colors: ThemeColors;
  isLocked: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface DbLayoutRecord {
  id: string;
  categoryId: string;
  categoryName: string;
  name: string;
  description: string;
  width: number;
  height: number;
  unit: "in" | "px" | "cm";
  posterWidthCm: number;
  posterHeightCm: number;
  guides?: unknown[] | null;
  isLocked: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface DbGpxRouteRecord {
  id: string;
  filename: string;
  name: string;
  pointCount: number;
  distanceMeters: number;
  isLocked: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DbUploadedMarkerRecord {
  id: string;
  label: string;
  svgDataUrl: string;
  isLocked: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DbProductRecord {
  id: string;
  name: string;
  snapshot: PresetSnapshot;
  isLocked: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface DbSettingsRecord {
  bleedInches: number;
  defaultLayoutId: string;
}

export interface DbBootstrapPayload {
  themes: DbThemeRecord[];
  layouts: DbLayoutRecord[];
  gpxRoutes: DbGpxRouteRecord[];
  uploadedMarkers: DbUploadedMarkerRecord[];
  products: DbProductRecord[];
  dataSources: DbDataSourceRecord[];
  settings: DbSettingsRecord;
}
