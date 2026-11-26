import type { UiTheme } from '../types.js';

export const CURSOR_ID = 'cw-agent-cursor';
export const CURSOR_STYLE_ID = 'cw-cursor-style';
export const CURSOR_VISIBLE_CLASS = 'cw-cursor-visible';
export const CURSOR_CLICKING_CLASS = 'cw-cursor-clicking';
export const RIPPLE_CLASS = 'cw-click-ripple';

export const CURSOR_GLIDE_MS = 420;
export const CURSOR_CLICK_SETTLE_MS = 220;

const CURSOR_SVG_PATH_D =
  'M2 2 H4 V4 H6 V6 H8 V8 H10 V10 H12 V12 H14 V14 H16 V16 H12 V18 H14 V22 H10 V18 H8 V16 H6 V18 H4 V20 H2 Z';

const CURSOR_OVERLAY_CSS = `
#${CURSOR_ID} {
  position: fixed;
  top: 0;
  left: 0;
  width: 28px;
  height: 28px;
  pointer-events: none;
  z-index: 2147483647;
  opacity: 0;
  transform: translate3d(640px, 400px, 0);
  transition: transform ${CURSOR_GLIDE_MS}ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms steps(3, end);
  will-change: transform;
  filter: drop-shadow(2px 2px 0 #1a1a1a);
}
#${CURSOR_ID}.${CURSOR_VISIBLE_CLASS} {
  opacity: 1;
}
#${CURSOR_ID} svg {
  width: 100%;
  height: 100%;
  display: block;
  transform-origin: 2px 2px;
  transition: transform 90ms steps(2, end);
}
#${CURSOR_ID}.${CURSOR_CLICKING_CLASS} svg {
  transform: scale(0.82) translate(1px, 1px);
}
.${RIPPLE_CLASS} {
  position: fixed;
  top: 0;
  left: 0;
  width: 22px;
  height: 22px;
  margin-left: -11px;
  margin-top: -11px;
  border-radius: 0;
  border: 3px solid #d01012;
  background: rgba(255, 213, 0, 0.38);
  box-shadow: 2px 2px 0 #1a1a1a;
  pointer-events: none;
  z-index: 2147483646;
  animation: cw-click-ripple 420ms steps(5, end) forwards;
}
@keyframes cw-click-ripple {
  0% {
    transform: scale(0.35);
    opacity: 0.95;
  }
  100% {
    transform: scale(2.1);
    opacity: 0;
  }
}
`;

const LOFT_CURSOR_SVG_PATH_D =
  'M4 2 L4 19 L8.6 14.8 L11.8 21.5 L14.2 20.4 L11 13.7 L17 13.7 Z';

const LOFT_CURSOR_OVERLAY_CSS = `
#${CURSOR_ID} {
  position: fixed;
  top: 0;
  left: 0;
  width: 24px;
  height: 24px;
  pointer-events: none;
  z-index: 2147483647;
  opacity: 0;
  transform: translate3d(640px, 400px, 0);
  transition: transform ${CURSOR_GLIDE_MS}ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms ease;
  will-change: transform;
  filter: drop-shadow(0 2px 6px rgba(28, 25, 23, 0.45));
}
#${CURSOR_ID}.${CURSOR_VISIBLE_CLASS} {
  opacity: 1;
}
#${CURSOR_ID} svg {
  width: 100%;
  height: 100%;
  display: block;
  transform-origin: 4px 2px;
  transition: transform 110ms ease;
}
#${CURSOR_ID}.${CURSOR_CLICKING_CLASS} svg {
  transform: scale(0.84);
}
.${RIPPLE_CLASS} {
  position: fixed;
  top: 0;
  left: 0;
  width: 24px;
  height: 24px;
  margin-left: -12px;
  margin-top: -12px;
  border-radius: 9999px;
  border: 2.5px solid #c2653b;
  background: rgba(194, 101, 59, 0.24);
  pointer-events: none;
  z-index: 2147483646;
  animation: cw-click-ripple 420ms ease-out forwards;
}
@keyframes cw-click-ripple {
  0% {
    transform: scale(0.25);
    opacity: 0.9;
  }
  100% {
    transform: scale(2.1);
    opacity: 0;
  }
}
`;

interface CursorThemeSpec {
  theme: UiTheme;
  pathD: string;
  overlayCss: string;
  highlightRule: string;
  fill: string;
  stroke: string;
  strokeWidth: string;
  strokeLinejoin: 'miter' | 'round';
  shapeRendering: 'crispEdges' | 'geometricPrecision';
}

export function getCursorThemeSpec(theme: UiTheme): CursorThemeSpec {
  if (theme === 'lego') {
    return {
      theme: 'lego',
      pathD: CURSOR_SVG_PATH_D,
      overlayCss: CURSOR_OVERLAY_CSS,
      highlightRule:
        'outline: 3px solid #d01012 !important; box-shadow: 0 0 0 3px #ffd500, 4px 4px 0 #1a1a1a !important; border-radius: 0 !important; transition: outline 0.15s steps(2, end), box-shadow 0.15s steps(2, end) !important;',
      fill: '#ffd500',
      stroke: '#1a1a1a',
      strokeWidth: '2',
      strokeLinejoin: 'miter',
      shapeRendering: 'crispEdges',
    };
  }

  return {
    theme: 'loft',
    pathD: LOFT_CURSOR_SVG_PATH_D,
    overlayCss: LOFT_CURSOR_OVERLAY_CSS,
    highlightRule:
      'outline: 2.5px solid #c2653b !important; box-shadow: 0 0 12px rgba(194, 101, 59, 0.45) !important; transition: outline 0.2s ease, box-shadow 0.2s ease !important;',
    fill: '#c2653b',
    stroke: '#fafaf9',
    strokeWidth: '1.8',
    strokeLinejoin: 'round',
    shapeRendering: 'geometricPrecision',
  };
}

interface RectBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface ViewportSize {
  width: number;
  height: number;
}

/**
 * Computes a safe viewport-clamped click target near the center of an element's
 * bounding box for the virtual cursor overlay.
 */
export function computeClickPoint(
  rect: RectBox,
  viewport: ViewportSize,
): { x: number; y: number } {
  const safeW = Math.max(8, viewport.width);
  const safeH = Math.max(8, viewport.height);

  if (rect.width <= 0 || rect.height <= 0) {
    return {
      x: Math.round(safeW / 2),
      y: Math.round(safeH / 2),
    };
  }

  const centerX = Math.round(rect.left + rect.width / 2);
  const centerY = Math.round(rect.top + rect.height / 2);

  return {
    x: Math.max(4, Math.min(safeW - 4, centerX)),
    y: Math.max(4, Math.min(safeH - 4, centerY)),
  };
}
