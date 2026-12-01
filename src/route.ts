// 导线走线：不穿过元器件（作者 2026-11-29："当前在toy中的模型导线会穿模"）。
// 做法：
//   1. 从接线柱往元器件外面伸出去（接线柱离哪条边近就往哪边，比如灯座的两个接线柱往左右、继电器线圈的接线柱往前），
//      落到桌面——落点在元器件外面；
//   2. 在桌面上从一个落点走到另一个落点，绕开所有元器件（每个元器件的占地范围往外多留 0.5 cm）：
//      0.5 cm 的格子上做 A* 寻路（8 个方向，拐弯加一点代价，路线不会来回折），再把能直接连的点拉直，拐角倒成半径 1 cm 的圆弧；
//   3. 从桌面升到另一个接线柱。
// 一个接线柱上接了两根线时，两根线落地的地方往两边错开 0.3 cm，不叠在一起。
// 还没处理：导线和导线在桌面上交叉时会互相穿过（贴着桌面走，粗 2.2 mm）。
import * as THREE from 'three';
import {filletPolyline, WIRE_R} from './models';

export type Rect = {x0: number; z0: number; x1: number; z1: number};

const CELL = 0.5;
const CLEAR = 0.5;
const TURN = 0.35;
const MAX_CELLS = 360;

// 从接线柱伸出去落到桌面（照课程动画 wire.ts 的 tidyRoute：先水平伸出 0.8 cm 到底座外面，再按水平 0.7 × 高度斜着落下；
// 那里的注释说伸 0.5 时导线擦着灯座的边落下去）
export const liftPoints = (p: THREE.Vector3, dir: THREE.Vector3, lateral = 0): THREE.Vector3[] => {
  const d = dir.clone().setY(0).normalize();
  const side = new THREE.Vector3(-d.z, 0, d.x).multiplyScalar(lateral);
  const h = Math.max(0, p.y - WIRE_R);
  const out = 0.8;
  const run = out + 0.7 * h;
  return [
    p.clone(),
    p.clone().addScaledVector(d, out * 0.6),
    p.clone().addScaledVector(d, out).add(side.clone().multiplyScalar(0.3)).setY(p.y - h * 0.08),
    p.clone().addScaledVector(d, out + 0.35 * h).add(side.clone().multiplyScalar(0.7)).setY(WIRE_R + h * 0.45),
    p.clone().addScaledVector(d, run + 0.3).add(side).setY(WIRE_R),
  ];
};

const inside = (x: number, z: number, rects: readonly Rect[]) => rects.some((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1);

// 线段有没有碰到元器件（每 0.2 cm 取一个点）
const segClear = (a: THREE.Vector2, b: THREE.Vector2, rects: readonly Rect[]) => {
  const n = Math.max(1, Math.ceil(a.distanceTo(b) / 0.2));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    if (inside(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, rects)) {
      return false;
    }
  }
  return true;
};

// 桌面上从 a 走到 b、绕开 rects 的折线（x、z），两头就是 a、b
export const tablePath = (a: THREE.Vector2, b: THREE.Vector2, rects: readonly Rect[]): THREE.Vector2[] => {
  const inflated = rects.map((r) => ({x0: r.x0 - CLEAR, z0: r.z0 - CLEAR, x1: r.x1 + CLEAR, z1: r.z1 + CLEAR}));
  // 落点自己就在别的元器件的范围里（摆得太挤）：不管那几个元器件，免得找不到路
  const blockers = inflated.filter((r) => !inside(a.x, a.y, [r]) && !inside(b.x, b.y, [r]));
  if (segClear(a, b, blockers)) {
    return [a, b];
  }
  // 格子的范围：两个落点和挡路的元器件，四周再多 6 cm
  let x0 = Math.min(a.x, b.x);
  let x1 = Math.max(a.x, b.x);
  let z0 = Math.min(a.y, b.y);
  let z1 = Math.max(a.y, b.y);
  for (const r of blockers) {
    x0 = Math.min(x0, r.x0);
    x1 = Math.max(x1, r.x1);
    z0 = Math.min(z0, r.z0);
    z1 = Math.max(z1, r.z1);
  }
  x0 -= 6;
  z0 -= 6;
  x1 += 6;
  z1 += 6;
  const W = Math.min(MAX_CELLS, Math.ceil((x1 - x0) / CELL) + 1);
  const H = Math.min(MAX_CELLS, Math.ceil((z1 - z0) / CELL) + 1);
  const cx = (x: number) => THREE.MathUtils.clamp(Math.round((x - x0) / CELL), 0, W - 1);
  const cz = (z: number) => THREE.MathUtils.clamp(Math.round((z - z0) / CELL), 0, H - 1);
  const blocked = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      blocked[j * W + i] = inside(x0 + i * CELL, z0 + j * CELL, blockers) ? 1 : 0;
    }
  }
  const start = cz(a.y) * W + cx(a.x);
  const goal = cz(b.y) * W + cx(b.x);
  blocked[start] = 0;
  blocked[goal] = 0;

  // A*：状态是（格子，来的方向），拐弯加代价
  const DIRS = [
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1],
  ] as const;
  const N = W * H * 9;
  const g = new Float32Array(N).fill(Infinity);
  const from = new Int32Array(N).fill(-1);
  const gi = cx(b.x);
  const gj = cz(b.y);
  const hfun = (c: number) => {
    const dx = Math.abs((c % W) - gi);
    const dz = Math.abs(Math.floor(c / W) - gj);
    return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
  };
  // 二叉堆
  const heap: number[] = [];
  const f = new Float32Array(N);
  const push = (s: number) => {
    heap.push(s);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (f[heap[p]] <= f[heap[i]]) {
        break;
      }
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && f[heap[l]] < f[heap[m]]) {
          m = l;
        }
        if (r < heap.length && f[heap[r]] < f[heap[m]]) {
          m = r;
        }
        if (m === i) {
          break;
        }
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  const s0 = start * 9 + 8;
  g[s0] = 0;
  f[s0] = hfun(start);
  push(s0);
  let end = -1;
  let guard = 0;
  while (heap.length && guard++ < 400000) {
    const s = pop();
    const c = Math.floor(s / 9);
    const dPrev = s % 9;
    if (c === goal) {
      end = s;
      break;
    }
    const ci = c % W;
    const cj = Math.floor(c / W);
    for (let d = 0; d < 8; d++) {
      const ni = ci + DIRS[d][0];
      const nj = cj + DIRS[d][1];
      if (ni < 0 || nj < 0 || ni >= W || nj >= H) {
        continue;
      }
      const n = nj * W + ni;
      if (blocked[n]) {
        continue;
      }
      // 斜着走不能切过元器件的角
      if (DIRS[d][0] && DIRS[d][1] && (blocked[cj * W + ni] || blocked[nj * W + ci])) {
        continue;
      }
      const step = DIRS[d][0] && DIRS[d][1] ? Math.SQRT2 : 1;
      const cost = g[s] + step + (dPrev !== 8 && dPrev !== d ? TURN : 0);
      const ns = n * 9 + d;
      if (cost < g[ns]) {
        g[ns] = cost;
        f[ns] = cost + hfun(n);
        from[ns] = s;
        push(ns);
      }
    }
  }
  if (end < 0) {
    return [a, b];
  }
  const cells: THREE.Vector2[] = [];
  for (let s = end; s >= 0; s = from[s]) {
    const c = Math.floor(s / 9);
    cells.push(new THREE.Vector2(x0 + (c % W) * CELL, z0 + Math.floor(c / W) * CELL));
  }
  cells.reverse();
  cells[0] = a.clone();
  cells[cells.length - 1] = b.clone();
  // 拉直：从当前点往后找最远的、中间不碰元器件的点
  const out = [cells[0]];
  let i = 0;
  while (i < cells.length - 1) {
    let j = cells.length - 1;
    while (j > i + 1 && !segClear(cells[i], cells[j], blockers)) {
      j--;
    }
    out.push(cells[j]);
    i = j;
  }
  return out;
};

// 一整根线：接线柱 a 往 aOut 伸出去落地 → 桌面上绕开元器件（依次经过用户加的拐点 via）→ 从 bOut 那边升到接线柱 b。
// b 为桌面上的一个点（接线时跟着指针的那根）时，bOut 传 null，最后一段就停在桌面上
export const routeWire = (
  a: THREE.Vector3,
  aOut: THREE.Vector3,
  b: THREE.Vector3,
  bOut: THREE.Vector3 | null,
  rects: readonly Rect[],
  latA = 0,
  latB = 0,
  via: readonly (readonly [number, number])[] = [],
): THREE.Vector3[] => {
  const la = liftPoints(a, aOut, latA);
  const lb = bOut ? liftPoints(b, bOut, latB).reverse() : [b.clone().setY(WIRE_R)];
  const pa = la[la.length - 1];
  const pb = lb[0];
  // 落地点 → 拐点 1 → 拐点 2 → … → 另一个落地点，每一段各自绕开元器件
  const stops = [new THREE.Vector2(pa.x, pa.z), ...via.map(([x, z]) => new THREE.Vector2(x, z)), new THREE.Vector2(pb.x, pb.z)];
  const path: THREE.Vector2[] = [stops[0]];
  for (let i = 0; i < stops.length - 1; i++) {
    path.push(...tablePath(stops[i], stops[i + 1], rects).slice(1));
  }
  const corners = path.filter((p, i) => i === 0 || p.distanceTo(path[i - 1]) > 0.05).map((p) => new THREE.Vector3(p.x, WIRE_R, p.y));
  // 落地的那一小段方向和桌面上的第一段连起来也要圆滑：把伸出去的方向算进拐角里
  const full = [la[la.length - 2].clone().setY(WIRE_R), ...corners, ...(bOut ? [lb[1].clone().setY(WIRE_R)] : [])];
  // 拐角倒圆：自动绕出来的拐角半径 1 cm；用户加的拐点只倒 0.3 cm，导线才贴着拐点过（作者 2026-11-29：锚点不在导线上）
  const isVia = (p: THREE.Vector3) => via.some(([x, z]) => Math.hypot(p.x - x, p.z - z) < 1e-6);
  const radii = full.map((p) => (isVia(p) ? 0.3 : 1.0));
  const smooth = filletPolyline(full, radii, 0.25).slice(1, bOut ? -1 : undefined);
  const pts = [...la.slice(0, -1), ...smooth, ...lb.slice(1)];
  // 去掉挨得太近的点（CatmullRom 遇到重合的点会出怪弯）
  const clean: THREE.Vector3[] = [];
  for (const p of pts) {
    if (!clean.length || clean[clean.length - 1].distanceTo(p) > 0.05) {
      clean.push(p);
    }
  }
  return clean;
};

// 导线落到桌面的那一点（拐点手柄、吸附用）
export const landing = (p: THREE.Vector3, dir: THREE.Vector3, lateral = 0): THREE.Vector3 => {
  const l = liftPoints(p, dir, lateral);
  return l[l.length - 1];
};
