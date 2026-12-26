import { describe, expect, it } from 'vitest';
import { MASK_DATA, MASK_LABEL, MASK_MAP } from '../constants.js';
import { classify } from './classification.js';

const WHITE = [255, 255, 255];
const ORANGE = [252, 82, 0];

/**
 * Draws a share image of an activity without a route: an icon, the logo, and three stats.
 * Blocks stand in for the characters, at the heights Strava uses. Returns the layers found in each part.
 */
function layersOf({ icon, iconColor, scale = 1 }) {
  const width = Math.round(700 * scale);
  const height = Math.round(900 * scale);
  const pixels = new Uint8ClampedArray(width * height * 4);
  const parts = { icon: [], logo: [], labels: [], values: [] };

  const block = (part, x, y, w, h, color = WHITE) => {
    const [x0, y0, x1, y1] = [x, y, x + w, y + h].map((v) => Math.round(v * scale));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        pixels.set([...color, 255], (py * width + px) * 4);
        parts[part].push(py * width + px);
      }
    }
  };

  block('icon', 40, 20, icon, icon, iconColor);
  // Left of the logo or above it, like in Strava's two layouts.
  const top = icon > 100 ? icon + 100 : 37;
  for (let i = 0; i < 5; i++) {block('logo', 215 + i * 37, top, 33, 35);}
  for (const x of [40, 280, 520]) {
    for (let i = 0; i < 4; i++) {block('labels', x + i * 18, top + 119, 15, i === 0 ? 17 : 12);}
    for (let i = 0; i < 3; i++) {block('values', x + i * 35, top + 158, 30, 33);}
  }
  block('values', 390, top + 155, 24, 41); // the slash of "/km"

  const mask = classify(pixels, width, height);
  return Object.fromEntries(Object.entries(parts).map(([part, at]) => [part, [...new Set(at.map((i) => mask[i]))]]));
}

describe('classify without a route', () => {
  const expected = { icon: [MASK_MAP], logo: [MASK_DATA], labels: [MASK_LABEL], values: [MASK_DATA] };

  for (const scale of [1, 0.75, 1.5]) {
    it(`takes a small white icon for the map, at scale ${scale}`, () => {
      expect(layersOf({ icon: 69, iconColor: WHITE, scale })).toEqual(expected);
    });

    it(`takes a large white icon for the map, at scale ${scale}`, () => {
      expect(layersOf({ icon: 480, iconColor: WHITE, scale })).toEqual(expected);
    });

    it(`tells labels from values next to an orange icon, at scale ${scale}`, () => {
      expect(layersOf({ icon: 480, iconColor: ORANGE, scale })).toEqual(expected);
    });
  }
});
