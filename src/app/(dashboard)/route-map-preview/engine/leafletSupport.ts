// Leaflet helpers shared by the map components: CDN loader, hatch pattern, label markers.
import type { LatLng } from "./routeMapGeo";
import { GREEN_HATCH_ID, HATCH_GREEN, LEAFLET_VERSION } from "./constants";
import { escapeHtml } from "./helpers";

let leafletPromise: Promise<any> | null = null;

export const loadLeaflet = (): Promise<any> => {
  if (typeof window === "undefined") return Promise.reject(new Error("Leaflet requires a browser"));
  if (window.L) return Promise.resolve(window.L);
  if (leafletPromise) return leafletPromise;

  leafletPromise = new Promise((resolve, reject) => {
    const base = `https://unpkg.com/leaflet@${LEAFLET_VERSION}/dist`;

    if (!document.getElementById("leaflet-css")) {
      const link = document.createElement("link");
      link.id = "leaflet-css";
      link.rel = "stylesheet";
      link.href = `${base}/leaflet.css`;
      document.head.appendChild(link);
    }

    const script = document.createElement("script");
    script.src = `${base}/leaflet.js`;
    script.async = true;
    script.onload = () => resolve(window.L);
    script.onerror = () => {
      leafletPromise = null;
      reject(new Error("Failed to load Leaflet"));
    };
    document.body.appendChild(script);
  });

  return leafletPromise;
};


// Adds the green hatch pattern to the SVG of a Leaflet renderer (once per SVG)
export const ensureHatchPattern = (svg: SVGSVGElement | null | undefined) => {
  if (!svg || svg.querySelector(`#${GREEN_HATCH_ID}`)) return;
  const ns = "http://www.w3.org/2000/svg";
  const defs = document.createElementNS(ns, "defs");
  const pattern = document.createElementNS(ns, "pattern");
  pattern.setAttribute("id", GREEN_HATCH_ID);
  pattern.setAttribute("width", "6");
  pattern.setAttribute("height", "6");
  pattern.setAttribute("patternUnits", "userSpaceOnUse");
  pattern.setAttribute("patternTransform", "rotate(45)");
  const line = document.createElementNS(ns, "line");
  line.setAttribute("x1", "0");
  line.setAttribute("y1", "0");
  line.setAttribute("x2", "0");
  line.setAttribute("y2", "6");
  line.setAttribute("stroke", HATCH_GREEN);
  line.setAttribute("stroke-width", "1.4");
  pattern.appendChild(line);
  defs.appendChild(pattern);
  svg.insertBefore(defs, svg.firstChild);
};

// Leaflet expects [lat, lng] tuples
export const toLL = (p: LatLng): [number, number] => [p.lat, p.lng];

// Outline around map text so labels stay readable on any background
export const TEXT_HALO_WHITE = "text-shadow:-1px -1px 0 #fff,1px -1px 0 #fff,-1px 1px 0 #fff,1px 1px 0 #fff";
export const TEXT_HALO_BLACK = "text-shadow:-1px -1px 0 #000,1px -1px 0 #000,-1px 1px 0 #000,1px 1px 0 #000";

// Adds a non-interactive marker whose icon is the given HTML. The icon box has zero size, so the content positions
// itself (absolute position with a CSS translate) relative to the anchor point.
export const addHtmlMarker = (L: any, target: any, at: LatLng, html: string) =>
  L.marker([at.lat, at.lng], { icon: L.divIcon({ className: "", html, iconSize: [0, 0] }), interactive: false }).addTo(target);

// HTML of a one-line map label placed relative to its anchor (shift is a CSS translate, e.g. "translate(-50%,-110%)")
export const mapLabelHtml = (
  text: string,
  o: { shift: string; font: string; color?: string; halo?: string; extraStyle?: string }
) =>
  `<div style="position:absolute;left:0;top:0;transform:${o.shift};white-space:nowrap;font:${o.font};` +
  `color:${o.color ?? "#000"};${o.halo ?? ""};${o.extraStyle ?? ""}">${escapeHtml(text)}</div>`;

// Hatching pattern for a drawn object, created once per kind and colour in the SVG of the map; returns its id.
// diag = lines at 45 degrees, diag2 = at 135 degrees, cross = both.
export const ensurePattern = (svg: SVGSVGElement | null | undefined, kind: "diag" | "diag2" | "cross" | "water", color: string): string => {
  const id = `rm-pat-${kind}-${color.replace("#", "")}`;
  if (!svg || svg.querySelector(`#${id}`)) return id;
  const ns = "http://www.w3.org/2000/svg";
  const defs = document.createElementNS(ns, "defs");
  const pattern = document.createElementNS(ns, "pattern");
  pattern.setAttribute("id", id);
  pattern.setAttribute("width", "7");
  pattern.setAttribute("height", "7");
  pattern.setAttribute("patternUnits", "userSpaceOnUse");
  const stroke = (rotate: number) => {
    const line = document.createElementNS(ns, "line");
    line.setAttribute("x1", "0");
    line.setAttribute("y1", "0");
    line.setAttribute("x2", "0");
    line.setAttribute("y2", "7");
    line.setAttribute("stroke", color);
    line.setAttribute("stroke-width", "1");
    line.setAttribute("transform", `rotate(${rotate} 3.5 3.5)`);
    pattern.appendChild(line);
  };
  if (kind === "water") {
    // Wavy lines, the standard symbol of a pond or lake on a drawing
    pattern.setAttribute("width", "8");
    pattern.setAttribute("height", "8");
    [2, 6].forEach((y) => {
      const wave = document.createElementNS(ns, "path");
      wave.setAttribute("d", `M0 ${y} q2 -2 4 0 t4 0`);
      wave.setAttribute("fill", "none");
      wave.setAttribute("stroke", color);
      wave.setAttribute("stroke-width", "0.9");
      pattern.appendChild(wave);
    });
  }
  if (kind === "diag" || kind === "cross") stroke(45);
  if (kind === "diag2" || kind === "cross") stroke(-45);
  defs.appendChild(pattern);
  svg.insertBefore(defs, svg.firstChild);
  return id;
};
