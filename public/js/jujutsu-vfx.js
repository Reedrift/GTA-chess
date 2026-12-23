import { svgNS } from './dom.js';

export const TIER_FLASH_DURATION_MS = Object.freeze({
  rare: 1450,
  sr: 1900,
  ssr: 2550
});

export const TIER_FLASH_WITH_BOARD_MS = Object.freeze({
  rare: 980,
  sr: 1250,
  ssr: 1550
});

export function cardFlashDurationMs(card, { hasBoardAction = false } = {}) {
  const table = hasBoardAction ? TIER_FLASH_WITH_BOARD_MS : TIER_FLASH_DURATION_MS;
  if (!card) return table.rare;
  return table[card.tier] || table.rare;
}

const CARD_FX_META = Object.freeze({
  // 二级（7）：短促、干净、只留标志性一招
  miwa: {
    palette: ['#e0f2fe', '#7dd3fc', '#38bdf8', '#ffffff'],
    particles: 8,
    accent: '#38bdf8',
    enter: 'slash'
  },
  inumaki: {
    palette: ['#e9d5ff', '#a855f7', '#38bdf8', '#ffffff'],
    particles: 8,
    accent: '#a855f7',
    enter: 'impact'
  },
  nobara: {
    palette: ['#fda4af', '#f43f5e', '#e11d48', '#18181b'],
    particles: 10,
    accent: '#f43f5e',
    enter: 'impact'
  },
  panda: {
    palette: ['#fef08a', '#f59e0b', '#fbbf24', '#ffffff'],
    particles: 8,
    accent: '#f59e0b',
    enter: 'impact'
  },
  mai: {
    palette: ['#a7f3d0', '#34d399', '#10b981', '#fef08a'],
    particles: 8,
    accent: '#10b981',
    enter: 'impact'
  },
  nishimiya: {
    palette: ['#bbf7d0', '#4ade80', '#22d3ee', '#ffffff'],
    particles: 8,
    accent: '#4ade80',
    enter: 'warp'
  },
  mechamaru: {
    palette: ['#bae6fd', '#38bdf8', '#0ea5e9', '#67e8f9'],
    particles: 8,
    accent: '#0ea5e9',
    enter: 'impact'
  },
  // 一级（5）：暗角聚焦 + 招牌大招特写 + 差异化入场
  maki: {
    palette: ['#f8fafc', '#ef4444', '#dc2626', '#94a3b8'],
    particles: 16,
    accent: '#ef4444',
    enter: 'slash',
    banner: '天与咒缚 · 断枷'
  },
  todo: {
    palette: ['#f5d0fe', '#c084fc', '#38bdf8', '#ffffff'],
    particles: 16,
    accent: '#c084fc',
    enter: 'warp',
    banner: '不义游戏 · 拍掌换位'
  },
  megumi: {
    palette: ['#1e1b4b', '#6366f1', '#38bdf8', '#fde047'],
    particles: 16,
    accent: '#6366f1',
    enter: 'warp',
    banner: '十种影法术 · 影遁'
  },
  higuruma: {
    palette: ['#fef08a', '#f59e0b', '#d97706', '#dc2626'],
    particles: 16,
    accent: '#f59e0b',
    enter: 'domain',
    banner: '诛伏赐死 · 有罪裁决'
  },
  choso: {
    palette: ['#fecaca', '#ef4444', '#dc2626', '#ffffff'],
    particles: 18,
    accent: '#dc2626',
    enter: 'impact',
    banner: '赤血操术 · 穿血'
  },
  // 特级（3）：全盘领域展开独享电影级幕布与全景演出
  gojo: {
    palette: ['#ffffff', '#e0f2fe', '#38bdf8', '#818cf8', '#f43f5e'],
    particles: 34,
    accent: '#38bdf8',
    enter: 'domain',
    domainTitle: '領域展開',
    domainName: '無量空処'
  },
  sukuna: {
    palette: ['#fef2f2', '#ef4444', '#dc2626', '#7f1d1d', '#f59e0b'],
    particles: 36,
    accent: '#ef4444',
    enter: 'slash',
    domainTitle: '領域展開',
    domainName: '伏魔御廚子'
  },
  geto: {
    palette: ['#f3e8ff', '#a855f7', '#7e22ce', '#34d399', '#1e1b4b'],
    particles: 34,
    accent: '#a855f7',
    enter: 'domain',
    domainTitle: '極ノ番',
    domainName: '呪霊操術'
  }
});

let fxUid = 0;

function elSvg(tag, attrs = {}, children = []) {
  const node = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  for (const child of children) {
    if (child) node.append(child);
  }
  return node;
}

function makeSceneSvg(cardId) {
  const uid = `fx${++fxUid}`;
  const svg = elSvg('svg', {
    viewBox: '0 0 540 600',
    preserveAspectRatio: 'xMidYMid slice',
    class: `jj-vfx-svg vfx-${cardId}`,
    'aria-hidden': 'true'
  });

  if (cardId === 'miwa') {
    // 简易领域：淡青双圈法阵 + 凌厉居合白蓝横斩弧光
    const defs = elSvg('defs', {}, [
      elSvg('linearGradient', { id: `${uid}-s`, x1: '0%', y1: '50%', x2: '100%', y2: '50%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#38bdf8', 'stop-opacity': 0 }),
        elSvg('stop', { offset: '45%', 'stop-color': '#e0f2fe', 'stop-opacity': 1 }),
        elSvg('stop', { offset: '75%', 'stop-color': '#ffffff', 'stop-opacity': 1 }),
        elSvg('stop', { offset: '100%', 'stop-color': '#38bdf8', 'stop-opacity': 0 })
      ])
    ]);
    const ring = elSvg('g', { class: 'vfx-spin-slow', 'transform-origin': '270px 300px' }, [
      elSvg('circle', { cx: 270, cy: 300, r: 178, fill: 'rgba(14,165,233,0.08)', stroke: '#7dd3fc', 'stroke-width': 3, 'stroke-dasharray': '14 8' }),
      elSvg('circle', { cx: 270, cy: 300, r: 146, fill: 'none', stroke: '#e0f2fe', 'stroke-width': 1.8, opacity: 0.85 }),
      elSvg('circle', { cx: 270, cy: 300, r: 118, fill: 'none', stroke: '#38bdf8', 'stroke-width': 2, 'stroke-dasharray': '4 10' })
    ]);
    const slash = elSvg('path', {
      class: 'vfx-slash-arc',
      d: 'M 40 390 Q 270 215 505 230 Q 280 262 55 412 Z',
      fill: `url(#${uid}-s)`
    });
    const slashCore = elSvg('path', {
      class: 'vfx-slash-arc',
      d: 'M 55 398 Q 272 232 496 236',
      fill: 'none',
      stroke: '#ffffff',
      'stroke-width': 4,
      'stroke-linecap': 'round'
    });
    svg.append(defs, ring, slash, slashCore);
  } else if (cardId === 'inumaki') {
    // 狗卷棘：经典蛇目与牙咒纹 + 三重扩散音波环 + 動くな印记
    const waves = elSvg('g', { class: 'vfx-sonic-group' }, [
      elSvg('circle', { cx: 270, cy: 300, r: 72, fill: 'none', stroke: '#a855f7', 'stroke-width': 5, class: 'vfx-sonic-w1' }),
      elSvg('circle', { cx: 270, cy: 300, r: 72, fill: 'none', stroke: '#38bdf8', 'stroke-width': 3.5, class: 'vfx-sonic-w2' }),
      elSvg('circle', { cx: 270, cy: 300, r: 72, fill: 'none', stroke: '#e9d5ff', 'stroke-width': 2.5, class: 'vfx-sonic-w3' })
    ]);
    // 蛇目与牙（左右对称）
    const sigil = elSvg('g', { class: 'vfx-sigil-pop' }, [
      elSvg('circle', { cx: 126, cy: 300, r: 22, fill: 'none', stroke: '#e9d5ff', 'stroke-width': 4.5 }),
      elSvg('circle', { cx: 126, cy: 300, r: 8, fill: '#38bdf8' }),
      elSvg('path', { d: 'M104 334 L126 356 L148 334', fill: 'none', stroke: '#c084fc', 'stroke-width': 4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
      elSvg('circle', { cx: 414, cy: 300, r: 22, fill: 'none', stroke: '#e9d5ff', 'stroke-width': 4.5 }),
      elSvg('circle', { cx: 414, cy: 300, r: 8, fill: '#38bdf8' }),
      elSvg('path', { d: 'M392 334 L414 356 L436 334', fill: 'none', stroke: '#c084fc', 'stroke-width': 4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
    ]);
    const glyph = elSvg('text', {
      x: 270, y: 158, 'text-anchor': 'middle', class: 'vfx-kanji-sub',
      fill: '#f3e8ff', stroke: '#581c87', 'stroke-width': 4, 'paint-order': 'stroke'
    });
    glyph.textContent = '動くな';
    svg.append(waves, sigil, glyph);
  } else if (cardId === 'nobara') {
    // 钉崎野蔷薇：三枚五寸钉疾射交叉钉入 + 玫瑰黑红共鸣星芒
    const burst = elSvg('polygon', {
      class: 'vfx-star-pop',
      points: '270,155 292,265 402,300 292,335 270,445 248,335 138,300 248,265',
      fill: 'rgba(244,63,94,0.34)',
      stroke: '#fda4af',
      'stroke-width': 2.5
    });
    const nail = (x1, y1, x2, y2, cls) => elSvg('g', { class: cls }, [
      elSvg('line', { x1, y1, x2, y2, stroke: '#18181b', 'stroke-width': 11, 'stroke-linecap': 'round' }),
      elSvg('line', { x1, y1, x2, y2, stroke: '#fb7185', 'stroke-width': 5, 'stroke-linecap': 'round' }),
      elSvg('line', { x1, y1, x2, y2, stroke: '#fff1f2', 'stroke-width': 2, 'stroke-linecap': 'round' })
    ]);
    svg.append(
      burst,
      nail(80, 145, 250, 285, 'vfx-nail-1'),
      nail(460, 145, 290, 285, 'vfx-nail-2'),
      nail(270, 515, 270, 326, 'vfx-nail-3')
    );
  } else if (cardId === 'panda') {
    // 熊猫：琥珀金六边形蜂巢护盾阵 + 双重震波
    const hex = '270,136 412,218 412,382 270,464 128,382 128,218';
    const hexIn = '270,174 379,237 379,363 270,426 161,363 161,237';
    svg.append(
      elSvg('polygon', { class: 'vfx-shield-hex', points: hex, fill: 'rgba(245,158,11,0.16)', stroke: '#fbbf24', 'stroke-width': 5, 'stroke-linejoin': 'round' }),
      elSvg('polygon', { class: 'vfx-shield-hex-in', points: hexIn, fill: 'none', stroke: '#fef08a', 'stroke-width': 2.5, 'stroke-dasharray': '10 6' }),
      elSvg('circle', { class: 'vfx-sonic-w1', cx: 270, cy: 300, r: 95, fill: 'none', stroke: '#fde047', 'stroke-width': 4 })
    );
  } else if (cardId === 'mai') {
    // 禅院真依：左轮六孔弹巢光轮 + 构筑凝聚光点
    const chambers = [];
    for (let i = 0; i < 6; i++) {
      const a = (i * 60 * Math.PI) / 180;
      const cx = 270 + Math.cos(a) * 102;
      const cy = 300 + Math.sin(a) * 102;
      chambers.push(elSvg('circle', {
        cx: cx.toFixed(1), cy: cy.toFixed(1), r: 28,
        fill: i === 0 ? 'rgba(52,211,153,0.55)' : 'rgba(16,185,129,0.14)',
        stroke: i === 0 ? '#fef08a' : '#6ee7b7',
        'stroke-width': i === 0 ? 4 : 2.5
      }));
    }
    const cylinder = elSvg('g', { class: 'vfx-spin-revolver', 'transform-origin': '270px 300px' }, [
      elSvg('circle', { cx: 270, cy: 300, r: 158, fill: 'rgba(16,185,129,0.08)', stroke: '#34d399', 'stroke-width': 3.5 }),
      elSvg('circle', { cx: 270, cy: 300, r: 24, fill: '#ecfdf5', stroke: '#10b981', 'stroke-width': 3 }),
      ...chambers
    ]);
    svg.append(cylinder);
  } else if (cardId === 'nishimiya') {
    // 西宫桃：青绿回旋风刃双弧 + 斜穿疾风尾迹
    const wind = elSvg('g', { class: 'vfx-spin-fast', 'transform-origin': '270px 300px' }, [
      elSvg('path', { d: 'M120 260 A160 160 0 0 1 395 190', fill: 'none', stroke: '#4ade80', 'stroke-width': 8, 'stroke-linecap': 'round' }),
      elSvg('path', { d: 'M420 340 A160 160 0 0 1 145 410', fill: 'none', stroke: '#22d3ee', 'stroke-width': 8, 'stroke-linecap': 'round' }),
      elSvg('path', { d: 'M170 215 A118 118 0 0 1 375 235', fill: 'none', stroke: '#dcfce7', 'stroke-width': 4, 'stroke-linecap': 'round' })
    ]);
    const gust = elSvg('g', { class: 'vfx-gust-sweep' }, [
      elSvg('path', { d: 'M-40 430 Q220 310 580 180', fill: 'none', stroke: '#86efac', 'stroke-width': 4, opacity: 0.75 }),
      elSvg('path', { d: 'M-40 480 Q250 370 580 245', fill: 'none', stroke: '#ffffff', 'stroke-width': 2.5, opacity: 0.7 })
    ]);
    svg.append(wind, gust);
  } else if (cardId === 'mechamaru') {
    // 机械丸：赛博圆形全息光盾环 + 扫描环 + 电流弧
    const grid = elSvg('g', { class: 'vfx-holo-grid' }, [
      elSvg('circle', { cx: 270, cy: 300, r: 178, fill: 'rgba(14,165,233,0.10)', stroke: '#38bdf8', 'stroke-width': 3 }),
      elSvg('circle', { cx: 270, cy: 300, r: 142, fill: 'none', stroke: '#7dd3fc', 'stroke-width': 2, 'stroke-dasharray': '18 10', opacity: 0.72 }),
      elSvg('circle', { cx: 270, cy: 300, r: 98, fill: 'none', stroke: '#bae6fd', 'stroke-width': 1.5, 'stroke-dasharray': '8 8', opacity: 0.55 }),
      elSvg('path', { d: 'M108 210 L152 232 L134 258 L174 278', fill: 'none', stroke: '#e0f2fe', 'stroke-width': 3, class: 'vfx-spark-flicker' }),
      elSvg('path', { d: 'M432 390 L388 368 L406 342 L366 322', fill: 'none', stroke: '#67e8f9', 'stroke-width': 3, class: 'vfx-spark-flicker' })
    ]);
    const scan = elSvg('circle', { cx: 270, cy: 300, r: 164, fill: 'none', stroke: 'rgba(186,230,253,0.78)', 'stroke-width': 5, 'stroke-dasharray': '48 280', class: 'vfx-spin-fast', 'transform-origin': '270px 300px' });
    svg.append(grid, scan);
  } else if (cardId === 'maki') {
    // 一级 · 禅院真希：释魂刀双交叉炽白赤红裂空斩 + 崩碎束缚锁链
    const defs = elSvg('defs', {}, [
      elSvg('linearGradient', { id: `${uid}-m`, x1: '0%', y1: '0%', x2: '100%', y2: '100%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#ef4444', 'stop-opacity': 0 }),
        elSvg('stop', { offset: '50%', 'stop-color': '#ffffff', 'stop-opacity': 1 }),
        elSvg('stop', { offset: '100%', 'stop-color': '#dc2626', 'stop-opacity': 0 })
      ])
    ]);
    const slash1 = elSvg('path', { class: 'vfx-xslash-1', d: 'M 25 110 L 515 490 L 495 512 L 5 132 Z', fill: `url(#${uid}-m)` });
    const slash2 = elSvg('path', { class: 'vfx-xslash-2', d: 'M 515 110 L 25 490 L 45 512 L 535 132 Z', fill: `url(#${uid}-m)` });
    const chains = elSvg('g', { class: 'vfx-chain-break' }, [
      elSvg('ellipse', { cx: 148, cy: 206, rx: 22, ry: 11, transform: 'rotate(-35 148 206)', fill: 'none', stroke: '#cbd5e1', 'stroke-width': 5 }),
      elSvg('ellipse', { cx: 392, cy: 206, rx: 22, ry: 11, transform: 'rotate(35 392 206)', fill: 'none', stroke: '#cbd5e1', 'stroke-width': 5 }),
      elSvg('ellipse', { cx: 148, cy: 394, rx: 22, ry: 11, transform: 'rotate(35 148 394)', fill: 'none', stroke: '#94a3b8', 'stroke-width': 5 }),
      elSvg('ellipse', { cx: 392, cy: 394, rx: 22, ry: 11, transform: 'rotate(-35 392 394)', fill: 'none', stroke: '#94a3b8', 'stroke-width': 5 })
    ]);
    svg.append(defs, slash1, slash2, chains);
  } else if (cardId === 'todo') {
    // 一级 · 东堂葵：双掌高速拍合爆闪 + 双向紫青瞬移交换弧线
    const clapFlash = elSvg('polygon', {
      class: 'vfx-clap-flash',
      points: '270,130 296,258 430,300 296,342 270,470 244,342 110,300 244,258',
      fill: '#ffffff',
      stroke: '#e879f9',
      'stroke-width': 4
    });
    const leftPalm = elSvg('path', {
      class: 'vfx-palm-left',
      d: 'M130 240 C158 215 190 235 198 282 L198 345 C198 372 170 385 142 368 L118 332 Z',
      fill: 'rgba(192,132,252,0.75)',
      stroke: '#f5d0fe',
      'stroke-width': 3.5
    });
    const rightPalm = elSvg('path', {
      class: 'vfx-palm-right',
      d: 'M410 240 C382 215 350 235 342 282 L342 345 C342 372 370 385 398 368 L422 332 Z',
      fill: 'rgba(56,189,248,0.75)',
      stroke: '#e0f2fe',
      'stroke-width': 3.5
    });
    const swapArcs = elSvg('g', { class: 'vfx-swap-arcs' }, [
      elSvg('path', { d: 'M110 380 Q270 150 430 220', fill: 'none', stroke: '#c084fc', 'stroke-width': 6, 'stroke-dasharray': '16 10', 'stroke-linecap': 'round' }),
      elSvg('path', { d: 'M430 220 Q270 450 110 380', fill: 'none', stroke: '#38bdf8', 'stroke-width': 6, 'stroke-dasharray': '16 10', 'stroke-linecap': 'round' })
    ]);
    svg.append(swapArcs, leftPalm, rightPalm, clapFlash);
  } else if (cardId === 'megumi') {
    // 一级 · 伏黑惠：十种影法术液态墨影漩涡 + 式神双翼掠影 + 金色玉犬双瞳
    const pool = elSvg('g', { class: 'vfx-shadow-pool' }, [
      elSvg('ellipse', { cx: 270, cy: 340, rx: 220, ry: 120, fill: 'rgba(9,9,20,0.82)', stroke: '#6366f1', 'stroke-width': 3 }),
      elSvg('ellipse', { cx: 270, cy: 340, rx: 165, ry: 82, fill: 'rgba(30,27,75,0.68)', stroke: '#38bdf8', 'stroke-width': 2, 'stroke-dasharray': '18 10' })
    ]);
    const wings = elSvg('path', {
      class: 'vfx-shadow-wings',
      d: 'M270 300 C210 210 110 185 45 245 C115 265 170 300 220 345 L270 320 L320 345 C370 300 425 265 495 245 C430 185 330 210 270 300 Z',
      fill: 'rgba(15,23,42,0.88)',
      stroke: '#818cf8',
      'stroke-width': 3
    });
    const eyes = elSvg('g', { class: 'vfx-shadow-eyes' }, [
      elSvg('ellipse', { cx: 235, cy: 256, rx: 12, ry: 5, transform: 'rotate(12 235 256)', fill: '#fde047' }),
      elSvg('ellipse', { cx: 305, cy: 256, rx: 12, ry: 5, transform: 'rotate(-12 305 256)', fill: '#fde047' })
    ]);
    svg.append(pool, wings, eyes);
  } else if (cardId === 'higuruma') {
    // 一级 · 日车宽见：金色法庭光柱 + 正义天平 + 法槌砸下 + 「有罪」朱金印
    const beam = elSvg('polygon', {
      class: 'vfx-court-beam',
      points: '170,0 370,0 470,600 70,600',
      fill: 'rgba(251,191,36,0.14)'
    });
    const scale = elSvg('g', { class: 'vfx-court-scale' }, [
      elSvg('line', { x1: 270, y1: 110, x2: 270, y2: 430, stroke: '#fbbf24', 'stroke-width': 5 }),
      elSvg('line', { x1: 135, y1: 170, x2: 405, y2: 170, stroke: '#fef08a', 'stroke-width': 5, 'stroke-linecap': 'round' }),
      elSvg('path', { d: 'M135 170 L102 250 H168 Z', fill: 'rgba(245,158,11,0.22)', stroke: '#fde047', 'stroke-width': 2.5 }),
      elSvg('path', { d: 'M405 170 L372 250 H438 Z', fill: 'rgba(245,158,11,0.22)', stroke: '#fde047', 'stroke-width': 2.5 })
    ]);
    const gavel = elSvg('g', { class: 'vfx-gavel-slam', 'transform-origin': '340px 360px' }, [
      elSvg('rect', { x: 185, y: 245, width: 112, height: 48, rx: 10, fill: '#b45309', stroke: '#fef08a', 'stroke-width': 4 }),
      elSvg('rect', { x: 255, y: 280, width: 120, height: 18, rx: 8, transform: 'rotate(38 255 280)', fill: '#78350f', stroke: '#fbbf24', 'stroke-width': 3 })
    ]);
    const guilty = elSvg('g', { class: 'vfx-guilty-stamp' }, [
      elSvg('rect', { x: 170, y: 122, width: 200, height: 68, rx: 10, fill: 'rgba(127,29,29,0.88)', stroke: '#fef08a', 'stroke-width': 4 }),
      (() => {
        const t = elSvg('text', { x: 270, y: 169, 'text-anchor': 'middle', class: 'vfx-kanji-stamp', fill: '#fef08a' });
        t.textContent = '有 罪';
        return t;
      })()
    ]);
    svg.append(beam, scale, gavel, guilty);
  } else if (cardId === 'choso') {
    // 一级 · 胀相：高压暗红穿血蓄力球 + 贯通全盘高温猩红光束 + 3 道音爆血环
    const defs = elSvg('defs', {}, [
      elSvg('linearGradient', { id: `${uid}-cb`, x1: '0%', y1: '50%', x2: '100%', y2: '50%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#991b1b', 'stop-opacity': 0.2 }),
        elSvg('stop', { offset: '35%', 'stop-color': '#ef4444', 'stop-opacity': 1 }),
        elSvg('stop', { offset: '55%', 'stop-color': '#ffffff', 'stop-opacity': 1 }),
        elSvg('stop', { offset: '100%', 'stop-color': '#dc2626', 'stop-opacity': 0.85 })
      ])
    ]);
    const orb = elSvg('circle', { class: 'vfx-blood-orb', cx: 270, cy: 300, r: 46, fill: '#991b1b', stroke: '#fca5a5', 'stroke-width': 4 });
    const beam = elSvg('g', { class: 'vfx-blood-beam', 'transform-origin': '270px 300px' }, [
      elSvg('rect', { x: -40, y: 272, width: 620, height: 56, fill: `url(#${uid}-cb)`, opacity: 0.9 }),
      elSvg('rect', { x: -40, y: 291, width: 620, height: 18, fill: '#ffffff' })
    ]);
    const rings = elSvg('g', { class: 'vfx-blood-rings' }, [
      elSvg('ellipse', { cx: 140, cy: 300, rx: 14, ry: 68, fill: 'none', stroke: '#f87171', 'stroke-width': 4 }),
      elSvg('ellipse', { cx: 270, cy: 300, rx: 18, ry: 92, fill: 'none', stroke: '#fecaca', 'stroke-width': 5 }),
      elSvg('ellipse', { cx: 400, cy: 300, rx: 14, ry: 68, fill: 'none', stroke: '#f87171', 'stroke-width': 4 })
    ]);
    svg.append(defs, orb, beam, rings);
  } else if (cardId === 'gojo') {
    // 特级 · 五条悟：无量空处宇宙星渊 + 信息洪流36道星轨 + 六眼冰蓝星环 + ∞ 无下限符纹 + 苍/赫双球轨道汇聚成「茈」紫耀
    const defs = elSvg('defs', {}, [
      elSvg('radialGradient', { id: `${uid}-void`, cx: '50%', cy: '50%', r: '66%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#020617', 'stop-opacity': 1 }),
        elSvg('stop', { offset: '22%', 'stop-color': '#0b1437', 'stop-opacity': 0.96 }),
        elSvg('stop', { offset: '48%', 'stop-color': '#1e1b4b', 'stop-opacity': 0.90 }),
        elSvg('stop', { offset: '76%', 'stop-color': '#0f172a', 'stop-opacity': 0.95 }),
        elSvg('stop', { offset: '100%', 'stop-color': '#020617', 'stop-opacity': 0.98 })
      ]),
      elSvg('radialGradient', { id: `${uid}-nebula`, cx: '50%', cy: '48%', r: '52%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#38bdf8', 'stop-opacity': 0.48 }),
        elSvg('stop', { offset: '42%', 'stop-color': '#8b5cf6', 'stop-opacity': 0.28 }),
        elSvg('stop', { offset: '74%', 'stop-color': '#ec4899', 'stop-opacity': 0.14 }),
        elSvg('stop', { offset: '100%', 'stop-color': '#020617', 'stop-opacity': 0 })
      ]),
      elSvg('radialGradient', { id: `${uid}-ao`, cx: '38%', cy: '35%', r: '65%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#ffffff' }),
        elSvg('stop', { offset: '45%', 'stop-color': '#38bdf8' }),
        elSvg('stop', { offset: '100%', 'stop-color': '#0284c7', 'stop-opacity': 0.85 })
      ]),
      elSvg('radialGradient', { id: `${uid}-aka`, cx: '38%', cy: '35%', r: '65%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#ffffff' }),
        elSvg('stop', { offset: '45%', 'stop-color': '#fb7185' }),
        elSvg('stop', { offset: '100%', 'stop-color': '#e11d48', 'stop-opacity': 0.85 })
      ])
    ]);
    const bg = elSvg('rect', { x: 0, y: 0, width: 540, height: 600, fill: `url(#${uid}-void)`, class: 'vfx-domain-bg' });
    const nebula = elSvg('ellipse', { cx: 270, cy: 300, rx: 255, ry: 270, fill: `url(#${uid}-nebula)`, class: 'vfx-gojo-nebula' });

    // 36 radial cosmic warp streaks (information flood)
    const streaks = [];
    for (let i = 0; i < 36; i++) {
      const deg = i * 10;
      const rad = (deg * Math.PI) / 180;
      const rIn = i % 2 === 0 ? 78 : 112;
      const rOut = 235 + (i % 4) * 32;
      streaks.push(elSvg('line', {
        x1: (270 + Math.cos(rad) * rIn).toFixed(1),
        y1: (300 + Math.sin(rad) * rIn).toFixed(1),
        x2: (270 + Math.cos(rad) * rOut).toFixed(1),
        y2: (300 + Math.sin(rad) * rOut).toFixed(1),
        stroke: i % 4 === 0 ? '#ffffff' : i % 4 === 1 ? '#7dd3fc' : i % 4 === 2 ? '#c084fc' : '#f472b6',
        'stroke-width': i % 3 === 0 ? 2.6 : 1.35,
        'stroke-linecap': 'round',
        opacity: i % 2 === 0 ? 0.88 : 0.56
      }));
    }

    // Counter-rotating celestial astrolabe rings
    const astrolabe = elSvg('g', { class: 'vfx-spin-vortex', 'transform-origin': '270px 300px' }, [
      elSvg('circle', { cx: 270, cy: 300, r: 214, fill: 'none', stroke: 'rgba(192,132,252,0.52)', 'stroke-width': 2.5, 'stroke-dasharray': '22 14' }),
      elSvg('circle', { cx: 270, cy: 300, r: 184, fill: 'none', stroke: 'rgba(125,211,252,0.72)', 'stroke-width': 2, 'stroke-dasharray': '6 10' }),
      elSvg('ellipse', { cx: 270, cy: 300, rx: 222, ry: 88, transform: 'rotate(-24 270 300)', fill: 'none', stroke: 'rgba(56,189,248,0.48)', 'stroke-width': 2.2 }),
      elSvg('ellipse', { cx: 270, cy: 300, rx: 222, ry: 88, transform: 'rotate(24 270 300)', fill: 'none', stroke: 'rgba(244,114,182,0.44)', 'stroke-width': 2.2 })
    ]);

    // Luminous event horizon + Six Eyes concentric iris + glowing infinity glyph
    const horizon = elSvg('g', { class: 'vfx-gojo-horizon', 'transform-origin': '270px 300px' }, [
      elSvg('circle', { cx: 270, cy: 300, r: 146, fill: 'none', stroke: 'rgba(168,85,247,0.58)', 'stroke-width': 4, 'stroke-dasharray': '16 10' }),
      elSvg('circle', { cx: 270, cy: 300, r: 120, fill: '#020617', stroke: '#ffffff', 'stroke-width': 6.5 }),
      elSvg('circle', { cx: 270, cy: 300, r: 129, fill: 'none', stroke: '#38bdf8', 'stroke-width': 4.5, opacity: 0.92 }),
      elSvg('circle', { cx: 270, cy: 300, r: 102, fill: 'none', stroke: '#bae6fd', 'stroke-width': 2, 'stroke-dasharray': '4 8', opacity: 0.72 }),
      elSvg('path', {
        d: 'M208 300 C208 264 252 264 270 300 C288 336 332 336 332 300 C332 264 288 264 270 300 C252 336 208 336 208 300 Z',
        fill: 'none', stroke: '#e0f2fe', 'stroke-width': 4.5, opacity: 0.85, class: 'vfx-gojo-infinity'
      })
    ]);

    // Orbiting Azure (蒼) + Crimson (赫) spheres with trails + Hollow Purple core flare
    const orbs = elSvg('g', { class: 'vfx-gojo-orbs', 'transform-origin': '270px 300px' }, [
      elSvg('path', { d: 'M102 300 A168 168 0 0 1 270 132', fill: 'none', stroke: '#38bdf8', 'stroke-width': 6, 'stroke-linecap': 'round', opacity: 0.65 }),
      elSvg('path', { d: 'M438 300 A168 168 0 0 1 270 468', fill: 'none', stroke: '#f43f5e', 'stroke-width': 6, 'stroke-linecap': 'round', opacity: 0.65 }),
      elSvg('circle', { cx: 102, cy: 300, r: 34, fill: 'rgba(56,189,248,0.28)' }),
      elSvg('circle', { cx: 102, cy: 300, r: 22, fill: `url(#${uid}-ao)`, stroke: '#ffffff', 'stroke-width': 3.5 }),
      elSvg('circle', { cx: 438, cy: 300, r: 34, fill: 'rgba(244,63,94,0.28)' }),
      elSvg('circle', { cx: 438, cy: 300, r: 22, fill: `url(#${uid}-aka)`, stroke: '#ffffff', 'stroke-width': 3.5 })
    ]);

    // 4-point cosmic starlight glints
    const starCoords = [
      [84, 138, 12], [456, 152, 14], [96, 468, 13], [448, 456, 11],
      [172, 92, 9], [376, 512, 10], [64, 294, 8], [478, 304, 9]
    ];
    const stars = starCoords.map(([sx, sy, sr], idx) => elSvg('path', {
      d: `M${sx} ${sy - sr} Q${sx} ${sy} ${sx + sr} ${sy} Q${sx} ${sy} ${sx} ${sy + sr} Q${sx} ${sy} ${sx - sr} ${sy} Q${sx} ${sy} ${sx} ${sy - sr} Z`,
      fill: idx % 2 === 0 ? '#ffffff' : '#bae6fd',
      class: 'vfx-gojo-star',
      style: `animation-delay:${(idx % 4) * 140}ms;transform-origin:${sx}px ${sy}px`
    }));

    svg.append(
      defs,
      bg,
      nebula,
      elSvg('g', { class: 'vfx-spin-slow', 'transform-origin': '270px 300px' }, streaks),
      astrolabe,
      horizon,
      orbs,
      ...stars
    );
  } else if (cardId === 'sukuna') {
    // 特级 · 两面宿傩：血红炼狱幕布 + 伏魔神龛轮廓 + 6 道猩红/纯白「解·捌」分时斩裂
    const defs = elSvg('defs', {}, [
      elSvg('radialGradient', { id: `${uid}-hell`, cx: '50%', cy: '52%', r: '66%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#7f1d1d', 'stop-opacity': 0.92 }),
        elSvg('stop', { offset: '52%', 'stop-color': '#2b070a', 'stop-opacity': 0.94 }),
        elSvg('stop', { offset: '100%', 'stop-color': '#090204', 'stop-opacity': 0.98 })
      ])
    ]);
    const bg = elSvg('rect', { x: 0, y: 0, width: 540, height: 600, fill: `url(#${uid}-hell)`, class: 'vfx-domain-bg' });
    // 伏魔神龛 / 血红鸟居剪影
    const shrine = elSvg('g', { class: 'vfx-shrine-rise', opacity: 0.72 }, [
      elSvg('path', { d: 'M72 228 Q270 170 468 228 L442 252 Q270 205 98 252 Z', fill: '#991b1b', stroke: '#fca5a5', 'stroke-width': 2.5 }),
      elSvg('path', { d: 'M116 286 Q270 250 424 286 L406 306 Q270 274 134 306 Z', fill: '#7f1d1d', stroke: '#f87171', 'stroke-width': 2 }),
      elSvg('rect', { x: 158, y: 245, width: 22, height: 270, fill: '#450a0a', stroke: '#ef4444', 'stroke-width': 2 }),
      elSvg('rect', { x: 360, y: 245, width: 22, height: 270, fill: '#450a0a', stroke: '#ef4444', 'stroke-width': 2 }),
      elSvg('circle', { cx: 270, cy: 360, r: 58, fill: '#1c0407', stroke: '#ef4444', 'stroke-width': 3 })
    ]);
    const cuts = [
      ['M10 140 L530 230', 'vfx-cut-1'],
      ['M530 165 L10 355', 'vfx-cut-2'],
      ['M20 450 L520 295', 'vfx-cut-3'],
      ['M120 40 L420 560', 'vfx-cut-4'],
      ['M425 45 L115 555', 'vfx-cut-5'],
      ['M0 305 L540 305', 'vfx-cut-6']
    ];
    const cutGroup = elSvg('g', {}, cuts.flatMap(([d, cls]) => [
      elSvg('path', { d, stroke: '#ef4444', 'stroke-width': 12, 'stroke-linecap': 'round', class: `vfx-sukuna-cut ${cls}` }),
      elSvg('path', { d, stroke: '#ffffff', 'stroke-width': 4, 'stroke-linecap': 'round', class: `vfx-sukuna-cut ${cls}` })
    ]));
    svg.append(defs, bg, shrine, cutGroup);
  } else if (cardId === 'geto') {
    // 特级 · 夏油杰：极之番「漩涡」百鬼夜行深渊 + 12 道墨紫咒灵触须旋臂 + 双层逆转咒灵玉（含妖瞳）+ 幽绿咒力脉冲
    const defs = elSvg('defs', {}, [
      elSvg('filter', { id: `${uid}-gglow`, x: '-50%', y: '-50%', width: '200%', height: '200%' }, [
        elSvg('feGaussianBlur', { stdDeviation: '5', result: 'blur' }),
        elSvg('feMerge', {}, [
          elSvg('feMergeNode', { in: 'blur' }),
          elSvg('feMergeNode', { in: 'SourceGraphic' })
        ])
      ]),
      elSvg('radialGradient', { id: `${uid}-geto`, cx: '50%', cy: '50%', r: '68%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#581c87', 'stop-opacity': 0.94 }),
        elSvg('stop', { offset: '34%', 'stop-color': '#2e1065', 'stop-opacity': 0.96 }),
        elSvg('stop', { offset: '70%', 'stop-color': '#0f061f', 'stop-opacity': 0.97 }),
        elSvg('stop', { offset: '100%', 'stop-color': '#04020a', 'stop-opacity': 0.99 })
      ]),
      elSvg('radialGradient', { id: `${uid}-gcore`, cx: '50%', cy: '50%', r: '55%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#05020a', 'stop-opacity': 1 }),
        elSvg('stop', { offset: '55%', 'stop-color': '#6b21a8', 'stop-opacity': 0.9 }),
        elSvg('stop', { offset: '84%', 'stop-color': '#34d399', 'stop-opacity': 0.62 }),
        elSvg('stop', { offset: '100%', 'stop-color': '#34d399', 'stop-opacity': 0 })
      ])
    ]);
    const bg = elSvg('rect', { x: 0, y: 0, width: 540, height: 600, fill: `url(#${uid}-geto)`, class: 'vfx-domain-bg' });

    // 12 swirling Uzumaki spiral arms radiating outward
    const spiralArms = [];
    for (let i = 0; i < 12; i++) {
      const a0 = (i * 30 * Math.PI) / 180;
      const a1 = ((i * 30 + 34) * Math.PI) / 180;
      const a2 = ((i * 30 + 68) * Math.PI) / 180;
      const x0 = 270 + Math.cos(a0) * 62;
      const y0 = 300 + Math.sin(a0) * 62;
      const cx1 = 270 + Math.cos(a1) * 165;
      const cy1 = 300 + Math.sin(a1) * 165;
      const x2 = 270 + Math.cos(a2) * 265;
      const y2 = 300 + Math.sin(a2) * 265;
      spiralArms.push(elSvg('path', {
        d: `M${x0.toFixed(1)} ${y0.toFixed(1)} Q${cx1.toFixed(1)} ${cy1.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`,
        fill: 'none',
        stroke: i % 3 === 0 ? '#c084fc' : i % 3 === 1 ? '#34d399' : '#7e22ce',
        'stroke-width': i % 2 === 0 ? 5 : 3,
        'stroke-linecap': 'round',
        opacity: i % 2 === 0 ? 0.78 : 0.52
      }));
    }

    const vortex = elSvg('g', { class: 'vfx-spin-vortex', 'transform-origin': '270px 300px' }, [
      ...spiralArms,
      elSvg('circle', { cx: 270, cy: 300, r: 224, fill: 'none', stroke: '#7e22ce', 'stroke-width': 6, 'stroke-dasharray': '42 20' }),
      elSvg('circle', { cx: 270, cy: 300, r: 174, fill: 'none', stroke: '#c084fc', 'stroke-width': 4.5, 'stroke-dasharray': '24 14' }),
      elSvg('circle', { cx: 270, cy: 300, r: 124, fill: `url(#${uid}-gcore)`, stroke: '#34d399', 'stroke-width': 3.5, 'stroke-dasharray': '18 10' })
    ]);

    // Outer ring of 8 cursed-spirit orbs with eerie glowing golden-emerald eyes
    const spiritOrbs = [];
    for (let i = 0; i < 8; i++) {
      const a = (i * 45 * Math.PI) / 180;
      const cx = 270 + Math.cos(a) * 176;
      const cy = 300 + Math.sin(a) * 176;
      const rim = i % 2 === 0 ? '#c084fc' : '#34d399';
      spiritOrbs.push(
        elSvg('circle', { cx: cx.toFixed(1), cy: cy.toFixed(1), r: 24, fill: i % 2 === 0 ? 'rgba(192,132,252,0.22)' : 'rgba(52,211,153,0.22)' }),
        elSvg('circle', { cx: cx.toFixed(1), cy: cy.toFixed(1), r: 18, fill: '#07030e', stroke: rim, 'stroke-width': 3.2, filter: `url(#${uid}-gglow)` }),
        // Eerie slit eye inside each cursed spirit orb
        elSvg('ellipse', { cx: cx.toFixed(1), cy: cy.toFixed(1), rx: 7.5, ry: 3.5, fill: i % 2 === 0 ? '#fef08a' : '#6ee7b7' }),
        elSvg('circle', { cx: cx.toFixed(1), cy: cy.toFixed(1), r: 2.2, fill: '#090412' })
      );
    }
    const orbitGroup = elSvg('g', { class: 'vfx-spin-fast', 'transform-origin': '270px 300px' }, spiritOrbs);

    // Floating cursed wisps around corners
    const wispCoords = [[86, 146, 11], [454, 160, 12], [92, 464, 12], [446, 448, 10], [270, 96, 9], [270, 508, 9]];
    const wisps = wispCoords.map(([wx, wy, wr], idx) => elSvg('circle', {
      cx: wx, cy: wy, r: wr,
      fill: idx % 2 === 0 ? '#a855f7' : '#34d399',
      filter: `url(#${uid}-gglow)`,
      class: 'vfx-gojo-star',
      style: `animation-delay:${idx * 130}ms;transform-origin:${wx}px ${wy}px`
    }));

    svg.append(defs, bg, vortex, orbitGroup, ...wisps);
  }

  return svg;
}

export function buildCardVfxLayers(card, event, createFoilCardElement, sideLabel, { durationMs } = {}) {
  const meta = CARD_FX_META[card.id] || CARD_FX_META.miwa;
  const dur = durationMs || cardFlashDurationMs(card);

  const stage = document.createElement('div');
  stage.className = `jj-totem-stage tier-${card.tier} card-fx-${card.id}`;
  stage.style.setProperty('--jj-dur', `${dur}ms`);
  stage.style.setProperty('--jj-accent', meta.accent);

  // Layer 1: Backdrop vignette (subtle for SR, full Domain Expansion curtain for SSR)
  if (card.tier === 'sr' || card.tier === 'ssr') {
    const backdrop = document.createElement('div');
    backdrop.className = `jj-vfx-backdrop tier-${card.tier}`;
    backdrop.setAttribute('aria-hidden', 'true');
    stage.append(backdrop);
  }

  // Layer 2: Bespoke character SVG anime VFX scene (sole centerpiece for rare & SR)
  const sceneWrap = document.createElement('div');
  sceneWrap.className = `jj-vfx-scene tier-${card.tier}`;
  sceneWrap.setAttribute('aria-hidden', 'true');
  sceneWrap.append(makeSceneSvg(card.id));

  // Layer 3: Radiant burst + rays + shockwave ring reserved exclusively for SSR Domain Expansion
  const ssrAura = [];
  if (card.tier === 'ssr') {
    const burst = document.createElement('div');
    burst.className = 'jj-totem-burst';
    burst.setAttribute('aria-hidden', 'true');
    const ring = document.createElement('div');
    ring.className = 'jj-totem-ring';
    ring.setAttribute('aria-hidden', 'true');
    ssrAura.push(burst, ring);
  }

  // Layer 4: Tier-scaled themed particles
  const particles = document.createElement('div');
  particles.className = 'jj-totem-particles';
  particles.setAttribute('aria-hidden', 'true');
  const colors = meta.palette;
  const count = meta.particles;
  for (let i = 0; i < count; i++) {
    const p = document.createElement('span');
    p.className = `jj-totem-particle${card.tier === 'ssr' && i % 3 === 0 ? ' is-spark' : ''}`;
    const deg = (360 / count) * i + ((i * 19) % 15) - 7;
    const rad = (deg * Math.PI) / 180;
    const baseDist = card.tier === 'ssr' ? 115 : card.tier === 'sr' ? 96 : 74;
    const spread = card.tier === 'ssr' ? 118 : card.tier === 'sr' ? 88 : 56;
    const dist = baseDist + ((i * 37) % spread);
    const dx = Math.cos(rad) * dist;
    const dy = Math.sin(rad) * dist;
    const sz = (card.tier === 'ssr' ? 6.5 : 5) + (i % 4) * (card.tier === 'ssr' ? 3 : 2.2);
    p.style.setProperty('--dx', `${dx.toFixed(1)}px`);
    p.style.setProperty('--dy', `${dy.toFixed(1)}px`);
    p.style.setProperty('--sz', `${sz.toFixed(1)}px`);
    p.style.setProperty('--delay', `${(i % 5) * 26}ms`);
    p.style.setProperty('--pcol', colors[i % colors.length]);
    particles.append(p);
  }

  // Layer 5: Cinematic header banner for SR (technique title) & SSR (Domain Expansion)
  let headerBanner = null;
  if (card.tier === 'ssr' && meta.domainName) {
    headerBanner = document.createElement('div');
    headerBanner.className = `jj-domain-banner card-fx-${card.id}`;
    headerBanner.setAttribute('aria-hidden', 'true');
    const kicker = document.createElement('span');
    kicker.className = 'jj-domain-kicker';
    kicker.textContent = meta.domainTitle;
    const title = document.createElement('strong');
    title.className = 'jj-domain-name';
    title.textContent = meta.domainName;
    headerBanner.append(kicker, title);
  } else if (card.tier === 'sr' && meta.banner) {
    headerBanner = document.createElement('div');
    headerBanner.className = `jj-sr-banner card-fx-${card.id}`;
    headerBanner.setAttribute('aria-hidden', 'true');
    headerBanner.textContent = meta.banner;
  }

  // Layer 6: Archetype-differentiated foil card entrance + sheen
  const cardWrap = document.createElement('div');
  cardWrap.className = `jj-totem-card-wrap enter-${meta.enter || 'impact'}`;
  const cardEl = createFoilCardElement(card, {
    owned: true,
    hero: true,
    statusText: `${sideLabel}发动`
  });
  cardEl.querySelector('img').loading = 'eager';
  const flashSheen = document.createElement('div');
  flashSheen.className = 'jj-totem-sheen';
  flashSheen.setAttribute('aria-hidden', 'true');
  cardEl.append(flashSheen);
  cardWrap.append(cardEl);

  // Layer 7: Summary caption
  const caption = document.createElement('div');
  caption.className = 'jj-totem-caption';
  caption.textContent = event.summary || `${sideLabel}发动「${card.character} · ${card.skill}」`;

  stage.append(sceneWrap, ...ssrAura, particles);
  if (headerBanner) stage.append(headerBanner);
  stage.append(cardWrap, caption);
  return stage;
}

// ============================================================================
// Spatial Board-Coordinate Action & Follow-Up Move VFX (540x600 grid-aligned)
// ============================================================================
export const BOARD_ACTION_VFX_DURATION_MS = 1350;

export function boardActionDurationMs(cardId) {
  if (cardId === 'gojo_purple') return 2100;
  if (cardId === 'geto') return 1950;
  return BOARD_ACTION_VFX_DURATION_MS;
}

export function boardActionImpactDelayMs(cardId) {
  switch (cardId) {
    case 'choso': return 340;
    case 'todo': return 180;
    case 'megumi': return 220;
    case 'nobara': return 240;
    case 'nishimiya': return 160;
    case 'sukuna': return 520;
    case 'higuruma': return 280;
    case 'mechamaru': return 240;
    case 'mai': return 260;
    case 'gojo_purple': return 980;
    case 'geto': return 660;
    case 'miwa':
    case 'inumaki':
    case 'panda': return 240;
    default: return 0;
  }
}

export function animateBoardPieceMotion(points, event, { flipped = false } = {}) {
  if (!points || !event?.cardId) return;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const fx = event.fx && typeof event.fx === 'object' ? event.fx : event;
  const cardId = event.cardId;
  const fromIdx = validSq(fx.from) ? fx.from : null;
  const toIdx = validSq(fx.to) ? fx.to : (validSq(fx.target) ? fx.target : null);
  const pt = (idx) => (idx !== null ? points[flipped ? 89 - idx : idx] : null);

  const glide = (srcIdx, dstIdx, duration = 500) => {
    const srcBtn = pt(srcIdx);
    const dstBtn = pt(dstIdx);
    const pieceEl = dstBtn?.querySelector('.chess-piece, .jj-puppet');
    if (!srcBtn || !dstBtn || !pieceEl || !pieceEl.animate) return;
    const sr = srcBtn.getBoundingClientRect();
    const dr = dstBtn.getBoundingClientRect();
    const dx = sr.left - dr.left;
    const dy = sr.top - dr.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    const prevZ = dstBtn.style.zIndex;
    dstBtn.style.zIndex = '8';
    const anim = pieceEl.animate([
      { transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(1.08)` },
      { transform: `translate(${(dx * 0.45).toFixed(1)}px, ${(dy * 0.45 - 8).toFixed(1)}px) scale(1.12)`, offset: 0.48 },
      { transform: 'translate(0px, 0px) scale(1)' }
    ], {
      duration,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)'
    });
    anim.onfinish = anim.oncancel = () => { dstBtn.style.zIndex = prevZ; };
  };

  const materialize = (dstIdx, duration = 460) => {
    const dstBtn = pt(dstIdx);
    const pieceEl = dstBtn?.querySelector('.chess-piece, .jj-puppet');
    if (!pieceEl || !pieceEl.animate) return;
    pieceEl.animate([
      { opacity: 0, transform: 'scale(0.28)' },
      { opacity: 1, transform: 'scale(1.14)', offset: 0.62 },
      { opacity: 1, transform: 'scale(1)' }
    ], {
      duration,
      easing: 'cubic-bezier(0.18, 0.9, 0.24, 1)'
    });
  };

  if (cardId === 'todo' && fromIdx !== null && toIdx !== null) {
    glide(fromIdx, toIdx, 520);
    glide(toIdx, fromIdx, 520);
  } else if (['choso', 'megumi', 'nobara', 'nishimiya', 'gojo_step1', 'gojo_step2', 'gojo_purple', 'maki_move'].includes(cardId) && fromIdx !== null && toIdx !== null) {
    glide(fromIdx, toIdx, cardId === 'gojo_purple' ? 540 : 500);
  } else if (['mechamaru', 'mai', 'geto'].includes(cardId) && toIdx !== null) {
    materialize(toIdx, 460);
  }
}

function boardXY(index, flipped = false) {
  const disp = flipped ? 89 - index : index;
  return {
    x: 30 + (disp % 9) * 60,
    y: 30 + Math.floor(disp / 9) * 60
  };
}

function validSq(idx) {
  return Number.isInteger(idx) && idx >= 0 && idx < 90;
}

export function hasBoardActionVfx(event) {
  if (!event || !event.cardId) return false;
  const fx = event.fx && typeof event.fx === 'object' ? event.fx : event;
  const cardId = event.cardId;
  const hasFrom = validSq(fx.from);
  const hasTo = validSq(fx.to) || validSq(fx.target);
  const hasCenter = validSq(fx.shrineCenter);
  if (['choso', 'todo', 'megumi', 'nobara', 'nishimiya', 'gojo_step1', 'gojo_step2', 'gojo_purple', 'maki_move'].includes(cardId)) {
    return hasFrom && hasTo;
  }
  if (cardId === 'sukuna') return hasCenter;
  if (['higuruma', 'miwa', 'inumaki', 'panda', 'mai', 'mechamaru', 'geto'].includes(cardId)) {
    return hasTo;
  }
  return false;
}

export function createBoardActionVfx(event, { flipped = false, delayMs = 0 } = {}) {
  if (!event || !event.cardId) return null;
  const fx = event.fx && typeof event.fx === 'object' ? event.fx : event;
  const cardId = event.cardId;
  const fromIdx = validSq(fx.from) ? fx.from : null;
  const toIdx = validSq(fx.to) ? fx.to : (validSq(fx.target) ? fx.target : null);
  const centerIdx = validSq(fx.shrineCenter) ? fx.shrineCenter : null;
  const hitIndices = Array.isArray(fx.hitIndices) ? fx.hitIndices.filter(validSq) : [];

  const uid = `bfx${++fxUid}`;
  const svg = elSvg('svg', {
    viewBox: '0 0 540 600',
    preserveAspectRatio: 'xMidYMid meet',
    class: `jj-board-vfx-svg bfx-${cardId}`,
    'aria-hidden': 'true'
  });

  let built = false;

  if (cardId === 'choso' && fromIdx !== null && toIdx !== null) {
    // 胀相 · 穿血：从炮/车位(from)蓄力血球 → 炽白内核猩红血柱笔直贯射向敌子(to) → 音爆环与血花爆裂
    const a = boardXY(fromIdx, flipped);
    const b = boardXY(toIdx, flipped);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    const defs = elSvg('defs', {}, [
      elSvg('linearGradient', { id: `${uid}-beam`, x1: '0%', y1: '50%', x2: '100%', y2: '50%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#991b1b', 'stop-opacity': 0.85 }),
        elSvg('stop', { offset: '35%', 'stop-color': '#ef4444', 'stop-opacity': 1 }),
        elSvg('stop', { offset: '82%', 'stop-color': '#fecaca', 'stop-opacity': 1 }),
        elSvg('stop', { offset: '100%', 'stop-color': '#ffffff', 'stop-opacity': 1 })
      ])
    ]);
    // Source charge orb
    const charge = elSvg('g', { class: 'bfx-charge', style: `transform-origin:${a.x}px ${a.y}px` }, [
      elSvg('circle', { cx: a.x, cy: a.y, r: 24, fill: 'rgba(185,28,28,0.45)', stroke: '#fca5a5', 'stroke-width': 3 }),
      elSvg('circle', { cx: a.x, cy: a.y, r: 10, fill: '#ffffff' })
    ]);
    // Directional piercing blood beam rotated along from->to
    const beamGroup = elSvg('g', { transform: `translate(${a.x} ${a.y}) rotate(${angle.toFixed(1)})` }, [
      elSvg('rect', {
        x: 0, y: -15, width: len.toFixed(1), height: 30, rx: 14,
        fill: `url(#${uid}-beam)`, class: 'bfx-pierce-outer'
      }),
      elSvg('rect', {
        x: 0, y: -6, width: len.toFixed(1), height: 12, rx: 6,
        fill: '#ffffff', class: 'bfx-pierce-core'
      })
    ]);
    // Sonic shockwave ring centered along the beam path
    const midX = a.x + dx * 0.45;
    const midY = a.y + dy * 0.45;
    const sonic = elSvg('g', { transform: `translate(${midX.toFixed(1)} ${midY.toFixed(1)}) rotate(${angle.toFixed(1)})` }, [
      elSvg('ellipse', {
        cx: 0, cy: 0, rx: 7, ry: 28,
        fill: 'none', stroke: '#fecaca', 'stroke-width': 3.5, class: 'bfx-sonic-ring'
      })
    ]);
    // Target crimson impact blast + splatter spikes
    const spikes = [];
    for (let i = 0; i < 8; i++) {
      const sa = (i * 45 * Math.PI) / 180;
      const x1 = b.x + Math.cos(sa) * 10;
      const y1 = b.y + Math.sin(sa) * 10;
      const x2 = b.x + Math.cos(sa) * (i % 2 === 0 ? 44 : 30);
      const y2 = b.y + Math.sin(sa) * (i % 2 === 0 ? 44 : 30);
      spikes.push(elSvg('line', {
        x1: x1.toFixed(1), y1: y1.toFixed(1), x2: x2.toFixed(1), y2: y2.toFixed(1),
        stroke: i % 2 === 0 ? '#ef4444' : '#ffffff', 'stroke-width': i % 2 === 0 ? 4.5 : 2.5, 'stroke-linecap': 'round'
      }));
    }
    const impact = elSvg('g', { class: 'bfx-impact', style: `transform-origin:${b.x}px ${b.y}px` }, [
      elSvg('circle', { cx: b.x, cy: b.y, r: 34, fill: 'rgba(220,38,38,0.42)', stroke: '#fca5a5', 'stroke-width': 4 }),
      elSvg('circle', { cx: b.x, cy: b.y, r: 16, fill: '#ffffff' }),
      ...spikes
    ]);
    // Over-penetration exit tail past target
    const tail = elSvg('line', {
      x1: b.x, y1: b.y,
      x2: (b.x + ux * 36).toFixed(1), y2: (b.y + uy * 36).toFixed(1),
      stroke: '#f87171', 'stroke-width': 6, 'stroke-linecap': 'round', class: 'bfx-impact'
    });
    svg.append(defs, charge, beamGroup, sonic, impact, tail);
    built = true;
  } else if (cardId === 'todo' && fromIdx !== null && toIdx !== null) {
    // 东堂葵 · 不义游戏：两子格(from <-> to)亮起紫青相位圈 + 双反向弧线瞬移流光 + 闪爆
    const a = boardXY(fromIdx, flipped);
    const b = boardXY(toIdx, flipped);
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy) || 60;
    const nx = (-dy / dist) * Math.min(82, dist * 0.38);
    const ny = (dx / dist) * Math.min(82, dist * 0.38);
    const arc1 = elSvg('path', {
      d: `M${a.x} ${a.y} Q${(mx + nx).toFixed(1)} ${(my + ny).toFixed(1)} ${b.x} ${b.y}`,
      fill: 'none', stroke: '#c084fc', 'stroke-width': 6, 'stroke-linecap': 'round', class: 'bfx-arc-flow'
    });
    const arc2 = elSvg('path', {
      d: `M${b.x} ${b.y} Q${(mx - nx).toFixed(1)} ${(my - ny).toFixed(1)} ${a.x} ${a.y}`,
      fill: 'none', stroke: '#38bdf8', 'stroke-width': 6, 'stroke-linecap': 'round', class: 'bfx-arc-flow'
    });
    const node = (pt, col) => elSvg('g', { class: 'bfx-ring-pop', style: `transform-origin:${pt.x}px ${pt.y}px` }, [
      elSvg('circle', { cx: pt.x, cy: pt.y, r: 30, fill: 'rgba(255,255,255,0.28)', stroke: col, 'stroke-width': 4.5 }),
      elSvg('circle', { cx: pt.x, cy: pt.y, r: 16, fill: 'none', stroke: '#ffffff', 'stroke-width': 2.5 })
    ]);
    svg.append(arc1, arc2, node(a, '#c084fc'), node(b, '#38bdf8'));
    built = true;
  } else if (cardId === 'megumi' && fromIdx !== null && toIdx !== null) {
    // 伏黑惠 · 影遁：起点(from)墨黑影池吞没 → 暗影曲线潜行至(to) → 落点(to)影池涌出金瞳涟漪
    const a = boardXY(fromIdx, flipped);
    const b = boardXY(toIdx, flipped);
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2 - 26;
    const trail = elSvg('path', {
      d: `M${a.x} ${a.y} Q${mx.toFixed(1)} ${my.toFixed(1)} ${b.x} ${b.y}`,
      fill: 'none', stroke: '#1e1b4b', 'stroke-width': 14, 'stroke-linecap': 'round', opacity: 0.85, class: 'bfx-arc-flow'
    });
    const trailGlow = elSvg('path', {
      d: `M${a.x} ${a.y} Q${mx.toFixed(1)} ${my.toFixed(1)} ${b.x} ${b.y}`,
      fill: 'none', stroke: '#818cf8', 'stroke-width': 4, 'stroke-linecap': 'round', class: 'bfx-arc-flow'
    });
    const sinkPool = elSvg('ellipse', {
      cx: a.x, cy: a.y, rx: 32, ry: 22, fill: 'rgba(9,9,20,0.88)', stroke: '#6366f1', 'stroke-width': 3,
      class: 'bfx-ring-pop', style: `transform-origin:${a.x}px ${a.y}px`
    });
    const risePool = elSvg('g', { class: 'bfx-impact', style: `transform-origin:${b.x}px ${b.y}px` }, [
      elSvg('ellipse', { cx: b.x, cy: b.y, rx: 34, ry: 24, fill: 'rgba(9,9,20,0.86)', stroke: '#38bdf8', 'stroke-width': 3.5 }),
      elSvg('circle', { cx: b.x - 9, cy: b.y - 3, r: 3.5, fill: '#fde047' }),
      elSvg('circle', { cx: b.x + 9, cy: b.y - 3, r: 3.5, fill: '#fde047' })
    ]);
    svg.append(trail, trailGlow, sinkPool, risePool);
    built = true;
  } else if (cardId === 'nobara' && fromIdx !== null && toIdx !== null) {
    // 钉崎野蔷薇 · 刍灵咒法：原位(from)钉入五寸咒钉 → 沿击退方向轰出红黑冲击波推至(to)
    const a = boardXY(fromIdx, flipped);
    const b = boardXY(toIdx, flipped);
    const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    const shove = elSvg('line', {
      x1: a.x, y1: a.y, x2: b.x, y2: b.y,
      stroke: '#f43f5e', 'stroke-width': 12, 'stroke-linecap': 'round', opacity: 0.8, class: 'bfx-arc-flow'
    });
    const nail = elSvg('g', { transform: `translate(${a.x} ${a.y}) rotate(${angle.toFixed(1)})`, class: 'bfx-charge' }, [
      elSvg('line', { x1: -28, y1: 0, x2: 12, y2: 0, stroke: '#18181b', 'stroke-width': 9, 'stroke-linecap': 'round' }),
      elSvg('line', { x1: -28, y1: 0, x2: 12, y2: 0, stroke: '#fb7185', 'stroke-width': 4, 'stroke-linecap': 'round' })
    ]);
    const burst = elSvg('circle', {
      cx: b.x, cy: b.y, r: 28, fill: 'rgba(244,63,94,0.34)', stroke: '#fda4af', 'stroke-width': 4,
      class: 'bfx-impact', style: `transform-origin:${b.x}px ${b.y}px`
    });
    svg.append(shove, nail, burst);
    built = true;
  } else if (cardId === 'nishimiya' && fromIdx !== null && toIdx !== null) {
    // 西宫桃 · 付丧操术：越障翠绿疾风高弧轨 + 落点风圈
    const a = boardXY(fromIdx, flipped);
    const b = boardXY(toIdx, flipped);
    const mx = (a.x + b.x) / 2 + 24;
    const my = (a.y + b.y) / 2;
    const arc = elSvg('path', {
      d: `M${a.x} ${a.y} Q${mx.toFixed(1)} ${my.toFixed(1)} ${b.x} ${b.y}`,
      fill: 'none', stroke: '#4ade80', 'stroke-width': 8, 'stroke-linecap': 'round', class: 'bfx-arc-flow'
    });
    const arcCore = elSvg('path', {
      d: `M${a.x} ${a.y} Q${mx.toFixed(1)} ${my.toFixed(1)} ${b.x} ${b.y}`,
      fill: 'none', stroke: '#ffffff', 'stroke-width': 3, 'stroke-linecap': 'round', class: 'bfx-arc-flow'
    });
    const land = elSvg('circle', {
      cx: b.x, cy: b.y, r: 30, fill: 'rgba(74,222,128,0.22)', stroke: '#86efac', 'stroke-width': 3.5, 'stroke-dasharray': '10 6',
      class: 'bfx-impact', style: `transform-origin:${b.x}px ${b.y}px`
    });
    svg.append(arc, arcCore, land);
    built = true;
  } else if (cardId === 'sukuna' && centerIdx !== null) {
    // 两面宿傩 · 伏魔御厨子：精准 3×3 结界框 + 密集交错「解·捌」斩痕 + 每个受害格赤黑爆裂
    const c = boardXY(centerIdx, flipped);
    const box = elSvg('rect', {
      x: c.x - 90, y: c.y - 90, width: 180, height: 180, rx: 14,
      fill: 'rgba(153,27,27,0.30)', stroke: '#ef4444', 'stroke-width': 4, class: 'bfx-shrine-box',
      style: `transform-origin:${c.x}px ${c.y}px`
    });
    const slashes = [
      [c.x - 86, c.y - 68, c.x + 86, c.y + 52, '60ms'],
      [c.x + 86, c.y - 68, c.x - 86, c.y + 58, '160ms'],
      [c.x - 88, c.y + 12, c.x + 88, c.y - 26, '260ms'],
      [c.x - 42, c.y - 86, c.x + 48, c.y + 86, '360ms'],
      [c.x + 44, c.y - 86, c.x - 46, c.y + 86, '460ms']
    ];
    const slashNodes = slashes.flatMap(([x1, y1, x2, y2, delay]) => [
      elSvg('line', { x1, y1, x2, y2, stroke: '#ef4444', 'stroke-width': 9, 'stroke-linecap': 'round', class: 'bfx-grid-cut', style: `animation-delay:calc(var(--bfx-delay, 0ms) + ${delay})` }),
      elSvg('line', { x1, y1, x2, y2, stroke: '#ffffff', 'stroke-width': 3, 'stroke-linecap': 'round', class: 'bfx-grid-cut', style: `animation-delay:calc(var(--bfx-delay, 0ms) + ${delay})` })
    ]);
    const hits = (hitIndices.length ? hitIndices : [centerIdx]).map((hi) => {
      const pt = boardXY(hi, flipped);
      return elSvg('g', { class: 'bfx-impact', style: `transform-origin:${pt.x}px ${pt.y}px` }, [
        elSvg('circle', { cx: pt.x, cy: pt.y, r: 26, fill: 'rgba(220,38,38,0.45)', stroke: '#fca5a5', 'stroke-width': 3 }),
        elSvg('path', { d: `M${pt.x - 20} ${pt.y - 20} L${pt.x + 20} ${pt.y + 20} M${pt.x + 20} ${pt.y - 20} L${pt.x - 20} ${pt.y + 20}`, stroke: '#ffffff', 'stroke-width': 4, 'stroke-linecap': 'round' })
      ]);
    });
    svg.append(box, ...slashNodes, ...hits);
    built = true;
  } else if (cardId === 'higuruma' && toIdx !== null) {
    // 日车宽见 · 诛伏赐死：金色天平光柱直落目标格(to) + 鎏金法槌重击 + 血金判决环
    const b = boardXY(toIdx, flipped);
    const beam = elSvg('rect', { x: b.x - 28, y: 0, width: 56, height: b.y + 30, fill: 'rgba(251,191,36,0.22)', class: 'bfx-beam-drop' });
    const gavel = elSvg('g', { class: 'bfx-gavel-hit', style: `transform-origin:${b.x + 24}px ${b.y + 10}px` }, [
      elSvg('rect', { x: b.x - 28, y: b.y - 26, width: 50, height: 22, rx: 6, fill: '#b45309', stroke: '#fef08a', 'stroke-width': 3 }),
      elSvg('line', { x1: b.x + 12, y1: b.y - 12, x2: b.x + 42, y2: b.y + 18, stroke: '#fbbf24', 'stroke-width': 7, 'stroke-linecap': 'round' })
    ]);
    const seal = elSvg('circle', {
      cx: b.x, cy: b.y, r: 34, fill: 'rgba(180,83,9,0.28)', stroke: '#fef08a', 'stroke-width': 4,
      class: 'bfx-impact', style: `transform-origin:${b.x}px ${b.y}px`
    });
    svg.append(beam, seal, gavel);
    built = true;
  } else if (cardId === 'miwa' && toIdx !== null) {
    // 三轮霞：落点展开淡青简易领域阵；若触发反斩(counterSlash)，直接爆裂青白 X 反斩！
    const b = boardXY(toIdx, flipped);
    if (fx.counterSlash) {
      svg.append(
        elSvg('circle', { cx: b.x, cy: b.y, r: 34, fill: 'rgba(14,165,233,0.34)', stroke: '#e0f2fe', 'stroke-width': 4, class: 'bfx-impact', style: `transform-origin:${b.x}px ${b.y}px` }),
        elSvg('line', { x1: b.x - 42, y1: b.y - 42, x2: b.x + 42, y2: b.y + 42, stroke: '#38bdf8', 'stroke-width': 10, 'stroke-linecap': 'round', class: 'bfx-grid-cut' }),
        elSvg('line', { x1: b.x + 42, y1: b.y - 42, x2: b.x - 42, y2: b.y + 42, stroke: '#ffffff', 'stroke-width': 6, 'stroke-linecap': 'round', class: 'bfx-grid-cut', style: 'animation-delay:calc(var(--bfx-delay, 0ms) + 120ms)' })
      );
    } else {
      svg.append(
        elSvg('circle', { cx: b.x, cy: b.y, r: 34, fill: 'rgba(56,189,248,0.16)', stroke: '#7dd3fc', 'stroke-width': 3.5, 'stroke-dasharray': '10 6', class: 'bfx-ring-pop', style: `transform-origin:${b.x}px ${b.y}px` }),
        elSvg('path', { d: `M${b.x - 36} ${b.y + 16} Q${b.x} ${b.y - 26} ${b.x + 38} ${b.y - 12}`, fill: 'none', stroke: '#ffffff', 'stroke-width': 4, 'stroke-linecap': 'round', class: 'bfx-arc-flow' })
      );
    }
    built = true;
  } else if (cardId === 'inumaki' && toIdx !== null) {
    // 狗卷棘：目标格扩散紫青音波锁环 + 定身封印环
    const b = boardXY(toIdx, flipped);
    svg.append(
      elSvg('circle', { cx: b.x, cy: b.y, r: 34, fill: 'rgba(168,85,247,0.22)', stroke: '#c084fc', 'stroke-width': 4, class: 'bfx-ring-pop', style: `transform-origin:${b.x}px ${b.y}px` }),
      elSvg('circle', { cx: b.x, cy: b.y, r: 22, fill: 'none', stroke: '#38bdf8', 'stroke-width': 3, 'stroke-dasharray': '6 5', class: 'bfx-impact', style: `transform-origin:${b.x}px ${b.y}px` })
    );
    built = true;
  } else if (cardId === 'panda' && toIdx !== null) {
    // 熊猫：目标格升起琥珀金六角护盾
    const b = boardXY(toIdx, flipped);
    const pts = [];
    for (let i = 0; i < 6; i++) {
      const a = ((i * 60 - 30) * Math.PI) / 180;
      pts.push(`${(b.x + Math.cos(a) * 33).toFixed(1)},${(b.y + Math.sin(a) * 33).toFixed(1)}`);
    }
    svg.append(
      elSvg('polygon', { points: pts.join(' '), fill: 'rgba(245,158,11,0.26)', stroke: '#fde047', 'stroke-width': 4, class: 'bfx-ring-pop', style: `transform-origin:${b.x}px ${b.y}px` })
    );
    built = true;
  } else if (cardId === 'mai' && toIdx !== null) {
    // 禅院真依：6 道翠青流光向新兵点位(to)向心凝聚构筑
    const b = boardXY(toIdx, flipped);
    const rays = [];
    for (let i = 0; i < 6; i++) {
      const a = (i * 60 * Math.PI) / 180;
      rays.push(elSvg('line', {
        x1: (b.x + Math.cos(a) * 44).toFixed(1), y1: (b.y + Math.sin(a) * 44).toFixed(1),
        x2: b.x, y2: b.y, stroke: '#34d399', 'stroke-width': 3.5, 'stroke-linecap': 'round', class: 'bfx-arc-flow'
      }));
    }
    svg.append(...rays, elSvg('circle', { cx: b.x, cy: b.y, r: 26, fill: 'rgba(52,211,153,0.34)', stroke: '#fef08a', 'stroke-width': 3.5, class: 'bfx-impact', style: `transform-origin:${b.x}px ${b.y}px` }));
    built = true;
  } else if (cardId === 'mechamaru' && toIdx !== null) {
    // 机械丸：落点(to)升起青蓝圆形全息屏障与电流脉冲
    const b = boardXY(toIdx, flipped);
    svg.append(
      elSvg('circle', { cx: b.x, cy: b.y, r: 34, fill: 'rgba(14,165,233,0.20)', stroke: '#38bdf8', 'stroke-width': 3.5, class: 'bfx-ring-pop', style: `transform-origin:${b.x}px ${b.y}px` }),
      elSvg('circle', { cx: b.x, cy: b.y, r: 24, fill: 'none', stroke: '#bae6fd', 'stroke-width': 2.5, 'stroke-dasharray': '8 6', class: 'bfx-impact', style: `transform-origin:${b.x}px ${b.y}px` })
    );
    built = true;
  } else if (cardId === 'geto' && toIdx !== null) {
    // 夏油杰 · 过河升变「极之番 · 漩涡炼成」两段式华丽演出：
    // Phase 1 (0-620ms): 6 颗黑紫/幽绿咒灵玉从四周螺旋向心汇聚吞噬兵/卒 + 暗紫咒阵展开
    // Phase 2 (600-1750ms): 贯天紫金进化光柱轰落 + 12 道幽绿/鎏金星芒爆裂 + 极之番「漩涡」升变宣告，棋子在光柱中华丽蜕变！
    const b = boardXY(toIdx, flipped);
    const defs = elSvg('defs', {}, [
      elSvg('filter', { id: `${uid}-geto-glow`, x: '-60%', y: '-60%', width: '220%', height: '220%' }, [
        elSvg('feGaussianBlur', { stdDeviation: '5.5', result: 'blur' }),
        elSvg('feMerge', {}, [
          elSvg('feMergeNode', { in: 'blur' }),
          elSvg('feMergeNode', { in: 'SourceGraphic' })
        ])
      ]),
      elSvg('linearGradient', { id: `${uid}-geto-pillar`, x1: '0%', y1: '0%', x2: '100%', y2: '0%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#581c87', 'stop-opacity': 0 }),
        elSvg('stop', { offset: '24%', 'stop-color': '#a855f7', 'stop-opacity': 0.72 }),
        elSvg('stop', { offset: '50%', 'stop-color': '#fef08a', 'stop-opacity': 0.96 }),
        elSvg('stop', { offset: '76%', 'stop-color': '#34d399', 'stop-opacity': 0.72 }),
        elSvg('stop', { offset: '100%', 'stop-color': '#581c87', 'stop-opacity': 0 })
      ]),
      elSvg('radialGradient', { id: `${uid}-geto-burst`, cx: '50%', cy: '50%', r: '50%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#ffffff', 'stop-opacity': 1 }),
        elSvg('stop', { offset: '34%', 'stop-color': '#fde047', 'stop-opacity': 0.92 }),
        elSvg('stop', { offset: '66%', 'stop-color': '#a855f7', 'stop-opacity': 0.75 }),
        elSvg('stop', { offset: '100%', 'stop-color': '#3b0764', 'stop-opacity': 0 })
      ]),
      elSvg('radialGradient', { id: `${uid}-geto-veil`, cx: '50%', cy: '50%', r: '68%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#2e1065', 'stop-opacity': 0.28 }),
        elSvg('stop', { offset: '68%', 'stop-color': '#0d041d', 'stop-opacity': 0.56 }),
        elSvg('stop', { offset: '100%', 'stop-color': '#04010a', 'stop-opacity': 0.72 })
      ])
    ]);

    const veil = elSvg('rect', { x: 0, y: 0, width: 540, height: 600, fill: `url(#${uid}-geto-veil)`, class: 'bfx-hp-veil' });

    // Phase 1: 6 cursed-spirit orbs spiraling inward from hex ring into target (b)
    const spiritSwarm = [];
    for (let i = 0; i < 6; i++) {
      const a = (i * 60 * Math.PI) / 180;
      const ox = (Math.cos(a) * 96).toFixed(1);
      const oy = (Math.sin(a) * 96).toFixed(1);
      const rim = i % 2 === 0 ? '#c084fc' : '#34d399';
      spiritSwarm.push(elSvg('g', { transform: `translate(${b.x} ${b.y})` }, [
        elSvg('g', {
          class: 'bfx-geto-condense',
          style: `--hp-ox:${ox}px;--hp-oy:${oy}px;animation-delay:calc(var(--bfx-delay, 0ms) + ${(i % 3) * 45}ms)`
        }, [
          elSvg('circle', { cx: 0, cy: 0, r: 22, fill: i % 2 === 0 ? 'rgba(168,85,247,0.34)' : 'rgba(52,211,153,0.32)', filter: `url(#${uid}-geto-glow)` }),
          elSvg('circle', { cx: 0, cy: 0, r: 15, fill: '#080312', stroke: rim, 'stroke-width': 3 }),
          elSvg('ellipse', { cx: 0, cy: 0, rx: 6, ry: 2.8, fill: i % 2 === 0 ? '#fef08a' : '#6ee7b7' })
        ])
      ]));
    }

    // Swirling Uzumaki magic seal beneath the pawn
    const vortexRing = elSvg('g', { class: 'bfx-geto-seal', style: `transform-origin:${b.x}px ${b.y}px` }, [
      elSvg('circle', { cx: b.x, cy: b.y, r: 62, fill: 'rgba(59,7,100,0.36)', stroke: '#c084fc', 'stroke-width': 4, 'stroke-dasharray': '18 10' }),
      elSvg('circle', { cx: b.x, cy: b.y, r: 42, fill: 'none', stroke: '#34d399', 'stroke-width': 3.2, 'stroke-dasharray': '10 8' })
    ]);

    // Phase 2: Sky-piercing purple-gold-emerald evolution beam + 12-ray starburst
    const pillar = elSvg('rect', {
      x: b.x - 42, y: 0, width: 84, height: 600,
      fill: `url(#${uid}-geto-pillar)`, filter: `url(#${uid}-geto-glow)`,
      class: 'bfx-geto-pillar', style: `transform-origin:${b.x}px ${b.y}px`
    });

    const rays = [];
    for (let i = 0; i < 12; i++) {
      const ra = (i * 30 * Math.PI) / 180;
      const rOut = i % 2 === 0 ? 84 : 54;
      rays.push(elSvg('line', {
        x1: (b.x + Math.cos(ra) * 16).toFixed(1),
        y1: (b.y + Math.sin(ra) * 16).toFixed(1),
        x2: (b.x + Math.cos(ra) * rOut).toFixed(1),
        y2: (b.y + Math.sin(ra) * rOut).toFixed(1),
        stroke: i % 3 === 0 ? '#fef08a' : i % 3 === 1 ? '#c084fc' : '#34d399',
        'stroke-width': i % 2 === 0 ? 4 : 2.5,
        'stroke-linecap': 'round'
      }));
    }
    const burst = elSvg('g', { class: 'bfx-geto-burst', style: `transform-origin:${b.x}px ${b.y}px` }, [
      elSvg('circle', { cx: b.x, cy: b.y, r: 72, fill: `url(#${uid}-geto-burst)`, filter: `url(#${uid}-geto-glow)` }),
      elSvg('circle', { cx: b.x, cy: b.y, r: 54, fill: 'none', stroke: '#fde047', 'stroke-width': 4 }),
      elSvg('circle', { cx: b.x, cy: b.y, r: 36, fill: 'none', stroke: '#34d399', 'stroke-width': 3.5, 'stroke-dasharray': '10 6' }),
      ...rays
    ]);

    const promoteLabel = fx.promoteType === 'r' ? '车' : fx.promoteType === 'n' ? '马' : fx.promoteType === 'c' ? '炮' : '强子';
    const bannerY = b.y < 300 ? 526 : 74;
    const badge = elSvg('g', { class: 'bfx-hp-banner', style: `transform-origin:270px ${bannerY}px` }, [
      elSvg('rect', { x: 124, y: bannerY - 26, width: 292, height: 52, rx: 12, fill: 'rgba(14,5,32,0.92)', stroke: '#34d399', 'stroke-width': 2.6 }),
      elSvg('line', { x1: 140, y1: bannerY - 26, x2: 400, y2: bannerY - 26, stroke: '#fde047', 'stroke-width': 1.5, opacity: 0.78 }),
      (() => {
        const k = elSvg('text', { x: 270, y: bannerY - 7, 'text-anchor': 'middle', class: 'bfx-hp-kicker', fill: '#6ee7b7' });
        k.textContent = '極 ノ 番 · う ず ま き';
        return k;
      })(),
      (() => {
        const t = elSvg('text', { x: 270, y: bannerY + 17, 'text-anchor': 'middle', class: 'bfx-purple-text', fill: '#fef08a' });
        t.textContent = `咒灵升变 · ${promoteLabel}`;
        return t;
      })()
    ]);

    svg.append(defs, veil, vortexRing, ...spiritSwarm, pillar, burst, badge);
    built = true;
  } else if (cardId === 'gojo_purple' && fromIdx !== null && toIdx !== null) {
    // 五条悟第 2 步吃子/将军 · 虚式「茈」两段式华丽演出：
    // Phase 1 (0-540ms): 「蒼」(左) 与「赫」(右) 双能量球在起点两侧凝聚并向中心高速碰撞融合
    // Phase 2 (500-740ms): 起点爆裂紫白融合闪光 + 闪电裂空 + 虚式「茈」宣告
    // Phase 3 (640-1500ms): 巨大旋转虚式「茈」光球沿弹道轰射，拖拽苍/赫/紫三色能量洪流与三重音爆环，在目标格湮灭爆裂！
    const a = boardXY(fromIdx, flipped);
    const b = boardXY(toIdx, flipped);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy) || 60;
    const ux = dx / dist;
    const uy = dy / dist;
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    // Perpendicular unit vector for left(蒼) / right(赫) orb spawn around origin
    const px = -uy;
    const py = ux;
    const sep = 86;
    const aoOx = (px * sep).toFixed(1);
    const aoOy = (py * sep).toFixed(1);
    const akaOx = (-px * sep).toFixed(1);
    const akaOy = (-py * sep).toFixed(1);

    const defs = elSvg('defs', {}, [
      elSvg('filter', { id: `${uid}-glow`, x: '-60%', y: '-60%', width: '220%', height: '220%' }, [
        elSvg('feGaussianBlur', { stdDeviation: '6', result: 'blur' }),
        elSvg('feMerge', {}, [
          elSvg('feMergeNode', { in: 'blur' }),
          elSvg('feMergeNode', { in: 'SourceGraphic' })
        ])
      ]),
      elSvg('radialGradient', { id: `${uid}-ao`, cx: '40%', cy: '35%', r: '65%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#ffffff' }),
        elSvg('stop', { offset: '36%', 'stop-color': '#7dd3fc' }),
        elSvg('stop', { offset: '72%', 'stop-color': '#0284c7' }),
        elSvg('stop', { offset: '100%', 'stop-color': '#1d4ed8', 'stop-opacity': 0 })
      ]),
      elSvg('radialGradient', { id: `${uid}-aka`, cx: '40%', cy: '35%', r: '65%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#ffffff' }),
        elSvg('stop', { offset: '36%', 'stop-color': '#fda4af' }),
        elSvg('stop', { offset: '72%', 'stop-color': '#e11d48' }),
        elSvg('stop', { offset: '100%', 'stop-color': '#9f1239', 'stop-opacity': 0 })
      ]),
      elSvg('linearGradient', { id: `${uid}-hp-beam`, x1: '0%', y1: '50%', x2: '100%', y2: '50%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#38bdf8', 'stop-opacity': 0.72 }),
        elSvg('stop', { offset: '26%', 'stop-color': '#9333ea', 'stop-opacity': 0.96 }),
        elSvg('stop', { offset: '66%', 'stop-color': '#e879f9', 'stop-opacity': 1 }),
        elSvg('stop', { offset: '100%', 'stop-color': '#ffffff', 'stop-opacity': 1 })
      ]),
      elSvg('radialGradient', { id: `${uid}-hp-ball`, cx: '45%', cy: '45%', r: '55%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#ffffff', 'stop-opacity': 1 }),
        elSvg('stop', { offset: '28%', 'stop-color': '#f5d0fe', 'stop-opacity': 1 }),
        elSvg('stop', { offset: '58%', 'stop-color': '#a855f7', 'stop-opacity': 0.96 }),
        elSvg('stop', { offset: '84%', 'stop-color': '#581c87', 'stop-opacity': 0.75 }),
        elSvg('stop', { offset: '100%', 'stop-color': '#2e1065', 'stop-opacity': 0 })
      ]),
      elSvg('radialGradient', { id: `${uid}-hp-veil`, cx: '50%', cy: '50%', r: '68%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#1e1038', 'stop-opacity': 0.34 }),
        elSvg('stop', { offset: '65%', 'stop-color': '#0b061d', 'stop-opacity': 0.56 }),
        elSvg('stop', { offset: '100%', 'stop-color': '#02020a', 'stop-opacity': 0.72 })
      ])
    ]);

    // Cosmic twilight veil so neon Cyan / Crimson / Hollow Purple pop dramatically
    const veil = elSvg('rect', { x: 0, y: 0, width: 540, height: 600, fill: `url(#${uid}-hp-veil)`, class: 'bfx-hp-veil' });

    // Phase 1: Left Azure「蒼」orb & Right Crimson「赫」orb spiraling inward to fuse at origin (a)
    const aoOrb = elSvg('g', {
      transform: `translate(${a.x} ${a.y})`
    }, [
      elSvg('g', {
        class: 'bfx-hp-converge',
        style: `--hp-ox:${aoOx}px;--hp-oy:${aoOy}px`
      }, [
        elSvg('circle', { cx: 0, cy: 0, r: 44, fill: `url(#${uid}-ao)`, filter: `url(#${uid}-glow)` }),
        elSvg('circle', { cx: 0, cy: 0, r: 30, fill: 'none', stroke: '#7dd3fc', 'stroke-width': 3, 'stroke-dasharray': '10 6' }),
        elSvg('circle', { cx: 0, cy: 0, r: 17, fill: '#38bdf8', stroke: '#ffffff', 'stroke-width': 3 }),
        (() => {
          const t = elSvg('text', { x: 0, y: 6, 'text-anchor': 'middle', class: 'bfx-hp-orb-kanji', fill: '#ffffff' });
          t.textContent = '蒼';
          return t;
        })()
      ])
    ]);

    const akaOrb = elSvg('g', {
      transform: `translate(${a.x} ${a.y})`
    }, [
      elSvg('g', {
        class: 'bfx-hp-converge',
        style: `--hp-ox:${akaOx}px;--hp-oy:${akaOy}px`
      }, [
        elSvg('circle', { cx: 0, cy: 0, r: 44, fill: `url(#${uid}-aka)`, filter: `url(#${uid}-glow)` }),
        elSvg('circle', { cx: 0, cy: 0, r: 30, fill: 'none', stroke: '#fda4af', 'stroke-width': 3, 'stroke-dasharray': '8 6' }),
        elSvg('circle', { cx: 0, cy: 0, r: 17, fill: '#f43f5e', stroke: '#ffffff', 'stroke-width': 3 }),
        (() => {
          const t = elSvg('text', { x: 0, y: 6, 'text-anchor': 'middle', class: 'bfx-hp-orb-kanji', fill: '#ffffff' });
          t.textContent = '赫';
          return t;
        })()
      ])
    ]);

    // Phase 2: Fusion detonation & crackling purple-cyan lightning at origin (a) right when 蒼 + 赫 collide
    const fusionBolts = [];
    for (let i = 0; i < 6; i++) {
      const ba = (i * 60 + 18) * (Math.PI / 180);
      const r1 = 22;
      const r2 = 52;
      const r3 = 82;
      const x1 = a.x + Math.cos(ba) * r1;
      const y1 = a.y + Math.sin(ba) * r1;
      const x2 = a.x + Math.cos(ba + 0.22) * r2;
      const y2 = a.y + Math.sin(ba + 0.22) * r2;
      const x3 = a.x + Math.cos(ba - 0.12) * r3;
      const y3 = a.y + Math.sin(ba - 0.12) * r3;
      fusionBolts.push(elSvg('path', {
        d: `M${x1.toFixed(1)} ${y1.toFixed(1)} L${x2.toFixed(1)} ${y2.toFixed(1)} L${x3.toFixed(1)} ${y3.toFixed(1)}`,
        fill: 'none', stroke: i % 2 === 0 ? '#e879f9' : '#7dd3fc', 'stroke-width': 3.5, 'stroke-linecap': 'round'
      }));
    }
    const fusionFlash = elSvg('g', { class: 'bfx-hp-fusion', style: `transform-origin:${a.x}px ${a.y}px` }, [
      elSvg('circle', { cx: a.x, cy: a.y, r: 68, fill: `url(#${uid}-hp-ball)`, filter: `url(#${uid}-glow)` }),
      elSvg('circle', { cx: a.x, cy: a.y, r: 58, fill: 'none', stroke: '#ffffff', 'stroke-width': 5 }),
      elSvg('circle', { cx: a.x, cy: a.y, r: 42, fill: 'none', stroke: '#c084fc', 'stroke-width': 4, 'stroke-dasharray': '12 7' }),
      ...fusionBolts
    ]);

    // Phase 3a: Wide Hollow Purple erasure beam + twin braided Cyan/Crimson helix streams from a -> b and past b
    const beamLen = dist + 64;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const hAmp = Math.min(44, Math.max(24, dist * 0.26));
    const helixBlue = elSvg('path', {
      d: `M${a.x} ${a.y} Q${(mx + px * hAmp).toFixed(1)} ${(my + py * hAmp).toFixed(1)} ${b.x} ${b.y}`,
      fill: 'none', stroke: '#38bdf8', 'stroke-width': 5.5, 'stroke-linecap': 'round', class: 'bfx-hp-helix'
    });
    const helixRed = elSvg('path', {
      d: `M${a.x} ${a.y} Q${(mx - px * hAmp).toFixed(1)} ${(my - py * hAmp).toFixed(1)} ${b.x} ${b.y}`,
      fill: 'none', stroke: '#fb7185', 'stroke-width': 5.5, 'stroke-linecap': 'round', class: 'bfx-hp-helix'
    });
    const beamGroup = elSvg('g', { transform: `translate(${a.x} ${a.y}) rotate(${angle.toFixed(1)})` }, [
      elSvg('rect', {
        x: 0, y: -32, width: beamLen.toFixed(1), height: 64, rx: 32,
        fill: `url(#${uid}-hp-beam)`, opacity: 0.78, filter: `url(#${uid}-glow)`, class: 'bfx-hp-beam-outer'
      }),
      elSvg('rect', {
        x: 0, y: -11, width: beamLen.toFixed(1), height: 22, rx: 11,
        fill: '#ffffff', class: 'bfx-hp-beam-core'
      })
    ]);

    // 3 Mach shockwave rings along the beam
    const machRings = [0.28, 0.58, 0.88].map((frac, idx) => elSvg('g', {
      transform: `translate(${(a.x + dx * frac).toFixed(1)} ${(a.y + dy * frac).toFixed(1)}) rotate(${angle.toFixed(1)})`
    }, [
      elSvg('ellipse', {
        cx: 0, cy: 0, rx: 10 + idx * 2, ry: 34 + idx * 8,
        fill: 'none', stroke: idx === 1 ? '#ffffff' : '#e879f9', 'stroke-width': 3.5,
        class: 'bfx-hp-mach',
        style: `animation-delay:calc(var(--bfx-delay, 0ms) + ${640 + idx * 75}ms)`
      })
    ]));

    // Phase 3b: Giant swirling Hollow Purple orb physically launching from origin (a) -> target (b) -> slightly past!
    const launchDx = (dx + ux * 16).toFixed(1);
    const launchDy = (dy + uy * 16).toFixed(1);
    const purpleCannonball = elSvg('g', { transform: `translate(${a.x} ${a.y})` }, [
      elSvg('g', {
        class: 'bfx-hp-launch',
        style: `--hp-dx:${launchDx}px;--hp-dy:${launchDy}px`
      }, [
        elSvg('circle', { cx: 0, cy: 0, r: 58, fill: `url(#${uid}-hp-ball)`, filter: `url(#${uid}-glow)` }),
        elSvg('circle', { cx: 0, cy: 0, r: 44, fill: 'none', stroke: '#e879f9', 'stroke-width': 4, 'stroke-dasharray': '16 8' }),
        elSvg('circle', { cx: 0, cy: 0, r: 30, fill: 'rgba(124,58,237,0.68)', stroke: '#ffffff', 'stroke-width': 3.5 }),
        elSvg('circle', { cx: 0, cy: 0, r: 16, fill: '#ffffff' }),
        // Jagged dark-purple lightning crown around the flying sphere
        elSvg('path', {
          d: 'M-48 -14 L-32 -28 L-38 -44 M46 16 L30 30 L38 46 M-18 46 L-6 32 L14 48 M18 -46 L4 -30 L-12 -46',
          fill: 'none', stroke: '#f0abfc', 'stroke-width': 3, 'stroke-linecap': 'round'
        })
      ])
    ]);

    // Phase 3c: Cataclysmic Hollow Purple detonation at target (b) synced to impact (~860ms)
    const blastRays = [];
    for (let i = 0; i < 16; i++) {
      const ra = (i * 22.5 * Math.PI) / 180;
      const rIn = 18;
      const rOut = i % 2 === 0 ? 96 : 62;
      blastRays.push(elSvg('line', {
        x1: (b.x + Math.cos(ra) * rIn).toFixed(1),
        y1: (b.y + Math.sin(ra) * rIn).toFixed(1),
        x2: (b.x + Math.cos(ra) * rOut).toFixed(1),
        y2: (b.y + Math.sin(ra) * rOut).toFixed(1),
        stroke: i % 4 === 0 ? '#ffffff' : i % 4 === 1 ? '#e879f9' : i % 4 === 2 ? '#38bdf8' : '#fb7185',
        'stroke-width': i % 2 === 0 ? 4.5 : 2.6,
        'stroke-linecap': 'round'
      }));
    }
    const targetCracks = [];
    for (let i = 0; i < 8; i++) {
      const ca = (i * 45 + 12) * (Math.PI / 180);
      const x1 = b.x + Math.cos(ca) * 26;
      const y1 = b.y + Math.sin(ca) * 26;
      const x2 = b.x + Math.cos(ca + 0.16) * 66;
      const y2 = b.y + Math.sin(ca + 0.16) * 66;
      const x3 = b.x + Math.cos(ca - 0.12) * 108;
      const y3 = b.y + Math.sin(ca - 0.12) * 108;
      targetCracks.push(elSvg('path', {
        d: `M${x1.toFixed(1)} ${y1.toFixed(1)} L${x2.toFixed(1)} ${y2.toFixed(1)} L${x3.toFixed(1)} ${y3.toFixed(1)}`,
        fill: 'none', stroke: i % 2 === 0 ? '#f5d0fe' : '#a855f7', 'stroke-width': 3.2, 'stroke-linecap': 'round'
      }));
    }
    const detonation = elSvg('g', { class: 'bfx-hp-detonate', style: `transform-origin:${b.x}px ${b.y}px` }, [
      elSvg('circle', { cx: b.x, cy: b.y, r: 86, fill: `url(#${uid}-hp-ball)`, filter: `url(#${uid}-glow)` }),
      elSvg('circle', { cx: b.x, cy: b.y, r: 74, fill: 'none', stroke: '#e879f9', 'stroke-width': 5, 'stroke-dasharray': '18 10' }),
      elSvg('circle', { cx: b.x, cy: b.y, r: 46, fill: 'none', stroke: '#ffffff', 'stroke-width': 4 }),
      ...blastRays,
      ...targetCracks
    ]);

    // Dramatic calligraphy banner anchored away from target so it never covers the action
    const bannerY = b.y < 300 ? 526 : 74;
    const badge = elSvg('g', { class: 'bfx-hp-banner', style: `transform-origin:270px ${bannerY}px` }, [
      elSvg('rect', { x: 136, y: bannerY - 26, width: 268, height: 52, rx: 12, fill: 'rgba(14,5,32,0.92)', stroke: '#e879f9', 'stroke-width': 2.6 }),
      elSvg('line', { x1: 152, y1: bannerY - 26, x2: 388, y2: bannerY - 26, stroke: '#ffffff', 'stroke-width': 1.5, opacity: 0.7 }),
      (() => {
        const k = elSvg('text', { x: 270, y: bannerY - 7, 'text-anchor': 'middle', class: 'bfx-hp-kicker', fill: '#7dd3fc' });
        k.textContent = '蒼 × 赫 · 収束発散';
        return k;
      })(),
      (() => {
        const t = elSvg('text', { x: 270, y: bannerY + 17, 'text-anchor': 'middle', class: 'bfx-purple-text', fill: '#ffffff' });
        t.textContent = '虚 式「茈」';
        return t;
      })()
    ]);

    svg.append(
      defs,
      veil,
      aoOrb,
      akaOrb,
      fusionFlash,
      helixBlue,
      helixRed,
      beamGroup,
      ...machRings,
      purpleCannonball,
      detonation,
      badge
    );
    built = true;
  } else if ((cardId === 'gojo_step1' || cardId === 'gojo_step2') && fromIdx !== null && toIdx !== null) {
    // 五条悟连走两步（华丽版）：
    // 第 1 步「術式順転・蒼」：幽蓝引力奇点 + 吸聚旋涡环 + 三层苍蓝折跃星轨 + 苍星芒 + 术式顺转「蒼」徽标
    // 第 2 步未吃子「術式反転・赫」：绯红斥力压缩核 + 炽白赤红冲击光柱 + 12 道斥力芒刺 + 6 道赤白闪电 + 术式反转「赫」徽标
    const a = boardXY(fromIdx, flipped);
    const b = boardXY(toIdx, flipped);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy) || 60;
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    const isBlue = cardId === 'gojo_step1';
    const col = isBlue ? '#38bdf8' : '#f43f5e';
    const colDeep = isBlue ? '#0284c7' : '#be123c';
    const glowCol = isBlue ? '#bae6fd' : '#fda4af';

    const defs = elSvg('defs', {}, [
      elSvg('filter', { id: `${uid}-gs-glow`, x: '-60%', y: '-60%', width: '220%', height: '220%' }, [
        elSvg('feGaussianBlur', { stdDeviation: '5', result: 'blur' }),
        elSvg('feMerge', {}, [
          elSvg('feMergeNode', { in: 'blur' }),
          elSvg('feMergeNode', { in: 'SourceGraphic' })
        ])
      ]),
      elSvg('radialGradient', { id: `${uid}-gs-orb`, cx: '50%', cy: '50%', r: '50%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': '#ffffff', 'stop-opacity': 1 }),
        elSvg('stop', { offset: '36%', 'stop-color': glowCol, 'stop-opacity': 0.94 }),
        elSvg('stop', { offset: '70%', 'stop-color': col, 'stop-opacity': 0.72 }),
        elSvg('stop', { offset: '100%', 'stop-color': colDeep, 'stop-opacity': 0 })
      ]),
      elSvg('linearGradient', { id: `${uid}-gs-beam`, x1: '0%', y1: '50%', x2: '100%', y2: '50%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': colDeep, 'stop-opacity': 0.65 }),
        elSvg('stop', { offset: '45%', 'stop-color': col, 'stop-opacity': 0.96 }),
        elSvg('stop', { offset: '86%', 'stop-color': glowCol, 'stop-opacity': 1 }),
        elSvg('stop', { offset: '100%', 'stop-color': '#ffffff', 'stop-opacity': 1 })
      ]),
      elSvg('radialGradient', { id: `${uid}-gs-veil`, cx: '50%', cy: '50%', r: '68%' }, [
        elSvg('stop', { offset: '0%', 'stop-color': isBlue ? '#082f49' : '#4c0519', 'stop-opacity': 0.14 }),
        elSvg('stop', { offset: '100%', 'stop-color': '#020617', 'stop-opacity': 0.46 })
      ])
    ]);

    const veil = elSvg('rect', { x: 0, y: 0, width: 540, height: 600, fill: `url(#${uid}-gs-veil)`, class: 'bfx-gs-veil' });

    // Origin charge/vortex aura
    const originAura = elSvg('g', { class: 'bfx-charge', style: `transform-origin:${a.x}px ${a.y}px` }, [
      elSvg('circle', { cx: a.x, cy: a.y, r: 34, fill: `url(#${uid}-gs-orb)`, filter: `url(#${uid}-gs-glow)` }),
      elSvg('circle', { cx: a.x, cy: a.y, r: 24, fill: 'none', stroke: glowCol, 'stroke-width': 3, 'stroke-dasharray': isBlue ? '9 5' : 'none' }),
      elSvg('circle', { cx: a.x, cy: a.y, r: 10, fill: '#ffffff' })
    ]);

    // Luminous directional warp/repulsion ribbon along from -> to
    const beamGroup = elSvg('g', { transform: `translate(${a.x} ${a.y}) rotate(${angle.toFixed(1)})` }, [
      elSvg('rect', {
        x: 0, y: isBlue ? -16 : -20, width: (dist + (isBlue ? 12 : 28)).toFixed(1), height: isBlue ? 32 : 40, rx: isBlue ? 16 : 20,
        fill: `url(#${uid}-gs-beam)`, opacity: 0.72, filter: `url(#${uid}-gs-glow)`, class: 'bfx-pierce-outer'
      }),
      elSvg('rect', {
        x: 0, y: -5.5, width: (dist + (isBlue ? 8 : 22)).toFixed(1), height: 11, rx: 5.5,
        fill: '#ffffff', class: 'bfx-pierce-core'
      })
    ]);

    // Twin Mach rings along trajectory
    const machRings = [0.36, 0.72].map((frac, idx) => elSvg('g', {
      transform: `translate(${(a.x + dx * frac).toFixed(1)} ${(a.y + dy * frac).toFixed(1)}) rotate(${angle.toFixed(1)})`
    }, [
      elSvg('ellipse', {
        cx: 0, cy: 0, rx: 7 + idx * 2, ry: 24 + idx * 8,
        fill: 'none', stroke: idx === 0 ? glowCol : '#ffffff', 'stroke-width': 3, class: 'bfx-sonic-ring'
      })
    ]));

    // Destination impact centerpiece (Blue gravitational singularity vs Red repulsion blast)
    const destParts = [
      elSvg('circle', { cx: b.x, cy: b.y, r: isBlue ? 56 : 64, fill: `url(#${uid}-gs-orb)`, filter: `url(#${uid}-gs-glow)` }),
      elSvg('circle', { cx: b.x, cy: b.y, r: isBlue ? 44 : 52, fill: 'none', stroke: col, 'stroke-width': 4, 'stroke-dasharray': isBlue ? '14 8' : 'none' }),
      elSvg('circle', { cx: b.x, cy: b.y, r: 26, fill: 'none', stroke: '#ffffff', 'stroke-width': 3, 'stroke-dasharray': isBlue ? '6 6' : 'none' }),
      elSvg('circle', { cx: b.x, cy: b.y, r: 11, fill: '#ffffff' })
    ];

    if (isBlue) {
      // 蒼: 6 swirling gravity suction tendrils + 4 glowing 4-point star sparkles
      for (let i = 0; i < 6; i++) {
        const ra = (i * 60 * Math.PI) / 180;
        const r1 = 68;
        const r2 = 34;
        const x1 = b.x + Math.cos(ra) * r1;
        const y1 = b.y + Math.sin(ra) * r1;
        const cx1 = b.x + Math.cos(ra + 0.45) * r2;
        const cy1 = b.y + Math.sin(ra + 0.45) * r2;
        destParts.push(elSvg('path', {
          d: `M${x1.toFixed(1)} ${y1.toFixed(1)} Q${cx1.toFixed(1)} ${cy1.toFixed(1)} ${b.x} ${b.y}`,
          fill: 'none', stroke: i % 2 === 0 ? '#7dd3fc' : '#ffffff', 'stroke-width': 2.8, 'stroke-linecap': 'round', opacity: 0.88
        }));
      }
      for (const [ox, oy, sr] of [[-38, -32, 11], [40, -26, 9], [-32, 36, 8], [36, 34, 10]]) {
        const sx = b.x + ox;
        const sy = b.y + oy;
        destParts.push(elSvg('path', {
          d: `M${sx} ${sy - sr} Q${sx} ${sy} ${sx + sr} ${sy} Q${sx} ${sy} ${sx} ${sy + sr} Q${sx} ${sy} ${sx - sr} ${sy} Q${sx} ${sy} ${sx} ${sy - sr} Z`,
          fill: '#e0f2fe'
        }));
      }
    } else {
      // 赫: 12 blazing repulsion shock spikes + 6 jagged scarlet-white lightning bolts
      for (let i = 0; i < 12; i++) {
        const ra = (i * 30 * Math.PI) / 180;
        const rOut = i % 2 === 0 ? 74 : 46;
        destParts.push(elSvg('line', {
          x1: (b.x + Math.cos(ra) * 14).toFixed(1),
          y1: (b.y + Math.sin(ra) * 14).toFixed(1),
          x2: (b.x + Math.cos(ra) * rOut).toFixed(1),
          y2: (b.y + Math.sin(ra) * rOut).toFixed(1),
          stroke: i % 2 === 0 ? '#ffffff' : '#fda4af', 'stroke-width': i % 2 === 0 ? 4 : 2.5, 'stroke-linecap': 'round'
        }));
      }
      for (let i = 0; i < 6; i++) {
        const ca = (i * 60 + 15) * (Math.PI / 180);
        const x1 = b.x + Math.cos(ca) * 22;
        const y1 = b.y + Math.sin(ca) * 22;
        const x2 = b.x + Math.cos(ca + 0.18) * 56;
        const y2 = b.y + Math.sin(ca + 0.18) * 56;
        const x3 = b.x + Math.cos(ca - 0.14) * 86;
        const y3 = b.y + Math.sin(ca - 0.14) * 86;
        destParts.push(elSvg('path', {
          d: `M${x1.toFixed(1)} ${y1.toFixed(1)} L${x2.toFixed(1)} ${y2.toFixed(1)} L${x3.toFixed(1)} ${y3.toFixed(1)}`,
          fill: 'none', stroke: i % 2 === 0 ? '#ffe4e6' : '#fb7185', 'stroke-width': 3, 'stroke-linecap': 'round'
        }));
      }
    }
    const impact = elSvg('g', { class: 'bfx-impact', style: `transform-origin:${b.x}px ${b.y}px` }, destParts);

    // Compact neon crest away from target square
    const bannerY = b.y < 300 ? 526 : 74;
    const crest = elSvg('g', { class: 'bfx-gs-crest', style: `transform-origin:270px ${bannerY}px` }, [
      elSvg('rect', {
        x: 158, y: bannerY - 21, width: 224, height: 42, rx: 12,
        fill: isBlue ? 'rgba(8,22,44,0.88)' : 'rgba(42,6,18,0.88)',
        stroke: col, 'stroke-width': 2.4
      }),
      (() => {
        const t = elSvg('text', { x: 270, y: bannerY + 7, 'text-anchor': 'middle', class: 'bfx-gs-text', fill: '#ffffff' });
        t.textContent = isBlue ? '術 式 順 転「蒼」' : '術 式 反 転「赫」';
        return t;
      })()
    ]);

    svg.append(defs, veil, originAura, beamGroup, ...machRings, impact, crest);
    built = true;
  } else if (cardId === 'maki_move' && fromIdx !== null && toIdx !== null) {
    // 禅院真希 · 破障走子（无视蹩马腿/塞象眼）：炽红白破障斩线 + 中点碎锁火花
    const a = boardXY(fromIdx, flipped);
    const b = boardXY(toIdx, flipped);
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    svg.append(
      elSvg('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: '#ef4444', 'stroke-width': 10, 'stroke-linecap': 'round', class: 'bfx-arc-flow' }),
      elSvg('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: '#ffffff', 'stroke-width': 3.5, 'stroke-linecap': 'round', class: 'bfx-arc-flow' }),
      elSvg('circle', { cx: mx.toFixed(1), cy: my.toFixed(1), r: 18, fill: 'none', stroke: '#fca5a5', 'stroke-width': 3.5, 'stroke-dasharray': '7 5', class: 'bfx-ring-pop', style: `transform-origin:${mx.toFixed(1)}px ${my.toFixed(1)}px` }),
      elSvg('circle', { cx: b.x, cy: b.y, r: 28, fill: 'rgba(239,68,68,0.26)', stroke: '#ffffff', 'stroke-width': 3, class: 'bfx-impact', style: `transform-origin:${b.x}px ${b.y}px` })
    );
    built = true;
  }

  if (!built) return null;
  const wrap = document.createElement('div');
  wrap.className = `jj-board-vfx-wrap bfx-${cardId}`;
  if (delayMs > 0) wrap.style.setProperty('--bfx-delay', `${delayMs}ms`);
  wrap.setAttribute('aria-hidden', 'true');
  wrap.append(svg);
  return wrap;
}
