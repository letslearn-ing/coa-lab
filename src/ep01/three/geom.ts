// 来自课程动画（EP01）的模型，去掉了注释。不要直接改这里：改课程动画里的，再同步过来。
import * as THREE from 'three';
import { ParametricGeometry } from 'three/examples/jsm/geometries/ParametricGeometry.js';
export const smoothLathe = (profile: ReadonlyArray<readonly [
    number,
    number
]>, samples = 64, radial = 96): THREE.LatheGeometry => {
    const curve = new THREE.CatmullRomCurve3(profile.map(([r, y]) => new THREE.Vector3(r, y, 0)), false, 'centripetal');
    const pts = curve.getPoints(samples).map((p) => new THREE.Vector2(Math.max(p.x, 0), p.y));
    return new THREE.LatheGeometry(pts, radial);
};
export const lathe = (profile: ReadonlyArray<readonly [
    number,
    number
]>, radial = 96): THREE.LatheGeometry => new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), radial);
export const hexNut = (af: number, h: number, chamfer = 0.04): THREE.BufferGeometry => {
    const r = af / 2 / Math.cos(Math.PI / 6);
    const g = new THREE.CylinderGeometry(r, r, h - 2 * chamfer, 6, 1, false);
    g.translate(0, h / 2, 0);
    const top = new THREE.CylinderGeometry(r - chamfer, r, chamfer, 6, 1, false);
    top.translate(0, h - chamfer / 2, 0);
    const bottom = new THREE.CylinderGeometry(r, r - chamfer, chamfer, 6, 1, false);
    bottom.translate(0, chamfer / 2, 0);
    return mergeAll([g, top, bottom]);
};
export const knurledCap = (r: number, h: number, ridges: number, depth: number): THREE.BufferGeometry => {
    const edge = Math.min(0.08, h * 0.15);
    const side = new ParametricGeometry((u, v, target) => {
        const theta = u * Math.PI * 2;
        const y = v * h;
        const groove = Math.pow(0.5 + 0.5 * Math.cos(ridges * theta), 2);
        const endDist = Math.min(y, h - y);
        const round = endDist < edge ? Math.sqrt(1 - Math.pow(1 - endDist / edge, 2)) : 1;
        const rr = (r - depth * groove * round) - (1 - round) * edge * 0.6;
        target.set(rr * Math.sin(theta), y, rr * Math.cos(theta));
    }, ridges * 6, 48);
    const rt = r - edge * 0.6;
    const top = smoothLathe([
        [rt, h],
        [rt * 0.7, h + 0.03],
        [rt * 0.3, h + 0.045],
        [0, h + 0.05],
    ], 24, 96);
    const bottom = new THREE.CircleGeometry(rt, 96);
    bottom.rotateX(Math.PI / 2);
    return mergeAll([side, top, bottom]);
};
export const edisonThread = (r: number, depth: number, h: number, pitch: number): THREE.BufferGeometry => {
    const turns = h / pitch;
    return new ParametricGeometry((u, v, target) => {
        const theta = u * Math.PI * 2;
        const y = v * h;
        const phase = y / pitch - u;
        const ridge = 0.5 + 0.5 * Math.cos(phase * Math.PI * 2);
        const endDist = Math.min(y, h - y);
        const fade = THREE.MathUtils.smoothstep(endDist, 0, pitch * 0.6);
        const rr = r + depth * ridge * fade;
        target.set(rr * Math.sin(theta), y, rr * Math.cos(theta));
    }, 120, Math.ceil(turns * 16));
};
export class HelixCurve extends THREE.Curve<THREE.Vector3> {
    constructor(private readonly a: THREE.Vector3, private readonly b: THREE.Vector3, private readonly coilR: number, private readonly turns: number, private readonly sag = 0, private readonly taperEnds = true) {
        super();
    }
    override getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
        const axis = new THREE.Vector3().subVectors(this.b, this.a);
        const dir = axis.clone().normalize();
        const ref = Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
        const n1 = new THREE.Vector3().crossVectors(dir, ref).normalize();
        const n2 = new THREE.Vector3().crossVectors(dir, n1).normalize();
        const angle = t * this.turns * Math.PI * 2;
        const taper = this.taperEnds ? Math.min(1, t / 0.04, (1 - t) / 0.04) : 1;
        const r = this.coilR * taper;
        target
            .copy(this.a)
            .addScaledVector(axis, t)
            .addScaledVector(n1, Math.cos(angle) * r)
            .addScaledVector(n2, Math.sin(angle) * r);
        target.y -= this.sag * 4 * t * (1 - t);
        return target;
    }
}
export const slab = (w: number, h: number, d: number, radius: number): THREE.BufferGeometry => {
    const shape = new THREE.Shape();
    const x = w / 2 - radius;
    const z = d / 2 - radius;
    shape.moveTo(-x, -d / 2);
    shape.lineTo(x, -d / 2);
    shape.absarc(x, -z, radius, -Math.PI / 2, 0, false);
    shape.lineTo(w / 2, z);
    shape.absarc(x, z, radius, 0, Math.PI / 2, false);
    shape.lineTo(-x, d / 2);
    shape.absarc(-x, z, radius, Math.PI / 2, Math.PI, false);
    shape.lineTo(-w / 2, -z);
    shape.absarc(-x, -z, radius, Math.PI, Math.PI * 1.5, false);
    const bevel = Math.min(0.12, h / 4);
    const g = new THREE.ExtrudeGeometry(shape, {
        depth: h - 2 * bevel,
        bevelEnabled: true,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments: 6,
        curveSegments: 16,
    });
    g.rotateX(-Math.PI / 2);
    g.translate(0, bevel, 0);
    return g;
};
export const mergeAll = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
    const flat = parts.map((p) => (p.index ? p.toNonIndexed() : p));
    let count = 0;
    for (const p of flat) {
        count += p.getAttribute('position').count;
    }
    const merged = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv'] as const) {
        const size = name === 'uv' ? 2 : 3;
        const out = new Float32Array(count * size);
        let offset = 0;
        for (const p of flat) {
            const attr = p.getAttribute(name);
            if (!attr) {
                throw new Error(`mergeAll：有一个几何体没有 ${name}`);
            }
            out.set(attr.array as Float32Array, offset);
            offset += attr.count * size;
        }
        merged.setAttribute(name, new THREE.BufferAttribute(out, size));
    }
    parts.forEach((p) => p.dispose());
    flat.forEach((p) => p.dispose());
    return merged;
};
