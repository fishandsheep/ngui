import { downloadBlob } from "./export";

/**
 * PNG capture. React Flow styles edges through CSS, which html-to-image
 * cannot inline for SVG paths, so computed styles are frozen onto the
 * elements for the duration of the capture.
 */

export async function exportPng(viewport: HTMLElement, background: string): Promise<void> {
  const restore = freezeSvgEdgeStyles(viewport);
  try {
    const { toPng } = await import("html-to-image");
    // html-to-image captures the viewport element with the canvas' fitted
    // transform baked in, which exports a tiny graph in a huge empty frame
    // with antialiased-away strokes. Recompute the transform for the clone:
    // every node at 1:1 (scaled to a sane width), bounds at a fixed padding.
    const frame = exportFrame(viewport);
    const url = await toPng(viewport, {
      backgroundColor: background,
      width: frame.width,
      height: frame.height,
      pixelRatio: 2,
      style: { transform: frame.transform, width: `${frame.width}px`, height: `${frame.height}px` }
    });
    const link = document.createElement("a");
    link.download = "nginx-topology.png";
    link.href = url;
    link.click();
  } finally {
    restore();
  }
}

/** Measures the graph in untransformed coordinates and derives a 1:1 capture frame. */
function exportFrame(viewport: HTMLElement): { width: number; height: number; transform: string } {
  const computed = getComputedStyle(viewport);
  const matrix = new DOMMatrixReadOnly(computed.transform === "none" ? undefined : computed.transform);
  const scale = matrix.a || 1;
  // The viewport's translate is in its parent's coordinate space, while
  // getBoundingClientRect is page-relative: measure everything against the
  // untransformed parent or the left panel's offset leaks into the frame.
  const parent = viewport.offsetParent ?? (viewport.parentElement as HTMLElement);
  const origin = parent.getBoundingClientRect();
  const translateX = matrix.e;
  const translateY = matrix.f;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of viewport.querySelectorAll<HTMLElement>(".react-flow__node")) {
    const rect = node.getBoundingClientRect();
    const left = (rect.left - origin.left - translateX) / scale;
    const top = (rect.top - origin.top - translateY) / scale;
    minX = Math.min(minX, left);
    minY = Math.min(minY, top);
    maxX = Math.max(maxX, left + rect.width / scale);
    maxY = Math.max(maxY, top + rect.height / scale);
  }
  if (!Number.isFinite(minX)) {
    return {
      width: viewport.clientWidth,
      height: viewport.clientHeight,
      transform: computed.transform === "none" ? "none" : computed.transform
    };
  }

  const padding = 48;
  const naturalWidth = maxX - minX + padding * 2;
  const naturalHeight = maxY - minY + padding * 2;
  const targetScale = Math.min(2.5, Math.max(1, 1800 / naturalWidth));
  return {
    width: Math.round(naturalWidth * targetScale),
    height: Math.round(naturalHeight * targetScale),
    transform: `translate(${Math.round(padding - minX * targetScale)}px, ${Math.round(padding - minY * targetScale)}px) scale(${targetScale})`
  };
}

function freezeSvgEdgeStyles(root: HTMLElement) {
  const paths = [...root.querySelectorAll<SVGPathElement>(".react-flow__edge-path")];
  const snapshots = paths.map((path) => ({
    path,
    style: path.getAttribute("style"),
    fill: path.getAttribute("fill"),
    stroke: path.getAttribute("stroke"),
    strokeWidth: path.getAttribute("stroke-width"),
    strokeDasharray: path.getAttribute("stroke-dasharray"),
    strokeLinecap: path.getAttribute("stroke-linecap"),
    strokeLinejoin: path.getAttribute("stroke-linejoin")
  }));

  paths.forEach((path) => {
    const computed = window.getComputedStyle(path);
    for (const property of ["stroke", "strokeWidth", "strokeDasharray"] as const) {
      path.style.setProperty(property, computed.getPropertyValue(property === "stroke" ? "stroke" : property));
    }
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", computed.stroke);
    path.setAttribute("stroke-width", computed.strokeWidth);
    path.setAttribute("stroke-dasharray", computed.strokeDasharray === "none" ? "none" : computed.strokeDasharray);
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
  });

  return () => {
    snapshots.forEach((snapshot) => {
      restoreAttribute(snapshot.path, "style", snapshot.style);
      restoreAttribute(snapshot.path, "fill", snapshot.fill);
      restoreAttribute(snapshot.path, "stroke", snapshot.stroke);
      restoreAttribute(snapshot.path, "stroke-width", snapshot.strokeWidth);
      restoreAttribute(snapshot.path, "stroke-dasharray", snapshot.strokeDasharray);
      restoreAttribute(snapshot.path, "stroke-linecap", snapshot.strokeLinecap);
      restoreAttribute(snapshot.path, "stroke-linejoin", snapshot.strokeLinejoin);
    });
  };
}

function restoreAttribute(element: Element, name: string, value: string | null) {
  if (value === null) {
    element.removeAttribute(name);
    return;
  }
  element.setAttribute(name, value);
}

export { downloadBlob };
