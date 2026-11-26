import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CURSOR_ID,
  CURSOR_OVERLAY_CSS,
  RIPPLE_CLASS,
  computeClickPoint,
} from '../src/crm/cursor.js';

describe('cursor overlay config & computeClickPoint', () => {
  it('returns rounded center inside viewport for normal elements', () => {
    assert.deepEqual(
      computeClickPoint(
        { left: 100, top: 200, width: 240, height: 34 },
        { width: 1280, height: 800 },
      ),
      { x: 220, y: 217 },
    );
  });

  it('clamps coordinates within [4, viewport - 4] bounds', () => {
    assert.deepEqual(
      computeClickPoint(
        { left: -50, top: -20, width: 10, height: 10 },
        { width: 1280, height: 800 },
      ),
      { x: 4, y: 4 },
    );

    assert.deepEqual(
      computeClickPoint(
        { left: 1275, top: 795, width: 40, height: 40 },
        { width: 1280, height: 800 },
      ),
      { x: 1276, y: 796 },
    );
  });

  it('falls back to viewport center when element rect has zero size', () => {
    assert.deepEqual(
      computeClickPoint(
        { left: 0, top: 0, width: 0, height: 0 },
        { width: 1280, height: 800 },
      ),
      { x: 640, y: 400 },
    );
  });

  it('defines non-intercepting pointer-events: none rules for cursor and ripple', () => {
    assert.ok(CURSOR_OVERLAY_CSS.includes(`#${CURSOR_ID}`));
    assert.ok(CURSOR_OVERLAY_CSS.includes(`.${RIPPLE_CLASS}`));
    const matches = CURSOR_OVERLAY_CSS.match(/pointer-events:\s*none;/g) ?? [];
    assert.equal(matches.length, 2);
  });
});
