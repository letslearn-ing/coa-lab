// 来自课程动画（EP01）的模型，去掉了注释。不要直接改这里：改课程动画里的，再同步过来。
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { HelixCurve, hexNut, lathe, slab } from '../three/geom';
import { COLOR } from '../shared';
import { Materials } from '../three/materials';
import { createBindingPost, POST_ATTACH_Y } from './bindingPost';
import { filletPolyline } from './wire';
export type RelayPart = 'base' | 'core' | 'coil' | 'frame' | 'pin' | 'armature' | 'bracket' | 'spring' | 'moving' | 'nc' | 'ncSet' | 'no' | 'com';
export type RelayPink = 'coil' | 'core' | 'armature' | 'moving' | 'nc' | 'no';
export type Relay = {
    readonly group: THREE.Group;
    readonly parts: Readonly<Record<RelayPart, THREE.Group>>;
    readonly setAttract: (v: number) => void;
    readonly setWinding: (k: number) => void;
    readonly setSpringGrow: (k: number) => void;
    readonly setPinIn: (k: number) => void;
    readonly setMovingIn: (k: number) => void;
    readonly setPink: (what: RelayPink, k: number) => void;
    readonly attach: {
        readonly com: THREE.Vector3;
        readonly nc: THREE.Vector3;
        readonly no: THREE.Vector3;
        readonly coil: readonly [
            THREE.Vector3,
            THREE.Vector3
        ];
    };
    readonly coilPath: readonly THREE.Vector3[];
    readonly dispose: () => void;
};
export type DoubleRelay = Omit<Relay, 'attach' | 'setPink'> & {
    readonly solo: (pole: 0 | 1) => void;
    readonly setPink: (what: RelayPink, k: number, pole?: 0 | 1) => void;
    readonly attach: {
        readonly com: readonly [
            THREE.Vector3,
            THREE.Vector3
        ];
        readonly no: readonly [
            THREE.Vector3,
            THREE.Vector3
        ];
        readonly coil: readonly [
            THREE.Vector3,
            THREE.Vector3
        ];
    };
};
const deg = THREE.MathUtils.degToRad;
const BASE = { w: 11.4, h: 0.7, d: 3.2 } as const;
const TOP = BASE.h;
const POST_X = 4.9;
const NC_Z = -0.75;
const NO_Z = 0.75;
const COIL_X = -1.2;
const COIL_POST = { z: 1.05, dx: 1.55 } as const;
const SHEET = 0.2;
const YOKE = { x: -3.6, w: 1.1, footTo: 0.45, top: 3.62, bend: 0.18 } as const;
const BOBBIN = { r: 0.95, drum: 0.8, flange: 0.1, y0: TOP + SHEET, y1: 3.05 } as const;
const CORE = { r: 0.3, pole: 0.4, poleH: 0.12, top: 3.25 } as const;
const WIND = { r: 0.845, wire: 0.045, turns: 21.25 } as const;
const ARM = { px: -3.36, py: 3.45, len: 5.6, t: 0.16, w: 1.0, up: deg(3.5) } as const;
const INS = { x0: 0.7, x1: 5.45, t: 0.06, w: 0.56 } as const;
const MOV = { x0: 0.85, x1: 6.55, t: 0.05, w: 0.42 } as const;
const RIVET = { x: 6.3, r: 0.17, h: 0.07 } as const;
const STACK = { x: 4.0, w: 0.6, d: 0.6 } as const;
const SPRING = { x: 0.6, z: -0.66, r: 0.12, wire: 0.024, turns: 10, eye: 0.08 } as const;
const LUG = { halfX: 0.17, zIn: -0.28, zOut: -0.68, holeZ: -0.56, hole: 0.085 } as const;
const HOOK = { rz: 0.105, ry: 0.14 } as const;
const BRACKET = { t: 0.15, w: 0.4, y0: 2.2, top: 4.95, bend: 0.2 } as const;
const WIND_SHARE = 0.8;
const DP = { z: 0.25, movW: 0.3, insW: 0.9, stackD: 1.0, postZ: 0.75, springZ: -0.85 } as const;
export const RELAY_GEOM = {
    coilX: COIL_X,
    coreTop: CORE.top,
    coilY0: BOBBIN.y0,
    coilY1: BOBBIN.y1,
    coilR: BOBBIN.r,
    pivot: new THREE.Vector3(ARM.px, ARM.py, 0),
    contactX: ARM.px + RIVET.x,
    yoke: { x0: YOKE.x - SHEET / 2, x1: YOKE.x + SHEET / 2, top: YOKE.top + 0.05, halfW: YOKE.w / 2, footTo: YOKE.footTo, footTop: TOP + SHEET },
} as const;
const DOWN = (() => {
    const x = COIL_X + CORE.pole - ARM.px;
    const r = Math.hypot(x, ARM.t / 2);
    return Math.asin((ARM.py - CORE.top) / r) - Math.atan2(ARM.t / 2, x);
})();
export const RELAY_FLAT = ARM.up / (ARM.up + DOWN);
const onArm = (x: number, y: number, theta: number, z = 0) => new THREE.Vector3(ARM.px + x * Math.cos(theta) - y * Math.sin(theta), ARM.py + x * Math.sin(theta) + y * Math.cos(theta), z);
class FnCurve extends THREE.Curve<THREE.Vector3> {
    constructor(private readonly fn: (t: number) => THREE.Vector3) {
        super();
    }
    override getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
        return target.copy(this.fn(t));
    }
}
const shade = (m: THREE.Mesh) => {
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
};
const rbox = (w: number, h: number, d: number, r: number, mat: THREE.Material, x: number, y: number, z: number) => {
    const m = shade(new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2, h / 2, d / 2) * 0.999), mat));
    m.position.set(x, y, z);
    return m;
};
const SHEET_BEVEL = 0.03;
const sheetPath = (corners: readonly [
    number,
    number
][], bend: number, t: number) => filletPolyline(corners.map(([x, y]) => new THREE.Vector3(x, y, 0)), corners.map(() => bend + t / 2), 0.03);
const sheetAlong = (pts: readonly THREE.Vector3[], t: number, w: number): THREE.BufferGeometry => {
    const n = pts.length;
    const nor = pts.map((_, i) => {
        const d = pts[Math.min(n - 1, i + 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize();
        return new THREE.Vector2(-d.y, d.x);
    });
    const h = t / 2 - SHEET_BEVEL;
    const outer = pts.map((q, i) => new THREE.Vector2(q.x + nor[i].x * h, q.y + nor[i].y * h));
    const inner = pts.map((q, i) => new THREE.Vector2(q.x - nor[i].x * h, q.y - nor[i].y * h)).reverse();
    const depth = w - 2 * SHEET_BEVEL;
    const g = new THREE.ExtrudeGeometry(new THREE.Shape([...outer, ...inner]), {
        depth,
        bevelEnabled: true,
        bevelThickness: SHEET_BEVEL,
        bevelSize: SHEET_BEVEL,
        bevelSegments: 3,
        curveSegments: 8,
    });
    g.translate(0, 0, -depth / 2);
    return g;
};
const smooth = (u: number) => {
    const t = THREE.MathUtils.clamp(u, 0, 1);
    return t * t * t * (t * (t * 6 - 15) + 10);
};
const anchorAt = (group: THREE.Object3D, at: THREE.Vector3) => {
    for (const c of group.children) {
        c.position.sub(at);
    }
    group.position.copy(at);
};
const screwHead = (mat: THREE.Material, slotMat: THREE.Material, r: number) => {
    const g = new THREE.Group();
    const h = r * 0.62;
    const c = r * 0.14;
    const head = shade(new THREE.Mesh(lathe([
        [0, 0],
        [r, 0],
        [r, h - c],
        [r - c, h],
        [0, h],
    ]), mat));
    g.add(head);
    const slot = new THREE.Mesh(new THREE.BoxGeometry((r - c) * 1.9, 0.024, r * 0.24), slotMat);
    slot.position.y = h - 0.01;
    g.add(slot);
    return g;
};
const contactDome = (mat: THREE.Material, dir: 1 | -1) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(RIVET.r, 40, 14, 0, Math.PI * 2, 0, Math.PI / 2), mat);
    m.scale.set(1, (RIVET.h / RIVET.r) * dir, 1);
    m.castShadow = true;
    return m;
};
const rivetHead = (mat: THREE.Material, r: number, dir: 1 | -1) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2), mat);
    m.scale.set(1, 0.45 * dir, 1);
    m.castShadow = true;
    return m;
};
const armatureGeometry = (): THREE.BufferGeometry => {
    const w0 = ARM.w / 2;
    const w1 = 0.36;
    const r = 0.2;
    const s = new THREE.Shape();
    s.moveTo(0.05, -w0);
    s.lineTo(2.9, -w0);
    s.bezierCurveTo(3.6, -w0, 3.9, -w1, 4.5, -w1);
    s.lineTo(ARM.len - r, -w1);
    s.quadraticCurveTo(ARM.len, -w1, ARM.len, -w1 + r);
    s.lineTo(ARM.len, w1 - r);
    s.quadraticCurveTo(ARM.len, w1, ARM.len - r, w1);
    s.lineTo(4.5, w1);
    s.bezierCurveTo(3.9, w1, 3.6, w0, 2.9, w0);
    s.lineTo(0.05, w0);
    s.lineTo(0.05, -w0);
    const bevel = 0.025;
    const g = new THREE.ExtrudeGeometry(s, {
        depth: ARM.t - 2 * bevel,
        bevelEnabled: true,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments: 3,
        curveSegments: 24,
    });
    g.rotateX(Math.PI / 2);
    g.translate(0, ARM.t / 2 - bevel, 0);
    return g;
};
const braidMeshes = (curve: THREE.Curve<THREE.Vector3>, mat: THREE.Material): THREE.Mesh[] => {
    const strands = 6;
    const twist = 9;
    const off = 0.04;
    const len = curve.getLength();
    const out: THREE.Mesh[] = [];
    for (let k = 0; k < strands; k++) {
        const fn = (t: number) => {
            const p = curve.getPointAt(t);
            const d = curve.getTangentAt(t);
            const ref = Math.abs(d.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
            const n1 = new THREE.Vector3().crossVectors(d, ref).normalize();
            const n2 = new THREE.Vector3().crossVectors(d, n1).normalize();
            const a = (k / strands) * Math.PI * 2 + t * twist * Math.PI * 2;
            return p.addScaledVector(n1, Math.cos(a) * off).addScaledVector(n2, Math.sin(a) * off);
        };
        const m = new THREE.Mesh(new THREE.TubeGeometry(new FnCurve(fn), Math.round(len * 60), 0.026, 6, false), mat);
        m.castShadow = true;
        out.push(m);
    }
    return out;
};
const buildRelay = (mats: Materials, poles: 1 | 2) => {
    const dp = poles === 2;
    const poleZ = dp ? [-DP.z, DP.z] : [0];
    const sprZ = dp ? DP.springZ : SPRING.z;
    const lugOut = dp ? DP.springZ - 0.02 : LUG.zOut;
    const lugHole = dp ? DP.springZ + 0.1 : LUG.holeZ;
    const steel = new THREE.MeshPhysicalMaterial({
        color: '#5b6068',
        metalness: 1,
        roughness: 0.34,
        clearcoat: 0.35,
        clearcoatRoughness: 0.3,
    });
    const bronze = new THREE.MeshPhysicalMaterial({ color: '#d49a5a', metalness: 1, roughness: 0.2 });
    const silver = new THREE.MeshPhysicalMaterial({ color: '#f1f1f3', metalness: 1, roughness: 0.07 });
    const braidMat = new THREE.MeshPhysicalMaterial({ color: '#cf7c50', metalness: 1, roughness: 0.36 });
    const enamel = new THREE.MeshPhysicalMaterial({
        color: '#b8642f',
        metalness: 0.75,
        roughness: 0.26,
        clearcoat: 1,
        clearcoatRoughness: 0.08,
    });
    const phenolic = new THREE.MeshPhysicalMaterial({ color: '#4b2a16', roughness: 0.3, clearcoat: 0.75, clearcoatRoughness: 0.18 });
    const bobbinMat = new THREE.MeshPhysicalMaterial({ color: '#211c19', roughness: 0.34, clearcoat: 0.6, clearcoatRoughness: 0.2 });
    const chrome = new THREE.MeshPhysicalMaterial({ color: '#dde0e3', metalness: 1, roughness: 0.1 });
    const slotMat = new THREE.MeshPhysicalMaterial({ color: '#141414', metalness: 0.5, roughness: 0.6 });
    const armMat = steel.clone();
    const coreMat = steel.clone();
    const movMat = bronze.clone();
    const ncDome = silver.clone();
    const noDome = silver.clone();
    const domeTopMat = silver.clone();
    const domeBottomMat = silver.clone();
    const movMats = dp ? [movMat, bronze.clone()] : [movMat];
    const braidMats = dp ? [braidMat, braidMat.clone()] : [braidMat];
    const noDomes = dp ? [noDome, silver.clone()] : [noDome];
    const domeTopMats = dp ? [domeTopMat, silver.clone()] : [domeTopMat];
    const domeBottomMats = dp ? [domeBottomMat, silver.clone()] : [domeBottomMat];
    const metals = [steel, bronze, silver, braidMat, enamel, chrome, armMat, coreMat, movMat, ncDome, noDome, domeTopMat, domeBottomMat];
    if (dp) {
        metals.push(movMats[1], braidMats[1], noDomes[1], domeTopMats[1], domeBottomMats[1]);
    }
    for (const m of metals) {
        m.userData.envIntensity = 1.0;
    }
    for (const m of [phenolic, bobbinMat, slotMat]) {
        m.userData.envIntensity = 0.55;
    }
    const own = [...metals, phenolic, bobbinMat, slotMat];
    const g = new THREE.Group();
    g.name = dp ? '双刀继电器' : '继电器';
    const part = (name: RelayPart) => {
        const p = new THREE.Group();
        p.name = name;
        g.add(p);
        return p;
    };
    const parts: Record<RelayPart, THREE.Group> = {
        base: part('base'),
        core: part('core'),
        coil: part('coil'),
        frame: part('frame'),
        pin: part('pin'),
        armature: part('armature'),
        bracket: part('bracket'),
        spring: part('spring'),
        moving: part('moving'),
        nc: part('nc'),
        ncSet: new THREE.Group(),
        no: part('no'),
        com: part('com'),
    };
    parts.ncSet.name = 'ncSet';
    parts.nc.add(parts.ncSet);
    parts.base.add(shade(new THREE.Mesh(slab(BASE.w, BASE.h, BASE.d, 0.5), mats.porcelain)));
    const coilPosts: THREE.Vector3[] = [];
    for (const side of [-1, 1]) {
        const x = COIL_X + side * COIL_POST.dx;
        const post = createBindingPost(mats);
        post.position.set(x, TOP, COIL_POST.z);
        parts.base.add(post);
        coilPosts.push(new THREE.Vector3(x, TOP + POST_ATTACH_Y, COIL_POST.z));
    }
    const core = shade(new THREE.Mesh(lathe([
        [0, BOBBIN.y0],
        [CORE.r, BOBBIN.y0],
        [CORE.r, CORE.top - CORE.poleH],
        [CORE.pole - 0.02, CORE.top - CORE.poleH],
        [CORE.pole, CORE.top - CORE.poleH + 0.02],
        [CORE.pole, CORE.top - 0.03],
        [CORE.pole - 0.03, CORE.top],
        [0, CORE.top],
    ]), coreMat));
    core.position.x = COIL_X;
    parts.core.add(core);
    const drum = shade(new THREE.Mesh(new THREE.CylinderGeometry(BOBBIN.drum, BOBBIN.drum, BOBBIN.y1 - BOBBIN.y0 - 2 * BOBBIN.flange + 0.02, 64), bobbinMat));
    drum.position.set(COIL_X, (BOBBIN.y0 + BOBBIN.y1) / 2, 0);
    parts.core.add(drum);
    for (const y0 of [BOBBIN.y0, BOBBIN.y1 - BOBBIN.flange]) {
        const f = BOBBIN.flange;
        const flange = shade(new THREE.Mesh(lathe([
            [CORE.r + 0.01, 0],
            [BOBBIN.r - 0.025, 0],
            [BOBBIN.r, 0.025],
            [BOBBIN.r, f - 0.025],
            [BOBBIN.r - 0.025, f],
            [CORE.r + 0.01, f],
        ]), bobbinMat));
        flange.position.set(COIL_X, y0, 0);
        parts.core.add(flange);
    }
    const wy0 = BOBBIN.y0 + BOBBIN.flange + WIND.wire;
    const wy1 = BOBBIN.y1 - BOBBIN.flange - WIND.wire;
    const phase0 = -Math.PI / 4;
    const windPoint = (t: number) => {
        const a = phase0 + t * WIND.turns * Math.PI * 2;
        return new THREE.Vector3(COIL_X + WIND.r * Math.sin(a), wy0 + (wy1 - wy0) * t, WIND.r * Math.cos(a));
    };
    const windSegs = Math.round(WIND.turns * 64);
    const windGeo = new THREE.TubeGeometry(new FnCurve(windPoint), windSegs, WIND.wire, 8, false);
    parts.coil.add(shade(new THREE.Mesh(windGeo, enamel)));
    const start = windPoint(0);
    const finish = windPoint(1);
    const leadIn = new THREE.CatmullRomCurve3([
        coilPosts[0],
        new THREE.Vector3(coilPosts[0].x + 0.25, coilPosts[0].y + 0.05, coilPosts[0].z - 0.1),
        new THREE.Vector3(start.x - 0.2, start.y - 0.02, start.z + 0.32),
        start,
    ]);
    const out = new THREE.Vector3(finish.x - COIL_X, 0, finish.z).normalize();
    const leadOut = new THREE.CatmullRomCurve3([
        finish,
        new THREE.Vector3(COIL_X, finish.y + 0.06, 0).addScaledVector(out, BOBBIN.r + 0.09),
        new THREE.Vector3(COIL_X, (BOBBIN.y0 + BOBBIN.y1) / 2, 0).addScaledVector(out, BOBBIN.r + 0.1),
        new THREE.Vector3(COIL_X, BOBBIN.y0 + 0.1, 0).addScaledVector(out, BOBBIN.r + 0.12),
        new THREE.Vector3(coilPosts[1].x - 0.25, coilPosts[1].y + 0.05, coilPosts[1].z - 0.1),
        coilPosts[1],
    ]);
    const leadMeshes = [new THREE.CatmullRomCurve3(leadIn.getPoints(48).reverse()), leadOut].map((c, i) => {
        const m = shade(new THREE.Mesh(new THREE.TubeGeometry(c, 48, 0.035, 8, false), enamel));
        m.name = i === 0 ? '引线左' : '引线右';
        parts.coil.add(m);
        return m;
    });
    const coilPath = [
        ...leadIn.getPoints(12),
        ...Array.from({ length: windSegs + 1 }, (_, i) => windPoint(i / windSegs)),
        ...leadOut.getPoints(24),
    ];
    const yokePath = sheetPath([
        [YOKE.footTo, TOP + SHEET / 2],
        [YOKE.x, TOP + SHEET / 2],
        [YOKE.x, YOKE.top],
    ], YOKE.bend, SHEET);
    const yoke = shade(new THREE.Mesh(sheetAlong(yokePath, SHEET, YOKE.w), steel));
    yoke.name = '轭铁';
    parts.frame.add(yoke);
    for (const x of [-2.95, 0.15]) {
        const s = screwHead(chrome, slotMat, 0.17);
        s.position.set(x, TOP + SHEET, 0);
        s.rotation.y = x * 1.7;
        parts.frame.add(s);
    }
    const earX = YOKE.x + SHEET / 2 + 0.13;
    for (const z of [-1, 1]) {
        parts.frame.add(rbox(0.3, 0.46, 0.08, 0.03, steel, earX, ARM.py - 0.02, z * (ARM.w / 2 + 0.05)));
    }
    const pinSlide = new THREE.Group();
    parts.pin.add(pinSlide);
    const pin = shade(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, ARM.w + 0.3, 24), mats.nickel));
    pin.rotation.x = Math.PI / 2;
    pin.position.set(ARM.px, ARM.py, 0);
    pinSlide.add(pin);
    const pinHeads = [-1, 1].map((z) => {
        const head = shade(new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.05, 24), mats.nickel));
        head.rotation.x = Math.PI / 2;
        head.position.set(ARM.px, ARM.py, z * (ARM.w / 2 + 0.115));
        (z > 0 ? pinSlide : parts.pin).add(head);
        return head;
    });
    const farHead = pinHeads[0];
    anchorAt(pinSlide, new THREE.Vector3(ARM.px, ARM.py, 0));
    const pivotArm = new THREE.Group();
    pivotArm.position.set(ARM.px, ARM.py, 0);
    parts.armature.add(pivotArm);
    const pivotMov = new THREE.Group();
    pivotMov.position.set(ARM.px, ARM.py, 0);
    parts.moving.add(pivotMov);
    pivotArm.add(shade(new THREE.Mesh(armatureGeometry(), armMat)));
    const knuckle = shade(new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, ARM.w - 0.04, 32), armMat));
    knuckle.rotation.x = Math.PI / 2;
    pivotArm.add(knuckle);
    const lugX = SPRING.x - ARM.px;
    {
        const x0 = lugX - LUG.halfX;
        const x1 = lugX + LUG.halfX;
        const r = 0.1;
        const tab = new THREE.Shape();
        tab.moveTo(x0, LUG.zIn);
        tab.lineTo(x1, LUG.zIn);
        tab.lineTo(x1, lugOut + r);
        tab.quadraticCurveTo(x1, lugOut, x1 - r, lugOut);
        tab.lineTo(x0 + r, lugOut);
        tab.quadraticCurveTo(x0, lugOut, x0, lugOut + r);
        tab.lineTo(x0, LUG.zIn);
        const hole = new THREE.Path();
        hole.absarc(lugX, lugHole, LUG.hole, 0, Math.PI * 2, true);
        tab.holes.push(hole);
        const bevel = 0.02;
        const depth = ARM.t - 2 * bevel;
        const geo = new THREE.ExtrudeGeometry(tab, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 24 });
        geo.rotateX(Math.PI / 2);
        geo.translate(0, depth / 2, 0);
        pivotArm.add(shade(new THREE.Mesh(geo, armMat)));
    }
    const tagTop = ARM.t / 2 + INS.t + MOV.t;
    const strip = new THREE.Group();
    pivotMov.add(strip);
    const insY = ARM.t / 2 + INS.t / 2;
    strip.add(rbox(INS.x1 - INS.x0, INS.t, dp ? DP.insW : INS.w, 0.02, phenolic, (INS.x0 + INS.x1) / 2, insY, 0));
    const movY = ARM.t / 2 + INS.t + MOV.t / 2;
    const poleParts: THREE.Object3D[][] = poleZ.map(() => []);
    poleZ.forEach((z, i) => {
        const n0 = strip.children.length;
        strip.add(rbox(MOV.x1 - MOV.x0, MOV.t, dp ? DP.movW : MOV.w, 0.02, movMats[i], (MOV.x0 + MOV.x1) / 2, movY, z));
        for (const x of [1.75, 4.75]) {
            const top = rivetHead(chrome, 0.09, 1);
            top.position.set(x, ARM.t / 2 + INS.t + MOV.t, z);
            const bottom = rivetHead(chrome, 0.09, -1);
            bottom.position.set(x, -ARM.t / 2, z);
            strip.add(top, bottom);
        }
        strip.add(rbox(0.1, 0.32, dp ? 0.26 : 0.32, 0.02, movMats[i], MOV.x0 + 0.05, tagTop + 0.16, z));
        const solder = new THREE.Mesh(new THREE.SphereGeometry(0.075, 20, 12), mats.solder);
        solder.position.set(MOV.x0 - 0.02, tagTop + 0.24, z);
        strip.add(solder);
        const domeTop = contactDome(domeTopMats[i], 1);
        domeTop.position.set(RIVET.x, tagTop, z);
        const domeBottom = contactDome(domeBottomMats[i], -1);
        domeBottom.position.set(RIVET.x, ARM.t / 2 + INS.t, z);
        strip.add(domeTop, domeBottom);
        poleParts[i].push(...strip.children.slice(n0));
    });
    anchorAt(strip, new THREE.Vector3(MOV.x0, tagTop, 0));
    const ncAt = onArm(RIVET.x, tagTop + RIVET.h, ARM.up);
    const noAt = onArm(RIVET.x, ARM.t / 2 + INS.t - RIVET.h, -DOWN);
    const ncBottom = ncAt.y + RIVET.h;
    const noTop = noAt.y - RIVET.h;
    const sx1 = STACK.x + STACK.w / 2;
    const stackD = dp ? DP.stackD : STACK.d;
    const spacer = (y0: number, y1: number, into: THREE.Group, k = 1) => into.add(rbox(STACK.w * k, y1 - y0, stackD * k, 0.06, phenolic, STACK.x, (y0 + y1) / 2, 0));
    spacer(TOP, noTop - MOV.t, parts.nc);
    const stackTop = dp ? noTop + 0.3 : ncBottom + MOV.t + 0.3;
    if (dp) {
        spacer(noTop, stackTop, parts.nc);
    }
    else {
        spacer(noTop, ncBottom, parts.nc);
        spacer(ncBottom + MOV.t, stackTop, parts.nc);
    }
    for (const x of [STACK.x - 0.15, STACK.x + 0.15]) {
        const s = screwHead(chrome, slotMat, 0.12);
        s.position.set(x, stackTop, 0);
        s.rotation.y = x * 3.1;
        parts.nc.add(s);
    }
    const staticSpring = (at: THREE.Vector3, yMid: number, dir: 1 | -1, domeMat: THREE.Material, tagZ: number, postZ: number, into: THREE.Group, z = 0, w: number = MOV.w) => {
        const x0 = at.x - 0.32;
        into.add(rbox(sx1 - x0, MOV.t, w, 0.02, bronze, (x0 + sx1) / 2, yMid, z));
        const dome = contactDome(domeMat, (dir === 1 ? -1 : 1) as 1 | -1);
        dome.position.set(at.x, at.y + dir * RIVET.h, z);
        into.add(dome);
        into.add(rbox(0.05, yMid - TOP + 0.05, 0.26, 0.02, mats.brass, sx1 + 0.025, (yMid + TOP) / 2, tagZ));
        const strapW = 0.3;
        const fx = sx1 + 0.12;
        into.add(rbox(strapW, 0.03, Math.abs(postZ - tagZ) + strapW, 0.01, mats.brass, fx, TOP + 0.015, (tagZ + postZ) / 2));
        into.add(rbox(POST_X - fx + strapW / 2, 0.03, strapW, 0.01, mats.brass, (fx + POST_X) / 2, TOP + 0.015, postZ));
        const post = createBindingPost(mats);
        post.position.set(POST_X, TOP, postZ);
        into.add(post);
        return new THREE.Vector3(POST_X, TOP + POST_ATTACH_Y, postZ);
    };
    const ncPost = dp ? null : staticSpring(ncAt, ncBottom + MOV.t / 2, 1, ncDome, -0.16, NC_Z, parts.ncSet);
    const noPosts = dp
        ? poleZ.map((z, i) => {
            const n0 = parts.no.children.length;
            const at = staticSpring(noAt, noTop - MOV.t / 2, -1, noDomes[i], z, Math.sign(z) * DP.postZ, parts.no, z, DP.movW);
            poleParts[i].push(...parts.no.children.slice(n0));
            return at;
        })
        : [staticSpring(noAt, noTop - MOV.t / 2, -1, noDome, 0.16, NO_Z, parts.no)];
    const comAttaches = (dp ? poleZ.map((z) => Math.sign(z) * DP.postZ) : [0]).map((z, i) => {
        const comPost = createBindingPost(mats);
        comPost.position.set(-POST_X, TOP, z);
        parts.com.add(comPost);
        poleParts[i].push(comPost);
        return new THREE.Vector3(-POST_X, TOP + POST_ATTACH_Y, z);
    });
    const bx = YOKE.x - SHEET / 2 - BRACKET.t / 2 - 0.01;
    const bracketPath = sheetPath([
        [bx, BRACKET.y0],
        [bx, BRACKET.top],
        [SPRING.x + 0.28, BRACKET.top],
    ], BRACKET.bend, BRACKET.t);
    const bracket = shade(new THREE.Mesh(sheetAlong(bracketPath, BRACKET.t, BRACKET.w), steel));
    bracket.position.z = sprZ;
    parts.bracket.add(bracket);
    const bs = screwHead(chrome, slotMat, 0.13);
    bs.rotation.z = Math.PI / 2;
    bs.position.set(bx - BRACKET.t / 2, BRACKET.y0 + 0.35, sprZ);
    parts.bracket.add(bs);
    const armBottom = BRACKET.top - BRACKET.t / 2;
    const ringC = new THREE.Vector3(SPRING.x, armBottom - 0.2, sprZ);
    const eyeBolt = new THREE.Group();
    parts.bracket.add(eyeBolt);
    const nut = shade(new THREE.Mesh(hexNut(0.28, 0.11), chrome));
    nut.position.set(SPRING.x, BRACKET.top + BRACKET.t / 2, sprZ);
    eyeBolt.add(nut);
    const rodTop = BRACKET.top + BRACKET.t / 2 + 0.14;
    const rodBottom = ringC.y + SPRING.eye;
    const rod = shade(new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, rodTop - rodBottom, 20), chrome));
    rod.position.set(SPRING.x, (rodTop + rodBottom) / 2, sprZ);
    eyeBolt.add(rod);
    const ring = shade(new THREE.Mesh(new THREE.TorusGeometry(SPRING.eye, 0.028, 12, 36), chrome));
    ring.position.copy(ringC);
    ring.rotation.y = Math.PI / 2;
    eyeBolt.add(ring);
    anchorAt(eyeBolt, new THREE.Vector3(SPRING.x, BRACKET.top, sprZ));
    const springMesh = new THREE.Mesh(new THREE.BufferGeometry(), mats.steel);
    springMesh.castShadow = true;
    parts.spring.add(springMesh);
    let springTheta = Number.POSITIVE_INFINITY;
    let springK = 1;
    const springSegs = SPRING.turns * 40 + 160;
    const buildSpring = (theta: number) => {
        const topC = ringC.clone().add(new THREE.Vector3(0, -SPRING.eye, 0));
        const topLoop: THREE.Vector3[] = [];
        for (let i = 0; i <= 24; i++) {
            const a = -Math.PI / 2 + (Math.PI * 2 * i) / 24;
            topLoop.push(new THREE.Vector3(topC.x + Math.cos(a) * SPRING.eye, topC.y + Math.sin(a) * SPRING.eye, topC.z));
        }
        const bottomLoop: THREE.Vector3[] = [];
        for (let i = 0; i <= 24; i++) {
            const a = Math.PI / 2 + (Math.PI * 2 * i) / 24;
            bottomLoop.push(onArm(lugX, Math.sin(a) * HOOK.ry, theta, sprZ + Math.cos(a) * HOOK.rz));
        }
        const a = topC.clone().add(new THREE.Vector3(0, -SPRING.eye - 0.05, 0));
        const b = onArm(lugX, HOOK.ry + 0.05, theta, sprZ);
        const helixPts = new HelixCurve(a, b, SPRING.r, SPRING.turns, 0, false).getPoints(SPRING.turns * 32);
        springMesh.geometry.dispose();
        springMesh.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([...topLoop, ...helixPts, ...bottomLoop]), springSegs, SPRING.wire, 8, false);
        applySpringGrow();
    };
    const applySpringGrow = () => {
        const index = springMesh.geometry.index;
        if (index) {
            const per = index.count / springSegs;
            springMesh.geometry.setDrawRange(0, Math.round(springSegs * THREE.MathUtils.clamp(springK, 0, 1)) * per);
        }
    };
    const braidGroup = new THREE.Group();
    braidGroup.name = '编织软线';
    parts.moving.add(braidGroup);
    let braidK = 1;
    let onlyPole: 0 | 1 | null = null;
    const applyBraidGrow = () => {
        for (const m of braidGroup.children as THREE.Mesh[]) {
            const index = m.geometry.index;
            if (index) {
                m.geometry.setDrawRange(0, Math.round((index.count / 6) * THREE.MathUtils.clamp(braidK, 0, 1)) * 6);
            }
            m.visible = braidK > 0.001 && (onlyPole === null || m.userData.pole === onlyPole);
        }
    };
    const buildBraid = (theta: number) => {
        for (const m of braidGroup.children as THREE.Mesh[]) {
            m.geometry.dispose();
        }
        braidGroup.clear();
        const riseX = -4.25;
        poleZ.forEach((z, i) => {
            const from = onArm(MOV.x0 - 0.02, tagTop + 0.24, theta, z);
            const comAttach = comAttaches[i];
            const corners = dp
                ? [comAttach.clone(), new THREE.Vector3(riseX, comAttach.y, comAttach.z), new THREE.Vector3(riseX, comAttach.y, z), new THREE.Vector3(riseX, from.y, z), from.clone()]
                : [comAttach.clone(), new THREE.Vector3(riseX, comAttach.y, 0), new THREE.Vector3(riseX, from.y, 0), from.clone()];
            const curve = new THREE.CatmullRomCurve3(filletPolyline(corners, dp ? [0, 0.2, 0.2, 0.28, 0] : [0, 0.28, 0.28, 0], 0.03));
            for (const m of braidMeshes(curve, braidMats[i])) {
                m.userData.pole = i;
                braidGroup.add(m);
            }
        });
        applyBraidGrow();
    };
    const pink = new THREE.Color(COLOR.accent);
    const base0 = new Map<THREE.MeshPhysicalMaterial, THREE.Color>();
    for (const m of [enamel, coreMat, armMat, movMat, braidMat, ncDome, noDome, domeTopMat, domeBottomMat]) {
        base0.set(m, m.color.clone());
    }
    if (dp) {
        for (const m of [movMats[1], braidMats[1], noDomes[1], domeTopMats[1], domeBottomMats[1]]) {
            base0.set(m, m.color.clone());
        }
    }
    const tint = (m: THREE.MeshPhysicalMaterial, k: number) => {
        const q = THREE.MathUtils.clamp(k, 0, 1);
        m.color.copy(base0.get(m)!).lerp(pink, q);
        m.emissive.copy(pink).multiplyScalar(0.35 * q);
    };
    const setPink = (what: RelayPink, k: number, pole?: 0 | 1) => {
        const which = pole === undefined ? poleZ.map((_, i) => i) : [pole];
        if (what === 'coil') {
            tint(enamel, k);
        }
        else if (what === 'core') {
            tint(coreMat, k);
        }
        else if (what === 'armature') {
            tint(armMat, k);
        }
        else if (what === 'moving') {
            for (const i of which) {
                tint(movMats[i], k);
                tint(braidMats[i], k);
            }
        }
        else if (what === 'nc') {
            if (!dp) {
                tint(ncDome, k);
                tint(domeTopMat, k);
            }
        }
        else {
            for (const i of which) {
                tint(noDomes[i], k);
                tint(domeBottomMats[i], k);
            }
        }
    };
    const relay = {
        group: g,
        parts,
        setAttract: (v: number) => {
            const theta = ARM.up - THREE.MathUtils.clamp(v, 0, 1) * (ARM.up + DOWN);
            pivotArm.rotation.z = theta;
            pivotMov.rotation.z = theta;
            if (Math.abs(theta - springTheta) > 1e-5) {
                springTheta = theta;
                buildSpring(theta);
                buildBraid(theta);
            }
        },
        setWinding: (k: number) => {
            const index = windGeo.index;
            if (index) {
                const per = index.count / windSegs;
                windGeo.setDrawRange(0, Math.round(windSegs * THREE.MathUtils.clamp(k / WIND_SHARE, 0, 1)) * per);
            }
            const lead = THREE.MathUtils.clamp((k - WIND_SHARE) / (1 - WIND_SHARE), 0, 1);
            for (const m of leadMeshes) {
                const li = m.geometry.index;
                if (li) {
                    m.geometry.setDrawRange(0, Math.round(48 * lead) * (li.count / 48));
                }
                m.visible = lead > 0;
            }
        },
        setPinIn: (k: number) => {
            const slide = smooth(k / 0.85);
            pinSlide.visible = k > 0.001;
            pinSlide.position.set(0, 0, 1.7 * (1 - slide));
            const q = THREE.MathUtils.clamp((k - 0.85) / 0.15, 0, 1);
            farHead.visible = q > 0.001;
            farHead.scale.setScalar(Math.max(0.001, q));
        },
        setMovingIn: (k: number) => {
            const drop = smooth(k / 0.45);
            strip.visible = k > 0.001;
            strip.position.set(MOV.x0, tagTop + 2.4 * (1 - drop), 0);
            const qc = THREE.MathUtils.clamp((k - 0.35) / 0.2, 0, 1);
            parts.com.visible = qc > 0.001;
            parts.com.scale.setScalar(Math.max(0.001, qc));
            braidK = THREE.MathUtils.clamp((k - 0.5) / 0.5, 0, 1);
            applyBraidGrow();
        },
        setSpringGrow: (k: number) => {
            springK = k;
            applySpringGrow();
        },
        solo: (pole: 0 | 1) => {
            onlyPole = pole;
            poleParts.forEach((list, i) => {
                for (const o of list) {
                    o.visible = i === pole;
                }
            });
            applyBraidGrow();
        },
        coilPath,
        dispose: () => {
            for (const m of own) {
                m.dispose();
            }
        },
    };
    anchorAt(parts.armature, new THREE.Vector3(ARM.px, ARM.py, 0));
    anchorAt(parts.pin, new THREE.Vector3(ARM.px, ARM.py, 0));
    anchorAt(parts.bracket, new THREE.Vector3(bx - BRACKET.t / 2, BRACKET.y0 + 0.35, sprZ));
    anchorAt(parts.nc, new THREE.Vector3(STACK.x, TOP, 0));
    anchorAt(parts.no, new THREE.Vector3(STACK.x, TOP, 0));
    anchorAt(parts.com, new THREE.Vector3(-POST_X, TOP, 0));
    relay.setAttract(0);
    return { relay, setPink, comAttaches, ncPost, noPosts, coilPosts };
};
export const createRelay = (mats: Materials): Relay => {
    const { relay, setPink, comAttaches, ncPost, noPosts, coilPosts } = buildRelay(mats, 1);
    return {
        ...relay,
        setPink: (what, k) => setPink(what, k),
        attach: { com: comAttaches[0], nc: ncPost!, no: noPosts[0], coil: [coilPosts[0], coilPosts[1]] },
    };
};
export const createDoubleRelay = (mats: Materials): DoubleRelay => {
    const { relay, setPink, comAttaches, noPosts, coilPosts } = buildRelay(mats, 2);
    return {
        ...relay,
        setPink,
        attach: { com: [comAttaches[0], comAttaches[1]], no: [noPosts[0], noPosts[1]], coil: [coilPosts[0], coilPosts[1]] },
    };
};
