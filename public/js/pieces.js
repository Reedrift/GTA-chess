import { glyphCount, svgNS } from './dom.js';

export const ROLES = ['k', 'a', 'b', 'n', 'r', 'c', 'p'];
export const TRAD = {
  red: { k: '帥', a: '仕', b: '相', n: '馬', r: '車', c: '炮', p: '兵' },
  black: { k: '將', a: '士', b: '象', n: '馬', r: '車', c: '砲', p: '卒' }
};
export const ROLE_NAMES = { k: '将帅', a: '士仕', b: '象相', n: '马', r: '车', c: '炮', p: '兵卒' };
export const ICONS = { k: 'dog', a: 'persimmon', b: 'elephant', n: 'horse', r: 'rook', c: 'cannon', p: 'soldier' };
export const BLANK_FACE = '\u2800'; // A blank face is saved separately from the default face.
export const TOU = { k: '🐶', a: '🍅', b: '🐘', n: '🐴', r: '🚚', c: '💣', p: '⚔️' };
export const TIAN = { k: '舔', a: '柿', b: '像', n: BLANK_FACE, r: '创', c: '泡', p: '冰' };

export const FONT_PRESETS = [
  { id: '', label: '楷体', family: '' },
  { id: 'songti', label: '宋体', family: '"Songti SC", "SimSun", "NSimSun", "Noto Serif CJK SC", "PMingLiU", serif' },
  { id: 'heiti', label: '黑体', family: '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Heiti SC", sans-serif' },
  { id: 'fangsong', label: '仿宋', family: '"STFangsong", "FangSong", "FangSong_GB2312", var(--serif)' },
  { id: 'xingkai', label: '行楷', family: '"STXingkai", "Xingkai SC", "FZShuTi", "STKaiti", "KaiTi", var(--serif)' },
  { id: 'lishu', label: '隶书', family: '"LiSu", "STLiti", "Baoli SC", "KaiTi", var(--serif)' },
  { id: 'yuanti', label: '圆体', family: '"YouYuan", "Yuanti SC", "STYuanti", "PingFang SC", "Microsoft YaHei", sans-serif' }
];
export const FONT_BY_ID = Object.fromEntries(FONT_PRESETS.map((item) => [item.id, item]));

export function resolvePieceFont(spec) {
  if (!spec || typeof spec !== 'string') return '';
  if (Object.hasOwn(FONT_BY_ID, spec)) return FONT_BY_ID[spec].family;
  return `"${spec}", var(--display)`;
}

export const normalizeFace = (type, face) => type === 'a' && face === '柿子' ? TOU.a : face;

export function makePiece(piece, player) {
  const node = document.createElement('span');
  node.className = `chess-piece ${piece.color}`;
  const custom = normalizeFace(piece.type, player?.pieces?.[piece.type]);
  if (custom === BLANK_FACE) return node;
  const icon = custom === TOU[piece.type];
  if (icon) {
    const svg = document.createElementNS(svgNS, 'svg');
    svg.classList.add('piece-icon');
    svg.setAttribute('viewBox', '0 0 32 32');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(svgNS, 'use');
    use.setAttribute('href', `#chess-${ICONS[piece.type]}`);
    svg.append(use);
    node.append(svg);
  } else {
    const glyph = document.createElement('span');
    glyph.className = 'piece-glyph';
    glyph.textContent = custom || TRAD[piece.color][piece.type];
    const font = resolvePieceFont(player?.pieceFont);
    if (font) glyph.style.fontFamily = font;
    if (glyphCount(glyph.textContent) > 1) glyph.classList.add('multiple');
    node.append(glyph);
  }
  return node;
}
