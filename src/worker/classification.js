import {
  ALPHA_THRESHOLD, TEXT_SATURATION_MAX,
  MASK_TRANSPARENT, MASK_MAP, MASK_DATA, MASK_LABEL,
} from '../constants.js';

import { saturation, otsuThresholdInt } from './utils.js';
import { makeUnionFind } from './union-find.js';

// Minimum pixels a connected component must have to be considered real text/data.
// Components smaller than this are noise (JPEG artifacts, single pixels).
const MIN_COMPONENT_PIXELS = 10;

// How much taller than all text a white icon has to be. A slash is the tallest character, at 1.3
// times the digits next to it. Strava's shoe is at least 1.6 times as tall as that slash.
const ICON_TO_TEXT = 1.45;

// Labels differ by less than this in height, for example when one has a descender.
const LABEL_SPREAD = 1.25;

// Values are at least this much taller than labels.
const VALUE_TO_LABEL = 1.5;

export function classify(pixelData, width, height) {
  const numPixels = width * height;
  const mask = new Uint8Array(numPixels);

  // Temporary sentinel for low-saturation pixels awaiting component analysis.
  // Must not collide with any MASK_* constant (0–3).
  const MASK_PENDING = 255;

  // ── Pass 1: classify pixels and build connected components in one pass ────
  // Strava images have a transparent background, a colored route, and white text.
  // - transparent (alpha ≤ threshold) → MASK_TRANSPARENT
  // - high saturation                 → MASK_MAP (route)
  // - low saturation, visible         → text (marked MASK_PENDING, split later)
  const uf = makeUnionFind(numPixels);
  let mapPixels = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const base = i * 4;
      const a = pixelData[base + 3];

      if (a <= ALPHA_THRESHOLD) {
        mask[i] = MASK_TRANSPARENT;
        continue;
      }

      const s = saturation(pixelData[base], pixelData[base + 1], pixelData[base + 2]);

      if (s >= TEXT_SATURATION_MAX) {
        mask[i] = MASK_MAP;
        mapPixels++;
      } else {
        mask[i] = MASK_PENDING;
        uf.init(i);
        if (x > 0 && mask[i - 1] === MASK_PENDING) uf.union(i, i - 1);
        if (y > 0 && mask[i - width] === MASK_PENDING) uf.union(i, i - width);
      }
    }
  }

  // Compute bounding-box and pixel count per component
  const compMinY = new Map();
  const compMaxY = new Map();
  const compMinX = new Map();
  const compMaxX = new Map();
  const compSize = new Map();

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (mask[i] !== MASK_PENDING) continue;
      const root = uf.find(i);

      const prevMin = compMinY.get(root);
      if (prevMin === undefined) {
        compMinY.set(root, y);
        compMaxY.set(root, y);
        compMinX.set(root, x);
        compMaxX.set(root, x);
        compSize.set(root, 1);
      } else {
        if (y < prevMin) compMinY.set(root, y);
        if (y > compMaxY.get(root)) compMaxY.set(root, y);
        if (x < compMinX.get(root)) compMinX.set(root, x);
        if (x > compMaxX.get(root)) compMaxX.set(root, x);
        compSize.set(root, compSize.get(root) + 1);
      }
    }
  }

  // Filter noise — collect valid roots
  const validRoots = new Set();
  for (const [root, size] of compSize) {
    if (size >= MIN_COMPONENT_PIXELS) validRoots.add(root);
  }

  // ── White icon ──────────────────────────────────────────────────────────────
  // Activities without a route show an icon, which can be white like the text. It is then the one
  // component much taller than all others outside it, and counts as the map. It is left out of the
  // steps below, because its height would make all text look short.
  const iconRoots = new Set();
  if (mapPixels < MIN_COMPONENT_PIXELS && validRoots.size > 0) {
    const height = (root) => compMaxY.get(root) - compMinY.get(root) + 1;
    let icon;
    for (const root of validRoots) {
      if (icon === undefined || height(root) > height(icon)) { icon = root; }
    }
    let tallestText = 0;
    for (const root of validRoots) {
      const isInside = compMinX.get(root) >= compMinX.get(icon) && compMaxX.get(root) <= compMaxX.get(icon)
        && compMinY.get(root) >= compMinY.get(icon) && compMaxY.get(root) <= compMaxY.get(icon);
      if (isInside) {
        iconRoots.add(root);
      } else {
        tallestText = Math.max(tallestText, height(root));
      }
    }
    if (tallestText === 0 || height(icon) < ICON_TO_TEXT * tallestText) { iconRoots.clear(); }
    for (const root of iconRoots) { validRoots.delete(root); }
  }

  // ── Proximity-based merging ─────────────────────────────────────────────────
  // Merge nearby components so punctuation (., :) inherits the height of
  // adjacent characters, preventing them from being misclassified as noise.
  const rootList = Array.from(validRoots);
  rootList.sort((a, b) => compMinX.get(a) - compMinX.get(b));

  const uf2 = makeUnionFind(rootList.length);
  for (let idx = 0; idx < rootList.length; idx++) uf2.init(idx);

  for (let i = 0; i < rootList.length; i++) {
    const ri = rootList[i];
    const hi = compMaxY.get(ri) - compMinY.get(ri) + 1;
    const maxXi = compMaxX.get(ri);
    const centerYi = (compMinY.get(ri) + compMaxY.get(ri)) / 2;

    for (let j = i + 1; j < rootList.length; j++) {
      const rj = rootList[j];
      const hj = compMaxY.get(rj) - compMinY.get(rj) + 1;
      const maxH2 = Math.max(hi, hj);
      // Merge if horizontal gap is within half the taller component's height
      const gapThreshold = 0.5 * maxH2;

      const gapX = Math.max(0, compMinX.get(rj) - maxXi);
      if (gapX > gapThreshold) break; // list is sorted by minX, no further matches

      const centerYj = (compMinY.get(rj) + compMaxY.get(rj)) / 2;
      if (Math.abs(centerYi - centerYj) > maxH2) continue;

      uf2.union(i, j);
    }
  }

  // Compute merged-group bounding boxes
  const groupMinY = new Map();
  const groupMaxY = new Map();
  for (let idx = 0; idx < rootList.length; idx++) {
    const gRoot = uf2.find(idx);
    const r = rootList[idx];
    const prevMin = groupMinY.get(gRoot);
    if (prevMin === undefined) {
      groupMinY.set(gRoot, compMinY.get(r));
      groupMaxY.set(gRoot, compMaxY.get(r));
    } else {
      if (compMinY.get(r) < prevMin) groupMinY.set(gRoot, compMinY.get(r));
      if (compMaxY.get(r) > groupMaxY.get(gRoot)) groupMaxY.set(gRoot, compMaxY.get(r));
    }
  }

  // Map each component root to its merged group height
  const rootToMergedHeight = new Map();
  for (let idx = 0; idx < rootList.length; idx++) {
    const gRoot = uf2.find(idx);
    rootToMergedHeight.set(rootList[idx], groupMaxY.get(gRoot) - groupMinY.get(gRoot) + 1);
  }

  // Collect merged heights for Otsu thresholding
  const mergedHeights = [];
  for (const [gRoot] of groupMinY) {
    mergedHeights.push(groupMaxY.get(gRoot) - groupMinY.get(gRoot) + 1);
  }

  // ── Pass 3: split components by height — tall = DATA, short = LABEL ────────
  let maxH = 0;
  let minH = Infinity;
  for (const h of mergedHeights) {
    maxH = Math.max(maxH, h);
    minH = Math.min(minH, h);
  }

  const heightThreshold = maxH > 0 ? otsuThresholdInt(mergedHeights, maxH) : 0;

  // The threshold can be the height of a label itself, which would make that label data.
  const maxLabelH = maxH >= VALUE_TO_LABEL * minH ? LABEL_SPREAD * minH : 0;

  // Build root → DATA/LABEL lookup using merged group heights
  const compClass = new Map();
  for (const root of validRoots) {
    const h = rootToMergedHeight.get(root) ?? (compMaxY.get(root) - compMinY.get(root) + 1);
    compClass.set(root, h >= heightThreshold && h > maxLabelH ? MASK_DATA : MASK_LABEL);
  }

  // Mark each component
  const rootToLabel = new Map();
  for (const [root, size] of compSize) {
    if (size < MIN_COMPONENT_PIXELS) {
      rootToLabel.set(root, MASK_TRANSPARENT);
      continue;
    }
    rootToLabel.set(root, iconRoots.has(root) ? MASK_MAP : compClass.get(root) ?? MASK_LABEL);
  }

  // Finalize mask: replace MASK_PENDING with actual labels
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (mask[i] === MASK_PENDING) {
        const root = uf.find(i);
        mask[i] = rootToLabel.get(root) ?? MASK_TRANSPARENT;
      }
    }
  }

  return mask;
}
