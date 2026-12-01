// 文档（摆了哪些元器件、怎么接的线）→ 三维场景，再加上电路模拟。
// 改文档的地方只管改数据，然后调 sync()：这里按 id 对上已有的模型，没有的建、多的删、动了的挪。
import * as THREE from 'three';
import {Elem, solve, Solution} from './circuit';
import {createWire, makeMaterials, Materials, Wire, WIRE_R} from './models';
import {landing, Rect, routeWire} from './route';
import {Live, PartData, PartInstance, PARTS} from './parts';
import {COLOR, CURRENT} from './theme';
import {Viewport} from './viewport';

export type TermRef = {part: string; term: string};
// via：用户加的拐点（桌面上的 x、z），导线依次经过它们；color：绝缘皮的颜色（WIRE_COLORS 里的键，不写就是白的）
export type WireData = {id: string; a: TermRef; b: TermRef; via?: [number, number][]; color?: string};

// 导线颜色：白的和课程动画一样；其他几种是实验室里常见的（红、黑常用来分正负极），颜色值是设定的
export const WIRE_COLORS: Readonly<Record<string, {name: string; hex: string}>> = {
  white: {name: '白', hex: '#e9e9e7'},
  red: {name: '红', hex: '#d23b3b'},
  black: {name: '黑', hex: '#2b2b2e'},
  blue: {name: '蓝', hex: '#2f6fd6'},
  yellow: {name: '黄', hex: '#e2b13c'},
};
export type Doc = {v: 1; parts: PartData[]; wires: WireData[]; seq: number};

export const emptyDoc = (): Doc => ({v: 1, parts: [], wires: [], seq: 1});

type PartView = {
  inst: PartInstance;
  kind: string;
  live: Live;
  // 选中时地上的框、接线柱上的圈
  frame: THREE.Mesh;
  rings: Map<string, THREE.Mesh>;
  hits: Map<string, THREE.Mesh>;
  height: number;
  // 模型自己坐标里的范围（不含选中框、接线柱的圈），浮动按钮摆位置用
  box: THREE.Box3;
};

type WireView = {
  wire: Wire;
  color: string;
  skin: THREE.Material;
  key: string;
  // 自动走线的结果（还没加跨线的拱）；finalKey：加了拱以后的路线，没变就不重建
  raw: THREE.Vector3[] | null;
  finalKey: string;
  curve: THREE.CatmullRomCurve3 | null;
  length: number;
  phase: number;
};

const RING_GEO = new THREE.RingGeometry(0.5, 0.68, 32).rotateX(-Math.PI / 2);
const HIT_GEO = new THREE.SphereGeometry(0.75, 12, 8);
const HIT_MAT = new THREE.MeshBasicMaterial({visible: false});
const DOT_GEO = new THREE.SphereGeometry(0.1, 10, 6);
const MAX_DOTS = 4000;
// 电流小亮点：间隔 1.2 cm；1 A 时每秒走 6 cm（按电流开方，小电流也看得出在走），最多每秒 14 cm
const DOT_GAP = 1.2;
const dotSpeed = (amp: number) => Math.min(14, 6 * Math.sqrt(Math.abs(amp)));

export class World {
  doc: Doc = emptyDoc();
  readonly mats: Materials = makeMaterials();
  readonly parts = new Map<string, PartView>();
  readonly wires = new Map<string, WireView>();
  sol: Solution = {volt: new Map(), amp: new Map()};
  showCurrent = true;
  private dirty = true;
  private readonly root = new THREE.Group();
  private readonly ringMat = new THREE.MeshBasicMaterial({color: COLOR.accent, transparent: true, opacity: 0.9, depthTest: false});
  private readonly ringHot = new THREE.MeshBasicMaterial({color: '#ffffff', transparent: true, opacity: 1, depthTest: false});
  private readonly frameMat = new THREE.MeshBasicMaterial({color: COLOR.accent, transparent: true, opacity: 0.85, depthWrite: false});
  private readonly wireSel: THREE.MeshPhysicalMaterial;
  private readonly dots: THREE.InstancedMesh;
  // 正在接的那根线（跟着手指 / 鼠标）
  private readonly ghost: Wire;
  private ghostKey = '';

  constructor(private readonly view: Viewport) {
    view.scene.add(this.root);
    this.wireSel = (this.mats.insulation as THREE.MeshPhysicalMaterial).clone();
    this.wireSel.color.set(COLOR.accent);
    this.wireSel.emissive.set(COLOR.accent);
    this.wireSel.emissiveIntensity = 0.25;
    const dotMat = new THREE.MeshBasicMaterial({color: new THREE.Color(CURRENT).multiplyScalar(2.2), toneMapped: false});
    this.dots = new THREE.InstancedMesh(DOT_GEO, dotMat, MAX_DOTS);
    this.dots.count = 0;
    this.dots.frustumCulled = false;
    // 电流小亮点不加辉光：试过（2026-11-29），一屏几百个亮点的光晕叠在一起，导线周围一大片绿雾，网格都染绿了
    this.root.add(this.dots);
    this.ghost = createWire(this.mats);
    this.ghost.group.visible = false;
    this.root.add(this.ghost.group);
  }

  partById(id: string): PartData | undefined {
    return this.doc.parts.find((p) => p.id === id);
  }

  termWorld(ref: TermRef): THREE.Vector3 | null {
    const v = this.parts.get(ref.part);
    const t = v?.inst.terms[ref.term];
    if (!v || !t) {
      return null;
    }
    v.inst.group.updateMatrixWorld(true);
    return v.inst.group.localToWorld(t.clone());
  }

  markDirty(): void {
    this.dirty = true;
  }

  // 让场景和文档一致
  sync(): void {
    const seen = new Set<string>();
    for (const d of this.doc.parts) {
      seen.add(d.id);
      let v = this.parts.get(d.id);
      if (v && v.kind !== d.kind) {
        this.removePart(d.id);
        v = undefined;
      }
      if (!v) {
        v = this.addPart(d);
      }
      v.inst.group.position.set(d.x, 0, d.z);
      v.inst.group.rotation.y = (-d.rot * Math.PI) / 2;
    }
    for (const id of [...this.parts.keys()]) {
      if (!seen.has(id)) {
        this.removePart(id);
      }
    }
    // 两头接的元器件没了的线，从文档里去掉
    this.doc.wires = this.doc.wires.filter((w) => this.parts.get(w.a.part)?.inst.terms[w.a.term] && this.parts.get(w.b.part)?.inst.terms[w.b.term]);
    this.rects = this.obstacles();
    this.rectsKey = this.rects.map((r) => `${r.x0.toFixed(2)},${r.z0.toFixed(2)},${r.x1.toFixed(2)},${r.z1.toFixed(2)}`).join(';');
    const wseen = new Set<string>();
    for (const w of this.doc.wires) {
      wseen.add(w.id);
      let v = this.wires.get(w.id);
      const color = w.color && WIRE_COLORS[w.color] ? w.color : 'white';
      if (v && v.color !== color) {
        // 换颜色：导线的材质在建的时候定了，重建一根
        v.wire.dispose();
        this.root.remove(v.wire.group);
        this.wires.delete(w.id);
        v = undefined;
      }
      if (!v) {
        const skin = this.skin(color);
        const wire = createWire(this.mats, skin);
        this.root.add(wire.group);
        v = {wire, color, skin, key: '', raw: null, finalKey: '', curve: null, length: 0, phase: 0};
        this.wires.set(w.id, v);
      }
      this.routeWire(w, v);
    }
    this.bridgeAll();
    this.orientJunctions();
    for (const [id, v] of [...this.wires]) {
      if (!wseen.has(id)) {
        v.wire.dispose();
        this.root.remove(v.wire.group);
        this.wires.delete(id);
      }
    }
    this.dirty = true;
    // 重新走过线的导线是新建的网格，选中的样子要再套一次
    if (this.lastHL) {
      this.highlight(...this.lastHL);
    }
  }

  private readonly skins = new Map<string, THREE.Material>();
  private skin(color: string): THREE.Material {
    if (color === 'white') {
      return this.mats.insulation;
    }
    let m = this.skins.get(color);
    if (!m) {
      const x = (this.mats.insulation as THREE.MeshPhysicalMaterial).clone();
      x.color.set(WIRE_COLORS[color].hex);
      m = x;
      this.skins.set(color, m);
      this.view.applyEnv(new THREE.Mesh(undefined, m));
    }
    return m;
  }

  private addPart(d: PartData): PartView {
    const def = PARTS[d.kind];
    const inst = def.create(this.mats);
    inst.group.userData.partId = d.id;
    // 地上的框：照模型的大小留 0.6 cm 的边
    inst.group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(inst.group);
    const w = box.max.x - box.min.x + 1.2;
    const dpt = box.max.z - box.min.z + 1.2;
    const frame = new THREE.Mesh(frameGeometry(w, dpt), this.frameMat);
    frame.position.set((box.max.x + box.min.x) / 2, 0.01, (box.max.z + box.min.z) / 2);
    frame.visible = false;
    frame.renderOrder = 1;
    inst.group.add(frame);
    const rings = new Map<string, THREE.Mesh>();
    const hits = new Map<string, THREE.Mesh>();
    for (const [k, p] of Object.entries(inst.terms)) {
      const ring = new THREE.Mesh(RING_GEO, this.ringMat);
      ring.position.copy(p).setY(p.y + 0.75);
      ring.renderOrder = 10;
      ring.visible = false;
      inst.group.add(ring);
      rings.set(k, ring);
      const hit = new THREE.Mesh(HIT_GEO, HIT_MAT);
      hit.position.copy(p).setY(p.y + 0.2);
      hit.userData.term = k;
      inst.group.add(hit);
      hits.set(k, hit);
    }
    this.root.add(inst.group);
    this.view.applyEnv(inst.group);
    const live: Live = {arm: d.kind === 'switch' && d.props.closed ? 1 : 0, target: 0, glow: 0, warn: ''};
    const v: PartView = {inst, kind: d.kind, live, frame, rings, hits, height: box.max.y, box};
    this.parts.set(d.id, v);
    return v;
  }

  private removePart(id: string): void {
    const v = this.parts.get(id);
    if (!v) {
      return;
    }
    v.inst.dispose();
    v.frame.geometry.dispose();
    this.root.remove(v.inst.group);
    v.inst.group.traverse((o) => {
      if (o instanceof THREE.Mesh && o.geometry !== RING_GEO && o.geometry !== HIT_GEO) {
        o.geometry.dispose();
      }
    });
    this.parts.delete(id);
  }

  // 接线柱往元器件外面的哪个方向伸（世界坐标的水平方向）：接线柱离哪条边近就往哪边
  termOut(ref: TermRef): THREE.Vector3 {
    const v = this.parts.get(ref.part);
    const t = v?.inst.terms[ref.term];
    if (!v || !t) {
      return new THREE.Vector3(1, 0, 0);
    }
    const c = v.box.getCenter(new THREE.Vector3());
    const half = v.box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    const dx = half.x - Math.abs(t.x - c.x);
    const dz = half.z - Math.abs(t.z - c.z);
    const local = dx <= dz ? new THREE.Vector3(Math.sign(t.x - c.x) || 1, 0, 0) : new THREE.Vector3(0, 0, Math.sign(t.z - c.z) || 1);
    v.inst.group.updateMatrixWorld(true);
    return local.transformDirection(v.inst.group.matrixWorld).setY(0).normalize();
  }

  isJunction(id: string): boolean {
    return this.partById(id)?.kind === 'junction';
  }

  // 每个元器件在桌面上占的地方（世界坐标的长方形；元器件只转 90° 的整数倍，所以就是转过的范围）。连接点不挡路
  private obstacles(): Rect[] {
    return [...this.parts.keys()].filter((id) => !this.isJunction(id)).map((id) => this.partRect(id)!).filter(Boolean);
  }

  private rects: Rect[] = [];
  private rectsKey = '';

  // 一个接线柱上接了两根线：两根线落地的地方往两边错开（连接点上不错开：线头都绕在接头上）
  private lateral(w: WireData, end: 'a' | 'b'): number {
    const t = w[end];
    if (this.isJunction(t.part)) {
      return 0;
    }
    const on = this.doc.wires.filter((x) => (x.a.part === t.part && x.a.term === t.term) || (x.b.part === t.part && x.b.term === t.term));
    if (on.length < 2) {
      return 0;
    }
    return on.indexOf(w) === 0 ? -0.3 : 0.3;
  }

  // 导线这一头往哪个方向伸出去：接线柱按元器件的边（termOut）；连接点朝着这根线接下来要去的地方（第一个拐点，或者另一头）
  endOut(w: WireData, end: 'a' | 'b'): THREE.Vector3 {
    const t = w[end];
    if (!this.isJunction(t.part)) {
      return this.termOut(t);
    }
    const p = this.termWorld(t);
    const via = w.via ?? [];
    const nv = end === 'a' ? via[0] : via[via.length - 1];
    const other = nv ? new THREE.Vector3(nv[0], 0, nv[1]) : this.termWorld(end === 'a' ? w.b : w.a);
    const d = other && p ? other.clone().sub(p).setY(0) : new THREE.Vector3(1, 0, 0);
    return d.lengthSq() > 1e-6 ? d.normalize() : new THREE.Vector3(1, 0, 0);
  }

  private endLat(w: WireData, end: 'a' | 'b'): number {
    return end === 'a' ? this.lateral(w, 'a') : -this.lateral(w, 'b');
  }

  private routeWire(w: WireData, v: WireView): void {
    const a = this.termWorld(w.a);
    const b = this.termWorld(w.b);
    if (!a || !b) {
      return;
    }
    const la = this.endLat(w, 'a');
    const lb = this.endLat(w, 'b');
    const oa = this.endOut(w, 'a');
    const ob = this.endOut(w, 'b');
    // 元器件挪了，所有导线都要重新绕（别的元器件可能挡到了路上）
    const key =
      [a, b, oa, ob].map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)}`).join('|') + `|${la}|${lb}|${JSON.stringify(w.via ?? [])}|${this.rectsKey}`;
    if (key === v.key && v.raw) {
      return;
    }
    v.key = key;
    v.raw = routeWire(a, oa, b, ob, this.rects, la, lb, w.via ?? []);
  }

  // 跨线（作者 2026-11-29："线和线的交叉应该有越过"）：导线按接的先后，后接的那根在和先接的交叉的地方拱起来越过去。
  // 拱高 = 两根线的直径再加 0.06 cm，拱宽 1.8 cm（余弦平方的形状，两头和桌面接得平）。只看贴着桌面的那几段；
  // 两根线在同一个连接点上碰头的地方不算交叉
  private bridgeAll(): void {
    const H = 4 * WIRE_R + 0.06;
    const HALF = 0.9;
    const onTable = (p: THREE.Vector3) => p.y < WIRE_R + 0.03;
    const done: {w: WireData; pts: THREE.Vector3[]}[] = [];
    for (const w of this.doc.wires) {
      const v = this.wires.get(w.id);
      if (!v?.raw) {
        continue;
      }
      const pts = v.raw.map((p) => p.clone());
      // 沿导线的水平长度
      const s: number[] = [0];
      for (let i = 1; i < pts.length; i++) {
        s.push(s[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
      }
      const shared = new Set([w.a, w.b].filter((t) => this.isJunction(t.part)).map((t) => t.part));
      const crossings: number[] = [];
      for (const o of done) {
        const joint = [o.w.a, o.w.b].filter((t) => shared.has(t.part)).map((t) => this.termWorld(t)!);
        const q = o.pts;
        for (let i = 0; i < pts.length - 1; i++) {
          if (!onTable(pts[i]) || !onTable(pts[i + 1])) {
            continue;
          }
          for (let k = 0; k < q.length - 1; k++) {
            if (!onTable(q[k]) || !onTable(q[k + 1])) {
              continue;
            }
            const t = segX(pts[i], pts[i + 1], q[k], q[k + 1]);
            if (t === null) {
              continue;
            }
            const x = pts[i].x + (pts[i + 1].x - pts[i].x) * t;
            const z = pts[i].z + (pts[i + 1].z - pts[i].z) * t;
            if (joint.some((j) => Math.hypot(j.x - x, j.z - z) < 1.6)) {
              continue;
            }
            crossings.push(s[i] + (s[i + 1] - s[i]) * t);
          }
        }
      }
      for (const c of crossings) {
        for (let i = 0; i < pts.length; i++) {
          const d = Math.abs(s[i] - c);
          if (d < HALF) {
            const k = Math.cos((Math.PI * d) / (2 * HALF)) ** 2;
            pts[i].y = Math.max(pts[i].y, WIRE_R + (H - WIRE_R) * k);
          }
        }
      }
      // 拱的地方点要够密，CatmullRom 才拱得圆：拱的范围里每 0.15 cm 补一个点
      const dense = crossings.length ? densify(pts, s, crossings, HALF) : pts;
      done.push({w, pts});
      const fk = dense.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)}`).join(';');
      if (fk !== v.finalKey) {
        v.finalKey = fk;
        const ends = {a: this.isJunction(w.a.part) ? ('free' as const) : ('post' as const), b: this.isJunction(w.b.part) ? ('free' as const) : ('post' as const)};
        v.wire.setPath(dense, ends);
        v.curve = new THREE.CatmullRomCurve3(dense, false, 'centripetal');
        v.length = v.curve.getLength();
        v.wire.group.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.userData.wireId = w.id;
          }
        });
      }
    }
  }

  // 连接点上的接头：铜线绕的方向跟着接在上面的第一根线（一般是干线）
  private orientJunctions(): void {
    for (const d of this.doc.parts) {
      if (d.kind !== 'junction') {
        continue;
      }
      const w = this.doc.wires.find((x) => x.a.part === d.id || x.b.part === d.id);
      const inst = this.parts.get(d.id)?.inst;
      if (w && inst?.setDir) {
        inst.group.updateMatrixWorld(true);
        inst.setDir(this.endOut(w, w.a.part === d.id ? 'a' : 'b'));
      }
    }
  }

  // 导线上离 p 最近的点（u：沿导线的比例 0–1）
  nearestOnWire(id: string, p: THREE.Vector3): {u: number; p: THREE.Vector3} | null {
    const v = this.wires.get(id);
    if (!v?.curve) {
      return null;
    }
    let best = {u: 0, d: Infinity};
    const N = 400;
    const q = new THREE.Vector3();
    for (let i = 0; i <= N; i++) {
      v.curve.getPointAt(i / N, q);
      const d = Math.hypot(q.x - p.x, q.z - p.z);
      if (d < best.d) {
        best = {u: i / N, d};
      }
    }
    return {u: best.u, p: v.curve.getPointAt(best.u)};
  }

  // 选中导线时的手柄（作者 2026-11-29："锚点不是一直在导线上的"）：都放在导线实际经过的地方——
  // 拐点手柄在导线上离这个拐点最近的点，+ 在相邻两个点（落地点、拐点）之间那一段导线的中点（按导线的长度算）
  wireHandles(id: string): {via: THREE.Vector3[]; add: THREE.Vector3[]} | null {
    const w = this.doc.wires.find((x) => x.id === id);
    const v = this.wires.get(id);
    const an = this.wireAnchors(id);
    if (!w || !v?.curve || !an) {
      return null;
    }
    const N = 600;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= N; i++) {
      pts.push(v.curve.getPointAt(i / N));
    }
    const stops = [[an.landA.x, an.landA.z], ...an.via, [an.landB.x, an.landB.z]];
    // 依次找每个点在导线上的位置（只往后找，导线自己绕回来时不会找错）
    const idx: number[] = [];
    let from = 0;
    for (const [x, z] of stops) {
      let bi = from;
      let bd = Infinity;
      for (let i = from; i <= N; i++) {
        const d = Math.hypot(pts[i].x - x, pts[i].z - z);
        if (d < bd) {
          bd = d;
          bi = i;
        }
      }
      idx.push(bi);
      from = bi;
    }
    return {
      via: idx.slice(1, -1).map((i) => pts[i]),
      add: idx.slice(0, -1).map((i, k) => pts[Math.round((i + idx[k + 1]) / 2)]),
    };
  }

  // 接线时跟着指针走的那根线；to 为 null 就藏起来
  setGhost(from: TermRef | THREE.Vector3 | null, to: THREE.Vector3 | null): void {
    const a = from instanceof THREE.Vector3 ? from.clone().setY(WIRE_R) : from ? this.termWorld(from) : null;
    if (!a || !to) {
      this.ghost.group.visible = false;
      this.ghostKey = '';
      return;
    }
    const key = `${a.toArray().join()}|${to.x.toFixed(2)},${to.z.toFixed(2)}`;
    if (key !== this.ghostKey) {
      this.ghostKey = key;
      const end = to.clone().setY(Math.max(to.y, WIRE_R));
      if (a.distanceTo(end) > 0.6) {
        const out = from instanceof THREE.Vector3 ? end.clone().sub(a).setY(0).normalize() : this.isJunction(from!.part) ? end.clone().sub(a).setY(0).normalize() : this.termOut(from!);
        const isPost = !(from instanceof THREE.Vector3) && !this.isJunction(from!.part);
        this.ghost.setPath(routeWire(a, out, end, null, this.rects), {a: isPost ? 'post' : 'free', b: 'free'});
        this.ghost.group.visible = true;
      } else {
        this.ghost.group.visible = false;
      }
    }
  }

  // 选中、接线时的样子
  private lastHL: [{part?: string; wire?: string} | null, boolean, TermRef | null] | null = null;
  highlight(sel: {part?: string; wire?: string} | null, showRings: boolean, hot: TermRef | null): void {
    this.lastHL = [sel, showRings, hot];
    for (const [id, v] of this.parts) {
      v.frame.visible = sel?.part === id;
      for (const [k, r] of v.rings) {
        const isHot = hot?.part === id && hot.term === k;
        // 选中元器件时不显示圈（作者 2026-11-29：没有意义）；只在接线时、指针指到接线柱上时显示
        r.visible = showRings || isHot;
        r.material = isHot ? this.ringHot : this.ringMat;
        r.scale.setScalar(isHot ? 1.25 : 1);
      }
    }
    for (const [id, v] of this.wires) {
      const on = sel?.wire === id;
      v.wire.group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          if (on && o.material === v.skin) {
            o.material = this.wireSel;
          } else if (!on && o.material === this.wireSel) {
            o.material = v.skin;
          }
        }
      });
    }
  }

  // 一根导线在桌面上的几个关键点：两头的落地点、中间用户加的拐点（拐点手柄、吸附用）
  wireAnchors(id: string): {landA: THREE.Vector3; landB: THREE.Vector3; via: [number, number][]} | null {
    const w = this.doc.wires.find((x) => x.id === id);
    if (!w) {
      return null;
    }
    const a = this.termWorld(w.a);
    const b = this.termWorld(w.b);
    if (!a || !b) {
      return null;
    }
    return {landA: landing(a, this.endOut(w, 'a'), this.endLat(w, 'a')), landB: landing(b, this.endOut(w, 'b'), this.endLat(w, 'b')), via: w.via ?? []};
  }

  // 元器件在桌面上占的长方形（世界坐标）
  partRect(id: string): Rect | null {
    const v = this.parts.get(id);
    if (!v) {
      return null;
    }
    v.inst.group.updateMatrixWorld(true);
    const r = {x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity};
    for (const x of [v.box.min.x, v.box.max.x]) {
      for (const z of [v.box.min.z, v.box.max.z]) {
        const p = v.inst.group.localToWorld(new THREE.Vector3(x, 0, z));
        r.x0 = Math.min(r.x0, p.x);
        r.x1 = Math.max(r.x1, p.x);
        r.z0 = Math.min(r.z0, p.z);
        r.z1 = Math.max(r.z1, p.z);
      }
    }
    return r;
  }

  // 对齐的辅助线（桌面上的粉色虚线），每条是 [x0, z0, x1, z1]
  private guides: THREE.LineSegments | null = null;
  setGuides(segs: readonly (readonly [number, number, number, number])[]): void {
    if (this.guides) {
      this.guides.geometry.dispose();
      this.root.remove(this.guides);
      this.guides = null;
    }
    if (!segs.length) {
      return;
    }
    const pos: number[] = [];
    for (const [x0, z0, x1, z1] of segs) {
      pos.push(x0, 0.03, z0, x1, 0.03, z1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.guides = new THREE.LineSegments(g, this.guideMat);
    this.guides.computeLineDistances();
    this.guides.renderOrder = 20;
    this.guides.frustumCulled = false;
    this.root.add(this.guides);
  }
  private readonly guideMat = new THREE.LineDashedMaterial({color: COLOR.accent, dashSize: 0.5, gapSize: 0.35, transparent: true, opacity: 0.95, depthTest: false});

  pickables(): THREE.Object3D[] {
    return [...[...this.parts.values()].map((v) => v.inst.group), ...[...this.wires.values()].map((v) => v.wire.group)];
  }

  // 全部元器件占的范围（镜头对准用）
  bounds(): THREE.Box3 {
    const b = new THREE.Box3();
    for (const id of this.parts.keys()) {
      b.union(this.partBounds(id));
    }
    return b;
  }

  // 一个元器件占的范围（聚焦用）
  partBounds(id: string): THREE.Box3 {
    const v = this.parts.get(id);
    const b = new THREE.Box3();
    if (v) {
      const shown = v.frame.visible;
      v.frame.visible = false;
      const rings = [...v.rings.values()].map((r) => [r, r.visible] as const);
      rings.forEach(([r]) => (r.visible = false));
      b.setFromObject(v.inst.group, true);
      v.frame.visible = shown;
      rings.forEach(([r, vis]) => (r.visible = vis));
    }
    return b;
  }

  // 元器件在屏幕上占的范围（模型范围的 8 个角投到画布上）；有角在镜头后面返回 null
  partScreenBox(id: string): {x0: number; y0: number; x1: number; y1: number} | null {
    const v = this.parts.get(id);
    if (!v) {
      return null;
    }
    v.inst.group.updateMatrixWorld(true);
    const r = {x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity};
    const {min, max} = v.box;
    for (const x of [min.x, max.x]) {
      for (const y of [min.y, max.y]) {
        for (const z of [min.z, max.z]) {
          const p = this.view.project(v.inst.group.localToWorld(new THREE.Vector3(x, y, z)));
          if (!p) {
            return null;
          }
          r.x0 = Math.min(r.x0, p.x);
          r.x1 = Math.max(r.x1, p.x);
          r.y0 = Math.min(r.y0, p.y);
          r.y1 = Math.max(r.y1, p.y);
        }
      }
    }
    return r;
  }

  partHeight(id: string): number {
    return this.parts.get(id)?.height ?? 2;
  }

  // 电路里的全部元件
  private elems(): Elem[] {
    const out: Elem[] = [];
    for (const d of this.doc.parts) {
      const v = this.parts.get(d.id);
      if (v) {
        out.push(...PARTS[d.kind].elems(d, v.live));
      }
    }
    // 导线也当成一个很小的电阻（0.01 Ω），这样每根线上的电流都算得出来（电流小亮点要用）
    for (const w of this.doc.wires) {
      out.push({t: 'R', a: `${w.a.part}:${w.a.term}`, b: `${w.b.part}:${w.b.term}`, r: 0.01, tag: `w:${w.id}`});
    }
    return out;
  }

  private resolve(): void {
    this.sol = solve(this.elems());
    const c = this.ctx();
    for (const d of this.doc.parts) {
      const v = this.parts.get(d.id);
      if (v) {
        PARTS[d.kind].react?.(d, v.live, c);
      }
    }
    this.dirty = false;
  }

  ctx() {
    return {amp: (t: string) => this.sol.amp.get(t) ?? 0, volt: (n: string) => this.sol.volt.get(n) ?? 0};
  }

  // 每一帧：按 1 毫秒一步推进继电器的衔铁（触点翻过去就重算电路），再更新模型的样子、电流的小亮点
  step(dt: number): void {
    dt = Math.min(dt, 0.1);
    if (this.dirty) {
      this.resolve();
    }
    const STEP = 0.001;
    let solves = 0;
    for (let t = 0; t < dt && solves < 60; t += STEP) {
      let flipped = false;
      for (const d of this.doc.parts) {
        if (d.kind !== 'relay') {
          continue;
        }
        const live = this.parts.get(d.id)?.live;
        if (!live) {
          continue;
        }
        const before = live.arm >= 0.5;
        const speed = STEP / (Number(d.props.t) / 1000);
        live.arm = live.arm < live.target ? Math.min(live.target, live.arm + speed) : Math.max(live.target, live.arm - speed);
        if (before !== live.arm >= 0.5) {
          flipped = true;
        }
      }
      if (flipped) {
        this.resolve();
        solves++;
      }
    }
    for (const d of this.doc.parts) {
      const v = this.parts.get(d.id);
      v?.inst.show(d, v.live, dt);
    }
    this.updateDots(dt);
  }

  private updateDots(dt: number): void {
    let n = 0;
    if (this.showCurrent) {
      const m = new THREE.Matrix4();
      const p = new THREE.Vector3();
      for (const [id, v] of this.wires) {
        const amp = this.sol.amp.get(`w:${id}`) ?? 0;
        if (!v.curve || Math.abs(amp) < 1e-3 || v.length < 0.5) {
          continue;
        }
        // 电流从 a 流向 b 为正（导线的电阻按 a → b 记的）；小亮点按电流的方向走（正电荷的方向，课本的约定）
        v.phase = (v.phase + Math.sign(amp) * dotSpeed(amp) * dt) % DOT_GAP;
        const count = Math.floor(v.length / DOT_GAP);
        for (let i = 0; i < count && n < MAX_DOTS; i++) {
          let s = i * DOT_GAP + v.phase;
          s = ((s % v.length) + v.length) % v.length;
          v.curve.getPointAt(s / v.length, p);
          m.makeTranslation(p.x, p.y + WIRE_R * 0.9, p.z);
          this.dots.setMatrixAt(n++, m);
        }
      }
    }
    this.dots.count = n;
    this.dots.instanceMatrix.needsUpdate = true;
  }
}

// 圆角矩形的框（地上一圈细边）
const frameGeometry = (w: number, d: number): THREE.ShapeGeometry => {
  const rr = (s: THREE.Shape | THREE.Path, hw: number, hd: number, r: number) => {
    s.moveTo(-hw + r, -hd);
    s.lineTo(hw - r, -hd);
    s.quadraticCurveTo(hw, -hd, hw, -hd + r);
    s.lineTo(hw, hd - r);
    s.quadraticCurveTo(hw, hd, hw - r, hd);
    s.lineTo(-hw + r, hd);
    s.quadraticCurveTo(-hw, hd, -hw, hd - r);
    s.lineTo(-hw, -hd + r);
    s.quadraticCurveTo(-hw, -hd, -hw + r, -hd);
  };
  const outer = new THREE.Shape();
  rr(outer, w / 2, d / 2, 0.6);
  const hole = new THREE.Path();
  rr(hole, w / 2 - 0.12, d / 2 - 0.12, 0.5);
  outer.holes.push(hole);
  return new THREE.ShapeGeometry(outer, 8).rotateX(-Math.PI / 2);
};

// 两条水平线段（只看 x、z）相交：返回在第一条上的比例 t（0–1），不相交返回 null
const segX = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3): number | null => {
  const rx = b.x - a.x;
  const rz = b.z - a.z;
  const sx = d.x - c.x;
  const sz = d.z - c.z;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) {
    return null;
  }
  const t = ((c.x - a.x) * sz - (c.z - a.z) * sx) / den;
  const u = ((c.x - a.x) * rz - (c.z - a.z) * rx) / den;
  return t > 0 && t < 1 && u > 0 && u < 1 ? t : null;
};

// 拱的范围里补点：相邻两点之间如果在拱的范围里、又隔得比 0.15 远，中间插点（高度按同一个拱算）
const densify = (pts: THREE.Vector3[], s: number[], crossings: number[], half: number): THREE.Vector3[] => {
  const H = 4 * WIRE_R + 0.06;
  const yAt = (si: number, base: number) => {
    let y = base;
    for (const c of crossings) {
      const d = Math.abs(si - c);
      if (d < half) {
        y = Math.max(y, WIRE_R + (H - WIRE_R) * Math.cos((Math.PI * d) / (2 * half)) ** 2);
      }
    }
    return y;
  };
  const out: THREE.Vector3[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const near = crossings.some((c) => Math.max(s[i - 1], s[i]) > c - half - 0.2 && Math.min(s[i - 1], s[i]) < c + half + 0.2);
    const n = near ? Math.floor((s[i] - s[i - 1]) / 0.15) : 0;
    for (let k = 1; k < n; k++) {
      const t = k / n;
      const p = pts[i - 1].clone().lerp(pts[i], t);
      const si = s[i - 1] + (s[i] - s[i - 1]) * t;
      p.y = yAt(si, Math.min(pts[i - 1].y, pts[i].y) < WIRE_R + 0.03 ? WIRE_R : p.y);
      out.push(p);
    }
    out.push(pts[i]);
  }
  return out;
};
