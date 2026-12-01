// 界面：左边元器件栏、右边属性栏、上面工具栏、下面状态栏、画布上的名字标签。
import * as THREE from 'three';
import {Editor} from './editor';
import {EXAMPLES} from './examples';
import {PART_ORDER, PartKind, PARTS, PropSpec} from './parts';
import {Cloud, CLOUD_KEYS, NAME_MAX, Projects} from './storage';
import {Viewport} from './viewport';
import {fileNameFor, projectToText, textToProject} from './projectFile';
import {Doc, World, WIRE_COLORS} from './world';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const h = (tag: string, cls = '', text = ''): HTMLElement => {
  const e = document.createElement(tag);
  if (cls) {
    e.className = cls;
  }
  if (text) {
    e.textContent = text;
  }
  return e;
};

export class UI {
  private readonly labels = new Map<string, HTMLElement>();
  // 正在画布上改名字的元器件（作者 2026-11-30："选中元器件之后直接双击元器件上面的名字直接进行修改"）
  private editingLabel = '';
  private labelTap = {t: 0, id: ''};
  private readoutEls: {el: HTMLElement; get: () => string}[] = [];
  private lastPanelKey = '';
  private hintTimer = 0;
  showLabels = true;
  projects: Projects | null = null;
  // 项目的操作（main.ts 填）
  act = {
    open: (_id: string) => {},
    create: (_name: string) => {},
    example: (_i: number) => {},
    rename: (_id: string, _name: string) => {},
    duplicate: (_id: string) => {},
    remove: (_id: string) => {},
    save: () => {},
    // 网站版：从文件打开的项目存成一个新项目
    importDoc: (_name: string, _doc: Doc) => {},
  };

  constructor(
    private readonly ed: Editor,
    private readonly world: World,
    private readonly view: Viewport,
    private readonly cloud: Cloud,
    private readonly onMode: (m: '3d' | '2.5d') => void,
  ) {
    this.buildPalette();
    this.buildToolbar();
    this.buildPartBar();
    this.buildViewBar();
    ed.onSelect = () => this.renderPanel();
    ed.onHint = (s) => this.hint(s);
    cloud.onState = () => {
      this.renderCloud();
      this.renderProjects();
    };
    this.buildProjects();
    this.buildTrash();
    ed.onSave = () => this.act.save();
    this.renderPanel();
    this.renderCloud();
  }

  // ---- 左边：元器件 ----
  private buildPalette(): void {
    const list = $('#palette-list');
    let group = '';
    for (const kind of PART_ORDER) {
      const def = PARTS[kind];
      if (def.group !== group) {
        group = def.group;
        list.appendChild(h('div', 'pal-group', group));
      }
      const item = h('button', 'pal-item');
      item.dataset.kind = kind;
      item.title = def.desc;
      const thumb = h('div', 'pal-thumb');
      thumb.dataset.kind = kind;
      const text = h('div', 'pal-text');
      text.appendChild(h('div', 'pal-name', def.name));
      text.appendChild(h('div', 'pal-desc', def.desc));
      item.append(thumb, text);
      list.appendChild(item);
      this.dragFromPalette(item, kind);
    }
  }

  setThumb(kind: PartKind, url: string): void {
    document.querySelectorAll<HTMLElement>(`.pal-thumb[data-kind="${kind}"]`).forEach((t) => {
      t.style.backgroundImage = `url(${url})`;
      t.classList.add('has-img');
    });
  }

  // 从元器件栏拖到画布上；只点一下就放在视野中间
  private dragFromPalette(item: HTMLElement, kind: PartKind): void {
    // 手机上：左右滑是滚动元器件栏（CSS 的 touch-action: pan-x，浏览器接管以后会发 pointercancel），往上拖是拖进画布，点一下放在画面中间
    item.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') {
        e.preventDefault();
      }
      const sx = e.clientX;
      const sy = e.clientY;
      let ghost: HTMLElement | null = null;
      const canvas = this.view.renderer.domElement;
      const overCanvas = (x: number, y: number) => document.elementFromPoint(x, y) === canvas;
      const move = (ev: PointerEvent) => {
        if (!ghost && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 6) {
          ghost = h('div', 'drag-ghost', PARTS[kind].name);
          document.body.appendChild(ghost);
        }
        if (ghost) {
          ghost.style.left = `${ev.clientX}px`;
          ghost.style.top = `${ev.clientY}px`;
          ghost.classList.toggle('ok', overCanvas(ev.clientX, ev.clientY));
        }
      };
      const cancel = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        ghost?.remove();
      };
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        if (ghost) {
          ghost.remove();
          if (overCanvas(ev.clientX, ev.clientY)) {
            const g = this.view.groundAt(ev.clientX, ev.clientY);
            if (g) {
              this.ed.addPart(kind, g.x, g.z);
            }
          }
        } else {
          this.ed.addPartAtCenter(kind);
        }
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
    });
  }

  // ---- 上面：工具栏 ----
  private buildToolbar(): void {
    $('#btn-clear').addEventListener('click', () => {
      if (this.world.doc.parts.length === 0 || confirm('清空画布上的全部元器件和导线？（可以撤销）')) {
        this.ed.clear();
      }
    });
    const sel = $<HTMLSelectElement>('#sel-example');
    EXAMPLES.forEach((x, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = x.name;
      o.title = x.desc;
      sel.appendChild(o);
    });
    sel.addEventListener('change', () => {
      const x = EXAMPLES[Number(sel.value)];
      sel.value = '';
      if (x) {
        this.act.example(EXAMPLES.indexOf(x));
      }
    });
    const cur = $('#btn-current');
    const paintCur = () => cur.classList.toggle('on', this.world.showCurrent);
    cur.addEventListener('click', () => {
      this.world.showCurrent = !this.world.showCurrent;
      paintCur();
    });
    paintCur();
    const lab = $('#btn-labels');
    const paintLab = () => lab.classList.toggle('on', this.showLabels);
    lab.addEventListener('click', () => {
      this.showLabels = !this.showLabels;
      paintLab();
    });
    paintLab();
    $('#btn-help').addEventListener('click', () => $('#help').classList.toggle('open'));
    this.buildShortcuts();
    $('#btn-keys').addEventListener('click', () => $('#shortcuts').classList.add('open'));
    this.ed.onShortcuts = () => $('#shortcuts').classList.toggle('open');
    $('#shortcuts').addEventListener('click', (e) => {
      if (e.target === $('#shortcuts') || (e.target as HTMLElement).closest('.help-close')) {
        $('#shortcuts').classList.remove('open');
      }
    });
    $('#help').addEventListener('click', (e) => {
      if (e.target === $('#help') || (e.target as HTMLElement).closest('.help-close')) {
        $('#help').classList.remove('open');
      }
    });
    $('#panel-close').addEventListener('click', () => this.ed.select(null));
  }

  // ---- 选中元器件时，浮在它上方的一排按钮 ----
  private partBarKey = '';
  private buildPartBar(): void {
    const bar = $('#part-bar');
    // 按下按钮时不让画布、镜头收到（按钮盖在画布上面，本来也收不到；这里防止手机上的长按菜单、选中文字）
    bar.addEventListener('pointerdown', (e) => e.stopPropagation());
    bar.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private renderPartBar(id: string): void {
    const d = this.world.partById(id);
    if (!d) {
      return;
    }
    const def = PARTS[d.kind];
    const key = `${id}|${d.kind}|${def.toggle ? String(d.props[def.toggle]) : ''}`;
    if (key === this.partBarKey) {
      return;
    }
    this.partBarKey = key;
    const bar = $('#part-bar');
    bar.innerHTML = '';
    const btn = (icon: string, title: string, fn: () => void, cls = '', text = '') => {
      const b = h('button', `pb ${cls}`);
      b.title = title;
      b.setAttribute('aria-label', title);
      b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>${text ? `<span>${text}</span>` : ''}`;
      b.addEventListener('click', fn);
      bar.appendChild(b);
    };
    const sep = () => bar.appendChild(h('span', 'pb-sep'));
    if (d.kind !== 'junction') {
      btn(ICON.rotL, '左转 90°（Shift+R）', () => this.ed.rotate(id, -1));
      btn(ICON.rotR, '右转 90°（R）', () => this.ed.rotate(id, 1));
    }
    if (def.toggle) {
      const on = !!d.props[def.toggle];
      sep();
      btn(on ? ICON.on : ICON.off, on ? '断开（双击开关、Enter 也行）' : '合上（双击开关、Enter 也行）', () => this.ed.toggle(id), on ? 'pb-on' : '', on ? '断开' : '合上');
    }
    if (d.kind !== 'junction') {
      sep();
      btn(ICON.copy, '复制一个（⌘D / Ctrl+D）', () => this.ed.duplicate(id));
    }
    btn(ICON.del, '删除（Delete）', () => this.ed.removeSelected(), 'pb-del');
  }

  private tickPartBar(): void {
    const bar = $('#part-bar');
    const wireId = this.ed.sel?.wire;
    this.tickWireHandles(wireId);
    if (!wireId) {
      // 取消选中：下次选中导线时，按钮的位置、关掉的状态都重来（作者 2026-11-29 第四轮："点击画布再重新选中这条导线的时候再次显示"）
      this.wireBarFor = '';
      this.wireBarClosed = '';
    }
    if (wireId) {
      this.tickWireBar(wireId);
      return;
    }
    const id = this.ed.sel?.part;
    const d = id ? this.world.partById(id) : undefined;
    if (!id || !d) {
      bar.hidden = true;
      this.partBarKey = '';
      return;
    }
    this.renderPartBar(id);
    // 放在元器件（连名字标签）上面；上面放不下就放到元器件下面；都放不下（放大看的时候元器件占满画面）就贴着画面顶上
    const stage = $('#stage');
    const box = this.world.partScreenBox(id);
    const label = this.view.project(new THREE.Vector3(d.x, this.world.partHeight(id) + 1.2, d.z));
    if (!box || !label) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    const bw = bar.offsetWidth;
    const bh = bar.offsetHeight;
    const H = stage.clientHeight;
    const above = Math.min(box.y0, this.showLabels ? label.y - 28 : box.y0) - 10 - bh;
    const below = box.y1 + 12;
    let y = above >= 8 ? above : below + bh <= H - 8 ? below : 8;
    const cx = (box.x0 + box.x1) / 2;
    const x = THREE.MathUtils.clamp(cx - bw / 2, 8, stage.clientWidth - bw - 8);
    y = THREE.MathUtils.clamp(y, 8, H - bh - 8);
    bar.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }

  // ---- 选中导线：一排按钮（作者 2026-11-29 第四轮："快捷操作选项框会遮挡住锚点"）----
  // 左边的把手可以拖着挪；最右边的 × 关掉（重新选中这根线再出现）；颜色收成一个按钮，点开是一排圆点。
  // 默认放在整根导线（屏幕上的范围）的上方，不压在拐点上
  private wireBarClosed = '';
  private wireBarOffset = {x: 0, y: 0};
  private wireBarFor = '';
  private colorOpen = false;
  private tickWireBar(id: string): void {
    const bar = $('#part-bar');
    const w = this.world.doc.wires.find((x) => x.id === id);
    const v = this.world.wires.get(id);
    if (this.wireBarFor !== id) {
      // 换了一根线（或者重新选中）：位置、关掉的状态、颜色菜单都重来
      this.wireBarFor = id;
      this.wireBarOffset = {x: 0, y: 0};
      this.colorOpen = false;
      this.wireBarClosed = '';
    }
    if (!w || !v?.curve || this.wireBarClosed === id) {
      bar.hidden = true;
      return;
    }
    const color = w.color ?? 'white';
    const key = `wire|${id}|${color}|${w.via?.length ?? 0}|${this.colorOpen}`;
    if (key !== this.partBarKey) {
      this.partBarKey = key;
      bar.innerHTML = '';
      const grip = h('div', 'pb-grip');
      grip.title = '拖动挪开这一排按钮';
      grip.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="7" r="1.3"/><circle cx="15" cy="7" r="1.3"/><circle cx="9" cy="12" r="1.3"/><circle cx="15" cy="12" r="1.3"/><circle cx="9" cy="17" r="1.3"/><circle cx="15" cy="17" r="1.3"/></svg>';
      this.bindGrip(grip);
      bar.appendChild(grip);
      const cb = h('button', `pb pb-color ${this.colorOpen ? 'pb-active' : ''}`);
      cb.title = '导线颜色';
      cb.innerHTML = `<i style="background:${WIRE_COLORS[color].hex}"></i><span>颜色</span><svg viewBox="0 0 24 24" aria-hidden="true" class="caret"><path d="M7 10l5 5 5-5"/></svg>`;
      cb.addEventListener('click', () => {
        this.colorOpen = !this.colorOpen;
      });
      bar.appendChild(cb);
      if (this.colorOpen) {
        const menu = h('div', 'pb-menu');
        for (const [c, {name, hex}] of Object.entries(WIRE_COLORS)) {
          const b = h('button', `pb pb-swatch ${color === c ? 'pb-active' : ''}`);
          b.title = `${name}色`;
          b.setAttribute('aria-label', `${name}色`);
          b.innerHTML = `<i style="background:${hex}"></i>`;
          b.addEventListener('click', () => {
            this.colorOpen = false;
            this.ed.setWireColor(id, c);
          });
          menu.appendChild(b);
        }
        bar.appendChild(menu);
      }
      bar.appendChild(h('span', 'pb-sep'));
      const reset = h('button', 'pb');
      reset.title = w.via?.length ? '重置走线：去掉手动加的拐点，回到自动绕线' : '现在是自动走线；拖导线上空心的 + 可以加拐点';
      reset.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON.reroute}</svg><span>重置走线</span>`;
      (reset as HTMLButtonElement).disabled = !w.via?.length;
      reset.addEventListener('click', () => this.ed.resetWire(id));
      bar.appendChild(reset);
      bar.appendChild(h('span', 'pb-sep'));
      const del = h('button', 'pb pb-del');
      del.title = '删除这根导线（Delete）';
      del.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON.del}</svg>`;
      del.addEventListener('click', () => this.ed.removeSelected());
      bar.appendChild(del);
      const close = h('button', 'pb pb-close');
      close.title = '关掉这一排按钮（再点一下这根线又会出来）';
      close.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>`;
      close.addEventListener('click', () => {
        this.wireBarClosed = id;
        bar.hidden = true;
      });
      bar.appendChild(close);
    }
    // 整根导线在屏幕上的范围
    const stage = $('#stage');
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i <= 40; i++) {
      const p = this.view.project(v.curve.getPointAt(i / 40));
      if (p) {
        x0 = Math.min(x0, p.x);
        x1 = Math.max(x1, p.x);
        y0 = Math.min(y0, p.y);
        y1 = Math.max(y1, p.y);
      }
    }
    if (!Number.isFinite(x0)) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    const bw = bar.offsetWidth;
    const bh = bar.offsetHeight;
    const H = stage.clientHeight;
    let y = y0 - 18 - bh >= 8 ? y0 - 18 - bh : y1 + 18 + bh <= H - 8 ? y1 + 18 : 8;
    let x = (x0 + x1) / 2 - bw / 2;
    x = THREE.MathUtils.clamp(x + this.wireBarOffset.x, 8, stage.clientWidth - bw - 8);
    y = THREE.MathUtils.clamp(y + this.wireBarOffset.y, 8, H - bh - 8);
    bar.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }

  private bindGrip(grip: HTMLElement): void {
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      grip.setPointerCapture(e.pointerId);
      const sx = e.clientX - this.wireBarOffset.x;
      const sy = e.clientY - this.wireBarOffset.y;
      const move = (ev: PointerEvent) => {
        this.wireBarOffset = {x: ev.clientX - sx, y: ev.clientY - sy};
      };
      const up = () => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        grip.removeEventListener('pointercancel', up);
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
    });
  }

  // ---- 选中导线：拐点手柄。实心的是用户加的拐点（拖动改走线，双击删掉），空心的 + 在每一段中间（拖出来加一个拐点） ----
  private handleEls: HTMLElement[] = [];
  private dragging = false;
  private tickWireHandles(id: string | undefined): void {
    const layer = $('#wire-handles');
    // 拖着手柄的时候不重建（重建会把正在拖的那个元素拿掉，拖动就断了）；被拖的手柄在 bindHandle 里跟着指针走
    if (this.dragging) {
      return;
    }
    const hs = id ? this.world.wireHandles(id) : null;
    if (!id || !hs) {
      if (this.handleEls.length || layer.dataset.wire) {
        // 记号也要清掉：原来只清了手柄，重新选中同一根线时以为已经建好了，手柄就不出来（作者 2026-11-29 第四轮）
        layer.innerHTML = '';
        delete layer.dataset.sig;
        delete layer.dataset.wire;
        this.handleEls = [];
      }
      return;
    }
    // 手柄：拐点 i（via[i]）、第 i 段中间的 +（插到 via 的第 i 个位置）。位置都在导线上（World.wireHandles）
    const want: {kind: 'via' | 'add'; i: number; p: THREE.Vector3}[] = [];
    hs.via.forEach((p, i) => want.push({kind: 'via', i, p}));
    hs.add.forEach((p, i) => want.push({kind: 'add', i, p}));
    const sig = want.map((w) => `${w.kind}${w.i}`).join(',');
    if (layer.dataset.sig !== sig || layer.dataset.wire !== id) {
      layer.dataset.sig = sig;
      layer.dataset.wire = id;
      layer.innerHTML = '';
      this.handleEls = want.map((w) => {
        const el = h('div', `wh wh-${w.kind}`);
        el.title = w.kind === 'via' ? '拖动改走线；双击删掉这个拐点' : '拖出来加一个拐点';
        this.bindHandle(el, id, w.kind, w.i);
        layer.appendChild(el);
        return el;
      });
    }
    want.forEach((w, k) => {
      const p = this.view.project(w.p);
      const el = this.handleEls[k];
      if (!el) {
        return;
      }
      el.style.display = p ? '' : 'none';
      if (p) {
        el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%)`;
      }
    });
  }

  private bindHandle(el: HTMLElement, id: string, kind: 'via' | 'add', index: number): void {
    let lastTap = 0;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const now = performance.now();
      if (kind === 'via' && now - lastTap < 350) {
        this.ed.removeVia(id, index);
        lastTap = 0;
        return;
      }
      lastTap = now;
      el.setPointerCapture(e.pointerId);
      const before = this.ed.snapshotNow();
      let inserted = kind === 'via';
      let moved = false;
      this.dragging = true;
      const move = (ev: PointerEvent) => {
        const g = this.view.groundAt(ev.clientX, ev.clientY);
        if (!g) {
          return;
        }
        moved = true;
        const [x, z] = this.ed.snapVia(id, index, g.x, g.z, ev.altKey);
        el.classList.replace('wh-add', 'wh-via');
        if (!inserted) {
          // 空心的 +：第一次拖动时插进一个拐点，之后就是拖这个拐点
          this.ed.setVia(id, index, x, z, true);
          inserted = true;
        } else {
          this.ed.setVia(id, index, x, z);
        }
        // 手柄放在导线上（导线经过拐点时倒了一点圆角，差一点点）
        const on = this.world.wireHandles(id)?.via[index];
        const q = this.view.project(on ?? new THREE.Vector3(x, 0.11, z));
        if (q) {
          el.style.transform = `translate(${q.x.toFixed(1)}px, ${q.y.toFixed(1)}px) translate(-50%, -50%)`;
        }
      };
      const up = () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        this.dragging = false;
        this.ed.clearGuides();
        if (moved) {
          this.ed.commitFrom(before);
        }
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });
  }

  // ---- 快捷键一览 ----
  private buildShortcuts(): void {
    const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    const M = mac ? '⌘' : 'Ctrl';
    const groups: [string, [string, string][]][] = [
      ['工具', [
        ['V', '选择'],
        ['H', '抓手（拖动平移画布）'],
        ['按住 空格', '临时变成抓手，松开回来'],
        ['S', '网格吸附：开 / 关'],
        ['拖动时按住 Alt', '这一下不吸附'],
      ]],
      ['镜头', [
        ['滚轮', '以指针所在的地方为中心缩放'],
        ['A', '看全部'],
        ['F', '镜头飞到选中的元器件'],
        ['左键拖空白处', '转镜头（三维）；平移（2.5D）'],
        ['右键拖动', '平移'],
      ]],
      ['编辑', [
        ['R', '选中的元器件右转 90°'],
        ['Shift + R', '左转 90°'],
        ['Enter', '合上 / 断开选中的开关'],
        [`${M} + D`, '复制选中的元器件'],
        ['拖回元器件栏', '删除这个元器件'],
        [`${M} + S`, __WEB__ ? '保存（存在这台设备的浏览器里）' : '保存（存到 B 站云端）'],
        ['Delete / Backspace', '删除选中的元器件或导线'],
        ['Esc', '取消接线、取消选中'],
        [`${M} + Z`, '撤销'],
        [mac ? '⇧ + ⌘ + Z' : 'Ctrl + Y', '重做'],
      ]],
      ['导线', [
        ['拖实心的拐点', '改走线'],
        ['拖空心的 +', '加一个拐点'],
        ['双击拐点', '删掉这个拐点'],
      ]],
      ['其他', [['?', '打开这个快捷键一览']]],
    ];
    const body = $('#shortcuts-body');
    body.innerHTML = groups
      .map(
        ([g, rows]) =>
          `<section><h3>${g}</h3><table>${rows.map(([k, v]) => `<tr><td>${k.split(' + ').map((x) => `<kbd>${x}</kbd>`).join(' + ')}</td><td>${v}</td></tr>`).join('')}</table></section>`,
      )
      .join('');
  }

  // ---- 画布底部正中间：选择 / 抓手、缩小 / 放大、看全部、三维 / 2.5D ----
  private buildViewBar(): void {
    const bar = $('#view-bar');
    bar.addEventListener('pointerdown', (e) => e.stopPropagation());
    // 只放图标；鼠标悬停时在上方显示名字和说明（作者 2026-11-30："用符号表达即可，当鼠标悬停的时候可以显示功能名字"）
    const tip = $('#tip');
    let tipFor: HTMLElement | null = null;
    const showTip = (b: HTMLElement) => {
      tipFor = b;
      tip.innerHTML = '';
      tip.append(h('b', '', b.dataset.name ?? ''));
      if (b.dataset.key) {
        tip.append(h('kbd', '', b.dataset.key));
      }
      if (b.dataset.desc) {
        tip.append(h('div', '', b.dataset.desc));
      }
      tip.classList.add('show');
      const r = b.getBoundingClientRect();
      const t = tip.getBoundingClientRect();
      tip.style.left = `${Math.max(8, Math.min(innerWidth - t.width - 8, r.left + r.width / 2 - t.width / 2))}px`;
      tip.style.top = `${r.top - t.height - 8}px`;
    };
    const hideTip = () => {
      tipFor = null;
      tip.classList.remove('show');
    };
    const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    const btn = (icon: string, name: string, key: string, desc: string, fn: () => void, text = '', act = '') => {
      const b = h('button', 'pb');
      b.dataset.act = act;
      b.dataset.name = name;
      b.dataset.key = key;
      b.dataset.desc = desc;
      b.setAttribute('aria-label', name);
      b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>${text ? `<span>${text}</span>` : ''}`;
      b.addEventListener('click', () => {
        fn();
        b.blur();
        if (tipFor === b) {
          showTip(b); // 开关类的说明跟着变
        }
      });
      b.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse') {
          showTip(b);
        }
      });
      b.addEventListener('pointerleave', hideTip);
      bar.appendChild(b);
      return b;
    };
    const sep = () => bar.appendChild(h('span', 'pb-sep'));
    btn(ICON.undo, '撤销', mac ? '⌘Z' : 'Ctrl+Z', '', () => this.ed.undo(), '', 'undo');
    btn(ICON.redo, '重做', mac ? '⇧⌘Z' : 'Ctrl+Y', '', () => this.ed.redo(), '', 'redo');
    sep();
    const sel = btn(ICON.pointer, '选择', 'V', '点选、拖动元器件，从接线柱拖出导线；三维里拖空白处转镜头', () => this.ed.setTool('select'), '', 'select');
    const hand = btn(ICON.hand, '抓手', 'H', '拖动平移画布；也可以按住空格临时用', () => this.ed.setTool('hand'), '', 'hand');
    sep();
    const snapBtn = btn(ICON.magnet, '网格吸附', 'S', '', () => {
      this.ed.setSnap(!this.ed.snapOn);
      try {
        localStorage.setItem('coa-lab:snap', this.ed.snapOn ? '1' : '0');
      } catch {
        // 不存
      }
    }, '', 'snap');
    sep();
    btn(ICON.minus, '缩小', '滚轮', '', () => this.view.zoomBy(1.4), '', 'zoom-out');
    btn(ICON.plus, '放大', '滚轮', '滚轮缩放时以指针所在的地方为中心', () => this.view.zoomBy(1 / 1.4), '', 'zoom-in');
    btn(ICON.fit, '看全部', 'A', '', () => this.ed.focusAll(), '', 'fit');
    sep();
    const mode = btn(ICON.cube, '三维 / 2.5D', '', '', () => {
      this.onMode(this.view.mode === '3d' ? '2.5d' : '3d');
      paint();
    }, '三维', 'mode');
    try {
      if (localStorage.getItem('coa-lab:snap') === '0') {
        this.ed.snapOn = false;
      }
    } catch {
      // 用默认
    }
    const paint = () => {
      sel.classList.toggle('pb-active', !this.ed.handActive);
      hand.classList.toggle('pb-active', this.ed.handActive);
      snapBtn.classList.toggle('pb-active', this.ed.snapOn);
      snapBtn.dataset.name = this.ed.snapOn ? '网格吸附：开' : '网格吸附：关';
      snapBtn.dataset.desc = this.ed.snapOn
        ? '挪元器件、拖导线拐点时吸到 0.5 cm 的网格，并和别的元器件、接线柱对齐（出现粉色辅助线）；拖动时按住 Alt 临时不吸。点一下关掉'
        : '自由摆放，不吸网格、不对齐。点一下打开';
      mode.querySelector('span')!.textContent = this.view.mode === '3d' ? '三维' : '2.5D';
      mode.dataset.desc = this.view.mode === '3d' ? '现在是三维，可以转镜头。点一下换成 2.5D（固定斜俯视，手机上更流畅）' : '现在是 2.5D（固定斜俯视）。点一下换成三维';
    };
    this.ed.onTool = paint;
    paint();
  }

  updateUndo(): void {
    const u = document.querySelector<HTMLButtonElement>('#view-bar [data-act=undo]');
    const r = document.querySelector<HTMLButtonElement>('#view-bar [data-act=redo]');
    if (u && r) {
      u.disabled = !this.ed.canUndo();
      r.disabled = !this.ed.canRedo();
    }
    $('#status-count').textContent = `${this.world.doc.parts.length} 个元器件 · ${this.world.doc.wires.length} 根导线`;
  }

  private cloudShort(): string {
    const c = this.cloud;
    return c.state === 'off'
      ? '存在这台设备的浏览器里'
      : c.state === 'nologin'
        ? '没登录 B 站：只存在这台设备上'
        : c.state === 'saving'
          ? '正在存到 B 站云端…'
          : c.state === 'saved'
            ? '已存到 B 站云端'
            : c.state === 'error' || c.state === 'full'
              ? `云端没存上：${c.message}`
              : '会自动存到 B 站云端';
  }

  private renderCloud(): void {
    $('#status-cloud').textContent = this.cloudShort();
  }

  // ---- 对话框（新建、重命名、删除）：返回输入的文字，取消返回 null ----
  dialog(o: {title: string; text?: string; value?: string; ok: string; danger?: boolean}): Promise<string | null> {
    const box = $('#dlg');
    const input = $<HTMLInputElement>('#dlg-input');
    const form = $<HTMLFormElement>('#dlg-form');
    $('#dlg-title').textContent = o.title;
    $('#dlg-text').textContent = o.text ?? '';
    $('#dlg-text').hidden = !o.text;
    input.hidden = o.value === undefined;
    input.value = o.value ?? '';
    input.maxLength = NAME_MAX;
    const ok = $<HTMLButtonElement>('#dlg-ok');
    ok.textContent = o.ok;
    ok.classList.toggle('danger-btn', !!o.danger);
    box.classList.add('open');
    requestAnimationFrame(() => {
      if (!input.hidden) {
        input.focus();
        input.select();
      } else {
        ok.focus();
      }
    });
    return new Promise((resolve) => {
      const done = (v: string | null) => {
        box.classList.remove('open');
        form.onsubmit = null;
        $('#dlg-cancel').onclick = null;
        box.onclick = null;
        box.onkeydown = null;
        resolve(v);
      };
      form.onsubmit = (e) => {
        e.preventDefault();
        if (!input.hidden && !input.value.trim()) {
          input.focus();
          return;
        }
        done(input.hidden ? '' : input.value.trim());
      };
      $('#dlg-cancel').onclick = () => done(null);
      box.onclick = (e) => {
        if (e.target === box) {
          done(null);
        }
      };
      box.onkeydown = (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          done(null);
        }
      };
    });
  }

  // ---- 我的项目：顶部"项目"是下拉菜单（作者 2026-11-30："下拉菜单中显示的'新建项目'、'重命名'、'保存'等功能按钮，当点击'新建项目'功能的时候再弹窗"） ----
  private buildProjects(): void {
    const btn = $('#btn-projects');
    const menu = $('#proj-menu');
    const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    $('#kbd-save').textContent = mac ? '⌘S' : 'Ctrl+S';
    // 网站版没有 B 站云端：项目可以保存成文件带走，再从文件打开
    const fileInput = document.createElement('input');
    if (__WEB__) {
      const save = menu.querySelector('[data-m=save]')!;
      const exp = h('button', '', '保存到文件…');
      exp.dataset.m = 'export';
      exp.setAttribute('role', 'menuitem');
      const imp = h('button', '', '从文件打开…');
      imp.dataset.m = 'import';
      imp.setAttribute('role', 'menuitem');
      save.after(exp, imp);
      fileInput.type = 'file';
      fileInput.accept = '.json,application/json';
      fileInput.hidden = true;
      document.body.append(fileInput);
      fileInput.addEventListener('change', () => {
        const f = fileInput.files?.[0];
        fileInput.value = '';
        if (!f) {
          return;
        }
        f.text().then(
          (text) => {
            const r = textToProject(text);
            if ('error' in r) {
              this.hint(`没打开「${f.name}」：${r.error}`);
            } else {
              this.act.importDoc(r.name, r.doc);
            }
          },
          () => this.hint(`没打开「${f.name}」：读不出这个文件`),
        );
      });
    }
    const close = () => {
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      btn.classList.remove('on');
    };
    const open = () => {
      this.renderProjects();
      // 工具栏能横着滚，菜单放在外面、按按钮的位置摆
      const r = btn.getBoundingClientRect();
      menu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 248))}px`;
      menu.style.top = `${r.bottom + 6}px`;
      menu.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      btn.classList.add('on');
    };
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (menu.hidden) {
        open();
      } else {
        close();
      }
    });
    document.addEventListener('pointerdown', (e) => {
      if (!menu.hidden && !menu.contains(e.target as Node) && !btn.contains(e.target as Node)) {
        close();
      }
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !menu.hidden) {
        close();
      }
    });
    window.addEventListener('resize', close);
    $('#toolbar .tools').addEventListener('scroll', close);
    menu.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-m]');
      if (!b || b.disabled) {
        return;
      }
      close();
      const P = this.projects;
      const id = P?.cur?.id ?? '';
      switch (b.dataset.m) {
        case 'new':
          void this.newProject();
          break;
        case 'open':
          this.openList();
          break;
        case 'rename':
          void this.renameProject(id);
          break;
        case 'dup':
          this.act.duplicate(id);
          this.hint(`复制了一份：「${P?.list.find((p) => p.id !== id && p.name.startsWith(P.curName))?.name ?? ''}」，在"打开项目"里`);
          break;
        case 'save':
          this.act.save();
          break;
        case 'export':
          this.exportFile();
          break;
        case 'import':
          fileInput.click();
          break;
        case 'del':
          void this.deleteProject(id);
          break;
      }
    });
    const list = $('#projects');
    list.addEventListener('click', (e) => {
      if (e.target === list || (e.target as HTMLElement).closest('.help-close')) {
        list.classList.remove('open');
      }
    });
    $('#proj-new').addEventListener('click', () => {
      list.classList.remove('open');
      void this.newProject();
    });
  }

  // 网站版：把正在编辑的项目下载成文件（示例草稿也可以存）
  private exportFile(): void {
    const P = this.projects;
    if (!P) {
      return;
    }
    const name = P.curName || '我的电路';
    const file = fileNameFor(name);
    const url = URL.createObjectURL(new Blob([projectToText(name, this.world.doc)], {type: 'application/json'}));
    const a = document.createElement('a');
    a.href = url;
    a.download = file;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    this.hint(`已保存到文件「${file}」（在浏览器的下载里）`);
  }

  private openList(): void {
    this.renderProjects();
    $('#projects').classList.add('open');
  }

  private async newProject(): Promise<void> {
    const name = await this.dialog({title: '新建项目', text: '新建一个空白项目，当前的项目已经自动保存。', value: this.projects?.uniqueName('未命名电路') ?? '未命名电路', ok: '创建'});
    if (name) {
      this.act.create(name);
      this.hint(`新建了「${this.projects?.curName ?? name}」：从元器件栏把元器件拖进来`);
    }
  }

  private async renameProject(id: string): Promise<void> {
    const P = this.projects;
    const name = await this.dialog({title: '重命名项目', value: P?.draft ? P.draft.name : (P?.list.find((p) => p.id === id)?.name ?? ''), ok: '确定'});
    if (name) {
      this.act.rename(id, name);
    }
  }

  private async deleteProject(id: string): Promise<void> {
    const p = this.projects?.list.find((x) => x.id === id);
    if (!p) {
      return;
    }
    const ok = await this.dialog({title: '删除项目', text: `删除「${p.name}」？删了不能恢复${this.cloud.writable ? '，B 站云端的也一起删掉' : ''}。`, ok: '删除', danger: true});
    if (ok !== null) {
      this.act.remove(id);
      this.hint(`删掉了项目「${p.name}」`);
    }
  }

  renderProjects(): void {
    const P = this.projects;
    if (!P) {
      return;
    }
    $('#proj-name').textContent = P.curName + (P.draft ? '（示例）' : '');
    const c = this.cloud;
    const used = Math.min(100, Math.round((c.used / CLOUD_KEYS) * 100));
    // 菜单：示例草稿不能复制、删除（还不是项目）
    const menu = $('#proj-menu');
    menu.querySelector<HTMLButtonElement>('[data-m=dup]')!.disabled = !!P.draft;
    menu.querySelector<HTMLButtonElement>('[data-m=del]')!.disabled = !!P.draft;
    const foot = $('#proj-menu-foot');
    foot.textContent = c.writable && c.state !== 'error' && c.state !== 'full' ? `${this.cloudShort()} · 云端已用 ${used}%` : this.cloudShort();
    foot.className = `dd-foot ${c.state}`;
    const line = $('#proj-cloud');
    line.className = `proj-cloud ${c.state}`;
    line.innerHTML = '';
    if (c.state === 'off') {
      line.textContent = __WEB__
        ? '项目存在这台设备的浏览器里。换设备、或者清理浏览器之前，用“项目”菜单里的“保存到文件”存一份，以后用“从文件打开”接着搭。'
        : '这里用不了 B 站云存储（预览页、或者不是从 B 站打开的）：项目只存在这台设备的浏览器里，换设备看不到。';
    } else if (c.state === 'nologin') {
      line.textContent = '没登录 B 站：项目只存在这台设备上。登录 B 站以后再打开，项目会存到云端，换手机、换电脑都能打开。';
    } else {
      line.append(h('span', '', '项目存在你的 B 站账号里，换手机、换电脑都能打开。'));
      const bar = h('span', 'proj-usage');
      const fill = h('i');
      fill.style.width = `${used}%`;
      bar.append(fill);
      line.append(h('span', 'proj-used', `云端已用 ${used}%`), bar);
      if (c.state === 'error' || c.state === 'full') {
        line.append(h('div', 'proj-err', `没存上：${c.message}`));
      }
    }
    const list = $('#proj-list');
    list.innerHTML = '';
    if (P.draft) {
      const row = h('div', 'proj-row cur draft');
      const main = h('div', 'proj-main');
      main.append(h('div', 'proj-title', P.draft.name), h('div', 'proj-meta', '正在看的示例，还没存。改了电路会自动存成一个项目'));
      row.append(main);
      list.append(row);
    }
    const fmt = (ts: number) => {
      const d = new Date(ts);
      const p2 = (n: number) => String(n).padStart(2, '0');
      const today = new Date().toDateString() === d.toDateString();
      return today ? `今天 ${p2(d.getHours())}:${p2(d.getMinutes())}` : `${d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}-`}${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
    };
    for (const p of P.list) {
      const isCur = P.cur?.id === p.id;
      const row = h('div', `proj-row${isCur ? ' cur' : ''}`);
      row.dataset.id = p.id;
      const main = h('button', 'proj-main');
      const doc = P.readDoc(p.id);
      const where = c.writable ? (p.synced ? '已存到云端' : '等着存到云端') : '只在这台设备上';
      main.append(h('div', 'proj-title', p.name), h('div', 'proj-meta', `${fmt(p.ts)} · ${doc?.parts.length ?? 0} 个元器件 · ${where}`));
      if (isCur) {
        main.querySelector('.proj-title')!.append(h('span', 'proj-tag', '正在编辑'));
      }
      main.addEventListener('click', () => {
        if (!isCur) {
          this.act.open(p.id);
        }
        $('#projects').classList.remove('open');
      });
      const acts = h('div', 'proj-acts');
      const btn = (label: string, f: () => void, cls = '') => {
        const b = h('button', `tb ${cls}`, label);
        b.dataset.a = label;
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          f();
        });
        acts.append(b);
      };
      btn('重命名', () => void this.renameProject(p.id));
      btn('复制', () => this.act.duplicate(p.id));
      btn('删除', () => void this.deleteProject(p.id), 'del');
      row.append(main, acts);
      list.append(row);
    }
    if (!P.list.length && !P.draft) {
      list.append(h('div', 'proj-empty', '还没有项目'));
    }
  }

  // ---- 拖回元器件栏删除：元器件栏上盖一层虚线框"松手删除" ----
  private buildTrash(): void {
    const trash = $('#trash');
    const pal = $('#palette');
    this.ed.trashAt = (x, y) => {
      const r = pal.getBoundingClientRect();
      return r.width > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };
    this.ed.onTrash = (on) => {
      if (on) {
        const r = pal.getBoundingClientRect();
        Object.assign(trash.style, {left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`});
      }
      trash.classList.toggle('show', on);
    };
  }

  hint(s: string): void {
    const el = $('#hint');
    el.onclick = () => el.classList.remove('show');
    el.textContent = s;
    el.classList.toggle('show', !!s);
    clearTimeout(this.hintTimer);
    if (s) {
      this.hintTimer = window.setTimeout(() => el.classList.remove('show'), 5000);
    }
  }

  // ---- 右边：属性 ----
  renderPanel(): void {
    const body = $('#panel-body');
    const s = this.ed.sel;
    const key = JSON.stringify(s) + JSON.stringify(s?.part ? this.world.partById(s.part) : null);
    if (key === this.lastPanelKey) {
      return;
    }
    this.lastPanelKey = key;
    body.innerHTML = '';
    this.readoutEls = [];
    document.body.classList.toggle('has-sel', !!s);
    if (s?.part) {
      const d = this.world.partById(s.part);
      if (!d) {
        return;
      }
      const def = PARTS[d.kind];
      $('#panel-title').textContent = def.name;
      body.appendChild(h('p', 'panel-desc', def.desc));

      const sec = (title: string) => {
        const box = h('section', 'sec');
        box.appendChild(h('h3', '', title));
        body.appendChild(box);
        return box;
      };
      const row = (box: HTMLElement, label: string, ctrl: HTMLElement) => {
        const r = h('label', 'row');
        r.appendChild(h('span', 'row-k', label));
        r.appendChild(ctrl);
        box.appendChild(r);
      };

      const basic = sec('基本');
      const name = document.createElement('input');
      name.value = d.label;
      name.maxLength = 24;
      name.addEventListener('change', () => this.ed.setLabel(d.id, name.value.trim() || d.label));
      row(basic, '名称', name);
      const pos = h('div', 'pair');
      for (const axis of ['x', 'z'] as const) {
        const inp = document.createElement('input');
        inp.type = 'number';
        inp.step = '0.5';
        inp.value = String(d[axis]);
        inp.addEventListener('change', () => {
          const v = Number(inp.value);
          if (Number.isFinite(v)) {
            this.ed.setPos(d.id, axis === 'x' ? v : d.x, axis === 'z' ? v : d.z);
          }
        });
        const w = h('span', 'unit-wrap');
        w.append(h('i', '', axis === 'x' ? '左右' : '前后'), inp, h('em', '', 'cm'));
        w.title = axis === 'x' ? '左右位置（厘米，往右为正）' : '前后位置（厘米，往前为正）';
        pos.appendChild(w);
      }
      row(basic, '位置 cm', pos);
      const rot = h('div', 'pair');
      const rl = h('button', 'mini', '↺ 左转');
      rl.addEventListener('click', () => this.ed.rotate(d.id, -1));
      const rr = h('button', 'mini', '右转 ↻');
      rr.addEventListener('click', () => this.ed.rotate(d.id, 1));
      rot.append(rl, h('span', 'rot-v', `${d.rot * 90}°`), rr);
      row(basic, '朝向', rot);

      if (def.specs.length) {
        const ps = sec('参数');
        for (const spec of def.specs) {
          row(ps, spec.label, this.control(d.id, spec, d.props[spec.key]));
        }
      }

      const live = sec('实时');
      const v = this.world.parts.get(d.id);
      if (v) {
        const read = () => def.readouts(d, v.live, this.world.ctx());
        for (const [i, [k]] of read().entries()) {
          const val = h('span', 'row-v');
          const r = h('div', 'row');
          r.append(h('span', 'row-k', k), val);
          live.appendChild(r);
          this.readoutEls.push({el: val, get: () => read()[i]?.[1] ?? ''});
        }
      }

      const terms = sec('接线柱');
      for (const [k, label] of Object.entries(def.termLabels)) {
        const n = this.world.doc.wires.filter((w) => (w.a.part === d.id && w.a.term === k) || (w.b.part === d.id && w.b.term === k)).length;
        const r = h('div', 'row');
        r.append(h('span', 'row-k', label), h('span', 'row-v dim', n ? `接了 ${n} 根线` : '没接'));
        terms.appendChild(r);
      }

      const del = h('button', 'danger', '删除这个元器件');
      del.addEventListener('click', () => this.ed.removeSelected());
      body.appendChild(del);
    } else if (s?.wire) {
      const w = this.world.doc.wires.find((x) => x.id === s.wire);
      if (!w) {
        return;
      }
      $('#panel-title').textContent = '导线';
      const name = (t: {part: string; term: string}) => {
        const p = this.world.partById(t.part);
        return p ? `${p.label} · ${PARTS[p.kind].termLabels[t.term]}` : '?';
      };
      const box = h('section', 'sec');
      box.appendChild(h('h3', '', '连接'));
      for (const [k, t] of [['一头', w.a], ['另一头', w.b]] as const) {
        const r = h('div', 'row');
        r.append(h('span', 'row-k', k), h('span', 'row-v', name(t)));
        box.appendChild(r);
      }
      const r = h('div', 'row');
      const val = h('span', 'row-v');
      r.append(h('span', 'row-k', '电流'), val);
      box.appendChild(r);
      this.readoutEls.push({
        el: val,
        get: () => {
          const a = Math.abs(this.world.sol.amp.get(`w:${w.id}`) ?? 0);
          return a < 1e-4 ? '没有电流' : a < 0.1 ? `${(a * 1000).toFixed(1)} mA` : `${a.toFixed(3)} A`;
        },
      });
      body.appendChild(box);
      const del = h('button', 'danger', '删除这根导线');
      del.addEventListener('click', () => this.ed.removeSelected());
      body.appendChild(del);
    } else {
      $('#panel-title').textContent = '属性';
      const empty = h('div', 'empty');
      empty.innerHTML =
        '<p>点画布上的元器件或导线，这里显示它的属性。</p>' +
        '<ul><li>从左边把元器件<b>拖</b>到画布上</li><li>从一个<b>接线柱</b>拖到另一个接线柱，接一根线</li><li><b>双击</b>开关：合上 / 断开</li><li>R 转向，Delete 删除，⌘Z / Ctrl+Z 撤销</li></ul>';
      body.appendChild(empty);
    }
    this.tickReadouts();
  }

  private control(id: string, spec: PropSpec, value: number | boolean | undefined): HTMLElement {
    if (spec.kind === 'bool') {
      const b = h('button', `toggle ${value ? 'on' : ''}`, value ? spec.on : spec.off);
      b.addEventListener('click', () => this.ed.setProp(id, spec.key, !value));
      return b;
    }
    const inp = document.createElement('input');
    inp.type = 'number';
    inp.min = String(spec.min);
    inp.max = String(spec.max);
    inp.step = String(spec.step);
    inp.value = String(value);
    inp.addEventListener('change', () => {
      const v = Math.min(spec.max, Math.max(spec.min, Number(inp.value)));
      if (Number.isFinite(v)) {
        this.ed.setProp(id, spec.key, v);
      }
    });
    const w = h('span', 'unit-wrap');
    w.append(inp, h('em', '', spec.unit));
    return w;
  }

  // 每一帧：实时的读数、画布上的名字
  tick(): void {
    this.tickReadouts();
    this.tickLabels();
    this.tickPartBar();
  }

  private tickReadouts(): void {
    for (const r of this.readoutEls) {
      const t = r.get();
      if (r.el.textContent !== t) {
        r.el.textContent = t;
      }
    }
  }

  // 选中的元器件，名字可以点：双击（手机上点两下）就在名字上直接改。自己数两下，不用 dblclick（手机上不一定有）
  private bindLabel(el: HTMLElement): void {
    el.addEventListener('pointerdown', (e) => {
      if (el.classList.contains('sel')) {
        e.stopPropagation(); // 不让画布当成点了空白处
      }
    });
    el.addEventListener('pointerup', (e) => {
      const id = el.dataset.id ?? '';
      if (!el.classList.contains('sel') || this.editingLabel === id) {
        return;
      }
      e.stopPropagation();
      const now = performance.now();
      if (this.labelTap.id === id && now - this.labelTap.t < 400) {
        this.labelTap = {t: 0, id: ''};
        this.editLabel(el, id);
      } else {
        this.labelTap = {t: now, id};
      }
    });
  }

  private editLabel(el: HTMLElement, id: string): void {
    const d = this.world.partById(id);
    if (!d) {
      return;
    }
    this.editingLabel = id;
    el.classList.add('editing');
    const input = document.createElement('input');
    input.className = 'tag-input';
    input.value = d.label;
    input.maxLength = 24;
    input.setAttribute('aria-label', '元器件的名字');
    const fit = () => (input.style.width = `${Math.max(3, [...input.value].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 2 : 1.1), 0)) * 0.5 + 2.4}em`);
    fit();
    el.textContent = '';
    el.append(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (save: boolean) => {
      if (done) {
        return;
      }
      done = true;
      this.editingLabel = '';
      el.classList.remove('editing');
      const v = input.value.trim();
      input.remove();
      const cur = this.world.partById(id);
      el.textContent = cur?.label ?? '';
      if (save && cur && v && v !== cur.label) {
        this.ed.setLabel(id, v);
      }
    };
    input.addEventListener('input', fit);
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('cancel', () => finish(false));
  }

  private tickLabels(): void {
    const layer = $('#labels');
    const seen = new Set<string>();
    if (this.showLabels) {
      for (const d of this.world.doc.parts) {
        if (d.kind === 'junction') {
          continue;
        }
        seen.add(d.id);
        let el = this.labels.get(d.id);
        if (!el) {
          el = h('div', 'tag');
          el.dataset.id = d.id;
          this.bindLabel(el);
          layer.appendChild(el);
          this.labels.set(d.id, el);
        }
        if (this.editingLabel !== d.id && el.textContent !== d.label) {
          el.textContent = d.label;
        }
        const p = this.view.project(new THREE.Vector3(d.x, this.world.partHeight(d.id) + 1.2, d.z));
        el.style.display = p ? '' : 'none';
        if (p) {
          el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
        }
        el.classList.toggle('sel', this.ed.sel?.part === d.id);
      }
    }
    // 改名的时候取消选中了、元器件删了：收起输入框（不存）
    if (this.editingLabel && (this.ed.sel?.part !== this.editingLabel || !seen.has(this.editingLabel))) {
      this.labels.get(this.editingLabel)?.querySelector('input')?.dispatchEvent(new CustomEvent('cancel'));
    }
    for (const [id, el] of [...this.labels]) {
      if (!seen.has(id)) {
        el.remove();
        this.labels.delete(id);
      }
    }
  }
}

// 浮动工具栏的图标（24 × 24，描边）
const ICON = {
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  rotL: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4 3.5v4.5h4.5"/>',
  rotR: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M20 3.5v4.5h-4.5"/>',
  magnet: '<path d="M6 4h4v7a2 2 0 0 0 4 0V4h4v7a6 6 0 0 1-12 0z"/><path d="M6 8h4M14 8h4"/>',
  reroute: '<path d="M4 18c4 0 4-12 8-12s4 12 8 12"/><path d="M17 15l3 3-3 3"/>',
  pointer: '<path d="M6 3.5l12 7.2-5.3 1.3 3.1 5.6-2.3 1.3-3.1-5.6L6.5 17z"/>',
  hand: '<path d="M8 12.5V6a1.5 1.5 0 0 1 3 0v5.5M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V5.5a1.5 1.5 0 0 1 3 0V12M17 9.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-1a7 7 0 0 1-5.6-2.8L3.6 15a1.6 1.6 0 0 1 2.5-2l1.9 2"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  fit: '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>',
  cube: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>',
  off: '<path d="M3 16h4M17 16h4"/><circle cx="7" cy="16" r="1.3"/><circle cx="17" cy="16" r="1.3"/><path d="M7.9 15.2L16 8.5"/>',
  on: '<path d="M3 16h4M17 16h4"/><circle cx="7" cy="16" r="1.3"/><circle cx="17" cy="16" r="1.3"/><path d="M8.3 16h7.4"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8"/>',
  del: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12.5A1.5 1.5 0 0 0 8.5 21h7a1.5 1.5 0 0 0 1.5-1.5L18 7M9 7V4.5A.5.5 0 0 1 9.5 4h5a.5.5 0 0 1 .5.5V7"/>',
} as const;
