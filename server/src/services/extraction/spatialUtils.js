/**
 * Spatial Analysis Utilities for 2D Document Layouts.
 * Provides bounding box geometry, proximity scoring, multi-line clustering,
 * and directional association (below, right-of, same horizontal band).
 */

/**
 * Returns center coordinates of a bounding box.
 */
function getCenter(bbox) {
  if (!bbox) return { x: 0, y: 0 };
  const x0 = bbox.x0 !== undefined ? bbox.x0 : (bbox.left || 0);
  const y0 = bbox.y0 !== undefined ? bbox.y0 : (bbox.top || 0);
  const x1 = bbox.x1 !== undefined ? bbox.x1 : (x0 + (bbox.width || 0));
  const y1 = bbox.y1 !== undefined ? bbox.y1 : (y0 + (bbox.height || 0));
  return {
    x: (x0 + x1) / 2,
    y: (y0 + y1) / 2
  };
}

/**
 * Euclidean distance between centers of two bounding boxes.
 */
function bboxDistance(b1, b2) {
  if (!b1 || !b2) return Infinity;
  const c1 = getCenter(b1);
  const c2 = getCenter(b2);
  const dx = c1.x - c2.x;
  const dy = c1.y - c2.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Checks if two bounding boxes reside in approximately the same horizontal band (same line).
 */
function isSameHorizontalBand(b1, b2, toleranceRatio = 0.5) {
  if (!b1 || !b2) return false;
  const h1 = b1.height || (b1.y1 - b1.y0) || 20;
  const h2 = b2.height || (b2.y1 - b2.y0) || 20;
  const avgHeight = (h1 + h2) / 2;

  const c1 = getCenter(b1);
  const c2 = getCenter(b2);
  const verticalDiff = Math.abs(c1.y - c2.y);

  return verticalDiff <= avgHeight * toleranceRatio;
}

/**
 * Checks if b2 is situated directly to the right of b1 on the same horizontal line.
 */
function isRightOf(b1, b2, maxDx = 400) {
  if (!b1 || !b2) return false;
  if (!isSameHorizontalBand(b1, b2, 0.6)) return false;
  const dx = b2.x0 - b1.x1;
  return dx >= -10 && dx <= maxDx;
}

/**
 * Checks if b2 is situated below b1 within reasonable vertical distance and horizontal alignment.
 */
function isBelow(b1, b2, maxDy = 220, requireHorizontalAlignment = false) {
  if (!b1 || !b2) return false;
  const c1 = getCenter(b1);
  const c2 = getCenter(b2);
  const centerDy = c2.y - c1.y;

  // b2 is below b1 if its vertical center is below b1's center,
  // within vertical distance, and its top edge does not start far above b1's top edge
  if (centerDy <= 5 || centerDy > maxDy) return false;
  if (b2.y0 < b1.y0 - 25) return false;

  if (requireHorizontalAlignment) {
    const horizontalOverlap = Math.min(b1.x1, b2.x1) - Math.max(b1.x0, b2.x0);
    return horizontalOverlap > -80;
  }
  return true;
}

/**
 * Searches structured lines for candidates relative to an anchor line:
 * - Checks same-line right-of text
 * - Checks lines physically below within vertical distance
 */
function findSpatiallyRelatedLines(anchorLine, allLines, { maxDy = 220, maxDx = 350 } = {}) {
  if (!anchorLine || !allLines || allLines.length === 0) return [];
  const anchorBbox = anchorLine.bbox;

  const results = [];
  for (const line of allLines) {
    if (line === anchorLine) continue;
    const lBbox = line.bbox;

    let relation = null;
    let distanceScore = 0;

    if (anchorBbox && lBbox) {
      if (isRightOf(anchorBbox, lBbox, maxDx)) {
        relation = 'right_of';
        const dx = Math.max(0, lBbox.x0 - anchorBbox.x1);
        distanceScore = Math.max(0, 1 - dx / maxDx);
      } else if (isBelow(anchorBbox, lBbox, maxDy)) {
        relation = 'below';
        const c1 = getCenter(anchorBbox);
        const c2 = getCenter(lBbox);
        const centerDy = Math.max(0, c2.y - c1.y);
        distanceScore = Math.max(0, 1 - centerDy / maxDy);
      }
    } else {
      // Index-based fallback if bounding boxes are missing
      const lineDiff = line.lineNum - anchorLine.lineNum;
      if (lineDiff === 0) {
        relation = 'same_line_fallback';
        distanceScore = 0.8;
      } else if (lineDiff >= 1 && lineDiff <= 3) {
        relation = 'below_fallback';
        distanceScore = Math.max(0, 1 - lineDiff * 0.25);
      }
    }

    if (relation) {
      results.push({
        line,
        relation,
        distanceScore,
        distance: anchorBbox && lBbox ? bboxDistance(anchorBbox, lBbox) : 50
      });
    }
  }

  // Sort by highest distanceScore (closest first)
  results.sort((a, b) => b.distanceScore - a.distanceScore);
  return results;
}

/**
 * Groups consecutive lines for multi-line address blocks based on spatial proximity
 * and line indices.
 */
function clusterMultiLineBlock(startLine, allLines, { maxLines = 4, maxLineGap = 60 } = {}) {
  if (!startLine || !allLines || allLines.length === 0) return [];
  const cluster = [startLine];

  const startIndex = allLines.findIndex(l => l === startLine || l.lineNum === startLine.lineNum);
  if (startIndex === -1) return cluster;

  let prevLine = startLine;
  for (let i = startIndex + 1; i < Math.min(allLines.length, startIndex + maxLines); i++) {
    const curLine = allLines[i];
    const prevBbox = prevLine.bbox;
    const curBbox = curLine.bbox;

    let isContinuation = false;
    if (prevBbox && curBbox) {
      const gap = curBbox.y0 - prevBbox.y1;
      if (gap >= -5 && gap <= maxLineGap) {
        isContinuation = true;
      }
    } else {
      if (curLine.lineNum - prevLine.lineNum === 1) {
        isContinuation = true;
      }
    }

    if (isContinuation) {
      cluster.push(curLine);
      prevLine = curLine;
    } else {
      break;
    }
  }

  return cluster;
}

module.exports = {
  getCenter,
  bboxDistance,
  isSameHorizontalBand,
  isRightOf,
  isBelow,
  findSpatiallyRelatedLines,
  clusterMultiLineBlock
};
