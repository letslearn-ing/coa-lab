// 计组模拟实验室：入口。
import * as THREE from 'three';
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js';
import {Editor} from './editor';
import {EXAMPLES} from './examples';
import {makeMaterials} from './models';
import {PART_ORDER, PARTS} from './parts';
import {Cloud, Projects} from './storage';
import {UI} from './ui';
import {Viewport, ViewMode} from './viewport';
import {Doc, emptyDoc, World} from './world';
import './style.css';

const MODE_KEY = 'coa-lab:mode';

// 手机：粗指针（手指）而且屏幕窄。默认用 2.5D
const isMobile = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820;

const boot = async () => {
  const host = document.getElementById('canvas')!;
  const view = new Viewport(host, isMobile);
  try {
    const m = localStorage.getItem(MODE_KEY) as ViewMode | null;
    if (m === '3d' || m === '2.5d') {
      view.setMode(m);
    }
  } catch {
    // 不让用 localStorage：用默认
  }
  const world = new World(view);
  const ed = new Editor(world, view);
  const cloud = new Cloud();
  const ui = new UI(ed, world, view, cloud, (m) => {
    view.setMode(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      // 不存
    }
  });

  // 存档（storage.ts）：本地半秒后存；云端改完停 20 秒、页面切到后台、新建 / 改名 / 删除项目时存
  const projects = new Projects(cloud);
  let loading = false; // 换项目、打开示例时 ed.load 也会叫 onChange，那不算改了电路
  let localTimer = 0;
  let cloudTimer = 0;
  const flushLocal = () => {
    if (localTimer) {
      clearTimeout(localTimer);
      localTimer = 0;
      projects.touch(world.doc);
      ui.renderProjects();
    }
  };
  const pushSoon = (ms = 20000) => {
    clearTimeout(cloudTimer);
    if (cloud.writable) {
      cloudTimer = window.setTimeout(() => void projects.push().then(() => ui.renderProjects()), ms);
    }
  };
  const pushNow = () => {
    flushLocal();
    clearTimeout(cloudTimer);
    return projects.push().then(() => ui.renderProjects());
  };
  ed.onChange = () => {
    ui.updateUndo();
    ui.renderPanel();
    if (loading) {
      return;
    }
    clearTimeout(localTimer);
    localTimer = window.setTimeout(() => {
      localTimer = 0;
      projects.touch(world.doc);
      ui.renderProjects();
      pushSoon();
    }, 500);
  };
  const show = (doc: Doc, fit = true) => {
    loading = true;
    ed.select(null);
    ed.load(doc);
    loading = false;
    if (fit) {
      view.fit(world.bounds());
    }
    ed.refresh();
    ui.updateUndo();
    ui.renderProjects();
  };
  ui.projects = projects;
  ui.act = {
    open: (id) => {
      flushLocal();
      void pushNow();
      const d = projects.open(id);
      if (d) {
        show(d);
      }
    },
    create: (name) => {
      flushLocal();
      void pushNow();
      const d = emptyDoc();
      projects.create(projects.uniqueName(name), d);
      show(d);
      pushSoon(1500);
    },
    example: (i) => {
      bootDraft = false;
      const x = EXAMPLES[i];
      flushLocal();
      void pushNow();
      const d = x.doc();
      projects.startDraft(x.name, d);
      show(d);
      ui.hint(`示例「${x.name}」：${x.desc}。改了电路会自动存成一个新项目`);
    },
    rename: (id, name) => {
      if (projects.draft) {
        // 示例草稿改名：存成项目
        projects.create(projects.uniqueName(name), world.doc);
      } else {
        projects.rename(id, name);
      }
      ui.renderProjects();
      pushSoon(1500);
    },
    duplicate: (id) => {
      flushLocal();
      projects.duplicate(id);
      ui.renderProjects();
      pushSoon(1500);
    },
    remove: (id) => {
      const wasCur = projects.cur?.id === id;
      if (wasCur) {
        clearTimeout(localTimer);
        localTimer = 0;
      }
      projects.remove(id);
      if (wasCur) {
        const next = projects.list[0];
        const d = next ? projects.open(next.id) : null;
        if (d) {
          show(d);
        } else {
          const e = emptyDoc();
          projects.create(projects.uniqueName('未命名电路'), e);
          show(e);
        }
      }
      ui.renderProjects();
      pushSoon(1500);
    },
    save: () => {
      flushLocal();
      if (projects.draft) {
        projects.create(projects.uniqueName(projects.draft.name), world.doc);
      }
      ui.renderProjects();
      if (!cloud.writable) {
        ui.hint(
          __WEB__
            ? '已保存在这台设备的浏览器里（换设备用“保存到文件”）'
            : cloud.state === 'nologin'
              ? '已保存在这台设备上（没登录 B 站，存不到云端）'
              : '已保存在这台设备上（这里用不了 B 站云存储）',
        );
        return;
      }
      void pushNow().then(() => ui.hint((cloud.state === 'saved' || cloud.state === 'idle') ? `「${projects.curName}」已保存到 B 站云端` : `已保存在这台设备上；云端没存上：${cloud.message}`));
    },
    importDoc: (name, doc) => {
      bootDraft = false;
      flushLocal();
      void pushNow();
      const p = projects.create(projects.uniqueName(name), doc);
      show(doc);
      ui.hint(`已从文件打开「${p.name}」，存成了一个新项目`);
    },
  };

  // 从云端读回来以后：当前项目被换了（别的设备上改得更新，或者删了）就重新显示
  let lastPull = 0;
  let bootDraft = false;
  let toldLogin = false;
  const pull = async () => {
    flushLocal();
    lastPull = Date.now();
    const r = await projects.pull();
    // 这台设备上第一次打开（放的是示例草稿），云端有项目：打开最近改过的那个，接着搭
    if (r && bootDraft && projects.draft && projects.list[0]) {
      bootDraft = false;
      ui.act.open(projects.list[0].id);
    } else if (r?.curChanged) {
      const d = projects.cur ? projects.readDoc(projects.cur.id) : null;
      if (d) {
        show(d);
      } else if (projects.list[0]) {
        ui.act.open(projects.list[0].id);
      }
    }
    ui.renderProjects();
    if (cloud.state === 'nologin' && !toldLogin) {
      toldLogin = true;
      ui.hint('没登录 B 站：项目只存在这台设备上。登录以后会存到 B 站云端，换手机、换电脑都能打开');
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      void pushNow();
    } else if (cloud.state !== 'off' && (cloud.state === 'nologin' || cloud.state === 'error' || Date.now() - lastPull > 60000)) {
      // 回到页面：刚登录了、上次没读成、或者隔了一分钟以上（可能在别的设备上改过），再读一次
      void pull();
    }
  });

  // 打开时：先用本地的（没有项目就放第一个示例当草稿），马上能用；再读云端的
  const first = projects.start();
  if (first) {
    show(first);
  } else {
    const d = EXAMPLES[0].doc();
    projects.startDraft(EXAMPLES[0].name, d);
    show(d);
    bootDraft = true;
  }
  void (async () => {
    if (await cloud.init()) {
      await pull();
    }
  })();

  // B 站 App 里全屏时：给状态栏、底部互动条留出地方（SDK 的 safeArea；Web 端没有这个能力）
  const toy = window.toy;
  if (toy) {
    const pad = (s: {safeArea: {top: number; bottom: number; left: number; right: number}}) => {
      const r = document.documentElement.style;
      r.setProperty('--safe-top', `${s.safeArea.top}px`);
      r.setProperty('--safe-bottom', `${s.safeArea.bottom}px`);
      r.setProperty('--safe-left', `${s.safeArea.left}px`);
      r.setProperty('--safe-right', `${s.safeArea.right}px`);
    };
    try {
      if (await toy.isSupport('onContainerChange')) {
        toy.onContainerChange(pad);
      }
    } catch {
      // 不在 App 里
    }
  }

  let last = performance.now();
  let frames = 0;
  const loop = (now: number) => {
    const dt = (now - last) / 1000;
    last = now;
    world.step(dt);
    view.render();
    ui.tick();
    frames++;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  // 元器件栏的小图：用同一套模型在一个小画布上各拍一张（等第一帧画完再拍，不耽误打开）
  setTimeout(() => {
    try {
      renderThumbs(ui);
    } catch (e) {
      console.warn('元器件小图没拍成', e);
    }
  }, 300);

  document.body.classList.add('ready');
  // 给检查脚本用（tools/check.mjs）
  (window as unknown as {__lab: unknown}).__lab = {ed, world, view, ui, projects, cloud, examples: EXAMPLES, frames: () => frames};
};

const renderThumbs = (ui: UI) => {
  const W = 168;
  const H = 120;
  const r = new THREE.WebGLRenderer({antialias: true, alpha: true, preserveDrawingBuffer: true});
  r.setPixelRatio(2);
  r.setSize(W, H);
  r.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(r);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = env;
  scene.environmentIntensity = 0.3;
  const key = new THREE.DirectionalLight('#fff3e6', 1.15);
  key.position.set(-8, 14, 9);
  scene.add(key, new THREE.DirectionalLight('#e6eeff', 0.9).translateX(6).translateY(9).translateZ(-12), new THREE.HemisphereLight('#dfe6ff', '#0c0c0c', 0.25));
  const mats = makeMaterials();
  const cam = new THREE.PerspectiveCamera(30, W / H, 0.1, 200);
  for (const kind of PART_ORDER) {
    const inst = PARTS[kind].create(mats);
    if (kind === 'lamp') {
      inst.show({id: '', kind, x: 0, z: 0, rot: 0, label: '', props: PARTS[kind].defaults}, {arm: 0, target: 0, glow: 0.9, warn: ''}, 1);
    }
    if (kind === 'switch') {
      inst.show({id: '', kind, x: 0, z: 0, rot: 0, label: '', props: {closed: false}}, {arm: 0, target: 0, glow: 0, warn: ''}, 1);
    }
    inst.group.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      const k = m?.userData.envIntensity;
      if (m instanceof THREE.MeshStandardMaterial && typeof k === 'number') {
        m.envMap = env;
        m.envMapIntensity = k;
      }
    });
    scene.add(inst.group);
    const box = new THREE.Box3().setFromObject(inst.group);
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const dist = (Math.max(size.x, size.z * 1.4, size.y * 1.6) / 2 / Math.tan(THREE.MathUtils.degToRad(15))) * 0.82;
    cam.position.copy(c).add(new THREE.Vector3(0, 0.55, 0.84).normalize().multiplyScalar(dist));
    cam.lookAt(c);
    r.render(scene, cam);
    ui.setThumb(kind, r.domElement.toDataURL('image/png'));
    scene.remove(inst.group);
    inst.dispose();
  }
  env.dispose();
  pmrem.dispose();
  r.dispose();
  r.forceContextLoss();
};

boot().catch((e) => {
  console.error(e);
  const el = document.getElementById('fatal');
  if (el) {
    el.textContent = `打开失败：${(e as Error).message ?? e}。这台设备可能不支持 WebGL。`;
    el.hidden = false;
  }
});
