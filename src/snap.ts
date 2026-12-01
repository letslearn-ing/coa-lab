// 吸附和对齐的辅助线（作者 2026-11-29："为了方便用户布局，应该给元器件以及导线做吸附的功能，最好是能出现对应的辅助线……
// 吸附功能应该可以打开和关闭……默认开启"）。
// 做法：先看挪动的东西（在指针真正所在的位置上）身上的几个"特征"（元器件：占地范围的左右边、中线，前后边、中线，接线柱；
// 导线的拐点：它自己）和别的东西的特征在 x、z 方向上差多少，差得最少、又在阈值以内的那一对对齐（两个方向各自对齐），
// 对上的那一对画一条辅助线（从一个延到另一个，两头各多出 1 cm）；哪个方向没有能对齐的，那个方向才吸到 0.5 cm 的网格。
// （先吸网格再对齐不行：网格一步 0.5 cm 会把东西推出对齐的范围，2026-11-29 检查时查出来的。）
// 阈值跟着镜头远近变：一屏宽的 1.2%（至少 0.3 cm），离得远时手抖一点也吸得住，拉近了可以细调。

export const GRID = 0.5;

// 一个特征：x、z 坐标；ext 是它在另一个方向上的范围（画辅助线用：x 对齐时画竖线，竖线从 ext 的小端到大端）
export type Feature = {x: number; z: number; zExt: [number, number]; xExt: [number, number]};

export type SnapResult = {dx: number; dz: number; guides: [number, number, number, number][]};

const best = (moving: readonly number[], fixed: readonly number[], tol: number): {d: number; m: number; f: number} | null => {
  let r: {d: number; m: number; f: number} | null = null;
  for (const m of moving) {
    for (const f of fixed) {
      const d = f - m;
      if (Math.abs(d) <= tol && (!r || Math.abs(d) < Math.abs(r.d))) {
        r = {d, m, f};
      }
    }
  }
  return r;
};

// moving：挪动的东西在"吸网格以后"的位置上的特征；fixed：别的东西的特征
export const align = (moving: readonly Feature[], fixed: readonly Feature[], tol: number): SnapResult => {
  const bx = best(
    moving.map((f) => f.x),
    fixed.map((f) => f.x),
    tol,
  );
  const bz = best(
    moving.map((f) => f.z),
    fixed.map((f) => f.z),
    tol,
  );
  const guides: [number, number, number, number][] = [];
  const dx = bx?.d ?? 0;
  const dz = bz?.d ?? 0;
  if (bx) {
    // 竖着的辅助线 x = f：把对上的两边在 z 方向的范围连起来
    const a = fixed.filter((f) => Math.abs(f.x - bx.f) < 1e-6);
    const b = moving.filter((f) => Math.abs(f.x - bx.m) < 1e-6);
    const zs = [...a.flatMap((f) => f.zExt), ...b.flatMap((f) => f.zExt.map((z) => z + dz))];
    guides.push([bx.f, Math.min(...zs) - 1, bx.f, Math.max(...zs) + 1]);
  }
  if (bz) {
    const a = fixed.filter((f) => Math.abs(f.z - bz.f) < 1e-6);
    const b = moving.filter((f) => Math.abs(f.z - bz.m) < 1e-6);
    const xs = [...a.flatMap((f) => f.xExt), ...b.flatMap((f) => f.xExt.map((x) => x + dx))];
    guides.push([Math.min(...xs) - 1, bz.f, Math.max(...xs) + 1, bz.f]);
  }
  return {dx, dz, guides};
};

// 一个长方形的特征：左边、中线、右边（x），后边、中线、前边（z）
export const rectFeatures = (r: {x0: number; z0: number; x1: number; z1: number}): Feature[] => {
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;
  const xe: [number, number] = [r.x0, r.x1];
  const ze: [number, number] = [r.z0, r.z1];
  return [
    {x: r.x0, z: cz, zExt: ze, xExt: xe},
    {x: cx, z: cz, zExt: ze, xExt: xe},
    {x: r.x1, z: cz, zExt: ze, xExt: xe},
    {x: cx, z: r.z0, zExt: ze, xExt: xe},
    {x: cx, z: r.z1, zExt: ze, xExt: xe},
  ];
};

export const pointFeature = (x: number, z: number): Feature => ({x, z, zExt: [z, z], xExt: [x, x]});

// 对齐优先、没对上的方向吸网格。moving 是在原始位置 (x, z) 上的特征，返回新的位置和辅助线
export const snapMove = (x: number, z: number, moving: readonly Feature[], fixed: readonly Feature[], tol: number): {x: number; z: number; guides: [number, number, number, number][]} => {
  const res = align(moving, fixed, tol);
  const hasX = res.guides.some((g) => g[0] === g[2]);
  const hasZ = res.guides.some((g) => g[1] === g[3]);
  return {
    x: hasX ? x + res.dx : Math.round(x / GRID) * GRID,
    z: hasZ ? z + res.dz : Math.round(z / GRID) * GRID,
    guides: res.guides,
  };
};
