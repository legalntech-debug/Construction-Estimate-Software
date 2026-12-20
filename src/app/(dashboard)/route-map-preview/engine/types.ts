// Shared types of the route map (input page, final view and the map components).
import type { LatLng } from "./routeMapGeo";

export type Boundaries = { east: string; west: string; north: string; south: string };

// topo = vector topo map (default); tiles = plain street map, used automatically when the topo map cannot be loaded
export type BaseMode = "topo" | "tiles";
// lines = black line drawing (every edge of roads and houses is a black line); colour = coloured map
export type MapStyle = "lines" | "colour";

export interface MapViewState {
  lat: number;
  lng: number;
  zoom: number;
}

export interface Landmark {
  id: string;
  name: string;
  lat: number;
  lng: number;
  width_ft: number;
  height_ft: number;
  // Outline of the real building when the landmark was placed on one (width / height are used otherwise)
  ring?: LatLng[];
}

// Result of the main road search that is saved with the record
export interface MainRoadSummary {
  name: string;
  highway: string;
  distance_m: number;
  direction: string;
  on_main_road: boolean;
}

// Name of the main road on the map: where it stands and the direction it runs (degrees, readable)
export interface MainRoadLabel {
  text: string;
  at: LatLng;
  angleDeg: number;
}

// A name written on the location plan (a place that has no box, e.g. a factory name as Google Maps shows it)
export interface MapText {
  id: string;
  text: string;
  at: LatLng;
}

// Everything that is set up on the location plan editor of the input page
export interface LayoutData {
  // Part of the world shown by the satellite view and by the location plan
  satellite_view?: MapViewState;
  route_view?: MapViewState;
  map_style?: MapStyle;
  // Plot outline drawn, moved or fitted to a building by hand. Without it the outline is built from the side lengths.
  plot_polygon?: LatLng[];
  // Plot angle (degrees, clockwise) chosen by hand; it is taken from the nearest road when this is empty
  plot_angle_override?: number;
  landmarks?: Landmark[];
  route_points?: LatLng[];
  // "auto" = generated from the road network, "manual" = drawn by the user (never replaced automatically)
  route_source?: "auto" | "manual";
  // OSM way id of a main road chosen by hand
  main_road_override?: number;
  main_road_summary?: MainRoadSummary;
  // Lines and name of the main road, kept so the final view can draw them without any search
  main_road_lines?: LatLng[][];
  main_road_label?: MainRoadLabel | null;
  // Lines drawn by hand (like in a CAD program)
  manual_lines?: LatLng[][];
  // Names written on the map by hand
  map_texts?: MapText[];
}

export interface RouteMapData extends LayoutData {
  ref_no?: string;
  customer_name: string;
  property_address: string;
  plot_area: string;
  // false when the plot area was typed by hand; otherwise it follows the side lengths
  plot_area_auto?: boolean;
  latitude: string;
  longitude: string;
  boundaries: Boundaries;
  estimate_type?: string;
  // Lengths (ft) of the four plot sides
  side_dims?: Boundaries;
  // Final outline of the plot, set when the sheet is generated (the final view only draws, it does not calculate)
  plot_ring?: LatLng[];
  // Centre of the plot when its position was adjusted by hand: printed as the coordinate of the property
  site_adjusted?: LatLng | null;
  generated_at?: string;
}

declare global {
  interface Window {
    L?: any;
  }
}
