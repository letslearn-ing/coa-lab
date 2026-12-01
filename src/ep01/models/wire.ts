// 来自课程动画（EP01）的模型，去掉了注释。不要直接改这里：改课程动画里的，再同步过来。
import * as THREE from 'three';
import { HelixCurve } from '../three/geom';
import { Materials } from '../three/materials';
import { POST } from './bindingPost';
export const WIRE_R = 0.11;
const CORE_R = 0.05;
const STRIP = 0.4;
const CUT_STUB = 0.1;
const OUTER_STRIP = 0.62;
const OUTER_R = POST.shaftR + 3 * CORE_R;
const STEP = 0.035;
export type WireEnd = 'post' | 'free' | 'cut' | 'outer';
export const sleeveGeometry = (points: readonly THREE.Vector3[], ends: {
    readonly a?: WireEnd;
    readonly b?: WireEnd;
}, r: number, step = 0.15) => {
    const curve = new THREE.CatmullRomCurve3(points.slice(), false, 'centripetal');
    const length = curve.getLength();
    const bare = (end: WireEnd) => (end === 'cut' ? CUT_STUB : end === 'outer' ? OUTER_STRIP : STRIP) + 0.02;
    const ua = Math.min(bare(ends.a ?? 'post') / length, 0.45);
    const ub = 1 - Math.min(bare(ends.b ?? 'post') / length, 0.45);
    return new THREE.TubeGeometry(new SubCurve(curve, ua, ub), Math.max(2, Math.ceil(((ub - ua) * length) / step)), r, 18, false);
};
export type Wire = {
    readonly group: THREE.Group;
    readonly setPath: (points: readonly THREE.Vector3[], ends?: {
        readonly a?: WireEnd;
        readonly b?: WireEnd;
    }) => void;
    readonly setProgress: (p: number) => void;
    readonly dispose: () => void;
};
class SubCurve extends THREE.Curve<THREE.Vector3> {
    constructor(private readonly base: THREE.Curve<THREE.Vector3>, private readonly u0: number, private readonly u1: number) {
        super();
    }
    override getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
        return this.base.getPointAt(this.u0 + (this.u1 - this.u0) * t, target);
    }
}
type Part = {
    readonly mesh: THREE.Mesh;
    readonly s0: number;
    readonly s1: number;
    readonly segments: number;
    readonly radial: number;
};
export const createWire = (mats: Materials, material?: THREE.Material): Wire => {
    const g = new THREE.Group();
    g.name = '导线';
    const skin = material ?? mats.insulation;
    let parts: Part[] = [];
    let decorations: {
        readonly mesh: THREE.Mesh;
        readonly at: number;
    }[] = [];
    let length = 0;
    let key = '';
    let progress = 1;
    const clear = () => {
        for (const p of parts) {
            p.mesh.geometry.dispose();
            g.remove(p.mesh);
        }
        for (const d of decorations) {
            d.mesh.geometry.dispose();
            g.remove(d.mesh);
        }
        parts = [];
        decorations = [];
    };
    const applyProgress = () => {
        const s = progress * length;
        for (const p of parts) {
            const f = THREE.MathUtils.clamp((s - p.s0) / Math.max(p.s1 - p.s0, 1e-6), 0, 1);
            p.mesh.visible = f > 0;
            p.mesh.geometry.setDrawRange(0, Math.floor(f * p.segments) * p.radial * 6);
        }
        for (const d of decorations) {
            d.mesh.visible = s >= d.at - 1e-6;
        }
    };
    const tube = (curve: THREE.Curve<THREE.Vector3>, u0: number, u1: number, r: number, mat: THREE.Material) => {
        const s0 = u0 * length;
        const s1 = u1 * length;
        const segments = Math.max(2, Math.ceil((s1 - s0) / STEP));
        const radial = r > CORE_R ? 18 : 10;
        const mesh = new THREE.Mesh(new THREE.TubeGeometry(new SubCurve(curve, u0, u1), segments, r, radial, false), mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        g.add(mesh);
        parts.push({ mesh, s0, s1, segments, radial });
    };
    const ring = (curve: THREE.Curve<THREE.Vector3>, u: number, outward: number) => {
        const pos = curve.getPointAt(u);
        const tan = curve.getTangentAt(u).multiplyScalar(outward);
        const mesh = new THREE.Mesh(new THREE.RingGeometry(CORE_R * 0.98, WIRE_R, 24), skin);
        mesh.position.copy(pos);
        mesh.lookAt(pos.clone().add(tan));
        g.add(mesh);
        decorations.push({ mesh, at: u * length });
    };
    const cap = (curve: THREE.Curve<THREE.Vector3>, u: number, outward: number) => {
        const pos = curve.getPointAt(u);
        const tan = curve.getTangentAt(u).multiplyScalar(outward);
        const mesh = new THREE.Mesh(new THREE.CircleGeometry(CORE_R, 16), mats.copper);
        mesh.position.copy(pos);
        mesh.lookAt(pos.clone().add(tan));
        g.add(mesh);
        decorations.push({ mesh, at: u * length });
    };
    const wrap = (pos: THREE.Vector3, at: number, r = POST.shaftR + CORE_R) => {
        const mesh = new THREE.Mesh(new THREE.TorusGeometry(r, CORE_R, 12, 48), mats.copper);
        mesh.rotation.x = Math.PI / 2;
        mesh.position.copy(pos);
        mesh.castShadow = true;
        g.add(mesh);
        decorations.push({ mesh, at });
    };
    const setPath: Wire['setPath'] = (points, ends = {}) => {
        const a = ends.a ?? 'post';
        const b = ends.b ?? 'post';
        const k = `${a}|${b}|${points.map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}`).join(';')}`;
        if (k === key) {
            return;
        }
        key = k;
        clear();
        const curve = new THREE.CatmullRomCurve3(points.slice(), false, 'centripetal');
        length = curve.getLength();
        const bare = (end: WireEnd) => (end === 'cut' ? CUT_STUB : end === 'outer' ? OUTER_STRIP : STRIP);
        const ua = Math.min(bare(a) / length, 0.45);
        const ub = 1 - Math.min(bare(b) / length, 0.45);
        tube(curve, ua, ub, WIRE_R, skin);
        ring(curve, ua, -1);
        ring(curve, ub, 1);
        const overlap = 0.05 / length;
        const u0 = a === 'outer' ? Math.min(OUTER_R / length, ua) : 0;
        const u1 = b === 'outer' ? Math.max(1 - OUTER_R / length, ub) : 1;
        tube(curve, u0, Math.min(ua + overlap, 1), CORE_R, mats.copper);
        tube(curve, Math.max(ub - overlap, 0), u1, CORE_R, mats.copper);
        if (a === 'post') {
            wrap(points[0], 0);
        }
        else if (a === 'outer') {
            wrap(points[0], 0, OUTER_R);
        }
        else {
            cap(curve, 0, -1);
        }
        if (b === 'post') {
            wrap(points[points.length - 1], length);
        }
        else if (b === 'outer') {
            wrap(points[points.length - 1], length, OUTER_R);
        }
        else {
            cap(curve, 1, 1);
        }
        applyProgress();
    };
    return {
        group: g,
        setPath,
        setProgress: (p) => {
            progress = THREE.MathUtils.clamp(p, 0, 1);
            applyProgress();
        },
        dispose: clear,
    };
};
const JOINT = { len: 0.62, turns: 6, r: 0.1 } as const;
export const createJoint = (mats: Materials, at: THREE.Vector3, dir: THREE.Vector3) => {
    const half = dir.clone().setY(0).normalize().multiplyScalar(JOINT.len / 2);
    const segments = 260;
    const radial = 10;
    const geo = new THREE.TubeGeometry(new HelixCurve(at.clone().sub(half), at.clone().add(half), JOINT.r, JOINT.turns), segments, CORE_R, radial, false);
    const mesh = new THREE.Mesh(geo, mats.copper);
    mesh.name = '接头';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.visible = false;
    return {
        mesh,
        setGrow: (k: number) => {
            const n = Math.floor(THREE.MathUtils.clamp(k, 0, 1) * segments);
            mesh.visible = n > 0;
            geo.setDrawRange(0, n * radial * 6);
        },
        dispose: () => geo.dispose(),
    };
};
export const routeLength = (points: readonly THREE.Vector3[]): number => {
    let s = 0;
    for (let i = 1; i < points.length; i++) {
        s += points[i].distanceTo(points[i - 1]);
    }
    return s;
};
export const routeUpTo = (points: readonly THREE.Vector3[], s: number): THREE.Vector3[] => {
    const out = [points[0].clone()];
    let acc = 0;
    for (let i = 1; i < points.length; i++) {
        const d = points[i].distanceTo(points[i - 1]);
        if (acc + d >= s) {
            out.push(points[i - 1].clone().lerp(points[i], d > 0 ? Math.max(s - acc, 1e-4) / d : 1));
            return out;
        }
        acc += d;
        out.push(points[i].clone());
    }
    return out;
};
export const routeLengthAt = (points: readonly THREE.Vector3[], q: THREE.Vector3): number => {
    let best = Infinity;
    let at = 0;
    let acc = 0;
    for (let i = 0; i < points.length; i++) {
        if (i > 0) {
            acc += points[i].distanceTo(points[i - 1]);
        }
        const d = points[i].distanceTo(q);
        if (d < best) {
            best = d;
            at = acc;
        }
    }
    return at;
};
export const sharedLength = (a: readonly THREE.Vector3[], b: readonly THREE.Vector3[]): number => {
    const at = (pts: readonly THREE.Vector3[], s: number) => {
        const q = routeUpTo(pts, s);
        return q[q.length - 1];
    };
    let s = 0;
    for (let i = 1; i < a.length; i++) {
        const next = s + a[i].distanceTo(a[i - 1]);
        if (at(b, next).distanceTo(a[i]) > 0.001) {
            return s;
        }
        s = next;
    }
    return s;
};
export const tableRoute = (a: THREE.Vector3, aOut: THREE.Vector3, b: THREE.Vector3, bOut: THREE.Vector3, via: ReadonlyArray<readonly [
    number,
    number
]> = []): THREE.Vector3[] => {
    const lift = (p: THREE.Vector3, dir: THREE.Vector3) => {
        const d = dir.clone().setY(0).normalize();
        const run = Math.max(1.4, p.y * 0.75);
        return [
            p.clone(),
            p.clone().addScaledVector(d, 0.45),
            p.clone().addScaledVector(d, run * 0.55).setY(p.y * 0.55 + WIRE_R * 0.45),
            p.clone().addScaledVector(d, run).setY(WIRE_R),
        ];
    };
    const start = lift(a, aOut);
    const end = lift(b, bOut).reverse();
    const mid = via.map(([x, z]) => new THREE.Vector3(x, WIRE_R, z));
    return [...start, ...mid, ...end];
};
export const filletPolyline = (corners: readonly THREE.Vector3[], radii: readonly number[], step: number): THREE.Vector3[] => {
    const pts = corners.filter((p, i) => i === 0 || p.distanceTo(corners[i - 1]) > 1e-6);
    const out: THREE.Vector3[] = [pts[0].clone()];
    const lineTo = (to: THREE.Vector3) => {
        const from = out[out.length - 1];
        const n = Math.ceil(from.distanceTo(to) / step);
        for (let k = 1; k <= n; k++) {
            out.push(from.clone().lerp(to, k / n));
        }
    };
    for (let i = 1; i < pts.length - 1; i++) {
        const u = pts[i].clone().sub(pts[i - 1]);
        const w = pts[i + 1].clone().sub(pts[i]);
        const lu = u.length();
        const lw = w.length();
        u.normalize();
        w.normalize();
        const theta = Math.acos(THREE.MathUtils.clamp(u.dot(w), -1, 1));
        if (theta < 1e-3) {
            continue;
        }
        const t = Math.min(radii[i] * Math.tan(theta / 2), lu / 2, lw / 2);
        const r = t / Math.tan(theta / 2);
        const pa = pts[i].clone().addScaledVector(u, -t);
        lineTo(pa);
        const n = w.clone().addScaledVector(u, -u.dot(w)).normalize();
        const c = pa.clone().addScaledVector(n, r);
        const m = Math.max(2, Math.ceil((r * theta) / step));
        for (let k = 1; k <= m; k++) {
            const phi = (theta * k) / m;
            out.push(c.clone().addScaledVector(n, -r * Math.cos(phi)).addScaledVector(u, r * Math.sin(phi)));
        }
    }
    lineTo(pts[pts.length - 1]);
    return out;
};
const TIDY = { out: 0.8, slope: 0.7, liftBend: 0.3, tableBend: 1.0, step: 0.08 } as const;
export const tidyTouchdown = (p: THREE.Vector3, dir: THREE.Vector3): THREE.Vector3 => p.clone().addScaledVector(dir.clone().setY(0).normalize(), TIDY.out + TIDY.slope * (p.y - WIRE_R)).setY(WIRE_R);
export const tidyRoute = (a: THREE.Vector3, aOut: THREE.Vector3, b: THREE.Vector3, bOut: THREE.Vector3, via: ReadonlyArray<readonly [
    number,
    number
]> = []): THREE.Vector3[] => {
    const lift = (p: THREE.Vector3, dir: THREE.Vector3) => {
        const d = dir.clone().setY(0).normalize();
        return [p.clone(), p.clone().addScaledVector(d, TIDY.out), tidyTouchdown(p, dir)];
    };
    const corners = [...lift(a, aOut), ...via.map(([x, z]) => new THREE.Vector3(x, WIRE_R, z)), ...lift(b, bOut).reverse()];
    const last = corners.length - 1;
    const radii = corners.map((_, i) => (i === 1 || i === 2 || i === last - 1 || i === last - 2 ? TIDY.liftBend : TIDY.tableBend));
    return filletPolyline(corners, radii, TIDY.step);
};
