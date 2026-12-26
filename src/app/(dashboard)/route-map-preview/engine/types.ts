// Shared types of the route map (input page, final view and the map components).
import type { LatLng } from "./routeMapGeo";
import type { CadObject } from "./cad";

export type Boundaries = { east: string; west: string; north: string; south: string };

// topo = vector topo map (default); tiles = plain street map, used automatically when the topo map cannot be loaded
export type BaseMode = "topo" | "tiles";
// lines = black line drawing (every edge of roads and houses is a black line); colour = coloured map
// layout = schematic drawing (roads with names, landmark areas hatched, no house outlines); lines = black line drawing with every
// house; colour = coloured map
export type MapStyle = "layout" | "lines" | "colour";
// Where the satellite pictures come from: Esri World Imagery (standard), Esri Clarity (newer, sharper in many places) or Google (the
// latest pictures; needs the API key of a Google Cloud project)
export type SatelliteSource = "esri" | "clarity" | "google";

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
  satellite_source?: SatelliteSource;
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
  // Lines drawn by hand (older records; they are shown as polylines)
  manual_lines?: LatLng[][];
  // Objects drawn with the CAD tools: lines, polylines, rectangles, circles, texts
  cad_objects?: CadObject[];
  // Size of the texts that the plan makes by itself (boundaries, route distance, road name, names of site and landmarks):
  // 1 = normal
  text_scale?: number;
  // The picture of the user (screenshot of Google Maps) shown under the plan: how wide it is on the ground (metres), how far it is
  // moved east and north (metres) and how see-through it is
  picture_width_m?: number;
  picture_dx_m?: number;
  picture_dy_m?: number;
  picture_opacity?: number;
  // The view of the location plan is framed automatically (site, route and main road on the sheet) until the user moves it
  route_view_auto?: boolean;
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
  // Turn of the plot (degrees clockwise from a north-up plot): the plot sketch uses it to show where north is
  plot_angle?: number;
  generated_at?: string;
}

declare global {
  interface Window {
    L?: any;
  }
}
