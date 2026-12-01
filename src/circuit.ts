// 直流电路求解：节点电压法（改进节点分析的简化版）。
// 元件只有两种：电阻（灯丝、线圈、合上的开关和触点、导线）和带内阻的电源（换成诺顿等效：电流源并一个电导，不用多加方程）。
// 每个节点对地接一个极小的电导（GMIN），没接电源的孤立部分电压为 0，矩阵也不会奇异。
// 什么时候算：电路的连接变了（加、删、接线、开关、继电器触点翻过去）才重算一次，不是每帧都算。

export type Elem =
  | {readonly t: 'R'; readonly a: string; readonly b: string; readonly r: number; readonly tag: string}
  | {readonly t: 'V'; readonly p: string; readonly n: string; readonly v: number; readonly r: number; readonly tag: string};

export type Solution = {
  // 节点（接线柱）电压，伏
  readonly volt: ReadonlyMap<string, number>;
  // 每个元件的电流（安）：电阻从 a 流到 b 为正；电源从正极流出为正
  readonly amp: ReadonlyMap<string, number>;
};

const GMIN = 1e-9;

export const solve = (elems: readonly Elem[]): Solution => {
  const index = new Map<string, number>();
  const node = (k: string) => {
    let i = index.get(k);
    if (i === undefined) {
      i = index.size;
      index.set(k, i);
    }
    return i;
  };
  for (const e of elems) {
    if (e.t === 'R') {
      node(e.a);
      node(e.b);
    } else {
      node(e.p);
      node(e.n);
    }
  }
  const n = index.size;
  const G = Array.from({length: n}, () => new Float64Array(n));
  const I = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    G[i][i] += GMIN;
  }
  const stamp = (a: number, b: number, g: number) => {
    G[a][a] += g;
    G[b][b] += g;
    G[a][b] -= g;
    G[b][a] -= g;
  };
  for (const e of elems) {
    if (e.t === 'R') {
      stamp(node(e.a), node(e.b), 1 / e.r);
    } else {
      const p = node(e.p);
      const q = node(e.n);
      const g = 1 / e.r;
      stamp(p, q, g);
      // 诺顿等效的电流源：从负极流进、正极流出
      I[p] += e.v * g;
      I[q] -= e.v * g;
    }
  }
  const x = gauss(G, I);
  const volt = new Map<string, number>();
  for (const [k, i] of index) {
    volt.set(k, x[i]);
  }
  const amp = new Map<string, number>();
  for (const e of elems) {
    if (e.t === 'R') {
      amp.set(e.tag, (x[node(e.a)] - x[node(e.b)]) / e.r);
    } else {
      // 内阻上的压降 = 电动势 − 端电压
      amp.set(e.tag, (e.v - (x[node(e.p)] - x[node(e.n)])) / e.r);
    }
  }
  return {volt, amp};
};

// 高斯消元（列主元），解 A x = b；A、b 会被改掉
const gauss = (A: Float64Array[], b: Float64Array): Float64Array => {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) {
      if (Math.abs(A[r][c]) > Math.abs(A[p][c])) {
        p = r;
      }
    }
    if (p !== c) {
      [A[p], A[c]] = [A[c], A[p]];
      [b[p], b[c]] = [b[c], b[p]];
    }
    const d = A[c][c];
    if (Math.abs(d) < 1e-300) {
      continue;
    }
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / d;
      if (f === 0) {
        continue;
      }
      const row = A[r];
      const top = A[c];
      for (let k = c; k < n; k++) {
        row[k] -= f * top[k];
      }
      b[r] -= f * b[c];
    }
  }
  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) {
      s -= A[r][k] * x[k];
    }
    x[r] = Math.abs(A[r][r]) < 1e-300 ? 0 : s / A[r][r];
  }
  return x;
};
