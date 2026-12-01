// 来自课程动画（EP01）的模型，去掉了注释。不要直接改这里：改课程动画里的，再同步过来。
import * as THREE from 'three';
import { COLOR } from '../shared';
import { HelixCurve, slab, smoothLathe } from '../three/geom';
import { Materials } from '../three/materials';
import { createBindingPost, POST_ATTACH_Y } from './bindingPost';
export type BatteryHolder = {
    readonly group: THREE.Group;
    readonly attach: readonly [
        THREE.Vector3,
        THREE.Vector3
    ];
    readonly setPink: (k: number) => void;
    readonly dispose: () => void;
};
const CELL = { r: 0.72, body: 4.86, nubR: 0.27, nubH: 0.12, cap: 0.035 } as const;
const WALL = { t: 0.95, h: 1.75, d: 1.9 } as const;
const INNER = 2.76;
const BASE = { w: 2 * (INNER + WALL.t) + 0.1, h: 0.3, d: 2.2 } as const;
const CELL_X = 0.15;
const CELL_Y = BASE.h + CELL.r + 0.04;
const LABEL = { body: '#1f8a4c', band: '#dcdcd8', mark: '#17703c' } as const;
const LABEL_PINK = { body: COLOR.accent, band: '#f6dbe4', mark: '#c93a70' } as const;
const labelTexture = (palette: {
    readonly body: string;
    readonly band: string;
    readonly mark: string;
} = LABEL): THREE.CanvasTexture => {
    const w = 2048;
    const h = Math.round((w * CELL.body) / (2 * Math.PI * CELL.r));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) {
        throw new Error('电池外皮：拿不到 2D 画布');
    }
    ctx.fillStyle = palette.body;
    ctx.fillRect(0, 0, w, h);
    const bandTop = h * 0.04;
    const bandH = h * 0.17;
    ctx.fillStyle = palette.band;
    ctx.fillRect(0, bandTop, w, bandH);
    ctx.fillStyle = palette.mark;
    const plus = (cx: number, cy: number, s: number) => {
        const t = s * 0.26;
        ctx.fillRect(cx - s / 2, cy - t / 2, s, t);
        ctx.fillRect(cx - t / 2, cy - s / 2, t, s);
    };
    const n = 4;
    for (let i = 0; i < n; i++) {
        plus(((i + 0.5) / n) * w, bandTop + bandH / 2, bandH * 0.55);
    }
    ctx.fillStyle = palette.mark;
    ctx.fillRect(0, h * 0.93, w, h * 0.012);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
};
export const createBatteryHolder = (mats: Materials): BatteryHolder => {
    const g = new THREE.Group();
    g.name = '电池盒';
    const shadowed = (m: THREE.Mesh) => {
        m.castShadow = true;
        m.receiveShadow = true;
        g.add(m);
        return m;
    };
    shadowed(new THREE.Mesh(slab(BASE.w, BASE.h, BASE.d, 0.3), mats.porcelain));
    for (const side of [-1, 1]) {
        const wall = shadowed(new THREE.Mesh(slab(WALL.t, WALL.h, WALL.d, 0.2), mats.porcelain));
        wall.position.set(side * (INNER + WALL.t / 2), BASE.h - 0.02, 0);
    }
    const railZ = 0.55;
    const railTop = CELL_Y - Math.sqrt(CELL.r * CELL.r - railZ * railZ);
    for (const z of [-railZ, railZ]) {
        const rail = shadowed(new THREE.Mesh(new THREE.BoxGeometry(4.0, railTop - BASE.h + 0.02, 0.18), mats.porcelain));
        rail.position.set(CELL_X, (BASE.h - 0.02 + railTop) / 2, z);
    }
    const label = labelTexture();
    const skinMat = new THREE.MeshPhysicalMaterial({
        map: label,
        roughness: 0.38,
        clearcoat: 0.7,
        clearcoatRoughness: 0.15,
    });
    const cell = new THREE.Group();
    cell.position.set(CELL_X, CELL_Y, 0);
    g.add(cell);
    const skin = new THREE.Mesh(new THREE.CylinderGeometry(CELL.r, CELL.r, CELL.body, 128, 1, true), skinMat);
    skin.rotation.z = -Math.PI / 2;
    skin.castShadow = true;
    skin.receiveShadow = true;
    cell.add(skin);
    const capProfile: ReadonlyArray<readonly [
        number,
        number
    ]> = [
        [CELL.r, 0],
        [CELL.r - 0.015, CELL.cap * 0.85],
        [CELL.r - 0.07, CELL.cap],
        [CELL.r - 0.1, CELL.cap * 0.75],
        [0, CELL.cap * 0.75],
    ];
    for (const sign of [-1, 1]) {
        const cap = new THREE.Mesh(smoothLathe(capProfile, 24, 128), mats.nickel);
        cap.rotation.z = (-sign * Math.PI) / 2;
        cap.position.x = sign * (CELL.body / 2);
        cap.castShadow = true;
        cell.add(cap);
    }
    const nub = new THREE.Mesh(smoothLathe([
        [CELL.nubR, 0],
        [CELL.nubR, CELL.nubH - 0.03],
        [CELL.nubR - 0.03, CELL.nubH],
        [0, CELL.nubH],
    ], 12, 96), mats.nickel);
    nub.rotation.z = -Math.PI / 2;
    nub.position.x = CELL.body / 2 + CELL.cap * 0.75;
    nub.castShadow = true;
    cell.add(nub);
    const plusEnd = CELL_X + CELL.body / 2 + CELL.cap * 0.75 + CELL.nubH;
    const bossLen = Math.max(INNER - plusEnd, 0.03);
    const boss = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.26, bossLen, 48), mats.nickel);
    boss.rotation.z = Math.PI / 2;
    boss.position.set(INNER - bossLen / 2, CELL_Y, 0);
    boss.castShadow = true;
    g.add(boss);
    const minusEnd = CELL_X - (CELL.body / 2 + CELL.cap * 0.75);
    const spring = new HelixCurve(new THREE.Vector3(-INNER, CELL_Y, 0), new THREE.Vector3(minusEnd, CELL_Y, 0), 0.32, 4, 0, false);
    const springMesh = new THREE.Mesh(new THREE.TubeGeometry(spring, 320, 0.03, 10, false), mats.steel);
    springMesh.castShadow = true;
    g.add(springMesh);
    const attach: THREE.Vector3[] = [];
    for (const side of [-1, 1]) {
        const post = createBindingPost(mats);
        const x = side * (INNER + WALL.t / 2);
        const y = BASE.h - 0.02 + WALL.h;
        post.position.set(x, y, 0);
        g.add(post);
        attach.push(new THREE.Vector3(x, y + POST_ATTACH_Y, 0));
    }
    let cover: {
        readonly mesh: THREE.Mesh;
        readonly mat: THREE.MeshPhysicalMaterial;
        readonly tex: THREE.CanvasTexture;
    } | null = null;
    const setPink = (k: number) => {
        const q = THREE.MathUtils.clamp(k, 0, 1);
        if (q <= 0.001) {
            if (cover) {
                cover.mesh.visible = false;
            }
            return;
        }
        if (!cover) {
            const tex = labelTexture(LABEL_PINK);
            const mat = new THREE.MeshPhysicalMaterial({
                map: tex,
                roughness: 0.38,
                clearcoat: 0.7,
                clearcoatRoughness: 0.15,
                emissive: '#ffffff',
                emissiveMap: tex,
                emissiveIntensity: 0.3,
                transparent: true,
                depthWrite: false,
            });
            const mesh = new THREE.Mesh(new THREE.CylinderGeometry(CELL.r + 0.004, CELL.r + 0.004, CELL.body, 128, 1, true), mat);
            mesh.rotation.z = -Math.PI / 2;
            mesh.receiveShadow = true;
            cell.add(mesh);
            cover = { mesh, mat, tex };
        }
        cover.mesh.visible = true;
        cover.mat.opacity = q;
    };
    return {
        group: g,
        attach: [attach[0], attach[1]],
        setPink,
        dispose: () => {
            label.dispose();
            skinMat.dispose();
            if (cover) {
                cover.tex.dispose();
                cover.mat.dispose();
            }
        },
    };
};
