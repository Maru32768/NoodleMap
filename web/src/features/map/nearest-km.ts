export interface LatLngPoint {
  readonly id: string;
  readonly lat: number;
  readonly lng: number;
}

/**
 * Computes each shop's approximate Euclidean distance (km) to its nearest
 * other shop via a sweep over points sorted by X, terminating early once the
 * horizontal distance alone exceeds the best squared distance found so far.
 */
export function buildNearestKmMap(
  shops: readonly LatLngPoint[],
): Map<string, number> {
  const n = shops.length;
  const result = new Map<string, number>();
  if (n === 0) {
    return result;
  }
  if (n === 1) {
    result.set(shops[0].id, 99);
    return result;
  }

  const order = Array.from({ length: n }, (_, i) => i);
  const rawX = new Float64Array(n);
  const rawY = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    rawX[i] = shops[i].lng * 91;
    rawY[i] = shops[i].lat * 111;
  }
  order.sort((a, b) => rawX[a] - rawX[b] || rawY[a] - rawY[b]);

  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const ids = new Array<string>(n);
  for (let i = 0; i < n; i++) {
    const idx = order[i];
    xs[i] = rawX[idx];
    ys[i] = rawY[idx];
    ids[i] = shops[idx].id;
  }

  for (let i = 0; i < n; i++) {
    const xi = xs[i];
    const yi = ys[i];
    const id = ids[i];
    let minSq = Infinity;

    for (let j = i + 1; j < n; j++) {
      const dx = xs[j] - xi;
      const dxSq = dx * dx;
      if (dxSq >= minSq) {
        break;
      }
      if (ids[j] === id) {
        continue;
      }
      const dy = ys[j] - yi;
      const dSq = dxSq + dy * dy;
      if (dSq < minSq) {
        minSq = dSq;
      }
    }

    for (let j = i - 1; j >= 0; j--) {
      const dx = xi - xs[j];
      const dxSq = dx * dx;
      if (dxSq >= minSq) {
        break;
      }
      if (ids[j] === id) {
        continue;
      }
      const dy = yi - ys[j];
      const dSq = dxSq + dy * dy;
      if (dSq < minSq) {
        minSq = dSq;
      }
    }

    result.set(id, minSq === Infinity ? 99 : Math.sqrt(minSq));
  }

  return result;
}
