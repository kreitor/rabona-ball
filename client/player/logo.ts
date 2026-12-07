/**
 * Drawn team logos: a shape in the team colour outlined in the second colour, with a symbol (or
 * the abbreviation) on top. Pitchside draws new teams' logos with it; the game uses it for teams
 * without a logo file (the Kit Room pack teams).
 */

export interface LogoSpec {
  name: string;
  short: string;
  /** Fill. */
  color: string;
  /** Outline and symbol. */
  color2: string;
  shape: string;
  symbol: string;
}

const esc = (t: string) =>
  t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const LOGO_SHAPES: Record<string, string> = {
  circle: '<circle cx="64" cy="64" r="56"/>',
  shield: '<path d="M64 8 L114 22 V62 C114 92 92 110 64 120 C36 110 14 92 14 62 V22 Z"/>',
  hexagon: '<path d="M64 8 L113 36 V92 L64 120 L15 92 V36 Z"/>',
  diamond: '<path d="M64 6 L122 64 L64 122 L6 64 Z"/>',
  square: '<rect x="10" y="10" width="108" height="108" rx="16"/>',
};

function logoSymbol(symbol: string, c1: string, c2: string, short: string): string {
  switch (symbol) {
    case 'star':
      return `<path d="M64 30 L73.4 51 L96 53.3 L79 68.5 L83.8 91 L64 79.3 L44.2 91 L49 68.5 L32 53.3 L54.6 51 Z" fill="${c2}"/>`;
    case 'sun':
      return (
        `<circle cx="64" cy="62" r="17" fill="${c2}"/>` +
        [0, 45, 90, 135, 180, 225, 270, 315]
          .map(
            (a) =>
              `<rect x="61" y="28" width="6" height="12" rx="3" fill="${c2}" transform="rotate(${a} 64 62)"/>`,
          )
          .join('')
      );
    case 'tower':
      return `<path d="M44 92 V46 H52 V38 H60 V46 H68 V38 H76 V46 H84 V92 Z" fill="${c2}"/><rect x="58" y="70" width="12" height="22" rx="6" fill="${c1}"/>`;
    case 'tree':
      return `<path d="M64 28 L88 62 H76 L94 86 H34 L52 62 H40 Z" fill="${c2}"/><rect x="59" y="86" width="10" height="12" fill="${c2}"/>`;
    case 'wave':
      return [56, 78]
        .map(
          (y) =>
            `<path d="M30 ${y} Q42 ${y - 12} 54 ${y} T78 ${y} T102 ${y}" fill="none" stroke="${c2}" stroke-width="9" stroke-linecap="round"/>`,
        )
        .join('');
    default:
      return `<text x="64" y="78" text-anchor="middle" font-family="Arial Black, Arial, sans-serif" font-weight="900" font-size="34" fill="${c2}">${esc(short.slice(0, 3))}</text>`;
  }
}

/** The logo as an SVG document (128 × 128). */
export function drawLogo(l: LogoSpec): string {
  const shape = LOGO_SHAPES[l.shape] ?? LOGO_SHAPES.shield;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128"><title>${esc(l.name)}</title><g fill="${l.color}" stroke="${l.color2}" stroke-width="6" stroke-linejoin="round">${shape}</g>${logoSymbol(l.symbol, l.color, l.color2, l.short)}</svg>`;
}

/** The logo as a data: URL, for an <img>. */
export const logoDataUrl = (l: LogoSpec) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawLogo(l))}`;
