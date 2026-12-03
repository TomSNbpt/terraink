export type LocationCategory =
  | "trail"
  | "park"
  | "mountain"
  | "water"
  | "region"
  | "landmark"
  | "event"
  | "city";

export interface LocationBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface Location {
  id: string;
  label: string;
  city: string;
  subtitle?: string;
  state?: string;
  country: string;
  countryCode?: string;
  continent?: string;
  lat: number;
  lon: number;
  source?: "standard" | "research";
  category?: LocationCategory;
  summary?: string;
  bounds?: LocationBounds;
  isRouteCapable?: boolean;
  osmRelationSearch?: string;
  activityType?: "trail" | "road";
  suggestedDistanceMeters?: number;
}

export interface SearchResult extends Location {}

export interface RecentLocation extends Location {
  lastUsedAt: number;
}
