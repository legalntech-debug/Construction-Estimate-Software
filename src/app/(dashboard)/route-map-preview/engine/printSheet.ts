// Prints the sheet from a clean, separate document.
//
// Printing the page itself depends on everything around the sheet (dashboard layout, side menu, styles of other pages
// that were loaded earlier), which is what broke the layout of the maps. Instead the sheet is copied into a hidden frame
// of the page (an empty document with only the few styles the sheet needs) and that frame is printed. The copy is an
// exact picture of the sheet as it is on screen, so the print always looks like the preview. Browser only.
import { LEAFLET_VERSION } from "./constants";
import { MAPLIBRE_CSS } from "./topoStyle";

const LEAFLET_CSS = `https://unpkg.com/leaflet@${LEAFLET_VERSION}/dist/leaflet.css`;
const IMAGE_WAIT_MS = 12000;
const AFTER_LOAD_SETTLE_MS = 300;

// Base styles of the page that the sheet was written for (same rules as the CSS reset of the site), plus the paper size
const BASE_CSS = `
  *, ::before, ::after { box-sizing: border-box; border-width: 0; border-style: solid; }
  html { line-height: 1.5; -webkit-text-size-adjust: 100%; }
  html, body { margin: 0; padding: 0; background: #fff; height: 209.5mm; overflow: hidden; }
  img, svg, canvas { display: block; vertical-align: middle; }
  img { max-width: 100%; height: auto; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  @page { size: 297mm 210mm; margin: 0; }
  #route-map-sheet { margin: 0 !important; box-shadow: none !important; height: 209.5mm !important; }
  .leaflet-control-zoom { display: none !important; }
  .no-print { display: none !important; }
`;

const escapeText = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// A canvas (the topo map) is copied as a picture of what it shows now. The map stores such a picture in the
// data-snapshot attribute right after it was drawn (a WebGL canvas can read back empty later); otherwise it is read here.
const replaceCanvases = (source: HTMLElement, copy: HTMLElement) => {
  const from = source.querySelectorAll("canvas");
  copy.querySelectorAll("canvas").forEach((canvas, i) => {
    try {
      const original = from[i] as HTMLCanvasElement;
      const img = document.createElement("img");
      img.src = original.getAttribute("data-snapshot") || original.toDataURL("image/png");
      img.className = canvas.className;
      img.setAttribute("style", canvas.getAttribute("style") || "");
      canvas.replaceWith(img);
    } catch (e) {
      console.warn("A map canvas could not be copied for printing:", e);
    }
  });
};

const waitForImages = (doc: Document) =>
  Promise.race([
    Promise.all(
      Array.from(doc.images).map((img) =>
        img.complete
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              img.onload = () => resolve();
              img.onerror = () => resolve();
            })
      )
    ),
    new Promise<void>((resolve) => setTimeout(resolve, IMAGE_WAIT_MS)),
  ]);

interface PrintSheetOptions {
  // File name proposed by the browser when saving as PDF
  title: string;
  // Extra CSS needed by the sheet
  css: string;
  // Called before the sheet is copied: the maps repaint and the tiles load
  prepare: () => Promise<void>;
}

// Prints the copy of the sheet from a hidden frame of the page: no pop-up window is needed, so nothing can be blocked.
// Returns false when the frame could not be created (the caller can fall back to printing the page itself).
export const printSheet = async (sheet: HTMLElement, options: PrintSheetOptions): Promise<boolean> => {
  await options.prepare();

  const copy = sheet.cloneNode(true) as HTMLElement;
  replaceCanvases(sheet, copy);
  copy.querySelectorAll(".no-print, .leaflet-control-zoom").forEach((el) => el.remove());

  // The frame has the size of the paper, so the sheet is laid out exactly as on screen
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("tabindex", "-1");
  Object.assign(frame.style, {
    position: "fixed",
    left: "0",
    top: "0",
    width: "297mm",
    height: "210mm",
    border: "0",
    opacity: "0",
    pointerEvents: "none",
    zIndex: "-1",
  });
  document.body.appendChild(frame);

  const win = frame.contentWindow;
  const doc = frame.contentDocument;
  if (!win || !doc) {
    frame.remove();
    return false;
  }

  try {
    doc.open();
    doc.write(
      `<!doctype html><html><head><meta charset="utf-8"><title>${escapeText(options.title)}</title>` +
        `<link rel="stylesheet" href="${LEAFLET_CSS}"><link rel="stylesheet" href="${MAPLIBRE_CSS}">` +
        `<style>${BASE_CSS}${options.css}</style></head><body>${copy.outerHTML}</body></html>`
    );
    doc.close();

    await waitForImages(doc);
    await new Promise((resolve) => setTimeout(resolve, AFTER_LOAD_SETTLE_MS));
    win.focus();
    // The frame is removed after printing (a little later, so the browser can finish with it)
    win.onafterprint = () => setTimeout(() => frame.remove(), 500);
    win.print();
    return true;
  } catch (e) {
    frame.remove();
    throw e;
  }
};
