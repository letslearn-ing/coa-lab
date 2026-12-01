// 元器件：每一种的名字、属性、接线柱、三维模型（课程动画里的），以及它在电路里是什么（电阻、电源）。
// 电学参数是给模拟用的设定值，不是哪一款实物的规格：
//   - 5 号电池 1.5 V，内阻默认 0.2 Ω；
//   - 小灯泡默认按 1.5 V、0.3 A 算灯丝电阻（5 Ω，当成不随温度变）；
//   - 继电器线圈默认 20 Ω，电流到 40 mA 吸合、降到 15 mA 释放（吸合和释放不一样，才不会在临界的地方抖）。
import * as THREE from 'three';
import type {Elem} from './circuit';
import {createBatteryHolder, createJoint, createKnifeSwitch, createLampHolder, createRelay, Materials, WIRE_R} from './models';

export type PartKind = 'battery' | 'lamp' | 'switch' | 'relay' | 'junction';

export type PropSpec =
  | {readonly key: string; readonly label: string; readonly kind: 'number'; readonly unit: string; readonly min: number; readonly max: number; readonly step: number}
  | {readonly key: string; readonly label: string; readonly kind: 'bool'; readonly on: string; readonly off: string};

export type Props = Record<string, number | boolean>;

export type PartData = {
  id: string;
  kind: PartKind;
  x: number;
  z: number;
  // 转了几个 90°（0–3）
  rot: number;
  label: string;
  props: Props;
};

// 模拟时每个元器件自己的状态（不存档）
export type Live = {
  // 继电器衔铁 0 松开 … 1 吸下；开关刀片 0 抬起 … 1 合上（动画用）
  arm: number;
  target: number;
  // 灯亮度（功率 / 额定功率）
  glow: number;
  warn: string;
};

export type Readout = readonly [string, string];

export type Ctx = {
  readonly amp: (tag: string) => number;
  readonly volt: (node: string) => number;
};

export type PartInstance = {
  readonly group: THREE.Group;
  // 接线柱上导线绕的那一点（元器件自己的坐标）
  readonly terms: Readonly<Record<string, THREE.Vector3>>;
  // 每一帧按模拟结果更新样子
  readonly show: (d: PartData, live: Live, dt: number) => void;
  // 连接点用：接头的铜线绕在哪个方向上（接在它上面的干线的方向）
  readonly setDir?: (dir: THREE.Vector3) => void;
  readonly dispose: () => void;
};

export type PartDef = {
  readonly kind: PartKind;
  readonly name: string;
  readonly group: string;
  readonly desc: string;
  readonly prefix: string;
  readonly defaults: Props;
  readonly specs: readonly PropSpec[];
  readonly termLabels: Readonly<Record<string, string>>;
  readonly create: (mats: Materials) => PartInstance;
  // 电路里的元件；接线柱的节点名是 `${id}:${接线柱}`
  readonly elems: (d: PartData, live: Live) => Elem[];
  // 模拟算完以后：更新状态（继电器要不要吸合、灯多亮、有没有短路）
  readonly react?: (d: PartData, live: Live, c: Ctx) => void;
  readonly readouts: (d: PartData, live: Live, c: Ctx) => Readout[];
  // 双击（或者属性栏的按钮）做的事：开关合上 / 断开
  readonly toggle?: string;
};

const CONTACT_R = 1e-3;
const fmtV = (v: number) => `${v.toFixed(2)} V`;
const fmtA = (a: number) => (Math.abs(a) < 0.1 ? `${(a * 1000).toFixed(1)} mA` : `${a.toFixed(3)} A`);
const num = (p: Props, k: string) => Number(p[k]);
const approach = (v: number, to: number, step: number) => (v < to ? Math.min(to, v + step) : Math.max(to, v - step));

export const PARTS: Record<PartKind, PartDef> = {
  battery: {
    kind: 'battery',
    name: '电池',
    group: '电源',
    desc: '5 号干电池和电池盒，左负右正',
    prefix: '电池',
    defaults: {v: 1.5, r: 0.2},
    specs: [
      {key: 'v', label: '电压', kind: 'number', unit: 'V', min: 0.1, max: 12, step: 0.1},
      {key: 'r', label: '内阻', kind: 'number', unit: 'Ω', min: 0.01, max: 10, step: 0.01},
    ],
    termLabels: {neg: '负极 −', pos: '正极 +'},
    create: (mats) => {
      const b = createBatteryHolder(mats);
      let pink = 0;
      return {
        group: b.group,
        terms: {neg: b.attach[0], pos: b.attach[1]},
        show: (_d, live, dt) => {
          // 短路时电池一闪一闪地变粉
          const target = live.warn ? 0.35 + 0.35 * Math.sin(performance.now() / 120) : 0;
          pink = approach(pink, target, dt * 4);
          b.setPink(pink);
        },
        dispose: b.dispose,
      };
    },
    elems: (d) => [{t: 'V', p: `${d.id}:pos`, n: `${d.id}:neg`, v: num(d.props, 'v'), r: num(d.props, 'r'), tag: `${d.id}`}],
    react: (d, live, c) => {
      const i = c.amp(d.id);
      live.warn = i > 2 ? '短路了：电流太大' : '';
    },
    readouts: (d, live, c) => [
      ['端电压', fmtV(c.volt(`${d.id}:pos`) - c.volt(`${d.id}:neg`))],
      ['输出电流', fmtA(c.amp(d.id))],
      ...(live.warn ? ([['注意', live.warn]] as Readout[]) : []),
    ],
  },
  lamp: {
    kind: 'lamp',
    name: '小灯泡',
    group: '用电器',
    desc: '螺口小灯泡和灯座',
    prefix: '灯',
    defaults: {vr: 1.5, ir: 0.3},
    specs: [
      {key: 'vr', label: '额定电压', kind: 'number', unit: 'V', min: 0.5, max: 12, step: 0.1},
      {key: 'ir', label: '额定电流', kind: 'number', unit: 'A', min: 0.01, max: 2, step: 0.01},
    ],
    termLabels: {a: '左接线柱', b: '右接线柱'},
    create: (mats) => {
      const l = createLampHolder(mats);
      let glow = 0;
      return {
        group: l.group,
        terms: {a: l.attach[0], b: l.attach[1]},
        show: (_d, live, dt) => {
          // 灯丝有一点热惯性：亮起来、灭下去用 60 毫秒左右
          glow += (Math.min(live.glow, 1.6) - glow) * Math.min(1, dt / 0.06);
          l.bulb.setGlow(glow);
        },
        dispose: l.dispose,
      };
    },
    elems: (d) => [{t: 'R', a: `${d.id}:a`, b: `${d.id}:b`, r: num(d.props, 'vr') / num(d.props, 'ir'), tag: d.id}],
    react: (d, live, c) => {
      const r = num(d.props, 'vr') / num(d.props, 'ir');
      const i = c.amp(d.id);
      live.glow = (i * i * r) / (num(d.props, 'vr') * num(d.props, 'ir'));
      live.warn = live.glow > 2 ? '超过额定功率很多，真的灯泡会烧坏' : '';
    },
    readouts: (d, live, c) => [
      ['电压', fmtV(Math.abs(c.volt(`${d.id}:a`) - c.volt(`${d.id}:b`)))],
      ['电流', fmtA(Math.abs(c.amp(d.id)))],
      ['亮度', `${Math.round(live.glow * 100)}%（相对额定功率）`],
      ...(live.warn ? ([['注意', live.warn]] as Readout[]) : []),
    ],
  },
  switch: {
    kind: 'switch',
    name: '开关',
    group: '开关',
    desc: '单刀闸刀开关，双击合上 / 断开',
    prefix: '开关',
    defaults: {closed: false},
    specs: [{key: 'closed', label: '状态', kind: 'bool', on: '合上', off: '断开'}],
    termLabels: {a: '铰链一边', b: '夹片一边'},
    toggle: 'closed',
    create: (mats) => {
      const s = createKnifeSwitch(mats);
      return {
        group: s.group,
        terms: {a: s.attach[0], b: s.attach[1]},
        show: (d, live, dt) => {
          // 刀片 0.15 秒转到位
          live.arm = approach(live.arm, d.props.closed ? 1 : 0, dt / 0.15);
          s.setClosed(live.arm);
        },
        dispose: () => {},
      };
    },
    // 电路里按属性算（刀片的动画只是样子），一按就通
    elems: (d) => (d.props.closed ? [{t: 'R', a: `${d.id}:a`, b: `${d.id}:b`, r: CONTACT_R, tag: d.id}] : []),
    readouts: (d, _l, c) => [
      ['状态', d.props.closed ? '合上（接通）' : '断开'],
      ['电流', d.props.closed ? fmtA(Math.abs(c.amp(d.id))) : '0'],
    ],
  },
  // 连接点：导线和导线接在一起的地方（作者 2026-11-29："线和线的连接应该有连接点"）。
  // 样子照课程动画里的 T 形接头（wire.ts 的 createJoint：干线上剥出一段铜芯，分出来的线头绕上去 6 圈）。
  // 电路里它就是一个节点，没有电阻；接在上面的导线两头都是剥了皮的线头（'free'）。
  junction: {
    kind: 'junction',
    name: '连接点',
    group: '导线',
    desc: '导线和导线接在一起的地方（T 形接头）。选中以后可以拖动；删掉时，如果只连着两根线，两根合成一根',
    prefix: '接点',
    defaults: {},
    specs: [],
    termLabels: {n: '连接点'},
    create: (mats) => {
      const g = new THREE.Group();
      g.name = '连接点';
      let joint: ReturnType<typeof createJoint> | null = null;
      let key = '';
      const at = new THREE.Vector3(0, WIRE_R, 0);
      const build = (dir: THREE.Vector3) => {
        const k = `${dir.x.toFixed(2)},${dir.z.toFixed(2)}`;
        if (k === key) {
          return;
        }
        key = k;
        if (joint) {
          g.remove(joint.mesh);
          joint.dispose();
        }
        joint = createJoint(mats, at, dir);
        joint.setGrow(1);
        g.add(joint.mesh);
      };
      build(new THREE.Vector3(1, 0, 0));
      return {
        group: g,
        terms: {n: at.clone()},
        show: () => {},
        setDir: (dir) => {
          // 接头跟着连接点一起转，方向换成连接点自己的坐标
          const local = dir.clone().applyQuaternion(g.getWorldQuaternion(new THREE.Quaternion()).invert()).setY(0);
          if (local.lengthSq() > 1e-6) {
            build(local.normalize());
          }
        },
        dispose: () => joint?.dispose(),
      };
    },
    elems: () => [],
    readouts: () => [],
  },
  relay: {
    kind: 'relay',
    name: '继电器',
    group: '继电器',
    desc: '电磁继电器：线圈有电，衔铁吸下，公共端从常闭换到常开',
    prefix: '继电器',
    defaults: {rc: 20, pull: 40, drop: 15, t: 20},
    specs: [
      {key: 'rc', label: '线圈电阻', kind: 'number', unit: 'Ω', min: 1, max: 1000, step: 1},
      {key: 'pull', label: '吸合电流', kind: 'number', unit: 'mA', min: 1, max: 1000, step: 1},
      {key: 'drop', label: '释放电流', kind: 'number', unit: 'mA', min: 0, max: 1000, step: 1},
      {key: 't', label: '动作时间', kind: 'number', unit: 'ms', min: 2, max: 500, step: 1},
    ],
    termLabels: {coil0: '线圈 1', coil1: '线圈 2', com: '公共端', nc: '常闭', no: '常开'},
    create: (mats) => {
      const r = createRelay(mats);
      return {
        group: r.group,
        terms: {coil0: r.attach.coil[0], coil1: r.attach.coil[1], com: r.attach.com, nc: r.attach.nc, no: r.attach.no},
        show: (_d, live) => r.setAttract(live.arm),
        dispose: r.dispose,
      };
    },
    elems: (d, live) => [
      {t: 'R', a: `${d.id}:coil0`, b: `${d.id}:coil1`, r: num(d.props, 'rc'), tag: `${d.id}:coil`},
      live.arm >= 0.5
        ? {t: 'R', a: `${d.id}:com`, b: `${d.id}:no`, r: CONTACT_R, tag: `${d.id}:k`}
        : {t: 'R', a: `${d.id}:com`, b: `${d.id}:nc`, r: CONTACT_R, tag: `${d.id}:k`},
    ],
    react: (d, live, c) => {
      const ma = Math.abs(c.amp(`${d.id}:coil`)) * 1000;
      if (ma >= num(d.props, 'pull')) {
        live.target = 1;
      } else if (ma <= num(d.props, 'drop')) {
        live.target = 0;
      }
    },
    readouts: (d, live, c) => [
      ['线圈电流', fmtA(Math.abs(c.amp(`${d.id}:coil`)))],
      ['衔铁', live.arm >= 0.5 ? '吸下：公共端接常开' : '松开：公共端接常闭'],
      ['触点电流', fmtA(Math.abs(c.amp(`${d.id}:k`)))],
    ],
  },
};

// 元器件栏里的（连接点不在栏里：把导线接到导线上时自动生成）
export const PART_ORDER: readonly PartKind[] = ['battery', 'lamp', 'switch', 'relay'];
