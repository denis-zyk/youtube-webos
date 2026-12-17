import qrcode from 'qrcode-generator';
import { describe, expect, it } from 'vitest';
import { qrSvg, signInLink } from './qr';

describe('signInLink', () => {
  it('adds the code as user_code', () => {
    expect(signInLink('https://www.google.com/device', 'ABC-DEF')).toBe(
      'https://www.google.com/device?user_code=ABC-DEF'
    );
  });

  it('appends to an existing query', () => {
    expect(signInLink('https://x.test/d?hl=en', 'A B')).toBe(
      'https://x.test/d?hl=en&user_code=A%20B'
    );
  });
});

describe('qrSvg', () => {
  it('draws every dark module inside a white quiet zone', () => {
    const text = 'https://www.google.com/device?user_code=ABC-DEF';
    const svg = qrSvg(text);
    const ref = qrcode(0, 'M');
    ref.addData(text);
    ref.make();
    const n = ref.getModuleCount();
    let dark = 0;
    for (let r = 0; r < n; r++)
      for (let c = 0; c < n; c++) if (ref.isDark(r, c)) dark++;

    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${n + 8} ${n + 8}`);
    expect(svg.querySelector('rect')?.getAttribute('fill')).toBe('#fff');
    const d = svg.querySelector('path')!.getAttribute('d')!;
    expect(d.match(/M/g)).toHaveLength(dark);
    // top-left finder pattern starts at the quiet-zone edge
    expect(d.startsWith('M4 4h1v1h-1z')).toBe(true);
  });
});
