import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  uid: text("uid").notNull().unique(),
  email: text("email").notNull(),
  displayName: text("display_name"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const catalogMeta = pgTable("catalog_meta", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const themes = pgTable("themes", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  colors: jsonb("colors").notNull(),
  isLocked: boolean("is_locked").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const layouts = pgTable("layouts", {
  id: text("id").primaryKey(),
  categoryId: text("category_id").notNull(),
  categoryName: text("category_name").notNull(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  width: doublePrecision("width").notNull(),
  height: doublePrecision("height").notNull(),
  unit: text("unit").notNull().default("in"),
  posterWidthCm: doublePrecision("poster_width_cm").notNull(),
  posterHeightCm: doublePrecision("poster_height_cm").notNull(),
  guides: jsonb("guides"),
  isLocked: boolean("is_locked").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const gpxRoutes = pgTable("gpx_routes", {
  id: text("id").primaryKey(),
  filename: text("filename").notNull().unique(),
  name: text("name").notNull(),
  xml: text("xml").notNull(),
  pointCount: integer("point_count").notNull().default(0),
  distanceMeters: doublePrecision("distance_meters").notNull().default(0),
  isLocked: boolean("is_locked").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const uploadedMarkers = pgTable("uploaded_markers", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  svgDataUrl: text("svg_data_url").notNull(),
  isLocked: boolean("is_locked").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const products = pgTable("products", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  isLocked: boolean("is_locked").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const dataSources = pgTable("data_sources", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  category: text("category").notNull().default("bathymetry"),
  providerType: text("provider_type").notNull().default("arcgis_polygons"),
  endpointUrl: text("endpoint_url").notNull(),
  regionLabel: text("region_label").notNull().default(""),
  bboxWest: doublePrecision("bbox_west").notNull().default(-180),
  bboxSouth: doublePrecision("bbox_south").notNull().default(-85),
  bboxEast: doublePrecision("bbox_east").notNull().default(180),
  bboxNorth: doublePrecision("bbox_north").notNull().default(85),
  depthUnit: text("depth_unit").notNull().default("feet"),
  minField: text("min_field").notNull().default("DEPTHMIN"),
  maxField: text("max_field").notNull().default("DEPTHMAX"),
  priority: integer("priority").notNull().default(100),
  enabled: boolean("enabled").notNull().default(true),
  isBuiltin: boolean("is_builtin").notNull().default(false),
  notes: text("notes").notNull().default(""),
  isLocked: boolean("is_locked").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

