// 三维画布：渲染器、两种镜头（三维的透视镜头 / 2.5D 的固定斜俯视正交镜头）、无限网格、灯光、辉光。
// 单位是厘米（和课程动画的模型一样），桌面是 y = 0。
// 2.5D：镜头不能转，只能平移、缩放；不画阴影、不加辉光，给手机用（作者 2026-11-29："手机上可退到2.5D"）。
import * as THREE from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js';
import {EffectComposer} from 'three/examples/jsm/postprocessing/EffectComposer.js';
import {OutputPass} from 'three/examples/jsm/postprocessing/OutputPass.js';
import {RenderPass} from 'three/examples/jsm/postprocessing/RenderPass.js';
import {ShaderPass} from 'three/examples/jsm/postprocessing/ShaderPass.js';
import {UnrealBloomPass} from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {BG} from './theme';

export type ViewMode = '3d' | '2.5d';

const GRID_VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
// 网格线：细线每 1 cm、粗线每 10 cm；离视野中心越远越淡（fade 跟着镜头远近变）。用屏幕空间导数画，线宽在屏幕上不变
const GRID_FRAG = /* glsl */ `
varying vec3 vWorld;
uniform vec3 uCenter;
uniform float uFade;
uniform float uMinor;
float line(vec2 p, float step) {
  vec2 g = abs(fract(p / step - 0.5) - 0.5) / fwidth(p / step);
  return 1.0 - min(min(g.x, g.y), 1.0);
}
void main() {
  vec2 p = vWorld.xz;
  float minor = line(p, 1.0) * uMinor;
  float major = line(p, 10.0);
  float d = length(p - uCenter.xz);
  float fade = 1.0 - smoothstep(uFade * 0.55, uFade, d);
  float a = max(minor * 0.055, major * 0.13) * fade;
  // 原点的两根轴稍亮一点
  vec2 ax = abs(p) / fwidth(p);
  float axis = (1.0 - min(min(ax.x, ax.y), 1.0)) * 0.08 * fade;
  gl_FragColor = vec4(vec3(1.0), max(a, axis));
}`;

export class Viewport {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly persp = new THREE.PerspectiveCamera(35, 1, 0.5, 4000);
  readonly ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -2000, 4000);
  camera: THREE.Camera = this.persp;
  controls: OrbitControls;
  mode: ViewMode = '3d';
  // 抓手（平移）：按住空格或者选了抓手工具时，左键拖动是平移
  private hand = false;
  private composer: EffectComposer | null = null;
  // 辉光只给标了 userData.glow 的东西（灯丝、电流小亮点），照课程动画 Stage.tsx 的做法：
  // 单独画一遍"发光层"（别的东西涂黑、灯泡玻璃藏起来）做辉光，再叠到正常画面上。
  // 原来按亮度阈值挑，瓷底座、接线柱被主光照得很亮时也跟着发光（2026-11-29 截图里开关整块发白）
  private glowComposer: EffectComposer | null = null;
  private readonly black = new THREE.MeshBasicMaterial({color: 0x000000});
  private readonly key: THREE.DirectionalLight;
  private readonly grid: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly shadowCatcher: THREE.Mesh;
  private readonly env: THREE.Texture;
  private width = 1;
  private height = 1;
  private readonly ray = new THREE.Raycaster();

  constructor(private readonly host: HTMLElement, mobile: boolean) {
    this.renderer = new THREE.WebGLRenderer({antialias: true, powerPreference: 'high-performance'});
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, mobile ? 1.5 : 2));
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    host.appendChild(this.renderer.domElement);
    this.scene.background = new THREE.Color(BG);

    // 环境光照（金属、玻璃的反射）：three.js 自带的房间，和课程动画的默认一样，不用外部 HDR 文件
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environment = this.env;
    this.scene.environmentIntensity = 0.3;

    // 灯光：照课程动画 Stage.tsx 的主光、轮廓光、补光
    this.key = new THREE.DirectionalLight('#fff3e6', 1.15);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.02;
    this.scene.add(this.key, this.key.target);
    const rim = new THREE.DirectionalLight('#e6eeff', 0.9);
    rim.position.set(6, 9, -12);
    this.scene.add(rim);
    this.scene.add(new THREE.HemisphereLight('#dfe6ff', '#0c0c0c', 0.15));

    this.grid = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        vertexShader: GRID_VERT,
        fragmentShader: GRID_FRAG,
        uniforms: {uCenter: {value: new THREE.Vector3()}, uFade: {value: 100}, uMinor: {value: 1}},
        transparent: true,
        depthWrite: false,
      }),
    );
    this.grid.renderOrder = -2;
    this.scene.add(this.grid);
    this.shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({opacity: 0.55, depthWrite: false}));
    this.shadowCatcher.receiveShadow = true;
    this.shadowCatcher.position.y = 0.002;
    this.shadowCatcher.renderOrder = -1;
    this.scene.add(this.shadowCatcher);

    this.persp.position.set(0, 34, 40);
    this.controls = this.makeControls(this.persp, new THREE.Vector3(0, 0, 0));
    this.setMode(mobile ? '2.5d' : '3d');
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
  }

  // 新加进场景的东西：金属、玻璃单独的环境反射强度（模型的材质 userData.envIntensity，和课程动画一样）
  applyEnv(root: THREE.Object3D): void {
    root.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      for (const x of Array.isArray(m) ? m : m ? [m] : []) {
        const k = x.userData.envIntensity;
        if (typeof k === 'number' && x instanceof THREE.MeshStandardMaterial && x.envMap !== this.env) {
          x.envMap = this.env;
          x.envMapIntensity = k;
          x.needsUpdate = true;
        }
      }
    });
  }

  private makeControls(cam: THREE.Camera, target: THREE.Vector3): OrbitControls {
    const c = new OrbitControls(cam, this.renderer.domElement);
    c.target.copy(target);
    c.enableDamping = true;
    c.dampingFactor = 0.12;
    c.screenSpacePanning = false;
    c.zoomToCursor = true;
    // 用户自己动镜头：飞到一半的动画停下
    c.addEventListener('start', () => {
      this.fly = null;
    });
    return c;
  }

  setMode(mode: ViewMode): void {
    const target = this.controls.target.clone();
    this.controls.dispose();
    this.mode = mode;
    if (mode === '3d') {
      // 从 2.5D 切回来：镜头放在同一个中心的斜上方，远近按正交镜头的缩放换算
      if (this.camera === this.ortho) {
        const dist = 60 / this.ortho.zoom;
        this.persp.position.copy(target).add(new THREE.Vector3(0, 0.65, 0.76).normalize().multiplyScalar(dist));
      }
      this.camera = this.persp;
      this.controls = this.makeControls(this.persp, target);
      this.controls.minDistance = 6;
      this.controls.maxDistance = 600;
      this.controls.maxPolarAngle = THREE.MathUtils.degToRad(84);
    } else {
      // 固定从正前方斜 58° 往下看（看得见接线柱的高低，又不会互相挡住太多）
      if (this.camera === this.persp) {
        this.ortho.zoom = 60 / this.persp.position.distanceTo(target);
      }
      const dir = new THREE.Vector3(0, Math.sin(THREE.MathUtils.degToRad(58)), Math.cos(THREE.MathUtils.degToRad(58)));
      this.ortho.position.copy(target).addScaledVector(dir, 400);
      this.ortho.lookAt(target);
      this.camera = this.ortho;
      this.controls = this.makeControls(this.ortho, target);
      this.controls.enableRotate = false;
      this.controls.minZoom = 0.08;
      this.controls.maxZoom = 12;
    }
    this.applyButtons();
    const fancy = mode === '3d';
    this.renderer.shadowMap.enabled = fancy;
    this.shadowCatcher.visible = fancy;
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m) {
        m.needsUpdate = true;
      }
    });
    this.composer?.dispose();
    this.glowComposer?.dispose();
    this.composer = null;
    this.glowComposer = null;
    if (fancy) {
      const glowTarget = new THREE.WebGLRenderTarget(1, 1, {type: THREE.HalfFloatType});
      this.glowComposer = new EffectComposer(this.renderer, glowTarget);
      this.glowComposer.renderToScreen = false;
      this.glowComposer.addPass(new RenderPass(this.scene, this.camera));
      this.glowComposer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.75, 0.45, 0));
      const target = new THREE.WebGLRenderTarget(1, 1, {type: THREE.HalfFloatType, samples: 4});
      this.composer = new EffectComposer(this.renderer, target);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      const mix = new ShaderPass({
        uniforms: {tDiffuse: {value: null}, tBloom: {value: null}},
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader:
          'uniform sampler2D tDiffuse; uniform sampler2D tBloom; varying vec2 vUv; void main() { gl_FragColor = texture2D(tDiffuse, vUv) + vec4(texture2D(tBloom, vUv).rgb, 0.0); }',
      });
      // 辉光的结果在 renderTarget2（RenderPass 画进 readBuffer，UnrealBloomPass 把辉光叠在 readBuffer 上；和课程动画 Stage.tsx 一样）
      mix.uniforms.tBloom.value = this.glowComposer.renderTarget2.texture;
      this.composer.addPass(mix);
      this.composer.addPass(new OutputPass());
    }
    this.resize();
  }

  // 镜头对准一个范围：保持现在的方向，远近按范围的大小和画布的宽高比算，四周留 25%。
  // animate：0.45 秒飞过去（聚焦一个元器件、看全部）；不动画就直接到（打开存档、示例时）
  fit(box: THREE.Box3, animate = false): void {
    if (box.isEmpty()) {
      return;
    }
    const c = box.getCenter(new THREE.Vector3()).setY(0);
    const size = box.getSize(new THREE.Vector3());
    const aspect = this.width / this.height;
    const t = this.controls.target;
    let pos: THREE.Vector3;
    let zoom = this.ortho.zoom;
    if (this.camera === this.ortho) {
      // 斜 58° 看下去，前后的深度在屏幕上缩成 sin 58°，再加上高度
      const w = size.x * 1.25;
      const hgt = (size.z * Math.sin(THREE.MathUtils.degToRad(58)) + size.y) * 1.25;
      zoom = THREE.MathUtils.clamp(Math.min((60 * aspect) / w, 60 / hgt), this.controls.minZoom, this.controls.maxZoom);
      pos = this.ortho.position.clone().add(c.clone().sub(t));
    } else {
      const dir = this.persp.position.clone().sub(t).normalize();
      const r = Math.max(size.x / Math.min(aspect, 1.6), size.z * 1.15, 8) * 0.62;
      const dist = r / Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2));
      pos = c.clone().addScaledVector(dir, THREE.MathUtils.clamp(dist, this.controls.minDistance, this.controls.maxDistance));
    }
    if (!animate) {
      this.fly = null;
      this.camera.position.copy(pos);
      this.ortho.zoom = zoom;
      this.ortho.updateProjectionMatrix();
      t.copy(c);
      this.controls.update();
      return;
    }
    this.fly = {
      t0: performance.now(),
      cam: this.camera,
      fromPos: this.camera.position.clone(),
      toPos: pos,
      fromTarget: t.clone(),
      toTarget: c,
      fromZoom: this.ortho.zoom,
      toZoom: zoom,
    };
  }

  private fly: {
    t0: number;
    cam: THREE.Camera;
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromTarget: THREE.Vector3;
    toTarget: THREE.Vector3;
    fromZoom: number;
    toZoom: number;
  } | null = null;

  private stepFly(): void {
    const f = this.fly;
    if (!f) {
      return;
    }
    if (f.cam !== this.camera) {
      this.fly = null;
      return;
    }
    const k = Math.min(1, (performance.now() - f.t0) / 450);
    const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
    this.camera.position.lerpVectors(f.fromPos, f.toPos, e);
    this.controls.target.lerpVectors(f.fromTarget, f.toTarget, e);
    if (this.camera === this.ortho) {
      this.ortho.zoom = f.fromZoom + (f.toZoom - f.fromZoom) * e;
      this.ortho.updateProjectionMatrix();
    }
    if (k >= 1) {
      this.fly = null;
    }
  }

  setHand(on: boolean): void {
    this.hand = on;
    this.applyButtons();
  }

  // 左键 / 单指：抓手时平移；不是抓手时，三维里转镜头、2.5D 里平移
  private applyButtons(): void {
    const left = this.hand || this.mode === '2.5d' ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    this.controls.mouseButtons = {LEFT: left, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN};
    this.controls.touches = {ONE: this.hand || this.mode === '2.5d' ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN};
  }

  // 放大、缩小（画布工具栏的按钮）：以画面中心为准，0.3 秒；k < 1 拉近
  zoomBy(k: number): void {
    const t = this.controls.target;
    const off = this.camera.position.clone().sub(t);
    if (this.camera === this.persp) {
      const d = THREE.MathUtils.clamp(off.length() * k, this.controls.minDistance, this.controls.maxDistance);
      off.setLength(d);
    }
    this.fly = {
      t0: performance.now() - 150,
      cam: this.camera,
      fromPos: this.camera.position.clone(),
      toPos: t.clone().add(off),
      fromTarget: t.clone(),
      toTarget: t.clone(),
      fromZoom: this.ortho.zoom,
      toZoom: THREE.MathUtils.clamp(this.ortho.zoom / k, this.controls.minZoom, this.controls.maxZoom),
    };
  }

  // 一屏大概看多宽（厘米）：放东西、换算拖动用
  viewSpan(): number {
    if (this.camera === this.ortho) {
      return (this.ortho.right - this.ortho.left) / this.ortho.zoom;
    }
    const d = this.persp.position.distanceTo(this.controls.target);
    return 2 * d * Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2)) * this.persp.aspect;
  }

  resize(): void {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.width = w;
    this.height = h;
    this.renderer.setSize(w, h);
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    // 正交镜头：zoom 1 时竖着看 60 cm
    const half = 30;
    this.ortho.left = (-half * w) / h;
    this.ortho.right = (half * w) / h;
    this.ortho.top = half;
    this.ortho.bottom = -half;
    this.ortho.updateProjectionMatrix();
    this.composer?.setPixelRatio(this.renderer.getPixelRatio());
    this.composer?.setSize(w, h);
    // 发光层用一半的分辨率（模糊出来的光晕看不出差别，省一半的功夫）
    this.glowComposer?.setPixelRatio(1);
    this.glowComposer?.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
  }

  private ndc(clientX: number, clientY: number): THREE.Vector2 {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  }

  // 屏幕上一点对着的桌面上的点（y = h 的水平面）
  groundAt(clientX: number, clientY: number, h = 0): THREE.Vector3 | null {
    this.ray.setFromCamera(this.ndc(clientX, clientY), this.camera);
    const p = new THREE.Vector3();
    return this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -h), p) ? p : null;
  }

  pick(clientX: number, clientY: number, objects: THREE.Object3D[]): THREE.Intersection[] {
    this.ray.setFromCamera(this.ndc(clientX, clientY), this.camera);
    return this.ray.intersectObjects(objects, true);
  }

  // 发光层：标了 glow 的照常画，标了 hideInGlow 的（灯泡玻璃）和线条藏起来，别的都涂黑，背景黑
  private renderGlow(): void {
    const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
    const hidden: THREE.Object3D[] = [];
    this.scene.traverseVisible((o) => {
      if ((o as THREE.Line).isLine || (o as THREE.Points).isPoints || o.userData.hideInGlow) {
        hidden.push(o);
        return;
      }
      if (o instanceof THREE.Mesh && !o.userData.glow) {
        swapped.push([o, o.material]);
        o.material = this.black;
      }
    });
    for (const o of hidden) {
      o.visible = false;
    }
    const bg = this.scene.background;
    const env = this.scene.environment;
    this.scene.background = null;
    this.renderer.setClearColor(0x000000, 1);
    const shadows = this.renderer.shadowMap.autoUpdate;
    this.renderer.shadowMap.autoUpdate = false;
    this.glowComposer!.render();
    this.renderer.shadowMap.autoUpdate = shadows;
    this.scene.background = bg;
    this.scene.environment = env;
    for (const [o, m] of swapped) {
      o.material = m;
    }
    for (const o of hidden) {
      o.visible = true;
    }
  }

  // 世界坐标换成画布上的像素（标签用）；在镜头后面返回 null
  project(p: THREE.Vector3): {x: number; y: number} | null {
    const v = p.clone().project(this.camera);
    if (v.z > 1 || v.z < -1) {
      return null;
    }
    return {x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height};
  }

  render(): void {
    this.stepFly();
    this.controls.update();
    const t = this.controls.target;
    const span = this.viewSpan();
    // 网格和接影子的平面跟着视野中心走（网格按世界坐标画，挪平面不会让线跟着动），所以画布是无限的
    const size = Math.max(200, span * 6);
    this.grid.scale.set(size, 1, size);
    this.grid.position.set(t.x, 0, t.z);
    this.grid.material.uniforms.uCenter.value.copy(t);
    this.grid.material.uniforms.uFade.value = Math.max(60, span * 1.6);
    // 拉得很远时 1 cm 的细线挤成一片，淡掉
    this.grid.material.uniforms.uMinor.value = THREE.MathUtils.clamp(1.6 - span / 150, 0, 1);
    this.shadowCatcher.scale.set(size, 1, size);
    this.shadowCatcher.position.set(t.x, 0.002, t.z);
    // 主光和它的影子跟着视野中心；影子的范围跟着视野大小
    this.key.position.set(t.x - 8, 14, t.z + 9).sub(t).normalize().multiplyScalar(80).add(t);
    this.key.target.position.copy(t);
    const s = THREE.MathUtils.clamp(span * 0.75, 18, 160);
    const sc = this.key.shadow.camera;
    if (sc.right !== s) {
      sc.left = -s;
      sc.right = s;
      sc.top = s;
      sc.bottom = -s;
      sc.near = 1;
      sc.far = 200;
      sc.updateProjectionMatrix();
    }
    if (this.composer && this.glowComposer) {
      this.renderGlow();
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
