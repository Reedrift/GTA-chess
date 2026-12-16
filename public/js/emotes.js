const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}, parent = null) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) el.setAttribute(k, String(v));
  }
  if (parent) parent.append(el);
  return el;
}

export const EMOTE_META = {
  salute: { id: 'salute', name: '承让', text: '承让了', tone: 'warm' },
  think: { id: 'think', name: '容我三思', text: '容我三思', tone: 'calm' },
  nice: { id: 'nice', name: '妙啊', text: '这步妙啊', tone: 'gold' },
  sweat: { id: 'sweat', name: '汗流浃背', text: '汗流浃背了', tone: 'cool' },
  blunder: { id: 'blunder', name: '臭棋', text: '这什么臭棋', tone: 'crimson' },
  hurry: { id: 'hurry', name: '快落子', text: '花都谢了', tone: 'moss' },
  spare_rook: { id: 'spare_rook', name: '手下留车', text: '手下留车！', tone: 'crimson' },
  surrender: { id: 'surrender', name: '已老实', text: '已老实求放过', tone: 'calm' },
  nah_win: { id: 'nah_win', name: '会赢的', text: '会赢的', tone: 'cyan' },
  adapted: { id: 'adapted', name: '已适应', text: '已适应你的臭棋', tone: 'gold' },
  golden_cup: { id: 'golden_cup', name: '黄金马桶', text: '请颁臭棋篓子杯', tone: 'royal' }
};

export function getEmoteMeta(id) {
  return EMOTE_META[id] || { id, name: id, text: '', tone: 'warm' };
}

/**
 * Ancient square-hole coin icon for 偷偷币.
 */
export function createCoinIcon(size = 16, className = 'coin-svg') {
  const svg = svgEl('svg', {
    viewBox: '0 0 24 24',
    width: size,
    height: size,
    class: className,
    'aria-hidden': 'true'
  });
  svgEl('circle', { cx: 12, cy: 12, r: 10.5, fill: '#e8b949', stroke: '#9f6b14', 'stroke-width': 1.6 }, svg);
  svgEl('circle', { cx: 12, cy: 12, r: 7.8, fill: 'none', stroke: '#fff0be', 'stroke-width': 1.1, opacity: 0.85 }, svg);
  svgEl('rect', { x: 9.2, y: 9.2, width: 5.6, height: 5.6, rx: 0.8, fill: '#8a580e', stroke: '#ffe79e', 'stroke-width': 0.9 }, svg);
  svgEl('path', { d: 'M7.5 6.2 A7.5 7.5 0 0 1 16.5 6.2', fill: 'none', stroke: '#fff8dc', 'stroke-width': 1.3, 'stroke-linecap': 'round', opacity: 0.75 }, svg);
  return svg;
}

function makeImgNode(src, alt, size, className) {
  const img = document.createElement('img');
  img.src = src;
  img.width = size;
  img.height = size;
  img.alt = alt;
  img.decoding = 'async';
  img.draggable = false;
  img.className = className;
  return img;
}

/**
 * Renders either a custom uploaded image, a private server override (Scheme A GIF/PNG/WebP),
 * or the original built-in SVG sticker.
 */
export function renderEmoteGraphic(input, size = 54, overrides = null) {
  if (typeof input === 'object' && input) {
    if (input.customUrl) {
      return makeImgNode(input.customUrl, input.label || '自定义表情', size, 'emote-img emote-custom');
    }
    if (input.overrideUrl) {
      const meta = getEmoteMeta(input.id);
      return makeImgNode(input.overrideUrl, meta.name, size, `emote-img emote-${input.id}`);
    }
    input = input.id;
  }

  const id = String(input || '');
  const overrideUrl = overrides?.[id];
  if (overrideUrl) {
    const meta = getEmoteMeta(id);
    return makeImgNode(overrideUrl, meta.name, size, `emote-img emote-${id}`);
  }

  const svg = svgEl('svg', {
    viewBox: '0 0 64 64',
    width: size,
    height: size,
    class: `emote-svg emote-${id}`,
    'aria-hidden': 'true'
  });

  switch (id) {
    case 'salute': {
      svgEl('circle', { cx: 32, cy: 32, r: 28, fill: '#f9f1e2', stroke: '#c7a471', 'stroke-width': 2 }, svg);
      svgEl('circle', { cx: 32, cy: 24, r: 11, fill: '#ffe5c4', stroke: '#5d3e2a', 'stroke-width': 2 }, svg);
      svgEl('path', { d: 'M26 23 Q28 20.5 30 23', fill: 'none', stroke: '#5d3e2a', 'stroke-width': 2, 'stroke-linecap': 'round' }, svg);
      svgEl('path', { d: 'M34 23 Q36 20.5 38 23', fill: 'none', stroke: '#5d3e2a', 'stroke-width': 2, 'stroke-linecap': 'round' }, svg);
      svgEl('path', { d: 'M29.5 27.5 Q32 29.5 34.5 27.5', fill: 'none', stroke: '#9f3b2e', 'stroke-width': 1.8, 'stroke-linecap': 'round' }, svg);
      svgEl('path', { d: 'M14 48 Q22 36 32 39 Q42 36 50 48 L45 55 Q32 51 19 55 Z', fill: '#355346', stroke: '#23362e', 'stroke-width': 2 }, svg);
      svgEl('circle', { cx: 32, cy: 43, r: 6.5, fill: '#ffe5c4', stroke: '#5d3e2a', 'stroke-width': 2 }, svg);
      svgEl('path', { d: 'M29 40 L35 46', stroke: '#5d3e2a', 'stroke-width': 1.5, 'stroke-linecap': 'round' }, svg);
      break;
    }

    case 'think': {
      svgEl('circle', { cx: 30, cy: 34, r: 22, fill: '#fff1d0', stroke: '#6c5838', 'stroke-width': 2.2 }, svg);
      svgEl('path', { d: 'M20 26 Q23 24 26 26', fill: 'none', stroke: '#5a4326', 'stroke-width': 2, 'stroke-linecap': 'round' }, svg);
      svgEl('path', { d: 'M33 24 Q37 21.5 41 24.5', fill: 'none', stroke: '#5a4326', 'stroke-width': 2, 'stroke-linecap': 'round' }, svg);
      svgEl('circle', { cx: 24, cy: 31, r: 2.3, fill: '#2a2219' }, svg);
      svgEl('circle', { cx: 37, cy: 30, r: 2.3, fill: '#2a2219' }, svg);
      svgEl('path', { d: 'M27 40 Q31 38.5 35 40', fill: 'none', stroke: '#5a4326', 'stroke-width': 2, 'stroke-linecap': 'round' }, svg);
      svgEl('path', { d: 'M18 52 Q24 44 31 46 L29 53 Q23 54 18 52 Z', fill: '#ffd99f', stroke: '#6c5838', 'stroke-width': 2 }, svg);
      svgEl('circle', { cx: 51, cy: 20, r: 2.5, fill: '#8ba395' }, svg);
      svgEl('circle', { cx: 55.5, cy: 13.5, r: 4, fill: '#6c8b7b' }, svg);
      svgEl('circle', { cx: 47, cy: 11, r: 1.8, fill: '#b5c7bd' }, svg);
      break;
    }

    case 'nice': {
      svgEl('circle', { cx: 32, cy: 32, r: 27, fill: '#fff5da', stroke: '#d89b2d', 'stroke-width': 2 }, svg);
      svgEl('path', { d: 'M16 14 L17.8 18.2 L22 20 L17.8 21.8 L16 26 L14.2 21.8 L10 20 L14.2 18.2 Z', fill: '#e69d1f' }, svg);
      svgEl('path', { d: 'M50 13 L51.4 16.4 L54.8 17.8 L51.4 19.2 L50 22.6 L48.6 19.2 L45.2 17.8 L48.6 16.4 Z', fill: '#d64531' }, svg);
      svgEl('circle', { cx: 32, cy: 34, r: 16.5, fill: '#fffdf7', stroke: '#b53027', 'stroke-width': 2.6 }, svg);
      svgEl('circle', { cx: 32, cy: 34, r: 13.2, fill: 'none', stroke: '#d87a6e', 'stroke-width': 1.2 }, svg);
      const t = svgEl('text', {
        x: 32, y: 41.5, 'text-anchor': 'middle',
        fill: '#b53027', 'font-size': 21, 'font-weight': 700,
        'font-family': '"Noto Serif SC", "Songti SC", serif'
      }, svg);
      t.textContent = '妙';
      break;
    }

    case 'sweat': {
      svgEl('circle', { cx: 32, cy: 34, r: 22, fill: '#e9f3f8', stroke: '#4c7084', 'stroke-width': 2.2 }, svg);
      svgEl('path', { d: 'M20 29 L26 32 L20 35', fill: 'none', stroke: '#2c4452', 'stroke-width': 2.3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, svg);
      svgEl('path', { d: 'M44 29 L38 32 L44 35', fill: 'none', stroke: '#2c4452', 'stroke-width': 2.3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, svg);
      svgEl('path', { d: 'M24 43 Q28 40 32 43 Q36 46 40 43', fill: 'none', stroke: '#2c4452', 'stroke-width': 2.2, 'stroke-linecap': 'round' }, svg);
      svgEl('path', { d: 'M48 11 Q54 20 52 24 A4.5 4.5 0 1 1 44 24 Q42 20 48 11 Z', fill: '#4cb5f5', stroke: '#256b9c', 'stroke-width': 1.6 }, svg);
      svgEl('path', { d: 'M15 17 Q19 23 18 26 A3.2 3.2 0 1 1 12 26 Q11 23 15 17 Z', fill: '#79ccff', stroke: '#256b9c', 'stroke-width': 1.4 }, svg);
      svgEl('path', { d: 'M53 33 Q56 38 55 40 A2.5 2.5 0 1 1 50 40 Q49 38 53 33 Z', fill: '#79ccff', stroke: '#256b9c', 'stroke-width': 1.3 }, svg);
      break;
    }

    case 'blunder': {
      svgEl('circle', { cx: 32, cy: 33, r: 23, fill: '#f4ece3', stroke: '#7a4a3a', 'stroke-width': 2.2 }, svg);
      svgEl('path', { d: 'M20 11 Q23 7 20 4', fill: 'none', stroke: '#759148', 'stroke-width': 2.2, 'stroke-linecap': 'round' }, svg);
      svgEl('path', { d: 'M32 9 Q35 5 32 2', fill: 'none', stroke: '#759148', 'stroke-width': 2.2, 'stroke-linecap': 'round' }, svg);
      svgEl('path', { d: 'M44 11 Q47 7 44 4', fill: 'none', stroke: '#759148', 'stroke-width': 2.2, 'stroke-linecap': 'round' }, svg);
      svgEl('path', { d: 'M17 19 L27 28 L23 36 L34 45 L44 51', fill: 'none', stroke: '#8c2d23', 'stroke-width': 2, 'stroke-linecap': 'round', opacity: 0.45 }, svg);
      svgEl('path', { d: 'M20 26 L26 32 M26 26 L20 32', stroke: '#7a251c', 'stroke-width': 2.4, 'stroke-linecap': 'round' }, svg);
      svgEl('path', { d: 'M38 26 L44 32 M44 26 L38 32', stroke: '#7a251c', 'stroke-width': 2.4, 'stroke-linecap': 'round' }, svg);
      svgEl('ellipse', { cx: 32, cy: 43, rx: 5.5, ry: 6.5, fill: '#5d211b' }, svg);
      break;
    }

    case 'hurry': {
      svgEl('circle', { cx: 32, cy: 32, r: 27, fill: '#f3f6ef', stroke: '#8da18b', 'stroke-width': 2 }, svg);
      svgEl('path', { d: 'M23 52 Q23 30 33 25 Q40 22 43 29', fill: 'none', stroke: '#4d7a47', 'stroke-width': 3, 'stroke-linecap': 'round' }, svg);
      svgEl('path', { d: 'M23 42 Q14 38 15 45 Q20 47 23 43 Z', fill: '#6c9c64' }, svg);
      svgEl('circle', { cx: 44, cy: 32, r: 5.5, fill: '#f0b84b' }, svg);
      svgEl('ellipse', { cx: 39, cy: 36, rx: 3.5, ry: 6, transform: 'rotate(20 39 36)', fill: '#e57474' }, svg);
      svgEl('ellipse', { cx: 48, cy: 36, rx: 3.5, ry: 6, transform: 'rotate(-20 48 36)', fill: '#ee8f8f' }, svg);
      svgEl('ellipse', { cx: 44, cy: 49, rx: 4, ry: 2.2, transform: 'rotate(-15 44 49)', fill: '#e57474', opacity: 0.85 }, svg);
      svgEl('path', { d: 'M13 15 H25 L20 22 L25 29 H13 L18 22 Z', fill: '#f6d88b', stroke: '#7c5d2a', 'stroke-width': 1.7, 'stroke-linejoin': 'round' }, svg);
      break;
    }

    case 'spare_rook': {
      svgEl('line', { x1: 48, y1: 12, x2: 52, y2: 36, stroke: '#6c5a46', 'stroke-width': 2.2, 'stroke-linecap': 'round' }, svg);
      svgEl('path', { d: 'M48 13 L60 15 L58 24 L49 22 Z', fill: '#ffffff', stroke: '#8c9690', 'stroke-width': 1.5 }, svg);
      svgEl('circle', { cx: 29, cy: 36, r: 20, fill: '#fff8ec', stroke: '#b22e25', 'stroke-width': 3 }, svg);
      svgEl('circle', { cx: 29, cy: 36, r: 16, fill: 'none', stroke: '#d87b6f', 'stroke-width': 1.2 }, svg);
      const t = svgEl('text', {
        x: 29, y: 43, 'text-anchor': 'middle',
        fill: '#b22e25', 'font-size': 21, 'font-weight': 700,
        'font-family': '"Noto Serif SC", "Songti SC", serif'
      }, svg);
      t.textContent = '車';
      svgEl('path', { d: 'M11 22 Q14 27 13 29 A2.6 2.6 0 1 1 8 29 Q7 27 11 22 Z', fill: '#64c2ff' }, svg);
      break;
    }

    case 'surrender': {
      svgEl('ellipse', { cx: 32, cy: 11, rx: 11, ry: 3.4, fill: 'none', stroke: '#e2a92f', 'stroke-width': 2.4 }, svg);
      svgEl('circle', { cx: 32, cy: 31, r: 16, fill: '#fff6e4', stroke: '#5d4a3a', 'stroke-width': 2.2 }, svg);
      svgEl('circle', { cx: 26, cy: 30, r: 2.6, fill: '#2a221c' }, svg);
      svgEl('circle', { cx: 38, cy: 30, r: 2.6, fill: '#2a221c' }, svg);
      svgEl('circle', { cx: 25.2, cy: 29.1, r: 0.9, fill: '#ffffff' }, svg);
      svgEl('circle', { cx: 37.2, cy: 29.1, r: 0.9, fill: '#ffffff' }, svg);
      svgEl('circle', { cx: 21, cy: 34, r: 2.4, fill: '#f2a199', opacity: 0.65 }, svg);
      svgEl('circle', { cx: 43, cy: 34, r: 2.4, fill: '#f2a199', opacity: 0.65 }, svg);
      svgEl('path', { d: 'M30 36 Q32 37.5 34 36', fill: 'none', stroke: '#5d4a3a', 'stroke-width': 1.8, 'stroke-linecap': 'round' }, svg);
      svgEl('rect', { x: 19, y: 46, width: 26, height: 11, rx: 5.5, fill: '#d6e3dc', stroke: '#4c6658', 'stroke-width': 2 }, svg);
      svgEl('line', { x1: 32, y1: 47, x2: 32, y2: 56, stroke: '#4c6658', 'stroke-width': 1.5 }, svg);
      break;
    }

    case 'nah_win': {
      svgEl('circle', { cx: 32, cy: 32, r: 28, fill: '#121d2b', stroke: '#49c6ff', 'stroke-width': 2 }, svg);
      svgEl('path', {
        d: 'M14 31 L11 19 L19 21 L22 10 L30 17 L37 9 L41 18 L51 15 L48 26 L53 31 Q47 26 32 26 Q18 26 14 31 Z',
        fill: '#f1f6fb', stroke: '#b8d7eb', 'stroke-width': 1.2, 'stroke-linejoin': 'round'
      }, svg);
      svgEl('path', { d: 'M18 30 Q18 50 32 52 Q46 50 46 30 Z', fill: '#ffe7d1' }, svg);
      svgEl('rect', { x: 16, y: 26, width: 32, height: 11, rx: 3, fill: '#151922' }, svg);
      svgEl('path', { d: 'M21 31.5 H43', stroke: '#5bd3ff', 'stroke-width': 1.6, 'stroke-linecap': 'round', opacity: 0.85 }, svg);
      svgEl('path', { d: 'M27 43 Q34 46 40 41', fill: 'none', stroke: '#422c24', 'stroke-width': 2.2, 'stroke-linecap': 'round' }, svg);
      break;
    }

    case 'adapted': {
      svgEl('circle', { cx: 32, cy: 32, r: 28, fill: '#221c15', stroke: '#e5b84b', 'stroke-width': 2 }, svg);
      svgEl('circle', { cx: 32, cy: 32, r: 16, fill: 'none', stroke: '#f3ca63', 'stroke-width': 3.4 }, svg);
      svgEl('circle', { cx: 32, cy: 32, r: 5.5, fill: '#f3ca63', stroke: '#8c6117', 'stroke-width': 1.5 }, svg);
      for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4;
        const x1 = 32 + Math.cos(angle) * 5.5;
        const y1 = 32 + Math.sin(angle) * 5.5;
        const x2 = 32 + Math.cos(angle) * 23;
        const y2 = 32 + Math.sin(angle) * 23;
        svgEl('line', { x1, y1, x2, y2, stroke: '#f3ca63', 'stroke-width': 2.5, 'stroke-linecap': 'round' }, svg);
        svgEl('circle', { cx: x2, cy: y2, r: 2.8, fill: '#ffe79e', stroke: '#9b6c19', 'stroke-width': 1 }, svg);
      }
      break;
    }

    case 'golden_cup': {
      svgEl('circle', { cx: 32, cy: 32, r: 28, fill: '#261d12', stroke: '#f0c451', 'stroke-width': 2.2 }, svg);
      svgEl('rect', { x: 16, y: 16, width: 11, height: 22, rx: 3, fill: '#f4cb63', stroke: '#8e6113', 'stroke-width': 1.8 }, svg);
      svgEl('rect', { x: 15, y: 14, width: 13, height: 4, rx: 1.5, fill: '#ffe89c', stroke: '#8e6113', 'stroke-width': 1.5 }, svg);
      svgEl('path', { d: 'M27 31 H48 Q47 45 36 45 H27 Z', fill: '#f1c24f', stroke: '#8e6113', 'stroke-width': 1.8 }, svg);
      svgEl('rect', { x: 26, y: 28, width: 23, height: 4, rx: 2, fill: '#fff1b8', stroke: '#8e6113', 'stroke-width': 1.5 }, svg);
      svgEl('path', { d: 'M24 45 H38 L41 53 H20 Z', fill: '#d69d2a', stroke: '#8e6113', 'stroke-width': 1.8, 'stroke-linejoin': 'round' }, svg);
      svgEl('path', { d: 'M17 13 L18 8 L21.5 11 L25 8 L26 13 Z', fill: '#ffe57e', stroke: '#8e6113', 'stroke-width': 1.2 }, svg);
      svgEl('path', { d: 'M48 13 L49.5 16.5 L53 18 L49.5 19.5 L48 23 L46.5 19.5 L43 18 L46.5 16.5 Z', fill: '#fff1a8' }, svg);
      svgEl('circle', { cx: 38, cy: 19, r: 1.8, fill: '#ffe58c' }, svg);
      break;
    }

    default: {
      svgEl('circle', { cx: 32, cy: 32, r: 24, fill: '#efe9dc', stroke: '#8f8470', 'stroke-width': 2 }, svg);
      break;
    }
  }
  return svg;
}

/**
 * Creates a floating WeChat-style speech bubble DOM element emitted from the General piece on the board.
 */
export function makeEmoteBubble(emoteInput, side = 'red', overrides = null) {
  const isCustom = typeof emoteInput === 'object' && emoteInput?.customUrl;
  const meta = isCustom
    ? { id: emoteInput.id, name: emoteInput.label || '', text: emoteInput.label || '', tone: 'warm' }
    : getEmoteMeta(typeof emoteInput === 'object' ? emoteInput.id : emoteInput);
  const bubble = document.createElement('div');
  bubble.className = `emote-bubble emote-bubble-${side} tone-${meta.tone}`;
  const art = document.createElement('span');
  art.className = 'emote-bubble-art';
  art.append(renderEmoteGraphic(emoteInput, 64, overrides));
  bubble.append(art);
  const caption = meta.text || meta.name;
  if (caption) {
    const text = document.createElement('span');
    text.className = 'emote-bubble-text';
    text.textContent = caption;
    bubble.append(text);
  } else {
    bubble.classList.add('emote-bubble-icon-only');
  }
  return bubble;
}
