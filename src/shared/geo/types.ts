export interface Coordinate {
  lat: number;
  lon: number;
  /** Optional elevation in meters above sea level (from GPX <ele> or DEM). */
  ele?: number;
}
