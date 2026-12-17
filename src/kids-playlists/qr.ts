import qrcode from 'qrcode-generator';

const SVG_NS = 'http://www.w3.org/2000/svg';
const QUIET_ZONE = 4; // modules of white border scanners need around the code

/** Google's device page fills in the code from `user_code`, so scanning skips typing it. */
export function signInLink(verificationUrl: string, userCode: string): string {
  const sep = verificationUrl.indexOf('?') === -1 ? '?' : '&';
  return `${verificationUrl}${sep}user_code=${encodeURIComponent(userCode)}`;
}

/** A QR code as an <svg>: one path, black on a white square, sized by CSS. */
export function qrSvg(text: string): SVGSVGElement {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const size = n + QUIET_ZONE * 2;

  let d = '';
  for (let row = 0; row < n; row++)
    for (let col = 0; col < n; col++)
      if (qr.isDark(row, col))
        d += `M${col + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`;

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  const bg = document.createElementNS(SVG_NS, 'rect');
  bg.setAttribute('width', String(size));
  bg.setAttribute('height', String(size));
  bg.setAttribute('fill', '#fff');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', '#000');
  svg.appendChild(bg);
  svg.appendChild(path);
  return svg;
}
