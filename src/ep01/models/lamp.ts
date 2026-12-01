// 来自课程动画（EP01）的模型，去掉了注释。不要直接改这里：改课程动画里的，再同步过来。
import * as THREE from 'three';
import { edisonThread, HelixCurve, lathe, slab, smoothLathe } from '../three/geom';
import { FILAMENT_GLOW, makeBulbMaterials, Materials } from '../three/materials';
import { createBindingPost, POST_ATTACH_Y } from './bindingPost';
export type Bulb = {
    readonly group: THREE.Group;
    readonly setGlow: (v: number) => void;
    readonly dispose: () => void;
};
const FILAMENT_Y = 1.745;
export const createBulb = (mats: Materials): Bulb => {
    const own = makeBulbMaterials();
    const g = new THREE.Group();
    g.name = '灯泡';
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, shadow = true) => {
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = shadow;
        mesh.receiveShadow = shadow;
        g.add(mesh);
        return mesh;
    };
    add(smoothLathe([
        [0, 0],
        [0.1, 0.01],
        [0.17, 0.04],
        [0.2, 0.08],
        [0.2, 0.1],
    ], 24), mats.solder);
    add(lathe([
        [0.19, 0.09],
        [0.3, 0.1],
        [0.34, 0.13],
        [0.35, 0.17],
    ]), mats.blackGlass);
    add(lathe([
        [0.35, 0.16],
        [0.42, 0.17],
        [0.445, 0.19],
    ]), mats.nickel);
    const thread = add(edisonThread(0.44, 0.045, 0.78, 0.1), mats.nickel);
    thread.position.y = 0.18;
    add(smoothLathe([
        [0.46, 0.94],
        [0.485, 0.97],
        [0.47, 1.0],
        [0.4, 1.02],
        [0.36, 1.02],
    ], 16), mats.nickel);
    const glass = add(smoothLathe([
        [0.36, 0.99],
        [0.375, 1.07],
        [0.43, 1.2],
        [0.52, 1.38],
        [0.565, 1.58],
        [0.56, 1.78],
        [0.5, 1.98],
        [0.38, 2.13],
        [0.2, 2.22],
        [0, 2.25],
    ], 80, 128), own.glass, false);
    glass.renderOrder = 1;
    glass.userData.hideInGlow = true;
    const stem = add(smoothLathe([
        [0.3, 0.99],
        [0.24, 1.05],
        [0.14, 1.15],
        [0.085, 1.27],
        [0.075, 1.36],
        [0.045, 1.405],
        [0, 1.41],
    ], 40, 64), mats.stemGlass, false);
    stem.userData.hideInGlow = true;
    for (const side of [-1, 1]) {
        const lead = new THREE.CatmullRomCurve3([
            new THREE.Vector3(side * 0.04, 1.36, 0),
            new THREE.Vector3(side * 0.08, 1.5, 0),
            new THREE.Vector3(side * 0.15, 1.65, 0),
            new THREE.Vector3(side * 0.175, FILAMENT_Y, 0),
        ], false, 'centripetal');
        add(new THREE.TubeGeometry(lead, 48, 0.011, 10, false), mats.nickel, false);
    }
    const coil = new HelixCurve(new THREE.Vector3(-0.175, FILAMENT_Y, 0), new THREE.Vector3(0.175, FILAMENT_Y, 0), 0.03, 13, 0.012);
    const filament = add(new THREE.TubeGeometry(coil, 13 * 28, 0.0075, 8, false), own.filament, false);
    filament.userData.glow = true;
    const light = new THREE.PointLight(FILAMENT_GLOW, 0, 0, 2);
    light.position.set(0, FILAMENT_Y, 0);
    g.add(light);
    return {
        group: g,
        setGlow: (v) => {
            const k = Math.max(0, v);
            own.filament.emissiveIntensity = 42 * k;
            own.glass.emissiveIntensity = 0.05 * k;
            light.intensity = 0.8 * k;
        },
        dispose: () => {
            own.glass.dispose();
            own.filament.dispose();
            light.dispose();
        },
    };
};
export type LampHolder = {
    readonly group: THREE.Group;
    readonly bulb: Bulb;
    readonly attach: readonly [
        THREE.Vector3,
        THREE.Vector3
    ];
    readonly dispose: () => void;
};
const BASE = { w: 5.0, h: 0.9, d: 2.8 } as const;
const POST_X = 1.85;
const COLLAR_TOP = 1.9;
export const createLampHolder = (mats: Materials): LampHolder => {
    const g = new THREE.Group();
    g.name = '灯座';
    const base = new THREE.Mesh(slab(BASE.w, BASE.h, BASE.d, 0.45), mats.porcelain);
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);
    const collar = new THREE.Mesh(smoothLathe([
        [0.84, BASE.h - 0.02],
        [0.86, BASE.h + 0.06],
        [0.86, COLLAR_TOP - 0.14],
        [0.82, COLLAR_TOP - 0.03],
        [0.72, COLLAR_TOP],
        [0.6, COLLAR_TOP],
        [0.56, COLLAR_TOP - 0.04],
    ], 40, 128), mats.porcelain);
    collar.castShadow = true;
    collar.receiveShadow = true;
    g.add(collar);
    const sleeve = new THREE.Mesh(lathe([
        [0.56, COLLAR_TOP - 0.04],
        [0.5, COLLAR_TOP - 0.05],
        [0.5, COLLAR_TOP - 0.6],
    ]), mats.nickel);
    g.add(sleeve);
    const bulb = createBulb(mats);
    bulb.group.position.y = COLLAR_TOP - 0.9;
    g.add(bulb.group);
    const attach: THREE.Vector3[] = [];
    for (const side of [-1, 1]) {
        const post = createBindingPost(mats);
        post.position.set(side * POST_X, BASE.h, 0);
        g.add(post);
        attach.push(new THREE.Vector3(side * POST_X, BASE.h + POST_ATTACH_Y, 0));
        const strapLen = POST_X - 0.86 + 0.3;
        const strap = new THREE.Mesh(new THREE.BoxGeometry(strapLen, 0.03, 0.34), mats.nickel);
        strap.position.set(side * (POST_X - strapLen / 2 + 0.3), BASE.h + 0.015, 0);
        strap.receiveShadow = true;
        g.add(strap);
    }
    return {
        group: g,
        bulb,
        attach: [attach[0], attach[1]],
        dispose: () => bulb.dispose(),
    };
};
