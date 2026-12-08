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
    const url = await toPng(viewport, { backgroundColor: background, pixelRatio: 2 });
    const link = document.createElement("a");
    link.download = "nginx-topology.png";
    link.href = url;
    link.click();
  } finally {
    restore();
  }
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
