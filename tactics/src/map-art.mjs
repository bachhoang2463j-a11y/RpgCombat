// ==========================================
// 战棋 P02 美术适配层：权威场景 → R13 mini 底图 SVG
// 战棋配色（原型参考：深灰石砖 + 暗红长毯 + 局部暖光）注入 vendor 渲染函数族。
// 本层不从 SVG 反读逻辑；美术 JSON 由 scene.compileScene 从同一权威场景数据派生。
// ==========================================

import { MINI_PATTERN_DEFS, renderMiniMapArt } from './vendor/mms-map-art.mjs';
import { CHAPEL_CELL_PX, hasThemeArtPlugin, renderThemedMapArt } from './chapel-art.mjs';

// 占位符注入：只覆盖配色，不改画法
function tintDefs({ brickBase, brickLine, carpetBase, carpetAlt, carpetLine, vigEdge, wallEdge, doorInk }) {
  return MINI_PATTERN_DEFS
    .split('%%BRICK_BASE%%').join(brickBase)
    .split('%%BRICK_LINE%%').join(brickLine)
    .split('%%CARPET_BASE%%').join(carpetBase)
    .split('%%CARPET_ALT%%').join(carpetAlt)
    .split('%%CARPET_LINE%%').join(carpetLine)
    .split('%%VIG_EDGE%%').join(vigEdge)
    .split('%%WALL_EDGE%%').join(wallEdge)
    .split('%%DOOR_INK%%').join(doorInk);
}

// 战棋 flat 调色板（vendor renderMiniMapArt 消费；键名与 MMS_MAPART_STYLES 消费习惯对齐）
export const TACTICS_PALETTE = {
  fam: 'wood',
  wallEdge: '#2c313a',
  doorInk: '#b8b2a4',
  font: "'Noto Sans SC','Microsoft YaHei',sans-serif",
  patternDefs: tintDefs({
    brickBase: '#41474f', brickLine: '#31363d',        // 深灰石砖
    carpetBase: '#8e3b3b', carpetAlt: '#7c3131', carpetLine: '#5f2224', // 暗红毯
    vigEdge: 'rgba(8,10,14,0.35)',
    wallEdge: '#2c313a',
    doorInk: '#b8b2a4',
  }),
  groundTypes: ['wood', 'brick', 'tile', 'street', 'marble', 'rubber', 'grass', 'snow', 'sand', 'rock'],
  grass: '#4f7a52',
  waterEdge: '#54718a',
  terrainEdge: 'rgba(16,20,26,0.45)',
  label: '#c9cdd4',
};

// 渲染场景美术 JSON（scene.compileScene 产物）→ 底图 SVG 字符串
// 传入 compiled 且场景声明 style:'chapel' 时走礼拜堂画法（格表派生墙线），否则沿用 R13 mini 底图
export function renderSceneArt(artJson, compiled) {
  const svg = compiled && hasThemeArtPlugin(compiled.style)
    ? renderThemedMapArt(compiled)
    : renderMiniMapArt(artJson, TACTICS_PALETTE);
  const zone = compiled && compiled.evacuationZone;
  if (!zone) return svg;
  const chapel = hasThemeArtPlugin(compiled.style);
  const qx = chapel ? CHAPEL_CELL_PX : 1000 / compiled.grid.columns;
  const qy = chapel ? CHAPEL_CELL_PX : 1000 / compiled.grid.rows;
  const x = zone.col * qx, y = zone.row * qy, width = zone.width * qx, height = zone.height * qy;
  const bx = x + 3, by = y + 3, bw = width - 6, bh = height - 6;
  const cx = x + width / 2, cy = y + height / 2;
  const arm = Math.min(18, bw * 0.25, bh * 0.25);
  const labelX = cx, labelY = Math.max(22, y - 10);
  const uid = `evac-${Math.round(x)}-${Math.round(y)}`;
  const corners = [
    `M${bx} ${by + arm}V${by}H${bx + arm}`,
    `M${bx + bw - arm} ${by}H${bx + bw}V${by + arm}`,
    `M${bx} ${by + bh - arm}V${by + bh}H${bx + arm}`,
    `M${bx + bw - arm} ${by + bh}H${bx + bw}V${by + bh - arm}`,
  ].join(' ');
  const marker = '<g class="evacuation-zone" pointer-events="none">' +
    `<defs><linearGradient id="${uid}-fill" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ecd29b" stop-opacity="0.16"/><stop offset="50%" stop-color="#c9a45c" stop-opacity="0.06"/><stop offset="100%" stop-color="#ecd29b" stop-opacity="0.18"/></linearGradient></defs>` +
    `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="url(#${uid}-fill)" stroke="rgba(236,210,155,0.48)" stroke-width="1.5" stroke-dasharray="6 5"/>` +
    `<path d="${corners}" fill="none" stroke="#ecd29b" stroke-width="2.8" stroke-linecap="square"/>` +
    `<path d="M${cx} ${cy - 13}l9 9h-5.5v13h-7V${cy - 4}H${cx - 9}z" fill="rgba(236,210,155,0.22)" stroke="rgba(236,210,155,0.52)" stroke-width="1.2"/>` +
    `<polygon points="${labelX - 58},${labelY - 12} ${labelX + 58},${labelY - 12} ${labelX + 52},${labelY + 12} ${labelX - 52},${labelY + 12}" fill="rgba(16,13,9,0.94)" stroke="#c9a45c" stroke-width="1.4"/>` +
    `<polygon points="${labelX - 48},${labelY} ${labelX - 44},${labelY - 3} ${labelX - 40},${labelY} ${labelX - 44},${labelY + 3}" fill="#ecd29b"/>` +
    `<polygon points="${labelX + 40},${labelY} ${labelX + 44},${labelY - 3} ${labelX + 48},${labelY} ${labelX + 44},${labelY + 3}" fill="#ecd29b"/>` +
    `<text x="${labelX}" y="${labelY + 0.5}" text-anchor="middle" dominant-baseline="middle" fill="#ecd29b" font-family="${TACTICS_PALETTE.font}" font-size="13" font-weight="800" letter-spacing="2.5">撤离区</text></g>`;
  return svg.replace('</svg>', marker + '</svg>');
}
