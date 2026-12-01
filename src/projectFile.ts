// 项目文件：网站版没有 B 站云端，项目存在浏览器里；换设备、或者清理浏览器之前，保存成文件带走，以后再打开。
// 文件就是 JSON：{app: "coa-lab", format: 1, name, savedAt, doc}，doc 和浏览器里存的电路一样。
// 打开文件时逐项检查，坏文件、别的文件不会打开，也不会弄坏已有的项目。
import type {PartData, PartKind} from './parts';
import type {Doc, WireData} from './world';
import {WIRE_COLORS} from './world';

export const FILE_EXT = '.coa-lab.json';
const APP = 'coa-lab';
const FORMAT = 1;

// 每种元器件的接线柱（和 parts.ts 里各元器件的 terms 一致）
const TERMS: Record<PartKind, readonly string[]> = {
  battery: ['neg', 'pos'],
  lamp: ['a', 'b'],
  switch: ['a', 'b'],
  junction: ['n'],
  relay: ['coil0', 'coil1', 'com', 'nc', 'no'],
};

const MAX_PARTS = 2000;
const MAX_WIRES = 4000;
const MAX_BYTES = 5 * 1024 * 1024;

/** 项目 → 文件内容 */
export function projectToText(name: string, doc: Doc): string {
  return JSON.stringify({app: APP, format: FORMAT, name, savedAt: new Date().toISOString(), doc});
}

/** 下载用的文件名：去掉文件名里不能用的字符 */
export function fileNameFor(name: string): string {
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || '我的电路';
  return `${safe}${FILE_EXT}`;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isStr = (x: unknown, max = 200): x is string => typeof x === 'string' && x.length <= max;

/** 文件内容 → 项目；不对就返回一句说明 */
export function textToProject(text: string): {name: string; doc: Doc} | {error: string} {
  if (text.length > MAX_BYTES) {
    return {error: '文件太大了，不像是实验室的项目文件'};
  }
  let x: unknown;
  try {
    x = JSON.parse(text);
  } catch {
    return {error: '读不出来：这不是实验室的项目文件'};
  }
  if (!isObj(x) || x.app !== APP) {
    return {error: '这不是实验室的项目文件'};
  }
  if (x.format !== FORMAT) {
    return {error: '这个项目文件的版本，这里还不认识'};
  }
  const d = x.doc;
  if (!isObj(d) || d.v !== 1 || !Array.isArray(d.parts) || !Array.isArray(d.wires) || !isNum(d.seq)) {
    return {error: '项目文件里的电路坏了'};
  }
  if (d.parts.length > MAX_PARTS || d.wires.length > MAX_WIRES) {
    return {error: '项目文件里的元器件太多了'};
  }

  const parts: PartData[] = [];
  const kindOf = new Map<string, PartKind>();
  for (const p of d.parts) {
    if (!isObj(p) || !isStr(p.id, 40) || kindOf.has(p.id) || !isStr(p.kind, 20) || !(p.kind in TERMS)) {
      return {error: '项目文件里有认不出的元器件'};
    }
    if (!isNum(p.x) || !isNum(p.z) || !Number.isInteger(p.rot) || (p.rot as number) < 0 || (p.rot as number) > 3) {
      return {error: '项目文件里有元器件的位置不对'};
    }
    if (!isStr(p.label, 40) || !isObj(p.props)) {
      return {error: '项目文件里有元器件的名字或属性不对'};
    }
    const props: Record<string, number | boolean> = {};
    for (const [k, v] of Object.entries(p.props)) {
      if (!(isNum(v) || typeof v === 'boolean') || k.length > 40) {
        return {error: '项目文件里有元器件的属性不对'};
      }
      props[k] = v;
    }
    const kind = p.kind as PartKind;
    kindOf.set(p.id, kind);
    parts.push({id: p.id, kind, x: p.x, z: p.z, rot: p.rot as number, label: p.label, props});
  }

  const wires: WireData[] = [];
  const wireIds = new Set<string>();
  const termOk = (t: unknown): t is {part: string; term: string} =>
    isObj(t) && isStr(t.part, 40) && isStr(t.term, 20) && kindOf.has(t.part) && TERMS[kindOf.get(t.part)!].includes(t.term);
  for (const w of d.wires) {
    if (!isObj(w) || !isStr(w.id, 40) || wireIds.has(w.id) || !termOk(w.a) || !termOk(w.b)) {
      return {error: '项目文件里有导线接在不存在的地方'};
    }
    const wire: WireData = {id: w.id, a: {part: w.a.part, term: w.a.term}, b: {part: w.b.part, term: w.b.term}};
    if (w.via !== undefined) {
      if (!Array.isArray(w.via) || w.via.length > 200 || !w.via.every((q) => Array.isArray(q) && q.length === 2 && isNum(q[0]) && isNum(q[1]))) {
        return {error: '项目文件里有导线的拐点不对'};
      }
      wire.via = (w.via as [number, number][]).map(([a, b]) => [a, b]);
    }
    if (w.color !== undefined) {
      if (!isStr(w.color, 20) || !(w.color in WIRE_COLORS)) {
        return {error: '项目文件里有导线的颜色不对'};
      }
      wire.color = w.color;
    }
    wireIds.add(w.id);
    wires.push(wire);
  }

  // 新元器件、新导线的编号是“前缀 + seq”：seq 至少要比文件里已有编号的数字都大，免得撞号
  let seq = Math.max(1, Math.floor(d.seq));
  for (const id of [...kindOf.keys(), ...wireIds]) {
    const n = Number(id.match(/(\d+)$/)?.[1] ?? 0);
    if (Number.isFinite(n) && n >= seq) {
      seq = n + 1;
    }
  }
  const name = isStr(x.name, 200) && x.name.trim() ? x.name.trim() : '从文件打开的电路';
  return {name, doc: {v: 1, parts, wires, seq}};
}
