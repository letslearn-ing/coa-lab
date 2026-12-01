// 存档：多个项目（作者 2026-11-30："用户可以登录自己的账号，然后保存项目云端存储……隔几天还要继续搭建的话，
// 再次进入到toy的网站中就可以打开自己的项目，继续搭建"；定了做"我的项目"、容量提示、没登录的提示，先不显示昵称头像）。
// Toy 不能自己做登录：用观众在 B 站登录的账号，云存储按"登录用户 + 这个 Toy"分开存、换设备也在（B 站 Toy JS SDK 的文档）。
//
// 两处：
//   - 浏览器本地（localStorage）：coa-lab:index 是项目列表，coa-lab:p:<id> 是每个项目的电路。每次改动半秒后存，没登录、不在 B 站里也能用；
//   - B 站云存储：每个值最多 1024 字节、一个观众在这个 Toy 里最多 128 个键。电路切成 1000 字节一段存在 p_<id>_0、p_<id>_1……；
//     项目列表也切段，存在 idx_0、idx_1……，段数存在 idx。一次 setCloudStorage 把改了的项目和列表一起写。
//     按 SDK 文档"云存储当作存档，不要当作内存"：改完停 20 秒、页面切到后台、点"保存"、新建 / 改名 / 删除项目时才写。
// 同步：打开时读一次云端（一次 getCloudStorage 读全部），和本地的合起来：同一个项目谁的修改时间新用谁的；
//   本地有、云端没有的：存过云端的（别的设备删了）就删掉，没存过的（没登录时建的）传上去；本地删了的记在 deleted 里，下次写云端时删掉。
//   两台设备同时改同一个项目，后存的那份留下（没做合并）。
import type {Doc} from './world';

export type ProjMeta = {id: string; name: string; ts: number; synced?: boolean};
type LocalIndex = {v: 1; cur: string | null; list: ProjMeta[]; deleted: string[]};

const INDEX_KEY = 'coa-lab:index';
const DOC_KEY = (id: string) => `coa-lab:p:${id}`;
const LEGACY_LOCAL = 'coa-lab:doc';
const CHUNK = 1000;
// 一个观众最多 128 个键；留 8 个余量（平台保留的 __ 开头的键算不算在里面，文档没写）
export const CLOUD_KEYS = 120;
export const NAME_MAX = 30;

const ls = {
  get(k: string): string | null {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string): void {
    try {
      localStorage.setItem(k, v);
    } catch {
      // 无痕模式、存满了：不存
    }
  },
  del(k: string): void {
    try {
      localStorage.removeItem(k);
    } catch {
      // 不让用
    }
  },
};

const bytes = (s: string) => new TextEncoder().encode(s).length;

// 按 UTF-8 字节切段（名字里有中文，一个汉字 3 字节），不把一个字切成两半
const splitBytes = (s: string, max: number): string[] => {
  const out: string[] = [];
  let cur = '';
  let n = 0;
  for (const ch of s) {
    const b = bytes(ch);
    if (n + b > max) {
      out.push(cur);
      cur = '';
      n = 0;
    }
    cur += ch;
    n += b;
  }
  if (cur || !out.length) {
    out.push(cur);
  }
  return out;
};

const newId = () => Date.now().toString(36).slice(-6) + Math.random().toString(36).slice(2, 4);

// 只是开关合上 / 断开不算改了电路（打开示例拨一下开关，不另存一个项目）
const shape = (d: Doc) =>
  JSON.stringify({
    ...d,
    parts: d.parts.map((p) => ({...p, props: Object.fromEntries(Object.entries(p.props).filter(([k]) => k !== 'closed'))})),
  });

// ---------------- B 站云端 ----------------
export type CloudState = 'off' | 'nologin' | 'idle' | 'saving' | 'saved' | 'error' | 'full';
type RemoteMeta = {name: string; ts: number; n: number};
export type RemoteData = {list: (ProjMeta & {doc: Doc})[]; legacy: {doc: Doc; ts: number} | null};
type Entry = {id: string; name: string; ts: number; doc?: Doc};

const notInToy = (e: unknown): boolean => /handshake|timed out/i.test((e as {message?: string})?.message ?? String(e));
const notLoggedIn = (e: unknown): boolean => {
  const x = e as {type?: string; message?: string};
  return x?.type === 'not_logged_in' || x?.type === 'unauthorized' || /登录|login/i.test(x?.message ?? '');
};
const errText = (e: unknown): string => {
  const x = e as {code?: number; message?: string};
  if (x?.code === 307044) {
    return '保存得太频繁了，稍后会再存';
  }
  return x?.message ?? String(e);
};

export class Cloud {
  state: CloudState = 'off';
  message = '';
  used = 0; // 云端用了几个键
  onState: () => void = () => {};
  private remote = new Map<string, RemoteMeta>();
  private idxN = 0;
  private legacyKeys: string[] = [];

  async init(): Promise<boolean> {
    // 网站版（lab.letslearn.ing）不用 B 站云端，项目只存在浏览器里（可以保存到文件）
    if (__WEB__) {
      return false;
    }
    const toy = window.toy;
    if (!toy) {
      return false;
    }
    try {
      if (!(await toy.isSupport('setCloudStorage'))) {
        return false;
      }
    } catch {
      return false;
    }
    this.set('idle');
    return true;
  }

  // 能不能往云端写（没登录的时候不写，等下次读成功）
  get writable(): boolean {
    return this.state !== 'off' && this.state !== 'nologin';
  }

  private set(s: CloudState, msg = ''): void {
    this.state = s;
    this.message = msg;
    this.onState();
  }

  private fail(e: unknown): void {
    if (notInToy(e)) {
      this.set('off');
    } else if (notLoggedIn(e)) {
      this.set('nologin');
    } else {
      this.set('error', errText(e));
    }
  }

  async read(): Promise<RemoteData | null> {
    const toy = window.toy;
    if (!toy || this.state === 'off') {
      return null;
    }
    try {
      const all = await toy.getCloudStorage();
      const keys = Object.keys(all);
      this.used = keys.length;
      this.legacyKeys = keys.filter((k) => k.startsWith('lab_'));
      this.remote.clear();
      this.idxN = Number(all.idx) || 0;
      const list: RemoteData['list'] = [];
      if (this.idxN) {
        const text = Array.from({length: this.idxN}, (_, i) => all[`idx_${i}`] ?? '').join('');
        const items = JSON.parse(text) as {i: string; m: string; t: number; n: number}[];
        for (const it of items) {
          const parts = Array.from({length: it.n}, (_, j) => all[`p_${it.i}_${j}`]);
          this.remote.set(it.i, {name: it.m, ts: it.t, n: it.n});
          if (parts.some((p) => p === undefined)) {
            continue; // 缺了段：这个项目读不出来，不用它（下次写的时候会重写）
          }
          try {
            list.push({id: it.i, name: it.m, ts: it.t, doc: JSON.parse(parts.join('')) as Doc});
          } catch {
            // 坏了：不用
          }
        }
      }
      // 2026-11-29 那一版只存一份电路，存在 lab_meta、lab_0……（只在预览里用过）
      let legacy: RemoteData['legacy'] = null;
      if (all.lab_meta) {
        try {
          const {n, ts} = JSON.parse(all.lab_meta) as {n: number; ts: number};
          legacy = {doc: JSON.parse(Array.from({length: n}, (_, i) => all[`lab_${i}`] ?? '').join('')) as Doc, ts};
        } catch {
          legacy = null;
        }
      }
      if (this.state !== 'saving') {
        this.set('idle');
      }
      return {list, legacy};
    } catch (e) {
      this.fail(e);
      return null;
    }
  }

  // 把云端写成 entries 这个列表：带 doc 的重写，不带的（没改过）保留原来的段；不在列表里的项目删掉
  async write(entries: readonly Entry[]): Promise<boolean> {
    const toy = window.toy;
    if (!toy || !this.writable) {
      return false;
    }
    const items: Record<string, string> = {};
    const next = new Map<string, RemoteMeta>();
    for (const e of entries) {
      const old = this.remote.get(e.id);
      if (e.doc) {
        const chunks = splitBytes(JSON.stringify(e.doc), CHUNK);
        chunks.forEach((c, j) => (items[`p_${e.id}_${j}`] = c));
        next.set(e.id, {name: e.name, ts: e.ts, n: chunks.length});
      } else if (old) {
        next.set(e.id, {name: e.name, ts: e.ts, n: old.n});
      }
    }
    const idxChunks = splitBytes(JSON.stringify([...next].map(([i, m]) => ({i, m: m.name, t: m.ts, n: m.n}))), CHUNK);
    idxChunks.forEach((c, j) => (items[`idx_${j}`] = c));
    items.idx = String(idxChunks.length);
    // 写完以后用不着的键
    const keep = new Set<string>(['idx', ...idxChunks.map((_, j) => `idx_${j}`)]);
    next.forEach((m, id) => {
      for (let j = 0; j < m.n; j++) {
        keep.add(`p_${id}_${j}`);
      }
    });
    if (keep.size > CLOUD_KEYS) {
      this.set('full', '云端存满了：删掉一些项目以后才能接着存到云端（现在只存在这台设备上）');
      return false;
    }
    const stale: string[] = [...this.legacyKeys];
    for (let j = idxChunks.length; j < this.idxN; j++) {
      stale.push(`idx_${j}`);
    }
    this.remote.forEach((m, id) => {
      for (let j = 0; j < m.n; j++) {
        if (!keep.has(`p_${id}_${j}`)) {
          stale.push(`p_${id}_${j}`);
        }
      }
    });
    this.set('saving');
    try {
      // 先写再删；先写会超过 128 个键时，先删用不着的
      if (this.used + Object.keys(items).length > 128) {
        if (stale.length) {
          await toy.removeCloudStorage(stale);
        }
        await toy.setCloudStorage(items);
      } else {
        await toy.setCloudStorage(items);
        if (stale.length) {
          await toy.removeCloudStorage(stale);
        }
      }
      this.remote = next;
      this.idxN = idxChunks.length;
      this.legacyKeys = [];
      this.used = keep.size;
      this.set('saved');
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }
}

// ---------------- 项目列表 ----------------
export class Projects {
  private idx: LocalIndex;
  // 打开示例、还没改的时候是"草稿"：不在列表里，改了电路才存成一个项目（名字用示例的名字）
  draft: {name: string; shape: string} | null = null;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(readonly cloud: Cloud) {
    this.idx = this.readIndex();
  }

  private readIndex(): LocalIndex {
    let idx: LocalIndex = {v: 1, cur: null, list: [], deleted: []};
    try {
      const s = ls.get(INDEX_KEY);
      if (s) {
        idx = {...idx, ...(JSON.parse(s) as LocalIndex)};
      }
    } catch {
      // 坏了：当作没有
    }
    // 2026-11-29 那一版只存一份：coa-lab:doc 变成一个项目
    const old = ls.get(LEGACY_LOCAL);
    if (old) {
      try {
        const {doc, ts} = JSON.parse(old) as {doc: Doc; ts: number};
        const id = newId();
        ls.set(DOC_KEY(id), JSON.stringify(doc));
        idx.list.push({id, name: '我的电路', ts});
        idx.cur ??= id;
      } catch {
        // 坏了：不要
      }
      this.idx = idx;
      this.saveIndex();
      ls.del(LEGACY_LOCAL);
    }
    return idx;
  }

  private saveIndex(): void {
    ls.set(INDEX_KEY, JSON.stringify(this.idx));
  }

  get list(): readonly ProjMeta[] {
    return [...this.idx.list].sort((a, b) => b.ts - a.ts);
  }

  get cur(): ProjMeta | null {
    return this.draft ? null : (this.idx.list.find((p) => p.id === this.idx.cur) ?? null);
  }

  get curName(): string {
    return this.draft ? this.draft.name : (this.cur?.name ?? '');
  }

  readDoc(id: string): Doc | null {
    try {
      const s = ls.get(DOC_KEY(id));
      return s ? (JSON.parse(s) as Doc) : null;
    } catch {
      return null;
    }
  }

  // 打开时用哪个：上次打开的；没有就最近改过的；一个项目都没有就返回 null（放示例当草稿）
  start(): Doc | null {
    const ids = [this.idx.cur, ...this.list.map((p) => p.id)];
    for (const id of ids) {
      const d = id ? this.readDoc(id) : null;
      if (id && d) {
        this.idx.cur = id;
        this.saveIndex();
        return d;
      }
    }
    return null;
  }

  startDraft(name: string, doc: Doc): void {
    this.draft = {name, shape: shape(doc)};
  }

  // 电路改了（半秒后）：存到本地；草稿第一次改电路时存成项目
  touch(doc: Doc): void {
    if (this.draft) {
      if (shape(doc) === this.draft.shape) {
        return;
      }
      const name = this.uniqueName(this.draft.name);
      this.draft = null;
      this.create(name, doc);
      return;
    }
    const p = this.cur;
    if (!p) {
      this.create(this.uniqueName('未命名电路'), doc);
      return;
    }
    p.ts = Date.now();
    p.synced = false;
    ls.set(DOC_KEY(p.id), JSON.stringify(doc));
    this.saveIndex();
  }

  uniqueName(base: string): string {
    const names = new Set(this.idx.list.map((p) => p.name));
    if (!names.has(base)) {
      return base;
    }
    for (let i = 2; ; i++) {
      if (!names.has(`${base} ${i}`)) {
        return `${base} ${i}`;
      }
    }
  }

  create(name: string, doc: Doc): ProjMeta {
    const p: ProjMeta = {id: newId(), name: name.slice(0, NAME_MAX), ts: Date.now(), synced: false};
    ls.set(DOC_KEY(p.id), JSON.stringify(doc));
    this.idx.list.push(p);
    this.idx.cur = p.id;
    this.draft = null;
    this.saveIndex();
    return p;
  }

  open(id: string): Doc | null {
    const d = this.readDoc(id);
    if (d) {
      this.idx.cur = id;
      this.draft = null;
      this.saveIndex();
    }
    return d;
  }

  rename(id: string, name: string): void {
    const p = this.idx.list.find((x) => x.id === id);
    const n = name.trim().slice(0, NAME_MAX);
    if (p && n && n !== p.name) {
      p.name = n;
      p.ts = Date.now();
      p.synced = false;
      this.saveIndex();
    }
  }

  duplicate(id: string): ProjMeta | null {
    const p = this.idx.list.find((x) => x.id === id);
    const d = this.readDoc(id);
    if (!p || !d) {
      return null;
    }
    const cur = this.idx.cur;
    const q = this.create(this.uniqueName(`${p.name} 副本`.slice(0, NAME_MAX)), d);
    this.idx.cur = cur; // 复制不切过去
    this.saveIndex();
    return q;
  }

  remove(id: string): void {
    this.idx.list = this.idx.list.filter((p) => p.id !== id);
    this.idx.deleted.push(id);
    if (this.idx.cur === id) {
      this.idx.cur = null;
    }
    ls.del(DOC_KEY(id));
    this.saveIndex();
  }

  needsPush(): boolean {
    return this.idx.deleted.length > 0 || this.idx.list.some((p) => !p.synced);
  }

  // 一个一个排着做，不同时写
  private run<T>(f: () => Promise<T>): Promise<T> {
    const r = this.chain.then(f, f);
    this.chain = r.catch(() => undefined);
    return r;
  }

  push(): Promise<boolean> {
    return this.run(async () => {
      if (!this.cloud.writable || !this.needsPush()) {
        return false;
      }
      const snap = this.idx.list.map((p) => ({...p}));
      const deleted = [...this.idx.deleted];
      const ok = await this.cloud.write(snap.map((p) => ({id: p.id, name: p.name, ts: p.ts, doc: p.synced ? undefined : (this.readDoc(p.id) ?? undefined)})));
      if (ok) {
        // 写的时候又改了的，ts 变了，不算存上
        for (const s of snap) {
          const p = this.idx.list.find((x) => x.id === s.id);
          if (p && p.ts === s.ts) {
            p.synced = true;
          }
        }
        this.idx.deleted = this.idx.deleted.filter((id) => !deleted.includes(id));
        this.saveIndex();
      }
      return ok;
    });
  }

  // 读云端、合起来。返回当前项目是不是被云端的换掉了（换了就要重新显示）
  pull(): Promise<{curChanged: boolean} | null> {
    return this.run(async () => {
      const r = await this.cloud.read();
      if (!r) {
        return null;
      }
      const curBefore = this.idx.cur;
      const curTs = this.cur?.ts;
      const remote = new Map(r.list.map((p) => [p.id, p]));
      const deleted = new Set(this.idx.deleted);
      const out: ProjMeta[] = [];
      for (const l of this.idx.list) {
        const rp = remote.get(l.id);
        if (rp) {
          if (rp.ts > l.ts) {
            ls.set(DOC_KEY(l.id), JSON.stringify(rp.doc));
            out.push({id: l.id, name: rp.name, ts: rp.ts, synced: true});
          } else {
            out.push({...l, synced: rp.ts === l.ts}); // 一样新：云端就是这一份；本地新：要传上去
          }
          remote.delete(l.id);
        } else if (!l.synced) {
          out.push(l); // 没登录时建的：传上去
        } else {
          ls.del(DOC_KEY(l.id)); // 别的设备上删了
        }
      }
      for (const rp of remote.values()) {
        if (!deleted.has(rp.id)) {
          ls.set(DOC_KEY(rp.id), JSON.stringify(rp.doc));
          out.push({id: rp.id, name: rp.name, ts: rp.ts, synced: true});
        }
      }
      if (r.legacy) {
        const s = JSON.stringify(r.legacy.doc);
        if (!out.some((p) => ls.get(DOC_KEY(p.id)) === s)) {
          const id = newId();
          ls.set(DOC_KEY(id), s);
          out.push({id, name: this.uniqueName('我的电路（旧存档）'), ts: r.legacy.ts, synced: false});
        }
      }
      this.idx.list = out;
      if (this.idx.cur && !out.some((p) => p.id === this.idx.cur)) {
        this.idx.cur = null;
      }
      this.saveIndex();
      const curChanged = !this.draft && (this.idx.cur !== curBefore || this.cur?.ts !== curTs);
      return {curChanged};
    }).then(async (res) => {
      if (res && this.needsPush()) {
        await this.push();
      }
      return res;
    });
  }
}
