// 来自课程动画（EP01）的模型，去掉了注释。不要直接改这里：改课程动画里的，再同步过来。
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { COLOR } from '../shared';
import { slab, smoothLathe } from '../three/geom';
import { Materials } from '../three/materials';
import { createBindingPost, POST_ATTACH_Y } from './bindingPost';
export type KnifeSwitch = {
    readonly group: THREE.Group;
    readonly setClosed: (v: number) => void;
    readonly attach: readonly [
        THREE.Vector3,
        THREE.Vector3
    ];
    readonly setPink: (k: number, part?: 'blade' | 'handle') => void;
};
export type DoubleKnifePink = 'grip' | 'bar' | 'blade';
export type DoubleKnifeSwitch = {
    readonly group: THREE.Group;
    readonly setClosed: (v: number) => void;
    readonly setPink: (what: DoubleKnifePink, k: number, pole?: 0 | 1) => void;
    readonly attach: readonly [
        readonly [
            THREE.Vector3,
            THREE.Vector3
        ],
        readonly [
            THREE.Vector3,
            THREE.Vector3
        ]
    ];
};
const BASE = { w: 11.4, h: 0.7, d: 3.2 } as const;
const HINGE_X = -2.6;
const PIN_Y = 1.45;
const CLIP_X = 2.25;
const POST_X = 4.9;
const BLADE = { from: -0.25, to: 5.25, h: 0.5, t: 0.09 } as const;
const OPEN_ANGLE = THREE.MathUtils.degToRad(40);
const DOUBLE = { z: 0.75, d: 4.4, bladeTo: 5.75, barX0: 5.3, barX1: 5.9, barH: 0.6, barZ: 1.05, grip: 0.75 } as const;
export type KnifeSize = {
    readonly base: {
        readonly w: number;
        readonly h: number;
        readonly d: number;
    };
    readonly baseR: number;
    readonly s: number;
    readonly postX: number;
};
export const KNIFE_V1: KnifeSize = { base: BASE, baseR: 0.5, s: 1, postX: POST_X };
export const KNIFE_V2: KnifeSize = { base: { w: 8.0, h: 0.6, d: 2.6 }, baseR: 0.4, s: 0.62, postX: 3.2 };
export const SWITCH_LABEL = { dx: -2.35, y: 2.6 } as const;
export const SWITCH_VALUE = { dx: 0.4, y: 5.6 } as const;
const PINK = new THREE.Color(COLOR.accent);
const tinter = (m: THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial) => {
    const base = m.color.clone();
    return (k: number) => {
        const q = THREE.MathUtils.clamp(k, 0, 1);
        m.color.copy(base).lerp(PINK, q);
        m.emissive.copy(PINK).multiplyScalar(0.35 * q);
    };
};
const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
};
const bladeGeometry = (to: number = BLADE.to): THREE.BufferGeometry => {
    const r = 0.2;
    const { from, h } = BLADE;
    const s = new THREE.Shape();
    s.moveTo(from + r, -h / 2);
    s.lineTo(to - r, -h / 2);
    s.absarc(to - r, -h / 2 + r, r, -Math.PI / 2, 0, false);
    s.lineTo(to, h / 2 - r);
    s.absarc(to - r, h / 2 - r, r, 0, Math.PI / 2, false);
    s.lineTo(from + r, h / 2);
    s.absarc(from + r, h / 2 - r, r, Math.PI / 2, Math.PI, false);
    s.lineTo(from, -h / 2 + r);
    s.absarc(from + r, -h / 2 + r, r, Math.PI, Math.PI * 1.5, false);
    const bevel = 0.012;
    const g = new THREE.ExtrudeGeometry(s, {
        depth: BLADE.t - 2 * bevel,
        bevelEnabled: true,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments: 3,
        curveSegments: 12,
    });
    g.translate(0, 0, -BLADE.t / 2 + bevel);
    return g;
};
const addHinge = (g: THREE.Group, mats: Materials, top: number, z: number) => {
    g.add(box(1.3, 0.06, 0.9, mats.brass, HINGE_X, top + 0.03, z));
    const cheekGap = BLADE.t / 2 + 0.035 + 0.004;
    for (const dz of [-cheekGap, cheekGap]) {
        g.add(box(0.8, 1.0, 0.07, mats.brass, HINGE_X, top + 0.06 + 0.5, z + dz));
    }
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.42, 32), mats.nickel);
    pin.rotation.x = Math.PI / 2;
    pin.position.set(HINGE_X, PIN_Y, z);
    g.add(pin);
    for (const dz of [-0.21, 0.21]) {
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.1, 32, 16), mats.nickel);
        head.scale.set(1, 1, 0.5);
        head.position.set(HINGE_X, PIN_Y, z + dz);
        head.castShadow = true;
        g.add(head);
    }
};
const addClip = (g: THREE.Group, mats: Materials, top: number, z: number) => {
    g.add(box(1.0, 0.06, 0.9, mats.brass, CLIP_X, top + 0.03, z));
    const springGap = BLADE.t / 2 + 0.03 + 0.003;
    for (const side of [-1, 1]) {
        g.add(box(0.55, 0.92, 0.06, mats.brass, CLIP_X, top + 0.06 + 0.46, z + side * springGap));
        const lip = box(0.55, 0.22, 0.05, mats.brass, CLIP_X, top + 0.06 + 0.92 + 0.08, z + side * (springGap + 0.04));
        lip.rotation.x = side * -0.45;
        g.add(lip);
    }
};
const addBlade = (pivot: THREE.Group, mat: THREE.Material, z: number, to: number = BLADE.to) => {
    const blade = new THREE.Mesh(bladeGeometry(to), mat);
    blade.castShadow = true;
    blade.receiveShadow = true;
    blade.position.z = z;
    pivot.add(blade);
    return blade;
};
const addHandle = (pivot: THREE.Group, mats: Materials, x0: number, len = 1, gripMat: THREE.Material = mats.bakelite): THREE.Mesh => {
    const ferrule = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.28, 48), mats.brass);
    ferrule.rotation.z = -Math.PI / 2;
    ferrule.position.set(x0 + 0.09, 0, 0);
    ferrule.castShadow = true;
    pivot.add(ferrule);
    const grip = new THREE.Mesh(smoothLathe(([
        [0.19, 0],
        [0.24, 0.2],
        [0.31, 0.55],
        [0.33, 0.85],
        [0.28, 1.12],
        [0.15, 1.3],
        [0, 1.34],
    ] as const).map(([r, y]) => [r, y * len] as [
        number,
        number
    ]), 48, 64), gripMat);
    grip.rotation.z = -Math.PI / 2;
    grip.position.set(x0 + 0.23, 0, 0);
    grip.castShadow = true;
    grip.receiveShadow = true;
    pivot.add(grip);
    return grip;
};
const addPosts = (g: THREE.Group, mats: Materials, top: number, z: number): [
    THREE.Vector3,
    THREE.Vector3
] => {
    const attach: THREE.Vector3[] = [];
    for (const [x, to] of [
        [-POST_X, HINGE_X - 0.65],
        [POST_X, CLIP_X + 0.5],
    ]) {
        const post = createBindingPost(mats);
        post.position.set(x, top, z);
        g.add(post);
        attach.push(new THREE.Vector3(x, top + POST_ATTACH_Y, z));
        const strapLen = Math.abs(x - to) + 0.2;
        g.add(box(strapLen, 0.03, 0.36, mats.brass, (x + to) / 2, top + 0.015, z));
    }
    return [attach[0], attach[1]];
};
const createKnifeSwitchSized = (mats: Materials, size: KnifeSize): KnifeSwitch => {
    const g = new THREE.Group();
    g.name = '开关';
    const top = size.base.h;
    const base = new THREE.Mesh(slab(size.base.w, size.base.h, size.base.d, size.baseR), mats.porcelain);
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);
    const mech = new THREE.Group();
    mech.position.y = top - BASE.h * size.s;
    mech.scale.setScalar(size.s);
    g.add(mech);
    addHinge(mech, mats, BASE.h, 0);
    addClip(mech, mats, BASE.h, 0);
    const pivot = new THREE.Group();
    pivot.position.set(HINGE_X, PIN_Y, 0);
    mech.add(pivot);
    const bladeMat = (mats.brass as THREE.MeshPhysicalMaterial).clone();
    const blade = addBlade(pivot, mats.brass, 0);
    const tintBlade = tinter(bladeMat);
    const gripMat = (mats.bakelite as THREE.MeshPhysicalMaterial).clone();
    const tintGrip = tinter(gripMat);
    const grip = addHandle(pivot, mats, BLADE.to - 0.14);
    const attach: THREE.Vector3[] = [];
    for (const [x, to] of [
        [-size.postX, (HINGE_X - 0.65) * size.s],
        [size.postX, (CLIP_X + 0.5) * size.s],
    ]) {
        const post = createBindingPost(mats);
        post.position.set(x, top, 0);
        g.add(post);
        attach.push(new THREE.Vector3(x, top + POST_ATTACH_Y, 0));
        const strapLen = Math.abs(x - to) + 0.2 * size.s;
        g.add(box(strapLen, 0.03, 0.36 * size.s, mats.brass, (x + to) / 2, top + 0.015, 0));
    }
    return {
        group: g,
        setClosed: (v) => {
            pivot.rotation.z = (1 - THREE.MathUtils.clamp(v, 0, 1)) * OPEN_ANGLE;
        },
        attach: [attach[0], attach[1]],
        setPink: (k, part = 'blade') => {
            if (part === 'handle') {
                tintGrip(k);
                grip.material = k > 0 ? gripMat : mats.bakelite;
                return;
            }
            tintBlade(k);
            blade.material = k > 0 ? bladeMat : mats.brass;
        },
    };
};
export const createKnifeSwitch = (mats: Materials, size: KnifeSize = KNIFE_V2): KnifeSwitch => {
    if (size !== KNIFE_V1) {
        return createKnifeSwitchSized(mats, size);
    }
    const g = new THREE.Group();
    g.name = '开关';
    const top = BASE.h;
    const base = new THREE.Mesh(slab(BASE.w, BASE.h, BASE.d, 0.5), mats.porcelain);
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);
    addHinge(g, mats, top, 0);
    addClip(g, mats, top, 0);
    const pivot = new THREE.Group();
    pivot.position.set(HINGE_X, PIN_Y, 0);
    g.add(pivot);
    const bladeMat = (mats.brass as THREE.MeshPhysicalMaterial).clone();
    const blade = addBlade(pivot, mats.brass, 0);
    const tintBlade = tinter(bladeMat);
    addHandle(pivot, mats, BLADE.to - 0.14);
    const attach = addPosts(g, mats, top, 0);
    return {
        group: g,
        setClosed: (v) => {
            pivot.rotation.z = (1 - THREE.MathUtils.clamp(v, 0, 1)) * OPEN_ANGLE;
        },
        attach,
        setPink: (k) => {
            tintBlade(k);
            blade.material = k > 0 ? bladeMat : mats.brass;
        },
    };
};
export const createDoubleKnifeSwitch = (mats: Materials): DoubleKnifeSwitch => {
    const g = new THREE.Group();
    g.name = '双刀开关';
    const top = BASE.h;
    const base = new THREE.Mesh(slab(BASE.w, BASE.h, DOUBLE.d, 0.5), mats.porcelain);
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);
    const poles = [-DOUBLE.z, DOUBLE.z];
    for (const z of poles) {
        addHinge(g, mats, top, z);
        addClip(g, mats, top, z);
    }
    const pivot = new THREE.Group();
    pivot.position.set(HINGE_X, PIN_Y, 0);
    g.add(pivot);
    const bladeMats = poles.map(() => (mats.brass as THREE.MeshPhysicalMaterial).clone());
    const barMat = (mats.bakelite as THREE.MeshPhysicalMaterial).clone();
    const gripMat = (mats.bakelite as THREE.MeshPhysicalMaterial).clone();
    poles.forEach((z, i) => addBlade(pivot, bladeMats[i], z, DOUBLE.bladeTo));
    const bar = new THREE.Mesh(new RoundedBoxGeometry(DOUBLE.barX1 - DOUBLE.barX0, DOUBLE.barH, 2 * DOUBLE.barZ, 3, 0.08), barMat);
    bar.position.set((DOUBLE.barX0 + DOUBLE.barX1) / 2, 0, 0);
    bar.castShadow = true;
    bar.receiveShadow = true;
    pivot.add(bar);
    addHandle(pivot, mats, DOUBLE.barX1, DOUBLE.grip, gripMat);
    const attach = poles.map((z) => addPosts(g, mats, top, z));
    const tintBlades = bladeMats.map(tinter);
    const tintBar = tinter(barMat);
    const tintGrip = tinter(gripMat);
    return {
        group: g,
        setClosed: (v) => {
            pivot.rotation.z = (1 - THREE.MathUtils.clamp(v, 0, 1)) * OPEN_ANGLE;
        },
        setPink: (what, k, pole) => {
            if (what === 'grip') {
                tintGrip(k);
            }
            else if (what === 'bar') {
                tintBar(k);
            }
            else {
                for (const [i, t] of tintBlades.entries()) {
                    if (pole === undefined || pole === i) {
                        t(k);
                    }
                }
            }
        },
        attach: [attach[0], attach[1]],
    };
};
