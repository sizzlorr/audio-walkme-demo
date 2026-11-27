import { setTimeout as delay } from 'node:timers/promises';
import type { Page } from 'playwright';
import type { UiTheme } from '../types.js';
import {
  CURSOR_CLICKING_CLASS,
  CURSOR_CLICK_SETTLE_MS,
  CURSOR_GLIDE_MS,
  CURSOR_ID,
  CURSOR_STYLE_ID,
  CURSOR_VISIBLE_CLASS,
  RIPPLE_CLASS,
  computeClickPoint,
  getCursorThemeSpec,
} from './cursor.js';

const HIGHLIGHT_CLASS = 'cw-active-highlight';
const HIGHLIGHT_STYLE_ID = 'cw-highlight-style';
const HIGHLIGHT_CLEAR_MS = 900;

export class CursorOverlay {
  private theme: UiTheme = 'loft';
  private highlightTimer: ReturnType<typeof setTimeout> | null = null;

  clearTimer(): void {
    if (this.highlightTimer) {
      clearTimeout(this.highlightTimer);
      this.highlightTimer = null;
    }
  }

  setTheme(theme: UiTheme, page: Page | null): void {
    this.theme = theme;
    if (!page || page.isClosed()) return;
    const spec = getCursorThemeSpec(theme);
    void page
      .evaluate(
        ({ highlightClass, highlightStyleId, cursorId, cursorStyleId, spec }) => {
          const hlStyle = document.getElementById(highlightStyleId);
          if (hlStyle && hlStyle.dataset.theme !== spec.theme) {
            hlStyle.dataset.theme = spec.theme;
            hlStyle.textContent = `.${highlightClass} { ${spec.highlightRule} }`;
          }

          const curStyle = document.getElementById(cursorStyleId);
          if (curStyle && curStyle.dataset.theme !== spec.theme) {
            curStyle.dataset.theme = spec.theme;
            curStyle.textContent = spec.overlayCss;
          }

          const cur = document.getElementById(cursorId);
          if (cur && cur.dataset.theme !== spec.theme) {
            cur.dataset.theme = spec.theme;
            const svg = cur.querySelector('svg');
            const path = cur.querySelector('path');
            if (svg) {
              svg.setAttribute('shape-rendering', spec.shapeRendering);
            }
            if (path) {
              path.setAttribute('d', spec.pathD);
              path.setAttribute('fill', spec.fill);
              path.setAttribute('stroke', spec.stroke);
              path.setAttribute('stroke-width', spec.strokeWidth);
              path.setAttribute('stroke-linejoin', spec.strokeLinejoin);
            }
          }
        },
        {
          highlightClass: HIGHLIGHT_CLASS,
          highlightStyleId: HIGHLIGHT_STYLE_ID,
          cursorId: CURSOR_ID,
          cursorStyleId: CURSOR_STYLE_ID,
          spec,
        },
      )
      .catch(() => undefined);
  }

  async animateTo(
    page: Page,
    selector: string,
    options: { withHighlight?: boolean; signal?: AbortSignal; index?: number } = {},
  ): Promise<void> {
    const withHighlight = options.withHighlight ?? true;
    const signal = options.signal;
    const index = options.index ?? 0;

    this.clearTimer();
    const spec = getCursorThemeSpec(this.theme);

    const geometry = await page
      .evaluate(
        ({
          sel,
          idx,
          highlightClass,
          highlightStyleId,
          cursorId,
          cursorStyleId,
          spec,
        }) => {
          let hlStyle = document.getElementById(highlightStyleId) as HTMLStyleElement | null;
          if (!hlStyle) {
            hlStyle = document.createElement('style');
            hlStyle.id = highlightStyleId;
            document.head.appendChild(hlStyle);
          }
          if (hlStyle.dataset.theme !== spec.theme) {
            hlStyle.dataset.theme = spec.theme;
            hlStyle.textContent = `.${highlightClass} { ${spec.highlightRule} }`;
          }

          let curStyle = document.getElementById(cursorStyleId) as HTMLStyleElement | null;
          if (!curStyle) {
            curStyle = document.createElement('style');
            curStyle.id = cursorStyleId;
            document.head.appendChild(curStyle);
          }
          if (curStyle.dataset.theme !== spec.theme) {
            curStyle.dataset.theme = spec.theme;
            curStyle.textContent = spec.overlayCss;
          }

          let cur = document.getElementById(cursorId);
          if (!cur) {
            cur = document.createElement('div');
            cur.id = cursorId;
            cur.dataset.theme = spec.theme;
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('viewBox', '0 0 24 24');
            svg.setAttribute('shape-rendering', spec.shapeRendering);
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('d', spec.pathD);
            path.setAttribute('fill', spec.fill);
            path.setAttribute('stroke', spec.stroke);
            path.setAttribute('stroke-width', spec.strokeWidth);
            path.setAttribute('stroke-linejoin', spec.strokeLinejoin);
            svg.appendChild(path);
            cur.appendChild(svg);
            document.body.appendChild(cur);
            void cur.offsetWidth;
          } else if (cur.dataset.theme !== spec.theme) {
            cur.dataset.theme = spec.theme;
            const svg = cur.querySelector('svg');
            const path = cur.querySelector('path');
            if (svg) {
              svg.setAttribute('shape-rendering', spec.shapeRendering);
            }
            if (path) {
              path.setAttribute('d', spec.pathD);
              path.setAttribute('fill', spec.fill);
              path.setAttribute('stroke', spec.stroke);
              path.setAttribute('stroke-width', spec.strokeWidth);
              path.setAttribute('stroke-linejoin', spec.strokeLinejoin);
            }
          }

          for (const prev of document.querySelectorAll(`.${highlightClass}`)) {
            prev.classList.remove(highlightClass);
          }

          const matches = document.querySelectorAll(sel);
          const el = matches[idx] ?? matches[0] ?? null;
          if (!el) return null;

          el.scrollIntoView({ behavior: 'instant', block: 'center' });

          const rect = el.getBoundingClientRect();
          return {
            rect: {
              left: rect.left,
              top: rect.top,
              width: rect.width,
              height: rect.height,
            },
            viewport: {
              width: window.innerWidth,
              height: window.innerHeight,
            },
          };
        },
        {
          sel: selector,
          idx: index,
          highlightClass: HIGHLIGHT_CLASS,
          highlightStyleId: HIGHLIGHT_STYLE_ID,
          cursorId: CURSOR_ID,
          cursorStyleId: CURSOR_STYLE_ID,
          spec,
        },
      )
      .catch(() => null);

    if (geometry) {
      const point = computeClickPoint(geometry.rect, geometry.viewport);

      await page
        .evaluate(
          ({ cursorId, visibleClass, x, y }) => {
            const cur = document.getElementById(cursorId);
            if (!cur) return;
            cur.style.transform = `translate3d(${x}px, ${y}px, 0)`;
            cur.classList.add(visibleClass);
          },
          {
            cursorId: CURSOR_ID,
            visibleClass: CURSOR_VISIBLE_CLASS,
            x: point.x,
            y: point.y,
          },
        )
        .catch(() => undefined);

      await delay(CURSOR_GLIDE_MS + 30, undefined, { signal });

      await page
        .evaluate(
          ({ sel, idx, highlightClass, highlight, cursorId, clickingClass, rippleClass, x, y }) => {
            const cur = document.getElementById(cursorId);
            if (cur) {
              cur.classList.add(clickingClass);
              setTimeout(() => cur.classList.remove(clickingClass), 160);
            }

            if (highlight) {
              const matches = document.querySelectorAll(sel);
              const target = matches[idx] ?? matches[0] ?? null;
              if (target) {
                target.classList.add(highlightClass);
              }
            }

            const ripple = document.createElement('div');
            ripple.className = rippleClass;
            ripple.style.left = `${x}px`;
            ripple.style.top = `${y}px`;
            document.body.appendChild(ripple);
            setTimeout(() => ripple.remove(), 440);
          },
          {
            sel: selector,
            idx: index,
            highlightClass: HIGHLIGHT_CLASS,
            highlight: withHighlight,
            cursorId: CURSOR_ID,
            clickingClass: CURSOR_CLICKING_CLASS,
            rippleClass: RIPPLE_CLASS,
            x: point.x,
            y: point.y,
          },
        )
        .catch(() => undefined);

      await delay(CURSOR_CLICK_SETTLE_MS, undefined, { signal });
    }

    if (withHighlight) {
      this.highlightTimer = setTimeout(() => {
        this.highlightTimer = null;
        if (page.isClosed()) return;
        void page
          .evaluate((className) => {
            for (const el of document.querySelectorAll(`.${className}`)) {
              el.classList.remove(className);
            }
          }, HIGHLIGHT_CLASS)
          .catch(() => undefined);
      }, HIGHLIGHT_CLEAR_MS);
    }
  }
}
