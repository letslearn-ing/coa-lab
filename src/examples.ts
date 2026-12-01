// 示例电路：打开就能看、能改。只写摆在哪、哪两个接线柱之间接线，导线怎么走由程序算。
import {PartData, PartKind, PARTS} from './parts';
import type {Doc, WireData} from './world';

type P = [id: string, kind: PartKind, x: number, z: number, label: string, props?: Record<string, number | boolean>, rot?: number];
type W = [a: string, b: string];

const make = (parts: P[], wires: W[]): Doc => {
  const ps: PartData[] = parts.map(([id, kind, x, z, label, props, rot]) => ({
    id,
    kind,
    x,
    z,
    rot: rot ?? 0,
    label,
    props: {...PARTS[kind].defaults, ...(props ?? {})},
  }));
  const ws: WireData[] = wires.map(([a, b], i) => {
    const [ap, at] = a.split('.');
    const [bp, bt] = b.split('.');
    return {id: `w${i + 1}`, a: {part: ap, term: at}, b: {part: bp, term: bt}};
  });
  return {v: 1, parts: ps, wires: ws, seq: 100};
};

export const EXAMPLES: {readonly name: string; readonly desc: string; readonly doc: () => Doc}[] = [
  {
    name: '一盏灯',
    desc: '电池、开关、灯泡接成一圈，双击开关试试',
    doc: () =>
      make(
        [
          ['bat', 'battery', 0, 8, '电池'],
          ['sw', 'switch', 12, -2, '开关', {}, 1],
          ['lamp', 'lamp', -10, -6, '灯'],
        ],
        [
          ['bat.pos', 'sw.b'],
          ['sw.a', 'lamp.b'],
          ['lamp.a', 'bat.neg'],
        ],
      ),
  },
  {
    name: '两个开关串联',
    desc: 'A 和 B 都合上，灯才亮',
    doc: () =>
      make(
        [
          ['bat', 'battery', 0, 9, '电池'],
          ['a', 'switch', -9, -2, 'A'],
          ['b', 'switch', 9, -2, 'B'],
          ['lamp', 'lamp', 0, -12, '灯'],
        ],
        [
          ['bat.neg', 'a.a'],
          ['a.b', 'b.a'],
          ['b.b', 'lamp.b'],
          ['lamp.a', 'bat.pos'],
        ],
      ),
  },
  {
    name: '两个开关并联',
    desc: 'A、B 合上任意一个，灯就亮',
    doc: () =>
      make(
        [
          ['bat', 'battery', -16, 0, '电池', {}, 1],
          ['a', 'switch', 0, -5, 'A'],
          ['b', 'switch', 0, 5, 'B'],
          ['lamp', 'lamp', 16, 0, '灯', {}, 1],
        ],
        [
          ['bat.pos', 'a.a'],
          ['bat.pos', 'b.a'],
          ['a.b', 'lamp.a'],
          ['b.b', 'lamp.a'],
          ['lamp.b', 'bat.neg'],
        ],
      ),
  },
  {
    name: '继电器控制灯',
    desc: '开关只管线圈；线圈有电，衔铁吸下，灯那一路接通',
    doc: () =>
      make(
        [
          ['bat', 'battery', -18, 0, '电池', {}, 1],
          ['sw', 'switch', -4, 9, '开关'],
          ['k', 'relay', 0, -6, '继电器'],
          ['lamp', 'lamp', 14, 6, '灯'],
        ],
        [
          ['bat.pos', 'sw.a'],
          ['sw.b', 'k.coil1'],
          ['k.coil0', 'bat.neg'],
          ['bat.pos', 'k.com'],
          ['k.no', 'lamp.b'],
          ['lamp.a', 'bat.neg'],
        ],
      ),
  },
  {
    name: '继电器自己断开自己',
    desc: '线圈经过常闭触点接电：吸下就断电，松开又通电，一直来回跳',
    doc: () =>
      make(
        [
          ['bat', 'battery', -12, 4, '电池', {}, 1],
          ['k', 'relay', 4, 0, '继电器', {t: 25}],
        ],
        [
          ['bat.pos', 'k.com'],
          ['k.nc', 'k.coil1'],
          ['k.coil0', 'bat.neg'],
        ],
      ),
  },
];
