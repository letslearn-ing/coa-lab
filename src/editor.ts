// 编辑：放、挪、转、删元器件，接线、删线，合上开关，撤销 / 重做；画布上的指针操作。
// 操作习惯照常见的电路软件：
//   - 从左边的元器件栏拖到画布上（或者点一下，放在视野中间）；
//   - 点元器件选中，右边显示属性；按住拖动挪位置（吸到 0.5 cm 的格子）；
//   - 从一个接线柱拖到另一个接线柱接一根线（也可以点一个、再点另一个）；
//   - 双击开关合上 / 断开；R 转 90°，Delete 删，Esc 取消；
//   - 空白处拖动：三维转镜头（右键平移），2.5D 平移；滚轮 / 双指缩放。
import * as THREE from 'three';
import {PartData, PartKind, PARTS, Props} from './parts';
import {Feature, pointFeature, rectFeatures, snapMove} from './snap';
import {Doc, emptyDoc, TermRef, World, WIRE_COLORS} from './world';
import {Viewport} from './viewport';

export type Selection = {part?: string; wire?: string} | null;

const SNAP = 0.5;
const snap = (v: number) => Math.round(v / SNAP) * SNAP;
const DRAG_PX = 5;

export class Editor {
  sel: Selection = null;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  // 正在接的线：从哪个接线柱开始；pending 是"点了一个接线柱、等着点第二个"
  private wireFrom: TermRef | null = null;
  private pending = false;
  private hot: TermRef | null = null;
  private down: {x: number; y: number; part?: string; term?: TermRef; wire?: string; offset?: THREE.Vector3; moved: boolean; before: string; ground?: THREE.Vector3} | null = null;
  // 从导线上拖出分支：从哪根线的哪一点
  private branch: {wire: string; p: THREE.Vector3} | null = null;
  private lastTap = {t: 0, part: ''};
  // 工具：选择（默认）/ 抓手（平移）；按住空格临时是抓手
  tool: 'select' | 'hand' = 'select';
  private space = false;
  private panning = false;
  onTool: () => void = () => {};
  // 吸附（默认开）；拖动时按住 Alt 临时不吸
  snapOn = true;
  onChange: () => void = () => {};
  onShortcuts: () => void = () => {};
  onSelect: () => void = () => {};
  onHint: (s: string) => void = () => {};
  // 拖回元器件栏删除（作者 2026-11-30："把元器件拖拽回元器件区域的时候应该是元器件区域显示一个虚线框的浮层，标识删除"）：
  // 界面告诉我指针在不在元器件栏上（trashAt），我告诉界面要不要显示"松手删除"（onTrash）
  trashAt: (x: number, y: number) => boolean = () => false;
  onTrash: (on: boolean) => void = () => {};
  private overTrash = false;
  onSave: () => void = () => {};

  constructor(
    private readonly world: World,
    private readonly view: Viewport,
  ) {
    const el = view.renderer.domElement;
    // capture：要在镜头控制之前拿到按下的事件，按在元器件、接线柱上时先把镜头控制关掉
    el.addEventListener('pointerdown', (e) => this.pointerDown(e), {capture: true});
    window.addEventListener('pointermove', (e) => this.pointerMove(e));
    window.addEventListener('pointerup', (e) => this.pointerUp(e));
    window.addEventListener('keydown', (e) => this.key(e));
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        e.preventDefault();
        this.space = false;
        this.applyTool();
      }
    });
    window.addEventListener('blur', () => {
      this.space = false;
      this.applyTool();
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  get doc(): Doc {
    return this.world.doc;
  }

  // ---- 文档操作（都可以撤销） ----

  // 给界面用：拖拐点之前记一下，松手时 commitFrom 记一步撤销
  snapshotNow(): string {
    return this.snapshot();
  }

  commitFrom(before: string): void {
    this.commit(before);
  }

  private snapshot(): string {
    return JSON.stringify(this.doc);
  }

  private commit(before: string): void {
    if (before === this.snapshot()) {
      return;
    }
    this.undoStack.push(before);
    if (this.undoStack.length > 200) {
      this.undoStack.shift();
    }
    this.redoStack = [];
    this.world.sync();
    this.onChange();
  }

  private edit(fn: () => void): void {
    const before = this.snapshot();
    fn();
    this.commit(before);
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): void {
    const s = this.undoStack.pop();
    if (s === undefined) {
      return;
    }
    this.redoStack.push(this.snapshot());
    this.load(JSON.parse(s) as Doc, false);
  }

  redo(): void {
    const s = this.redoStack.pop();
    if (s === undefined) {
      return;
    }
    this.undoStack.push(this.snapshot());
    this.load(JSON.parse(s) as Doc, false);
  }

  // 换一份文档（打开存档、示例、撤销）；resetHistory 时清掉撤销记录
  load(doc: Doc, resetHistory = true, undoable = false): void {
    const before = this.snapshot();
    this.world.doc = doc;
    if (this.sel?.part && !doc.parts.some((p) => p.id === this.sel?.part)) {
      this.sel = null;
    }
    if (this.sel?.wire && !doc.wires.some((w) => w.id === this.sel?.wire)) {
      this.sel = null;
    }
    this.cancelWire();
    if (undoable) {
      this.undoStack.push(before);
      this.redoStack = [];
    } else if (resetHistory) {
      this.undoStack = [];
      this.redoStack = [];
    }
    this.world.sync();
    this.refresh();
    this.onChange();
    this.onSelect();
  }

  clear(): void {
    this.load(emptyDoc(), false, true);
  }

  private newId(prefix: string): string {
    return `${prefix}${this.doc.seq++}`;
  }

  // 新元器件的名字：同一种按顺序编号（电池 1、开关 2……），删掉的号不再用
  private newLabel(kind: PartKind): string {
    const pre = PARTS[kind].prefix;
    let n = 1;
    const used = new Set(this.doc.parts.map((p) => p.label));
    while (used.has(`${pre} ${n}`)) {
      n++;
    }
    return `${pre} ${n}`;
  }

  addPart(kind: PartKind, x: number, z: number): PartData {
    const d: PartData = {id: '', kind, x: snap(x), z: snap(z), rot: 0, label: '', props: {...PARTS[kind].defaults}};
    this.edit(() => {
      d.id = this.newId('p');
      d.label = this.newLabel(kind);
      this.doc.parts.push(d);
    });
    this.select({part: d.id});
    return d;
  }

  // 放在视野中间（点一下元器件栏、手机上用）；已经有东西的地方往右挪
  addPartAtCenter(kind: PartKind): void {
    const t = this.view.controls.target;
    let x = t.x;
    const z = t.z;
    for (let i = 0; i < 20 && this.doc.parts.some((p) => Math.abs(p.x - x) < 9 && Math.abs(p.z - z) < 4); i++) {
      x += 10;
    }
    this.addPart(kind, x, z);
  }

  setProp(id: string, key: string, value: number | boolean): void {
    this.edit(() => {
      const p = this.world.partById(id);
      if (p) {
        p.props[key] = value;
      }
    });
  }

  setLabel(id: string, label: string): void {
    this.edit(() => {
      const p = this.world.partById(id);
      if (p) {
        p.label = label.slice(0, 24);
      }
    });
  }

  setPos(id: string, x: number, z: number): void {
    this.edit(() => {
      const p = this.world.partById(id);
      if (p) {
        p.x = snap(x);
        p.z = snap(z);
      }
    });
  }

  rotate(id: string, by = 1): void {
    this.edit(() => {
      const p = this.world.partById(id);
      if (p) {
        p.rot = (((p.rot + by) % 4) + 4) % 4;
      }
    });
  }

  toggle(id: string): void {
    const p = this.world.partById(id);
    const key = p && PARTS[p.kind].toggle;
    if (p && key) {
      this.setProp(id, key, !p.props[key]);
    }
  }

  // 复制一个一样的（属性、朝向都一样，名字重新编号），放在右边不挡着的地方
  duplicate(id: string): void {
    const src = this.world.partById(id);
    if (!src) {
      return;
    }
    const w = this.world.partBounds(id);
    const step = Math.max(4, w.max.x - w.min.x + 2);
    let x = src.x + step;
    for (let i = 0; i < 20 && this.doc.parts.some((p) => Math.abs(p.x - x) < step * 0.8 && Math.abs(p.z - src.z) < 3); i++) {
      x += step;
    }
    const d: PartData = {id: '', kind: src.kind, x: snap(x), z: src.z, rot: src.rot, label: '', props: {...src.props}};
    this.edit(() => {
      d.id = this.newId('p');
      d.label = this.newLabel(src.kind);
      this.doc.parts.push(d);
    });
    this.select({part: d.id});
  }

  // 镜头飞过去，放大看这个元器件
  focus(id: string): void {
    this.view.fit(this.world.partBounds(id), true);
  }

  // 镜头退回来，看全部
  focusAll(): void {
    this.view.fit(this.world.bounds(), true);
  }

  private removePartRaw(id: string): void {
    if (this.world.isJunction(id)) {
      this.removeJunctionRaw(id);
    } else {
      this.doc.parts = this.doc.parts.filter((p) => p.id !== id);
      this.doc.wires = this.doc.wires.filter((w) => w.a.part !== id && w.b.part !== id);
    }
  }

  private setTrash(on: boolean): void {
    if (on !== this.overTrash) {
      this.overTrash = on;
      this.onTrash(on);
    }
  }

  removeSelected(): void {
    const s = this.sel;
    if (!s) {
      return;
    }
    this.edit(() => {
      if (s.part) {
        this.removePartRaw(s.part);
      }
      if (s.wire) {
        this.doc.wires = this.doc.wires.filter((w) => w.id !== s.wire);
      }
      this.pruneJunctions();
    });
    this.select(null);
  }

  connect(a: TermRef, b: TermRef): void {
    let id: string | null = null;
    this.edit(() => {
      id = this.connectRaw(a, b);
    });
    if (id) {
      this.select({wire: id});
    }
  }

  // 接一根线（不记撤销，外面包 edit）；接不上返回 null 并提示
  private connectRaw(a: TermRef, b: TermRef): string | null {
    if (a.part === b.part && a.term === b.term) {
      return null;
    }
    const same = (x: TermRef, y: TermRef) => x.part === y.part && x.term === y.term;
    if (this.doc.wires.some((w) => (same(w.a, a) && same(w.b, b)) || (same(w.a, b) && same(w.b, a)))) {
      this.onHint('这两个接线柱之间已经有一根线了');
      return null;
    }
    // 一个接线柱上最多绕两圈线（课程里的接线柱也是这样：垫圈和帽之间只放得下一上一下两圈）；连接点上最多 4 根
    const count = (t: TermRef) => this.doc.wires.filter((w) => same(w.a, t) || same(w.b, t)).length;
    const max = (t: TermRef) => (this.world.isJunction(t.part) ? 4 : 2);
    if (count(a) >= max(a) || count(b) >= max(b)) {
      this.onHint(this.world.isJunction(a.part) || this.world.isJunction(b.part) ? '一个连接点上最多接四根线' : '一个接线柱上最多接两根线；要分出更多，可以把线接到导线上（生成连接点）');
      return null;
    }
    const id = this.newId('w');
    this.doc.wires.push({id, a: {...a}, b: {...b}});
    return id;
  }

  // 在导线上 p 那一点断开，放一个连接点，原来的线分成两段（拐点按在 p 前面、后面分给两段）。不记撤销，外面包 edit
  private splitWireRaw(wireId: string, p: THREE.Vector3): TermRef | null {
    const w = this.doc.wires.find((x) => x.id === wireId);
    const at = this.world.nearestOnWire(wireId, p);
    if (!w || !at) {
      return null;
    }
    const j: PartData = {id: this.newId('p'), kind: 'junction', x: Math.round(at.p.x * 100) / 100, z: Math.round(at.p.z * 100) / 100, rot: 0, label: '', props: {}};
    j.label = this.newLabel('junction');
    this.doc.parts.push(j);
    const via = w.via ?? [];
    const us = via.map(([x, z]) => this.world.nearestOnWire(wireId, new THREE.Vector3(x, 0, z))?.u ?? 0);
    const before = via.filter((_, i) => us[i] < at.u);
    const after = via.filter((_, i) => us[i] >= at.u);
    const jt = {part: j.id, term: 'n'};
    const w2 = {id: this.newId('w'), a: {...jt}, b: {...w.b}, ...(after.length ? {via: after} : {}), ...(w.color ? {color: w.color} : {})};
    w.b = {...jt};
    if (before.length) {
      w.via = before;
    } else {
      delete w.via;
    }
    this.doc.wires.push(w2);
    return jt;
  }

  // 把一根新线接到导线上：在那里放一个连接点
  connectToWire(from: TermRef | {wire: string; p: THREE.Vector3}, wireId: string, p: THREE.Vector3): void {
    let id: string | null = null;
    this.edit(() => {
      const a = 'wire' in from ? this.splitWireRaw(from.wire, from.p) : from;
      const b = this.splitWireRaw(wireId, p);
      if (a && b) {
        id = this.connectRaw(a, b);
      }
    });
    if (id) {
      this.select({wire: id});
    }
  }

  // 从导线上分出一根线接到接线柱
  branchTo(wireId: string, p: THREE.Vector3, to: TermRef): void {
    let id: string | null = null;
    this.edit(() => {
      const a = this.splitWireRaw(wireId, p);
      if (a) {
        id = this.connectRaw(a, to);
      }
    });
    if (id) {
      this.select({wire: id});
    }
  }

  // 删了线以后：没有线的连接点也删掉
  private pruneJunctions(): void {
    this.doc.parts = this.doc.parts.filter((p) => p.kind !== 'junction' || this.doc.wires.some((w) => w.a.part === p.id || w.b.part === p.id));
  }

  // 删连接点：只连着两根线就把两根合成一根（连接点的位置当成一个拐点，形状不变）；连着更多根就一起删掉
  private removeJunctionRaw(id: string): void {
    const ws = this.doc.wires.filter((w) => w.a.part === id || w.b.part === id);
    const j = this.world.partById(id);
    if (ws.length === 2 && j) {
      const [w1, w2] = ws;
      // w1：另一头 → 连接点；w2：连接点 → 另一头
      const v1 = w1.b.part === id ? (w1.via ?? []) : [...(w1.via ?? [])].reverse();
      const x1 = w1.b.part === id ? w1.a : w1.b;
      const v2 = w2.a.part === id ? (w2.via ?? []) : [...(w2.via ?? [])].reverse();
      const x2 = w2.a.part === id ? w2.b : w2.a;
      const merged = {id: w1.id, a: {...x1}, b: {...x2}, via: [...v1, [j.x, j.z] as [number, number], ...v2], ...(w1.color ? {color: w1.color} : {})};
      this.doc.wires = this.doc.wires.filter((w) => w !== w1 && w !== w2);
      this.doc.wires.push(merged);
    } else {
      this.doc.wires = this.doc.wires.filter((w) => w.a.part !== id && w.b.part !== id);
    }
    this.doc.parts = this.doc.parts.filter((p) => p.id !== id);
  }

  select(s: Selection): void {
    this.sel = s;
    this.refresh();
    this.onSelect();
  }

  // 选中、接线的样子
  refresh(): void {
    this.world.highlight(this.sel, this.wireFrom !== null, this.hot ?? this.wireFrom);
  }

  private cancelWire(): void {
    this.wireFrom = null;
    this.pending = false;
    this.world.setGhost(null, null);
  }

  get handActive(): boolean {
    return this.tool === 'hand' || this.space;
  }

  setTool(t: 'select' | 'hand'): void {
    this.tool = t;
    this.applyTool();
  }

  private applyTool(): void {
    this.view.setHand(this.handActive);
    this.cursor(null);
    this.onTool();
  }

  // 指针的样子：平时是普通的箭头；指到接线柱上是十字（可以接线）；指到元器件、导线上是手指（可以点）；抓手时是张开的手，拖着是握紧的手
  private cursor(h: {part?: string; term?: TermRef; wire?: string} | null): void {
    const el = this.view.renderer.domElement;
    el.style.cursor = this.handActive
      ? this.panning
        ? 'grabbing'
        : 'grab'
      : h?.term || this.pending
        ? 'crosshair'
        : h?.part || h?.wire
          ? 'pointer'
          : 'default';
  }

  // ---- 指针 ----

  private hit(e: PointerEvent): {part?: string; term?: TermRef; wire?: string} {
    const hits = this.view.pick(e.clientX, e.clientY, this.world.pickables());
    // 接线柱优先（接线柱的感应球比接线柱本身大一些，手指也点得中）
    for (const h of hits) {
      const term = h.object.userData.term as string | undefined;
      if (term) {
        const part = partOf(h.object);
        if (part) {
          return {part, term: {part, term}};
        }
      }
    }
    for (const h of hits) {
      if (h.object.userData.wireId) {
        return {wire: h.object.userData.wireId as string};
      }
      const part = partOf(h.object);
      if (part) {
        return {part};
      }
    }
    return {};
  }

  private pointerDown(e: PointerEvent): void {
    if (e.button !== 0) {
      return;
    }
    if (this.handActive) {
      // 抓手：交给镜头控制去平移，不选东西
      this.panning = true;
      this.cursor(null);
      return;
    }
    const h = this.hit(e);
    // 连接点：选中以后再按住拖是挪它；没选中时从它上面拖出来是接一根新线
    if (h.term && this.world.isJunction(h.term.part) && this.sel?.part === h.term.part && !this.pending) {
      delete h.term;
    }
    const before = this.snapshot();
    if (h.term || h.part || h.wire || this.pending) {
      // 按在东西上：这次拖动不转镜头
      this.view.controls.enabled = false;
    }
    let offset: THREE.Vector3 | undefined;
    if (h.part && !h.term) {
      const p = this.world.partById(h.part);
      const g = this.view.groundAt(e.clientX, e.clientY);
      if (p && g) {
        offset = new THREE.Vector3(p.x - g.x, 0, p.z - g.z);
      }
    }
    this.down = {x: e.clientX, y: e.clientY, ...h, offset, moved: false, before, ground: this.view.groundAt(e.clientX, e.clientY) ?? undefined};
    if (h.term && !this.pending) {
      this.wireFrom = h.term;
      this.refresh();
    }
  }

  private pointerMove(e: PointerEvent): void {
    if (this.handActive) {
      return;
    }
    const d = this.down;
    if (d && !d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) > DRAG_PX) {
      d.moved = true;
    }
    // 悬停在接线柱上：亮一下
    if (e.target === this.view.renderer.domElement) {
      const h = this.hit(e);
      const hot = h.term ?? null;
      if ((hot?.part ?? '') + (hot?.term ?? '') !== (this.hot?.part ?? '') + (this.hot?.term ?? '')) {
        this.hot = hot;
        this.refresh();
      }
      this.cursor(h);
    }
    // 从导线上拖：开始拉一根分支
    if (d?.wire && !d.term && d.moved && !this.branch && !this.wireFrom && d.ground) {
      const at = this.world.nearestOnWire(d.wire, d.ground);
      if (at) {
        this.branch = {wire: d.wire, p: at.p};
        this.refresh();
      }
    }
    const from = this.wireFrom ?? this.branch?.p ?? null;
    if (from && (this.pending || this.branch || (d?.term && d.moved))) {
      // 指到接线柱上：线头吸到接线柱；指到别的导线上：吸到导线上离指针最近的点（松手就接成 T 形接头）
      let g = this.hot ? this.world.termWorld(this.hot) : this.view.groundAt(e.clientX, e.clientY);
      if (!this.hot && e.target === this.view.renderer.domElement) {
        const hw = this.hit(e).wire;
        if (hw && hw !== this.branch?.wire && g) {
          g = this.world.nearestOnWire(hw, g)?.p ?? g;
        }
      }
      this.world.setGhost(from, g);
      return;
    }
    if (d?.part && !d.term && d.moved && d.offset) {
      // 拖到元器件栏上：元器件停在原地，元器件栏显示"松手删除"
      const trash = this.trashAt(e.clientX, e.clientY);
      this.setTrash(trash);
      if (trash) {
        this.world.setGuides([]);
        return;
      }
      const g = this.view.groundAt(e.clientX, e.clientY);
      const p = this.world.partById(d.part);
      if (g && p) {
        const {x, z} = this.snapPart(p, g.x + d.offset.x, g.z + d.offset.z, e.altKey);
        if (x !== p.x || z !== p.z) {
          p.x = x;
          p.z = z;
          this.world.sync();
        }
        if (this.sel?.part !== d.part) {
          this.select({part: d.part});
        }
        this.onSelect();
      }
    }
  }

  // ---- 吸附 ----

  private tolerance(): number {
    return Math.max(0.3, this.view.viewSpan() * 0.012);
  }

  // 元器件挪到 (x, z)：吸网格，再和别的元器件的边、中线、接线柱对齐；显示辅助线
  private snapPart(p: PartData, x: number, z: number, alt: boolean): {x: number; z: number} {
    if (!this.snapOn || alt) {
      this.world.setGuides([]);
      return {x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100};
    }
    const r = this.world.partRect(p.id);
    if (!r) {
      return {x: snap(x), z: snap(z)};
    }
    const ox = x - p.x;
    const oz = z - p.z;
    const moving: Feature[] = rectFeatures({x0: r.x0 + ox, z0: r.z0 + oz, x1: r.x1 + ox, z1: r.z1 + oz});
    for (const t of Object.keys(PARTS[p.kind].termLabels)) {
      const w = this.world.termWorld({part: p.id, term: t});
      if (w) {
        moving.push(pointFeature(w.x + ox, w.z + oz));
      }
    }
    const fixed: Feature[] = [];
    for (const q of this.doc.parts) {
      if (q.id === p.id) {
        continue;
      }
      const rq = this.world.partRect(q.id);
      if (rq) {
        fixed.push(...rectFeatures(rq));
      }
      for (const t of Object.keys(PARTS[q.kind].termLabels)) {
        const w = this.world.termWorld({part: q.id, term: t});
        if (w) {
          fixed.push(pointFeature(w.x, w.z));
        }
      }
    }
    const res = snapMove(x, z, moving, fixed, this.tolerance());
    this.world.setGuides(res.guides);
    return {x: res.x, z: res.z};
  }

  // 导线的拐点挪到 (x, z)：吸网格，再和这根线上前后两个点（横平竖直）、所有接线柱、别的导线的拐点对齐
  snapVia(wireId: string, index: number, x: number, z: number, alt: boolean): [number, number] {
    if (!this.snapOn || alt) {
      this.world.setGuides([]);
      return [Math.round(x * 100) / 100, Math.round(z * 100) / 100];
    }
    const fixed: Feature[] = [];
    const an = this.world.wireAnchors(wireId);
    if (an) {
      const chain: [number, number][] = [[an.landA.x, an.landA.z], ...an.via, [an.landB.x, an.landB.z]];
      // index 是拐点在 via 里的位置，在 chain 里是 index + 1；前后两个点
      for (const k of [index, index + 2]) {
        if (chain[k]) {
          fixed.push(pointFeature(chain[k][0], chain[k][1]));
        }
      }
    }
    for (const w of this.doc.wires) {
      if (w.id === wireId) {
        continue;
      }
      for (const [vx, vz] of w.via ?? []) {
        fixed.push(pointFeature(vx, vz));
      }
    }
    for (const q of this.doc.parts) {
      for (const t of Object.keys(PARTS[q.kind].termLabels)) {
        const w = this.world.termWorld({part: q.id, term: t});
        if (w) {
          fixed.push(pointFeature(w.x, w.z));
        }
      }
    }
    const res = snapMove(x, z, [pointFeature(x, z)], fixed, this.tolerance());
    this.world.setGuides(res.guides);
    return [res.x, res.z];
  }

  setSnap(on: boolean): void {
    this.snapOn = on;
    this.onTool();
  }

  // ---- 导线 ----

  setWireColor(id: string, color: string): void {
    if (!WIRE_COLORS[color]) {
      return;
    }
    this.edit(() => {
      const w = this.doc.wires.find((x) => x.id === id);
      if (w) {
        w.color = color === 'white' ? undefined : color;
      }
    });
  }

  // 去掉用户加的拐点，回到自动走线
  resetWire(id: string): void {
    this.edit(() => {
      const w = this.doc.wires.find((x) => x.id === id);
      if (w) {
        delete w.via;
      }
    });
  }

  // 拖拐点时（不记撤销，松手时界面调 commitFrom）
  setVia(id: string, index: number, x: number, z: number, insert = false): void {
    const w = this.doc.wires.find((v) => v.id === id);
    if (!w) {
      return;
    }
    const via = (w.via ??= []);
    if (insert) {
      via.splice(index, 0, [x, z]);
    } else if (via[index]) {
      via[index] = [x, z];
    }
    this.world.sync();
  }

  removeVia(id: string, index: number): void {
    this.edit(() => {
      const w = this.doc.wires.find((v) => v.id === id);
      if (w?.via) {
        w.via.splice(index, 1);
        if (!w.via.length) {
          delete w.via;
        }
      }
    });
  }

  clearGuides(): void {
    this.world.setGuides([]);
  }

  private pointerUp(e: PointerEvent): void {
    this.world.setGuides([]);
    if (this.panning) {
      this.panning = false;
      this.cursor(null);
    }
    const d = this.down;
    this.down = null;
    this.view.controls.enabled = true;
    const trash = this.overTrash;
    this.setTrash(false);
    if (!d) {
      return;
    }
    // 松在元器件栏上：删掉（和拖动算一步撤销，撤销回到拖之前的位置）
    if (trash && d.part && !d.term && d.moved) {
      const p = this.world.partById(d.part);
      const name = p && !this.world.isJunction(p.id) ? `「${p.label}」` : '连接点';
      this.removePartRaw(d.part);
      this.pruneJunctions();
      this.select(null);
      this.commit(d.before);
      this.onHint(`删掉了${name}（撤销可以拿回来）`);
      return;
    }
    const h: {part?: string; term?: TermRef; wire?: string} = e.target === this.view.renderer.domElement ? this.hit(e) : {};
    const g = this.view.groundAt(e.clientX, e.clientY);
    // 从导线上拉出来的分支：松在接线柱上 / 别的导线上就接上
    if (this.branch) {
      const br = this.branch;
      this.branch = null;
      this.world.setGhost(null, null);
      if (h.term) {
        this.branchTo(br.wire, br.p, h.term);
      } else if (h.wire && h.wire !== br.wire && g) {
        this.connectToWire(br, h.wire, g);
      }
      this.refresh();
      return;
    }
    // 接线柱拖出来的线松在别的导线上：在那里放一个连接点接上
    if (this.wireFrom && !h.term && h.wire && g && (d.moved || this.pending)) {
      const from = this.wireFrom;
      this.cancelWire();
      this.connectToWire(from, h.wire, g);
      this.onHint('');
      this.refresh();
      return;
    }
    // 点一下连接点（没拖）：选中它（不是开始接线）
    if (this.wireFrom && !d.moved && !this.pending && h.term && this.world.isJunction(h.term.part) && h.term.part === this.wireFrom.part) {
      this.cancelWire();
      this.select({part: h.term.part});
      return;
    }
    // 接线：从接线柱拖到另一个接线柱；或者第二次点接线柱
    if (this.wireFrom) {
      if (h.term && !(h.term.part === this.wireFrom.part && h.term.term === this.wireFrom.term)) {
        const from = this.wireFrom;
        this.cancelWire();
        this.connect(from, h.term);
        this.refresh();
        return;
      }
      if (!d.moved && h.term && !this.pending) {
        // 点了一下接线柱：等着点第二个
        this.pending = true;
        this.onHint('再点另一个接线柱，接上一根线（Esc 取消）');
        this.refresh();
        return;
      }
      this.cancelWire();
      this.refresh();
      this.onHint('');
      if (d.moved || this.pending) {
        return;
      }
    }
    if (d.wire && d.moved) {
      return;
    }
    if (d.part && !d.term && d.moved) {
      // 拖完：记一步撤销
      this.commit(d.before);
      return;
    }
    if (d.moved) {
      return;
    }
    if (d.part) {
      const now = performance.now();
      if (this.lastTap.part === d.part && now - this.lastTap.t < 350) {
        this.toggle(d.part);
        this.lastTap = {t: 0, part: ''};
      } else {
        this.lastTap = {t: now, part: d.part};
      }
      this.select({part: d.part});
    } else if (d.wire) {
      this.select({wire: d.wire});
    } else {
      this.select(null);
    }
  }

  private key(e: KeyboardEvent): void {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return;
    }
    if (e.code === 'Space') {
      // 按住空格：抓手（平移）。不让空格去"按"有焦点的按钮
      e.preventDefault();
      if (!this.space) {
        this.space = true;
        this.applyTool();
      }
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) {
        this.redo();
      } else {
        this.undo();
      }
      return;
    }
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      this.onSave();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      this.redo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'd' && this.sel?.part) {
      e.preventDefault();
      this.duplicate(this.sel.part);
      return;
    }
    if (mod) {
      return;
    }
    if ((e.key === 'f' || e.key === 'F') && this.sel?.part) {
      this.focus(this.sel.part);
      return;
    }
    if (e.key === 'a' || e.key === 'A') {
      this.focusAll();
      return;
    }
    if (e.key === 'Escape') {
      this.cancelWire();
      this.select(null);
      this.onHint('');
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      this.removeSelected();
    } else if ((e.key === 'r' || e.key === 'R') && this.sel?.part) {
      this.rotate(this.sel.part, e.shiftKey ? -1 : 1);
    } else if (e.key === 'Enter' && this.sel?.part) {
      e.preventDefault();
      this.toggle(this.sel.part);
    } else if (e.key === 's' || e.key === 'S') {
      this.setSnap(!this.snapOn);
      this.onHint(this.snapOn ? '吸附：开（拖动时按住 Alt 临时不吸）' : '吸附：关（自由摆放）');
    } else if (e.key === '?') {
      this.onShortcuts();
    } else if (e.key === 'h' || e.key === 'H') {
      this.setTool('hand');
    } else if (e.key === 'v' || e.key === 'V') {
      this.setTool('select');
    }
  }
}

const partOf = (o: THREE.Object3D | null): string | undefined => {
  for (let x = o; x; x = x.parent) {
    if (x.userData.partId) {
      return x.userData.partId as string;
    }
  }
  return undefined;
};

export type {Props};
