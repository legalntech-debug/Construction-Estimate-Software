// Constants of the route map input form (storage keys, boundary rows, saved fields of the location plan).
// Storage keys, the record type and the empty side values are shared with the final view and live in
// ../route-map-preview/engine/constants.ts.
import type { Boundaries, LayoutData } from "../route-map-preview/engine/types";
import { STORAGE_KEY } from "../route-map-preview/engine/constants";

// localStorage keys that carry the route map data between the input form and the final view
export const ROUTE_MAP_STORAGE_KEYS = ["routeMapData", STORAGE_KEY];
// Remembers (per browser) whether the optional Client / Representative fields are shown; hidden by default
export const CLIENT_FIELDS_PREF_KEY = "routeMapShowClientFields";
// Action type written to estimate_history when an existing ref no is edited
export const HISTORY_ACTION_TYPE = "ROUTE_MAP_UPDATE";

// Fields of the saved record that are set up in the location plan editor (restored into the editor on a new visit)
export const LAYOUT_KEYS: (keyof LayoutData)[] = [
  "satellite_view",
  "route_view",
  "map_style",
  "plot_polygon",
  "plot_angle_override",
  "landmarks",
  "route_points",
  "route_source",
  "main_road_override",
  "main_road_summary",
  "main_road_lines",
  "main_road_label",
  "cad_objects",
  "route_view_auto",
  "map_texts",
  "text_scale",
  "satellite_source",
  "picture_width_m",
  "picture_dx_m",
  "picture_dy_m",
  "picture_opacity",
];

// Boundary rows rendered in the form, in the order they appear on the location plan
export const BOUNDARY_ROWS: { key: keyof Boundaries; label: string }[] = [
  { key: "east", label: "EAST" },
  { key: "west", label: "WEST" },
  { key: "north", label: "NORTH" },
  { key: "south", label: "SOUTH" },
];
