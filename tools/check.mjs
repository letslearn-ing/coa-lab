// 在无界面 Chrome 里打开打包好的实验室，自动操作一遍、截图、收报错。用法：node tools/check.mjs [输出目录]
// - 网页放在 http://127.0.0.1:端口/toy/demo/index.html 下（和 Toy 一样在子路径里，检查相对路径对不对）；
// - 浏览器用 Remotion 下载的 Chrome Headless Shell（和 cover/shot.mjs 一样，Mac 上 WebGL 走显卡）；
// - 操作用真的鼠标事件（CDP 的 Input.dispatchMouseEvent）：从元器件栏拖一个灯到画布上、从接线柱拖到接线柱接线、点选、切 2.5D；
//   再用 window.__lab 读结果（灯亮没亮、继电器吸没吸合）。
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(here, '../dist');
const outDir = path.resolve(process.argv[2] ?? path.join(here, '../check-out'));
fs.mkdirSync(outDir, {recursive: true});
const root = path.resolve(here, '../../..');
const PLATFORM = process.platform === 'darwin' ? (process.arch === 'arm64' ? 'mac-arm64' : 'mac-x64') : process.arch === 'arm64' ? 'linux-arm64' : 'linux64';
const shellDir = path.join(root, `node_modules/.remotion/chrome-headless-shell/${PLATFORM}/chrome-headless-shell-${PLATFORM}`);
const chrome = ['headless_shell', 'chrome-headless-shell'].map((f) => path.join(shellDir, f)).find((f) => fs.existsSync(f));
const TYPES = {'.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png'};

const server = await new Promise((ok) => {
  const s = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (!rel.startsWith('/toy/demo/')) {
      res.writeHead(404).end();
      return;
    }
    const file = path.join(dist, rel.slice('/toy/demo/'.length));
    if (!file.startsWith(dist) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream'});
    fs.createReadStream(file).pipe(res);
  });
  s.listen(0, '127.0.0.1', () => ok(s));
});
// LAB_URL：检查上传以后的预览（B 站的预览页把作品放在 www.bilibilitoy.com 的 iframe 里，这里直接开那一层）
const url = process.env.LAB_URL ?? `http://127.0.0.1:${server.address().port}/toy/demo/index.html`;

const launch = () =>
  new Promise((resolve, reject) => {
    const p = spawn(
      chrome,
      [...(process.env.LAB_URL ? ['--disable-site-isolation-trials', '--disable-features=IsolateOrigins,site-per-process'] : []), '--no-sandbox', '--no-zygote', '--disable-dev-shm-usage', '--use-gl=angle', '--ignore-gpu-blocklist', '--force-color-profile=srgb', '--hide-scrollbars', '--remote-debugging-port=0', '--window-size=1440,900', 'about:blank'],
      {stdio: ['ignore', 'ignore', 'pipe']},
    );
    let err = '';
    p.stderr.on('data', (d) => {
      err += d;
      const m = err.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) {
        resolve({proc: p, port: new URL(m[1]).port});
      }
    });
    p.on('close', (c) => reject(new Error(`浏览器退出了（${c}）：${err.slice(-800)}`)));
  });

const connect = (wsUrl) =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    const listeners = [];
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.id && pending.has(msg.id)) {
        const {ok, fail} = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? fail(new Error(JSON.stringify(msg.error))) : ok(msg.result);
      } else if (msg.method) {
        listeners.forEach((l) => l(msg));
      }
    };
    ws.onerror = () => reject(new Error('连不上浏览器'));
    ws.onopen = () =>
      resolve({
        send: (method, params = {}) =>
          new Promise((ok, fail) => {
            id += 1;
            pending.set(id, {ok, fail});
            ws.send(JSON.stringify({id, method, params}));
          }),
        on: (fn) => listeners.push(fn),
        close: () => ws.close(),
      });
  });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const {proc, port} = await launch();
const killer = setTimeout(() => {
  console.error('超过 120 秒，结束');
  proc.kill('SIGKILL');
  process.exit(1);
}, 120000);

const results = [];
const check = (name, ok, detail = '') => {
  results.push({name, ok});
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? `：${detail}` : ''}`);
};

// 每个页面用单独的浏览器上下文（本地存档、记住的 3D / 2.5D 互不影响，像第一次打开）
const browserWs = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl;
const browser = await connect(browserWs);
const openPage = async (w, h, mobile, init = '') => {
  const {browserContextId} = await browser.send('Target.createBrowserContext');
  const {targetId} = await browser.send('Target.createTarget', {url: 'about:blank', browserContextId});
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const cdp = await connect(list.find((t) => t.id === targetId).webSocketDebuggerUrl);
  const problems = [];
  const external = [];
  const contexts = [];
  cdp.on((m) => {
    if (m.method === 'Runtime.executionContextCreated') {
      contexts.push(m.params.context);
    }
    if (m.method === 'Runtime.exceptionThrown') {
      problems.push(`脚本出错：${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`);
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      problems.push(`console.error：${m.params.args.map((a) => a.value ?? a.description).join(' ')}`);
    }
    if (m.method === 'Network.loadingFailed') {
      external.push(`加载失败：${m.params.errorText}`);
    }
    if (m.method === 'Network.requestWillBeSent' && !/^(http:\/\/127\.0\.0\.1|data:|blob:)/.test(m.params.request.url) && !m.params.request.url.startsWith(url.replace(/index\.html$/, ''))) {
      external.push(`外部请求：${m.params.request.url}`);
    }
  });
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Page.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {width: w, height: h, deviceScaleFactor: mobile ? 3 : 1, mobile});
  if (mobile) {
    await cdp.send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 5});
    await cdp.send('Emulation.setEmitTouchEventsForMouse', {enabled: true, configuration: 'mobile'});
  }
  if (init) {
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {source: init});
  }
  const loaded = new Promise((ok) => cdp.on((m) => m.method === 'Page.loadEventFired' && ok()));
  await cdp.send('Page.navigate', {url});
  await loaded;
  const evIn = (c) => async (expression) => {
    const r = await c.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    }
    return r.result.value;
  };
  let ev = evIn(cdp);
  // 上传以后的预览：作品在 www.bilibilitoy.com 的 iframe 里（跨域，单独一个进程）。读数据连到那个 iframe；鼠标照旧发给外层页面，坐标加上 iframe 的位置
  let off = {x: 0, y: 0};
  if (process.env.LAB_URL) {
    // 关了站点隔离，iframe 和外层页面在一个进程里：找到 iframe 的那个 JS 环境（作品的 window），在它里面执行
    let ctx = null;
    for (let i = 0; i < 150 && !ctx; i++) {
      ctx = contexts.find((c) => c.origin === 'https://www.bilibilitoy.com' && c.auxData?.isDefault);
      if (!ctx) {
        await sleep(100);
      }
    }
    if (!ctx) {
      throw new Error(`预览页里找不到作品的 iframe：${contexts.map((c) => c.origin).join('、')}`);
    }
    off = await evIn(cdp)('(() => { const r = document.querySelector("iframe").getBoundingClientRect(); return {x: r.left, y: r.top}; })()');
    ev = async (expression) => {
      const r = await cdp.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true, contextId: ctx.id});
      if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      }
      return r.result.value;
    };
  }
  for (let i = 0; i < 100 && !(await ev('!!window.__lab && window.__lab.frames() > 5')); i++) {
    await sleep(100);
  }
  if (!(await ev('!!window.__lab'))) {
    const s = await cdp.send('Page.captureScreenshot', {format: 'png'});
    fs.writeFileSync(path.join(outDir, `没打开-${w}.png`), Buffer.from(s.data, 'base64'));
    const info = await ev('JSON.stringify({href: location.href, title: document.title, body: document.body ? document.body.innerText.slice(0, 300) : null, fatal: document.getElementById("fatal")?.textContent})');
    throw new Error(`页面 10 秒内没打开：${info}；报错：${problems.join('；')}；请求：${[...new Set(external)].join('；')}`);
  }
  const shot = async (name) => {
    const s = await cdp.send('Page.captureScreenshot', {format: 'png'});
    fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(s.data, 'base64'));
  };
  const mouse = async (type, x, y) => cdp.send('Input.dispatchMouseEvent', {type, x: x + off.x, y: y + off.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1});
  const drag = async (x0, y0, x1, y1, steps = 12) => {
    await cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: x0 + off.x, y: y0 + off.y, button: 'none'});
    await mouse('mousePressed', x0, y0);
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: off.x + x0 + ((x1 - x0) * i) / steps, y: off.y + y0 + ((y1 - y0) * i) / steps, button: 'left', buttons: 1});
      await sleep(16);
    }
    await mouse('mouseReleased', x1, y1);
  };
  const move = (x, y) => cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: x + off.x, y: y + off.y, button: 'none'});
  return {cdp, ev, shot, drag, mouse, move, problems, external, off};
};

// 接线柱在屏幕上的位置（页面坐标）
const TERM_XY = (part, term) => `(() => {
  const L = window.__lab; const p = L.world.termWorld({part: '${part}', term: '${term}'});
  const s = L.view.project(p); const r = L.view.renderer.domElement.getBoundingClientRect();
  return {x: r.left + s.x, y: r.top + s.y};
})()`;

try {
  // ---- 电脑 ----
  const pc = await openPage(1440, 900, false);
  await sleep(1200);
  await pc.shot('01-打开');
  const first = await pc.ev('window.__lab.world.doc.parts.map((p) => p.id).join(",")');
  check('打开时放了第一个示例', first === 'bat,sw,lamp', first);
  const thumbs = await pc.ev('document.querySelectorAll(".pal-thumb.has-img").length');
  check('元器件栏的小图都拍了', thumbs === 4, `${thumbs} 张`);

  await pc.ev('window.__lab.ed.toggle("sw")');
  await sleep(700);
  await pc.shot('02-合上开关');
  const lamp = await pc.ev(`(() => { const L = window.__lab; return {glow: L.world.parts.get('lamp').live.glow, amp: L.world.sol.amp.get('lamp')}; })()`);
  check('合上开关灯亮', lamp.glow > 0.5, `亮度 ${(lamp.glow * 100).toFixed(0)}%，电流 ${Math.abs(lamp.amp).toFixed(4)} A`);

  // 选中灯：点它
  const lampScreen = await pc.ev(`(() => { const L = window.__lab; const g = L.world.parts.get('lamp').inst.group; const v = g.position.clone(); v.y = 1.0; const s = L.view.project(v); const r = L.view.renderer.domElement.getBoundingClientRect(); return {x: r.left + s.x, y: r.top + s.y}; })()`);
  await pc.mouse('mousePressed', lampScreen.x, lampScreen.y);
  await pc.mouse('mouseReleased', lampScreen.x, lampScreen.y);
  await sleep(300);
  const title = await pc.ev('document.querySelector("#panel-title").textContent');
  check('点灯泡：右边显示属性', title === '小灯泡', title);
  await pc.shot('03-选中灯泡');

  // 选中以后浮在元器件上方的按钮：用真的鼠标点
  const barBtn = (n) => pc.ev(`(() => { const b = document.querySelectorAll('#part-bar .pb')[${n}]; if (!b || document.querySelector('#part-bar').hidden) return null; const r = b.getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2, title: b.title}; })()`);
  const click = async (p) => {
    await pc.move(p.x, p.y);
    await pc.mouse('mousePressed', p.x, p.y);
    await pc.mouse('mouseReleased', p.x, p.y);
    await sleep(150);
  };
  const rot0 = await pc.ev(`window.__lab.world.partById('lamp').rot`);
  const bR = await barBtn(1);
  check('选中灯泡：上方出现按钮', !!bR, bR ? `第二个是"${bR.title}"` : '没有');
  await click(bR);
  const rot1 = await pc.ev(`window.__lab.world.partById('lamp').rot`);
  check('点"右转"', rot1 === (rot0 + 1) % 4, `${rot0 * 90}° → ${rot1 * 90}°`);
  await click(await barBtn(0));
  check('点"左转"转回来', (await pc.ev(`window.__lab.world.partById('lamp').rot`)) === rot0);
  const rings = await pc.ev(`[...window.__lab.world.parts.get('lamp').rings.values()].filter((r) => r.visible).length`);
  check('选中灯泡：接线柱上没有粉色圈', rings === 0, `${rings} 个圈`);
  const n0 = await pc.ev('window.__lab.world.doc.parts.length');
  await click(await barBtn(2));
  const dupSel = await pc.ev('window.__lab.ed.sel && window.__lab.ed.sel.part');
  check('点"复制"：多一个、选中新的', (await pc.ev('window.__lab.world.doc.parts.length')) === n0 + 1 && dupSel !== 'lamp', `选中 ${dupSel}`);
  await click(await barBtn(3));
  check('点"删除"：删掉复制出来的', (await pc.ev('window.__lab.world.doc.parts.length')) === n0 && !(await pc.ev(`!!window.__lab.world.partById('${dupSel}')`)));
  // 画布底部的工具栏：放大、看全部
  const vbBtn = (n) => pc.ev(`(() => { const b = document.querySelector('#view-bar [data-act=${n}]'); const r = b.getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2, title: b.title}; })()`);
  const span0 = await pc.ev('window.__lab.view.viewSpan()');
  await click(await vbBtn('zoom-in'));
  await sleep(500);
  const span1 = await pc.ev('window.__lab.view.viewSpan()');
  check('画布工具栏"放大"', span1 < span0 * 0.8, `一屏宽 ${span0.toFixed(1)} → ${span1.toFixed(1)} cm`);
  await click(await vbBtn('fit'));
  await sleep(600);
  check('画布工具栏"看全部"', (await pc.ev('window.__lab.view.viewSpan()')) > span1 * 1.1);
  // 指针：空白处是普通箭头
  const empty = await pc.ev(`(() => { const r = window.__lab.view.renderer.domElement.getBoundingClientRect(); return {x: r.left + 40, y: r.top + 40}; })()`);
  await pc.move(empty.x, empty.y);
  await sleep(50);
  check('空白处指针是普通箭头', (await pc.ev('window.__lab.view.renderer.domElement.style.cursor')) === 'default', await pc.ev('window.__lab.view.renderer.domElement.style.cursor'));
  // 按住空格拖动：平移（镜头中心挪了，元器件没动、选中没变）
  const key = (type) => pc.cdp.send('Input.dispatchKeyEvent', {type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: type === 'keyDown' ? ' ' : undefined});
  const t0 = await pc.ev('window.__lab.view.controls.target.toArray()');
  const pos0 = await pc.ev('JSON.stringify(window.__lab.world.doc.parts.map((p) => [p.x, p.z]))');
  await key('keyDown');
  await sleep(50);
  const grab = await pc.ev('window.__lab.view.renderer.domElement.style.cursor');
  const mid = await pc.ev(`(() => { const r = window.__lab.view.renderer.domElement.getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2}; })()`);
  await pc.drag(mid.x, mid.y, mid.x + 160, mid.y + 60, 10);
  await key('keyUp');
  await sleep(400);
  const t1 = await pc.ev('window.__lab.view.controls.target.toArray()');
  const moved = Math.hypot(t1[0] - t0[0], t1[2] - t0[2]);
  check('按住空格：指针变成小手', grab === 'grab', grab);
  check('按住空格拖动：画布平移、元器件不动', moved > 2 && pos0 === (await pc.ev('JSON.stringify(window.__lab.world.doc.parts.map((p) => [p.x, p.z]))')), `镜头中心挪了 ${moved.toFixed(1)} cm`);
  check('松开空格：指针变回箭头', (await pc.ev('window.__lab.view.renderer.domElement.style.cursor')) !== 'grab');
  // 开关：按钮里多一个"断开"（示例一开始已经合上了）
  await pc.ev('window.__lab.ed.select({part: "sw"})');
  await sleep(150);
  const tg = await barBtn(2);
  check('选中开关：有"合上 / 断开"按钮', /断开|合上/.test(tg?.title ?? ''), tg?.title);
  await click(tg);
  check('点了以后开关断开', (await pc.ev('window.__lab.world.partById("sw").props.closed')) === false);
  await pc.shot('03c-选中开关');
  await click(await barBtn(2));
  check('再点合上', (await pc.ev('window.__lab.world.partById("sw").props.closed')) === true);
  await pc.ev('window.__lab.ed.select({part: "lamp"})');

  const CLEAR = `(() => { const W = window.__lab.world; const bad = []; for (const [id, v] of W.wires) { const w = W.doc.wires.find((x) => x.id === id); const ends = [W.termWorld(w.a), W.termWorld(w.b)]; for (let i = 0; i <= 300; i++) { const p = v.curve.getPointAt(i / 300); if (ends.some((e) => Math.hypot(p.x - e.x, p.z - e.z) < 1.6)) continue; for (const [pid, pv] of W.parts) { const q = pv.inst.group.worldToLocal(p.clone()); const b = pv.box; if (q.x > b.min.x && q.x < b.max.x && q.z > b.min.z && q.z < b.max.z && q.y < b.max.y) { bad.push(w.a.part + '.' + w.a.term + '→' + w.b.part + '.' + w.b.term + ' 穿过 ' + pid); break; } } } } return [...new Set(bad)]; })()`;
  // 快捷键一览：顶部按钮、? 键
  await pc.ev('document.querySelector("#btn-keys").click()');
  await sleep(100);
  const keysOpen = await pc.ev('document.querySelector("#shortcuts").classList.contains("open") && document.querySelectorAll("#shortcuts kbd").length');
  check('顶部"快捷键"按钮：打开快捷键一览', keysOpen > 10, `${keysOpen} 个按键`);
  await pc.shot('03d-快捷键');
  await pc.ev('document.querySelector("#shortcuts").classList.remove("open")');
  await pc.cdp.send('Input.dispatchKeyEvent', {type: 'keyDown', key: '?', code: 'Slash', text: '?', modifiers: 8});
  await pc.cdp.send('Input.dispatchKeyEvent', {type: 'keyUp', key: '?', code: 'Slash', modifiers: 8});
  await sleep(100);
  check('按 ? 也能打开', await pc.ev('document.querySelector("#shortcuts").classList.contains("open")'));
  await pc.ev('document.querySelector("#shortcuts").classList.remove("open")');

  // 吸附：把灯拖到"中线差一点就和电池对齐"的地方，松手前有辅助线、松手后正好对齐
  const partXY = (id, dy = 1.0) => pc.ev(`(() => { const L = window.__lab; const g = L.world.parts.get('${id}').inst.group; const v = g.position.clone(); v.y = ${dy}; const s = L.view.project(v); const r = L.view.renderer.domElement.getBoundingClientRect(); return {x: r.left + s.x, y: r.top + s.y}; })()`);
  const worldToScreen = (x, z) => pc.ev(`(() => { const L = window.__lab; const s = L.view.project({x: ${x}, y: 0, z: ${z}, clone() { return this; }, project(c) { const v = new (L.view.persp.position.constructor)(${x}, 0, ${z}); return v.project(c); }}); return null; })()`);
  void worldToScreen;
  const batX = await pc.ev(`window.__lab.world.partById('bat').x`);
  const lampP = await pc.ev(`(() => { const d = window.__lab.world.partById('lamp'); return {x: d.x, z: d.z}; })()`);
  const from = await partXY('lamp', 0);
  // 目标：灯的中线 x = 电池的中线 x + 0.2（在阈值以内），z 不变（按桌面高度投影，指针在桌面上的位置才准）
  const target = await pc.ev(`(() => { const L = window.__lab; const V = L.view.persp.position.constructor; const g = L.world.parts.get('lamp').inst.group; const v = new V(${batX} + 0.2, 0, ${lampP.z}); const s = L.view.project(v); const r = L.view.renderer.domElement.getBoundingClientRect(); return {x: r.left + s.x, y: r.top + s.y}; })()`);
  await pc.move(from.x, from.y);
  await pc.mouse('mousePressed', from.x, from.y);
  for (let i = 1; i <= 12; i++) {
    await pc.cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: pc.off.x + from.x + ((target.x - from.x) * i) / 12, y: pc.off.y + from.y + ((target.y - from.y) * i) / 12, button: 'left', buttons: 1});
    await sleep(16);
  }
  await sleep(50);
  const guidesOn = await pc.ev('!!window.__lab.world.guides');
  await pc.shot('03e-吸附辅助线');
  await pc.mouse('mouseReleased', target.x, target.y);
  await sleep(100);
  const lampX = await pc.ev(`window.__lab.world.partById('lamp').x`);
  check('吸附：拖动时出现辅助线', guidesOn);
  check('吸附：松手后和电池中线对齐', Math.abs(lampX - batX) < 1e-6, `灯 x = ${lampX}，电池 x = ${batX}`);
  check('松手后辅助线消失', !(await pc.ev('!!window.__lab.world.guides')));
  await pc.ev('window.__lab.ed.undo()');
  // 关掉吸附再拖：不对齐
  await pc.ev('document.querySelector("#view-bar [data-act=snap]").click()');
  check('画布工具栏"吸附"能关掉', (await pc.ev('window.__lab.ed.snapOn')) === false);
  await pc.drag(from.x, from.y, target.x, target.y, 12);
  await sleep(100);
  const lampX2 = await pc.ev(`window.__lab.world.partById('lamp').x`);
  check('吸附关掉：自由摆放（不对齐、不吸网格）', Math.abs(lampX2 - batX) > 0.05 && Math.abs(lampX2 * 2 - Math.round(lampX2 * 2)) > 1e-6, `灯 x = ${lampX2}`);
  await pc.ev('window.__lab.ed.undo()');
  await pc.ev('document.querySelector("#view-bar [data-act=snap]").click()');

  // ---- 双击画布上的名字直接改（作者 2026-11-30） ----
  {
    await pc.ev(`window.__lab.ed.select({part: 'bat'})`);
    await sleep(300);
    const tagXY = async () => pc.ev(`(() => { const el = [...document.querySelectorAll('#labels .tag')].find((e) => e.dataset.id === 'bat'); const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const top = document.elementFromPoint(x, y); return {x, y, onTop: top === el || el.contains(top)}; })()`);
    const t = await tagXY();
    check('选中以后名字没被按钮挡住、能点到', t.onTop);
    await click(t);
    await click(t);
    await sleep(100);
    check('双击选中元器件的名字：出现输入框', await pc.ev(`!!document.querySelector('#labels .tag-input') && document.activeElement === document.querySelector('#labels .tag-input')`));
    check('双击名字不会取消选中', (await pc.ev(`window.__lab.ed.sel && window.__lab.ed.sel.part`)) === 'bat');
    await pc.cdp.send('Input.insertText', {text: '电源'});
    await pc.shot('03h-画布上改名字');
    await pc.cdp.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r'});
    await pc.cdp.send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13});
    await sleep(150);
    check('回车：名字改好，属性面板跟着变', (await pc.ev(`window.__lab.world.partById('bat').label`)) === '电源' && !(await pc.ev(`!!document.querySelector('#labels .tag-input')`)) && (await pc.ev(`[...document.querySelectorAll('#panel-body input')].some((i) => i.value === '电源')`)));
    // Esc 不改；改名的时候按 Delete 不会删元器件
    const t2 = await tagXY();
    await click(t2);
    await click(t2);
    await sleep(100);
    await pc.cdp.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8});
    await pc.cdp.send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8});
    await pc.cdp.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
    await pc.cdp.send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
    await sleep(150);
    check('Esc：不改；改名时按退格不会删元器件', (await pc.ev(`window.__lab.world.partById('bat') && window.__lab.world.partById('bat').label`)) === '电源');
    await pc.ev('window.__lab.ed.undo()');
    check('改名能撤销', (await pc.ev(`window.__lab.world.partById('bat').label`)) === '电池');
    // 没选中的元器件：名字点不到（点下去是画布）
    await pc.ev('window.__lab.ed.select(null)');
    await sleep(100);
    check('没选中时名字不挡画布', !(await tagXY()).onTop);
  }

  // ---- 拖回元器件栏删除（作者 2026-11-30） ----
  {
    const n0 = await pc.ev('window.__lab.world.doc.parts.length');
    const w0 = await pc.ev('window.__lab.world.doc.wires.length');
    const pos0 = await pc.ev(`JSON.stringify(window.__lab.world.partById('lamp'))`);
    const a = await partXY('lamp', 0);
    const palC = await pc.ev(`(() => { const r = document.querySelector('#palette').getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2}; })()`);
    await pc.move(a.x, a.y);
    await pc.mouse('mousePressed', a.x, a.y);
    for (let i = 1; i <= 16; i++) {
      await pc.cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: pc.off.x + a.x + ((palC.x - a.x) * i) / 16, y: pc.off.y + a.y + ((palC.y - a.y) * i) / 16, button: 'left', buttons: 1});
      await sleep(16);
    }
    await sleep(80);
    const shown = await pc.ev(`document.querySelector('#trash').classList.contains('show') && /松手删除/.test(document.querySelector('#trash').textContent)`);
    await pc.shot('03f-拖回元器件栏删除');
    check('拖到元器件栏上：显示虚线框"松手删除"', shown);
    await pc.mouse('mouseReleased', palC.x, palC.y);
    await sleep(150);
    check('拖回元器件栏松手：元器件和接在上面的导线删掉、虚线框收起', (await pc.ev('window.__lab.world.doc.parts.length')) === n0 - 1 && (await pc.ev('window.__lab.world.doc.wires.length')) < w0 && !(await pc.ev(`!!window.__lab.world.partById('lamp')`)) && !(await pc.ev(`document.querySelector('#trash').classList.contains('show')`)));
    // 画布工具栏的撤销、重做（真的点按钮）
    await click(await vbBtn('undo'));
    await sleep(150);
    check('画布工具栏"撤销"：拿回来，在拖之前的位置', (await pc.ev(`JSON.stringify(window.__lab.world.partById('lamp'))`)) === pos0 && (await pc.ev('window.__lab.world.doc.wires.length')) === w0);
    await click(await vbBtn('redo'));
    await sleep(150);
    check('画布工具栏"重做"', !(await pc.ev(`!!window.__lab.world.partById('lamp')`)));
    await click(await vbBtn('undo'));
    await sleep(150);
    // 拖出去又拖回画布：不删
    const b = await partXY('lamp', 0);
    await pc.move(b.x, b.y);
    await pc.mouse('mousePressed', b.x, b.y);
    for (const [x, y] of [[palC.x, palC.y], [b.x + 30, b.y]]) {
      for (let i = 1; i <= 8; i++) {
        await pc.cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: pc.off.x + x, y: pc.off.y + y, button: 'left', buttons: 1});
        await sleep(16);
      }
    }
    await pc.mouse('mouseReleased', b.x + 30, b.y);
    await sleep(150);
    check('拖到元器件栏上又拖回画布：不删', (await pc.ev(`!!window.__lab.world.partById('lamp')`)) && !(await pc.ev(`document.querySelector('#trash').classList.contains('show')`)));
    await pc.ev('window.__lab.ed.undo(); window.__lab.ed.select(null)');
    // 悬停说明、只有图标
    const sn = await vbBtn('snap');
    await pc.move(sn.x, sn.y);
    await sleep(100);
    const tip = await pc.ev(`document.querySelector('#tip').classList.contains('show') ? document.querySelector('#tip').textContent : ''`);
    await pc.shot('03g-悬停说明');
    check('画布工具栏：悬停"网格吸附"显示名字和说明', /网格吸附：开/.test(tip) && /0\.5 cm 的网格/.test(tip), tip);
    check('画布工具栏：撤销、重做、网格吸附只有图标', await pc.ev(`['undo', 'redo', 'snap'].every((a) => { const b = document.querySelector('#view-bar [data-act=' + a + ']'); return b && !b.textContent.trim() && b.querySelector('svg'); })`));
    check('顶部工具栏没有撤销、重做、保存', await pc.ev(`!document.querySelector('#btn-undo') && !document.querySelector('#btn-redo') && !document.querySelector('#btn-save')`));
    await pc.move(sn.x, sn.y - 200);
    await sleep(50);
    check('指针移开，说明收起', !(await pc.ev(`document.querySelector('#tip').classList.contains('show')`)));
  }

  // ---- 导线：选中、颜色、加拐点、手柄在线上、删拐点、重置、取消再选中、×、挪按钮、删除 ----
  await pc.ev('window.__lab.ed.select(null)');
  const elXY = (sel) => pc.ev(`(() => { const b = ${sel}; if (!b) return null; const r = b.getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2}; })()`);
  const wid = await pc.ev(`window.__lab.world.doc.wires.find((w) => w.a.part === 'lamp' || w.b.part === 'lamp').id`);
  const wireAt = (u) => pc.ev(`(() => { const L = window.__lab; const p = L.world.wires.get('${wid}').curve.getPointAt(${u}); const s = L.view.project(p); const r = L.view.renderer.domElement.getBoundingClientRect(); return {x: r.left + s.x, y: r.top + s.y}; })()`);
  const vias = () => pc.ev(`(window.__lab.world.doc.wires.find((w) => w.id === '${wid}').via || []).length`);
  await click(await wireAt(0.5));
  await sleep(150);
  check('点导线：选中这根线', (await pc.ev('window.__lab.ed.sel && window.__lab.ed.sel.wire')) === wid);
  const wbar = await pc.ev(`[...document.querySelectorAll('#part-bar .pb')].map((b) => b.title).join(' / ')`);
  check('选中导线：上方出现颜色、重置走线、删除、关掉', /导线颜色/.test(wbar) && /重置走线|自动走线/.test(wbar) && /删除/.test(wbar) && /关掉/.test(wbar), wbar);
  await click(await elXY(`document.querySelector('#part-bar .pb-color')`));
  await sleep(100);
  const nSw = await pc.ev(`document.querySelectorAll('#part-bar .pb-menu .pb-swatch').length`);
  check('点"颜色"按钮：下拉出一排颜色圆点', nSw === 5, `${nSw} 个`);
  await click(await elXY(`[...document.querySelectorAll('#part-bar .pb-swatch')].find((x) => x.title === '红色')`));
  check('点"红色"：导线变红', (await pc.ev(`window.__lab.world.doc.wires.find((w) => w.id === '${wid}').color`)) === 'red');
  // 拖第一个空心的 +：加一个拐点，导线经过它
  let addH = await elXY(`document.querySelector('#wire-handles .wh-add')`);
  await pc.drag(addH.x, addH.y, addH.x + 60, addH.y + 90, 10);
  await sleep(200);
  const via1 = await pc.ev(`window.__lab.world.doc.wires.find((w) => w.id === '${wid}').via || []`);
  const near = await pc.ev(`(() => { const v = window.__lab.world.wires.get('${wid}'); const [x, z] = ${JSON.stringify(via1[0] ?? [0, 0])}; let m = 1e9; for (let i = 0; i <= 600; i++) { const p = v.curve.getPointAt(i / 600); m = Math.min(m, Math.hypot(p.x - x, p.z - z)); } return m; })()`);
  check('拖空心的 +：加了一个拐点，导线经过它', via1.length === 1 && near < 0.2, `拐点 ${JSON.stringify(via1)}，导线离它最近 ${near.toFixed(2)} cm`);
  check('加拐点以后导线还是不穿模', (await pc.ev(CLEAR)).length === 0);
  // 再拖一个 +：两个拐点以后，所有手柄都在导线上
  addH = await elXY(`document.querySelectorAll('#wire-handles .wh-add')[1]`);
  await pc.drag(addH.x, addH.y, addH.x - 80, addH.y + 30, 10);
  await sleep(200);
  const HANDLES_ON = `(() => { const L = window.__lab; const v = L.world.wires.get('${wid}'); let worst = 0; for (const e of document.querySelectorAll('#wire-handles .wh')) { const b = e.getBoundingClientRect(); const g = L.view.groundAt(b.left + b.width / 2, b.top + b.height / 2, 0.11); let m = 1e9; for (let i = 0; i <= 600; i++) { const p = v.curve.getPointAt(i / 600); m = Math.min(m, Math.hypot(p.x - g.x, p.z - g.z)); } worst = Math.max(worst, m); } return {n: document.querySelectorAll('#wire-handles .wh').length, worst}; })()`;
  const ho = await pc.ev(HANDLES_ON);
  check('两个拐点以后，所有手柄都在导线上', (await vias()) === 2 && ho.n === 5 && ho.worst < 0.3, `${ho.n} 个手柄，离导线最远 ${ho.worst.toFixed(2)} cm`);
  await pc.shot('03f-导线加拐点');
  // 双击第一个拐点：删掉
  const vh = await elXY(`document.querySelector('#wire-handles .wh-via')`);
  await click(vh);
  await click(vh);
  await sleep(150);
  check('双击拐点：删掉', (await vias()) === 1);
  // 重置走线
  await click(await elXY(`[...document.querySelectorAll('#part-bar .pb')].find((x) => /重置走线/.test(x.textContent))`));
  check('"重置走线"：去掉拐点', (await vias()) === 0);
  // 点空白处取消，再点同一根线：手柄、按钮又出来（作者第四轮查出来的问题：手柄不出来）
  await pc.ev(`window.__lab.ed.setVia('${wid}', 0, 2, 4, true)`);
  await sleep(100);
  const emptyP = await pc.ev(`(() => { const r = window.__lab.view.renderer.domElement.getBoundingClientRect(); return {x: r.left + 30, y: r.top + r.height - 90}; })()`);
  await click(emptyP);
  await sleep(150);
  check('点空白处：取消选中', !(await pc.ev('window.__lab.ed.sel')));
  await click(await wireAt(0.3));
  await sleep(200);
  const again = await pc.ev(`({sel: window.__lab.ed.sel && window.__lab.ed.sel.wire, handles: document.querySelectorAll('#wire-handles .wh').length, bar: !document.querySelector('#part-bar').hidden})`);
  check('再点同一根线：手柄、按钮又出来', again.sel === wid && again.handles === 3 && again.bar, JSON.stringify(again));
  // ×：按钮收起来、手柄还在；取消再选中，按钮又出来
  await click(await elXY(`document.querySelector('#part-bar .pb-close')`));
  await sleep(100);
  const closed = await pc.ev(`({bar: document.querySelector('#part-bar').hidden, handles: document.querySelectorAll('#wire-handles .wh').length})`);
  check('点 ×：按钮收起来，手柄还在', closed.bar && closed.handles > 0, JSON.stringify(closed));
  await click(emptyP);
  await sleep(100);
  await click(await wireAt(0.3));
  await sleep(150);
  check('关掉以后重新选中：按钮又出来', !(await pc.ev(`document.querySelector('#part-bar').hidden`)));
  // 拖把手：按钮挪开
  const bar0 = await pc.ev(`(() => { const r = document.querySelector('#part-bar').getBoundingClientRect(); return {x: r.left, y: r.top}; })()`);
  const grip = await elXY(`document.querySelector('#part-bar .pb-grip')`);
  await pc.drag(grip.x, grip.y, grip.x + 120, grip.y + 80, 8);
  await sleep(100);
  const bar1 = await pc.ev(`(() => { const r = document.querySelector('#part-bar').getBoundingClientRect(); return {x: r.left, y: r.top}; })()`);
  check('拖把手：按钮挪开', Math.hypot(bar1.x - bar0.x - 120, bar1.y - bar0.y - 80) < 30, `挪了 (${(bar1.x - bar0.x).toFixed(0)}, ${(bar1.y - bar0.y).toFixed(0)})`);
  // 删除
  const w0n = await pc.ev('window.__lab.world.doc.wires.length');
  await click(await elXY(`document.querySelector('#part-bar .pb-del')`));
  check('导线上方的"删除"', (await pc.ev('window.__lab.world.doc.wires.length')) === w0n - 1);
  // 回到开头的示例（开关合上），给后面用
  await pc.ev(`window.__lab.ed.load(window.__lab.examples[0].doc()); window.__lab.view.fit(window.__lab.world.bounds()); window.__lab.ed.toggle('sw'); window.__lab.ed.select(null)`);
  await sleep(300);
  await sleep(200);

  // ---- 跨线：两根线交叉，后接的拱起来越过先接的 ----
  const CROSS = `({v: 1, seq: 50, parts: [
    {id: 'b', kind: 'battery', x: 0, z: 14, rot: 0, label: '电池', props: {v: 1.5, r: 0.2}},
    {id: 'l1', kind: 'lamp', x: -14, z: 0, rot: 0, label: '灯 1', props: {vr: 1.5, ir: 0.3}},
    {id: 'l2', kind: 'lamp', x: 14, z: 0, rot: 0, label: '灯 2', props: {vr: 1.5, ir: 0.3}},
    {id: 'l3', kind: 'lamp', x: 0, z: -14, rot: 1, label: '灯 3', props: {vr: 1.5, ir: 0.3}}],
    wires: [{id: 'w1', a: {part: 'l1', term: 'b'}, b: {part: 'l2', term: 'a'}}, {id: 'w2', a: {part: 'l3', term: 'b'}, b: {part: 'b', term: 'pos'}, via: [[0, 6]]}]})`;
  await pc.ev(`window.__lab.ed.load(${CROSS}); window.__lab.view.fit(window.__lab.world.bounds())`);
  await sleep(200);
  const gap = await pc.ev(`(() => { const W = window.__lab.world; const a = W.wires.get('w1'), b = W.wires.get('w2'); const pa = [], pb = []; for (let i = 0; i <= 500; i++) { pa.push(a.curve.getPointAt(i / 500)); pb.push(b.curve.getPointAt(i / 500)); } let m = 1e9; for (const p of pa) for (const q of pb) m = Math.min(m, p.distanceTo(q)); const raw = (r) => { let mm = 1e9; for (const p of a.raw) for (const q of b.raw) mm = Math.min(mm, Math.hypot(p.x - q.x, p.z - q.z) + Math.abs(p.y - q.y)); return mm; }; return {m, flat: raw()}; })()`);
  check('跨线：交叉处两根线不相碰', gap.m >= 0.22 - 0.01, `两根线最近处中心距 ${gap.m.toFixed(3)} cm（导线粗 0.22）`);
  check('（对照）不拱的时候两根线是叠在一起的', gap.flat < 0.15, `不拱时最近 ${gap.flat.toFixed(3)} cm`);
  await pc.shot('04a-跨线');

  // ---- 导线接导线：连接点 ----
  const JDOC = `({v: 1, seq: 50, parts: [
    {id: 'b', kind: 'battery', x: -12, z: 8, rot: 0, label: '电池', props: {v: 1.5, r: 0.2}},
    {id: 'l1', kind: 'lamp', x: 12, z: 8, rot: 0, label: '灯 1', props: {vr: 1.5, ir: 0.3}},
    {id: 'l2', kind: 'lamp', x: 0, z: -10, rot: 0, label: '灯 2', props: {vr: 1.5, ir: 0.3}}],
    wires: [{id: 'w1', a: {part: 'b', term: 'pos'}, b: {part: 'l1', term: 'a'}}, {id: 'w2', a: {part: 'l1', term: 'b'}, b: {part: 'b', term: 'neg'}, via: [[16, 16], [-16, 16]]}]})`;
  await pc.ev(`window.__lab.ed.load(${JDOC}); window.__lab.view.fit(window.__lab.world.bounds())`);
  await sleep(250);
  // 从灯 2 的左接线柱拖到 w1（电池正极 → 灯 1）上
  const t2a = await pc.ev(TERM_XY('l2', 'a'));
  const onW1 = await pc.ev(`(() => { const L = window.__lab; const p = L.world.wires.get('w1').curve.getPointAt(0.45); const s = L.view.project(p); const r = L.view.renderer.domElement.getBoundingClientRect(); return {x: r.left + s.x, y: r.top + s.y}; })()`);
  await pc.drag(t2a.x, t2a.y, onW1.x, onW1.y, 14);
  await sleep(300);
  const j1 = await pc.ev(`(() => { const W = window.__lab.world; const j = W.doc.parts.filter((p) => p.kind === 'junction'); return {n: j.length, wires: W.doc.wires.length, on: j[0] ? W.doc.wires.filter((w) => w.a.part === j[0].id || w.b.part === j[0].id).length : 0}; })()`);
  check('拖到导线上：生成连接点，原来的线分成两段', j1.n === 1 && j1.on === 3 && j1.wires === 4, JSON.stringify(j1));
  // 灯 2 的另一头直接接电池负极：两盏灯并联，都亮
  await pc.ev(`window.__lab.ed.connect({part: 'l2', term: 'b'}, {part: 'b', term: 'neg'})`);
  await sleep(500);
  const glows = await pc.ev(`[window.__lab.world.parts.get('l1').live.glow, window.__lab.world.parts.get('l2').live.glow]`);
  check('经过连接点接上的灯也亮（两盏并联）', glows[0] > 0.3 && glows[1] > 0.3, glows.map((g) => (g * 100).toFixed(0) + '%').join('、'));
  await pc.shot('04b-连接点');
  check('有连接点时导线不穿模', (await pc.ev(CLEAR)).length === 0);
  // 从导线上拖出分支：从 w2（绕到前面的那根）拖到灯 2……灯 2 已经两根了，换成拖到新放的灯 3
  await pc.ev(`(() => { const ed = window.__lab.ed; ed.addPart('lamp', 0, -22); })()`);
  await sleep(200);
  const l3 = await pc.ev('window.__lab.world.doc.parts.at(-1).id');
  await pc.ev('window.__lab.view.fit(window.__lab.world.bounds())');
  await pc.ev('window.__lab.ed.select(null)');
  await sleep(300);
  const w2id = await pc.ev(`window.__lab.world.doc.wires.find((w) => w.a.part === 'l1' && w.a.term === 'b').id`);
  const onW2 = await pc.ev(`(() => { const L = window.__lab; const p = L.world.wires.get('${w2id}').curve.getPointAt(0.5); const s = L.view.project(p); const r = L.view.renderer.domElement.getBoundingClientRect(); return {x: r.left + s.x, y: r.top + s.y}; })()`);
  const t3a = await pc.ev(TERM_XY(l3, 'a'));
  await pc.drag(onW2.x, onW2.y, t3a.x, t3a.y, 14);
  await sleep(300);
  const j2 = await pc.ev(`window.__lab.world.doc.parts.filter((p) => p.kind === 'junction').length`);
  check('从导线上拖出分支接到灯 3：又一个连接点', j2 === 2, `${j2} 个连接点`);
  // 删掉第二个连接点（连着三根）：三根线一起删；第一个连接点删掉分支以后只剩两根，删连接点 → 合成一根
  const nW = await pc.ev('window.__lab.world.doc.wires.length');
  const jA = await pc.ev(`window.__lab.world.doc.parts.filter((p) => p.kind === 'junction')[0].id`);
  await pc.ev(`(() => { const ed = window.__lab.ed; const W = window.__lab.world; const br = W.doc.wires.find((w) => (w.a.part === '${jA}' || w.b.part === '${jA}') && (w.a.part === 'l2' || w.b.part === 'l2')); ed.select({wire: br.id}); ed.removeSelected(); ed.select({part: '${jA}'}); ed.removeSelected(); })()`);
  await sleep(300);
  const merged = await pc.ev(`(() => { const W = window.__lab.world; const w = W.doc.wires.find((x) => x.a.part === 'b' && x.a.term === 'pos' && x.b.part === 'l1'); return {gone: !W.partById('${jA}'), merged: !!w, via: w ? (w.via || []).length : -1, wires: W.doc.wires.length, glow: W.parts.get('l1').live.glow}; })()`);
  check('删掉只连两根线的连接点：两根合成一根，灯照样亮', merged.gone && merged.merged && merged.via >= 1 && merged.glow > 0.3, JSON.stringify(merged));
  void nW;
  await pc.ev(`window.__lab.ed.load(window.__lab.examples[0].doc()); window.__lab.view.fit(window.__lab.world.bounds()); window.__lab.ed.toggle('sw'); window.__lab.ed.select(null)`);
  await sleep(400);

  // 从元器件栏拖一个灯到画布上
  const before = await pc.ev('window.__lab.world.doc.parts.length');
  const item = await pc.ev(`(() => { const r = document.querySelector('.pal-item[data-kind="lamp"]').getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2}; })()`);
  const dropAt = await pc.ev(`(() => { const L = window.__lab; const v = L.view.controls.target.clone(); v.x -= 4; v.z += 14; const s = L.view.project(v); const r = L.view.renderer.domElement.getBoundingClientRect(); return {x: r.left + s.x, y: r.top + s.y}; })()`);
  await pc.drag(item.x, item.y, dropAt.x, dropAt.y, 20);
  await sleep(400);
  const after = await pc.ev('window.__lab.world.doc.parts.length');
  check('从元器件栏拖到画布上', after === before + 1, `${before} → ${after}`);
  const newId = await pc.ev('window.__lab.world.doc.parts.at(-1).id');

  // 接线：新灯的左接线柱 → 电池正极（拖过去）；新灯的右接线柱 → 电池负极（点一个、再点一个）
  const w0 = await pc.ev('window.__lab.world.doc.wires.length');
  const a = await pc.ev(TERM_XY(newId, 'a'));
  const b = await pc.ev(TERM_XY('bat', 'pos'));
  await pc.drag(a.x, a.y, b.x, b.y, 16);
  await sleep(300);
  const c = await pc.ev(TERM_XY(newId, 'b'));
  const d = await pc.ev(TERM_XY('bat', 'neg'));
  await pc.mouse('mousePressed', c.x, c.y);
  await pc.mouse('mouseReleased', c.x, c.y);
  await sleep(100);
  await pc.move(d.x, d.y);
  await pc.mouse('mousePressed', d.x, d.y);
  await pc.mouse('mouseReleased', d.x, d.y);
  await sleep(700);
  const w1 = await pc.ev('window.__lab.world.doc.wires.length');
  check('拖着接一根、点着接一根', w1 === w0 + 2, `${w0} → ${w1}`);
  const glow2 = await pc.ev(`window.__lab.world.parts.get('${newId}').live.glow`);
  check('新接的灯（直接并在电池上）亮', glow2 > 0.5, `亮度 ${(glow2 * 100).toFixed(0)}%`);
  await pc.shot('04-拖进来一盏灯并接线');

  // 撤销两次：两根线没了
  await pc.ev('window.__lab.ed.undo(); window.__lab.ed.undo()');
  await sleep(200);
  check('撤销', (await pc.ev('window.__lab.world.doc.wires.length')) === w0);

  // 示例：继电器控制灯
  await pc.ev('window.__lab.ed.load(window.__lab.examples[3].doc())');
  await sleep(600);
  await pc.shot('05-继电器-开关断开');
  const off = await pc.ev(`(() => { const L = window.__lab; return {arm: L.world.parts.get('k').live.arm, glow: L.world.parts.get('lamp').live.glow}; })()`);
  check('继电器：开关断开时灯灭', off.arm === 0 && off.glow < 0.01, JSON.stringify(off));
  await pc.ev('window.__lab.ed.toggle("sw")');
  await sleep(800);
  await pc.shot('06-继电器-开关合上');
  const on = await pc.ev(`(() => { const L = window.__lab; return {arm: L.world.parts.get('k').live.arm, glow: L.world.parts.get('lamp').live.glow, coil: L.world.sol.amp.get('k:coil')}; })()`);
  check('继电器：合上开关，衔铁吸下、灯亮', on.arm === 1 && on.glow > 0.3, JSON.stringify(on));

  // 示例：继电器自己断开自己（应该一直来回跳）
  await pc.ev('window.__lab.ed.load(window.__lab.examples[4].doc())');
  // 在网页里每一帧记一次衔铁的位置，记 1 秒，数翻了几次（从外面一次次去问，碰上网络、iframe 的延迟会漏掉）
  const osc = await pc.ev(`new Promise((ok) => { const L = window.__lab; const t0 = performance.now(); let last = null, flips = 0, frames = 0; const f = () => { const a = L.world.parts.get('k').live.arm >= 0.5; if (last !== null && a !== last) flips++; last = a; frames++; if (performance.now() - t0 < 1000) requestAnimationFrame(f); else ok({flips, frames}); }; requestAnimationFrame(f); })`);
  check('继电器自激：衔铁来回跳', osc.flips >= 4, `1 秒 ${osc.frames} 帧里翻了 ${osc.flips} 次`);
  await pc.shot('07-继电器自激');

  // 导线不穿过元器件：每个示例、每根线取 300 个点，离两头的接线柱 1.6 cm 以外的点不能落在任何元器件的范围里（比元器件低的地方）
  for (let i = 0; i < 5; i++) {
    await pc.ev(`window.__lab.ed.load(window.__lab.examples[${i}].doc())`);
    await sleep(100);
    const bad = await pc.ev(CLEAR);
    check(`导线不穿模：示例 ${i + 1}`, bad.length === 0, bad.join('；'));
  }
  // 专门挡路的摆法：两盏灯中间隔着电池和继电器，灯接灯的线直着走一定穿过去
  const BLOCK = `({v: 1, seq: 50, parts: [
    {id: 'l1', kind: 'lamp', x: -16, z: 0, rot: 0, label: '灯 1', props: {vr: 1.5, ir: 0.3}},
    {id: 'b', kind: 'battery', x: -4, z: 0, rot: 0, label: '电池', props: {v: 1.5, r: 0.2}},
    {id: 'k', kind: 'relay', x: 8, z: 0, rot: 0, label: '继电器', props: {rc: 20, pull: 40, drop: 15, t: 20}},
    {id: 'l2', kind: 'lamp', x: 22, z: 0, rot: 0, label: '灯 2', props: {vr: 1.5, ir: 0.3}}],
    wires: [{id: 'w1', a: {part: 'l1', term: 'b'}, b: {part: 'l2', term: 'a'}}, {id: 'w2', a: {part: 'l1', term: 'a'}, b: {part: 'k', term: 'no'}}]})`;
  await pc.ev(`window.__lab.ed.load(${BLOCK})`);
  await sleep(100);
  const blk = await pc.ev(CLEAR);
  check('导线不穿模：中间隔着元器件的摆法', blk.length === 0, blk.join('；'));
  await pc.ev('window.__lab.view.fit(window.__lab.world.bounds())');
  await sleep(300);
  await pc.shot('07a-绕开中间的元器件');
  // 反过来验一下这项检查本身：让走线不避开元器件（障碍清空），应该查出穿模
  await pc.ev(`(() => { const W = window.__lab.world; W.obstacles = () => []; W.doc = ${BLOCK}; W.sync(); })()`);
  await sleep(100);
  const negBad = await pc.ev(CLEAR);
  check('（对照）不避开元器件时，这项检查能查出穿模', negBad.length > 0, `查出 ${negBad.length} 处：${negBad.join('；')}`);
  await pc.ev(`(() => { const W = window.__lab.world; delete W.obstacles; })()`);
  await pc.ev(`window.__lab.ed.load(window.__lab.examples[3].doc()); window.__lab.view.fit(window.__lab.world.bounds()); window.__lab.ed.toggle('sw')`);
  await sleep(700);
  await pc.shot('07b-继电器-绕线');

  // 2.5D
  await pc.ev('window.__lab.ed.load(window.__lab.examples[2].doc())');
  await pc.ev('window.__lab.ed.toggle("a")');
  await pc.ev('document.querySelector("#view-bar [data-act=mode]").click()');
  await sleep(800);
  check('切到 2.5D', (await pc.ev('window.__lab.view.mode')) === '2.5d');
  await pc.shot('08-2.5D-并联');
  await pc.ev('document.querySelector("#view-bar [data-act=mode]").click()');
  await sleep(600);
  await pc.shot('09-三维-并联');
  // 从顶部"示例电路"菜单逐个选（和用户一样），三维、2.5D 各截一张
  for (const mode of ['3d', '2.5d']) {
    if ((await pc.ev('window.__lab.view.mode')) !== mode) {
      await pc.ev('document.querySelector("#view-bar [data-act=mode]").click()');
      await sleep(500);
    }
    for (let i = 0; i < 5; i++) {
      await pc.ev(`(() => { const s = document.querySelector('#sel-example'); s.value = '${i}'; s.dispatchEvent(new Event('change')); })()`);
      await sleep(900);
      await pc.shot(`20-示例${i + 1}-${mode}`);
    }
  }
  if (process.env.LAB_URL) {
    await sleep(2000);
    console.log(`  预览里的云存储：${await pc.ev('JSON.stringify({state: window.__lab.cloud.state, message: window.__lab.cloud.message, status: document.querySelector("#status-cloud").textContent})')}`);
    console.log(`  直接调 SDK：${await pc.ev('window.toy.getCloudStorage().then((r) => "成功 " + JSON.stringify(r), (e) => "失败 " + JSON.stringify({type: e && e.type, code: e && e.code, message: e && e.message}))')}`);
  }
  check('电脑：没有脚本报错', pc.problems.length === 0, pc.problems.join('；'));
  const ext = [...new Set(pc.external)];
  console.log(`  外部请求和加载失败（参考）：${ext.join('；') || '没有'}`);
  pc.cdp.close();

  // ---- 我的项目、B 站云存储（作者 2026-11-30）。云端用假的 window.toy：照 SDK 文档的限制（128 个键、每个值 1024 字节、没登录就报错），
  //      数据放在页面里，换一个浏览器上下文（像换了一台设备、本地什么都没有）时把数据带过去。上传以后的预览用的是真的 SDK，不跑这一段 ----
  if (!process.env.LAB_URL) {
    const fakeToy = (data = {}, nologin = false) => `(() => {
      const st = {data: ${JSON.stringify(data)}, nologin: ${nologin}, writes: 0, reads: 0};
      window.__fakeCloud = st;
      const bytes = (s) => new TextEncoder().encode(s).length;
      const chk = () => { if (st.nologin) { const e = new Error('[ToySDK] not logged in'); e.type = 'not_logged_in'; throw e; } };
      const fake = {
        isSupport: async (a) => /CloudStorage/.test(a),
        getCloudStorage: async (keys) => { chk(); st.reads++; const o = {}; for (const k of (keys && keys.length ? keys : Object.keys(st.data))) if (k in st.data) o[k] = st.data[k]; return o; },
        setCloudStorage: async (items) => {
          chk(); st.writes++;
          for (const [k, v] of Object.entries(items)) {
            if (typeof v !== 'string' || bytes(v) > 1024 || bytes(k) > 128 || !/^[A-Za-z0-9_-]+$/.test(k) || k.startsWith('__')) { const e = new Error('[ToySDK] invalid ' + k + ' ' + bytes(v)); e.type = 'invalid_param'; throw e; }
          }
          if (new Set([...Object.keys(st.data), ...Object.keys(items)]).size > 128) { const e = new Error('[ToySDK] too many keys'); e.type = 'http_error'; throw e; }
          Object.assign(st.data, items);
        },
        removeCloudStorage: async (keys) => { chk(); keys.forEach((k) => delete st.data[k]); },
        onContainerChange: () => () => {},
      };
      Object.defineProperty(window, 'toy', {get: () => fake, set() {}, configurable: false});
    })()`;
    const L = 'window.__lab';
    const until = async (pg, expr, ms = 4000) => {
      for (let t = 0; t < ms; t += 100) {
        if (await pg.ev(expr)) {
          return true;
        }
        await sleep(100);
      }
      return false;
    };
    // 设备 A：登录了，第一次打开
    const A = await openPage(1440, 900, false, fakeToy());
    await until(A, `${L}.cloud.state !== 'off' && ${L}.cloud.state !== 'saving' && __fakeCloud.reads > 0`);
    check('项目：第一次打开是示例草稿，不算项目', (await A.ev(`${L}.projects.list.length`)) === 0 && (await A.ev(`document.querySelector('#proj-name').textContent`)) === '一盏灯（示例）');
    await A.ev(`${L}.ed.toggle('sw')`);
    await sleep(800);
    check('项目：示例里只拨开关不存成项目', (await A.ev(`${L}.projects.list.length`)) === 0);
    await A.ev(`${L}.ed.rotate('lamp')`);
    await sleep(800);
    const p1 = await A.ev(`JSON.stringify(${L}.projects.list)`);
    check('项目：改了示例的电路，存成一个叫"一盏灯"的项目', JSON.parse(p1).length === 1 && JSON.parse(p1)[0].name === '一盏灯', p1);
    // 菜单里的"保存"：真的点"项目"按钮、再点菜单项
    const elXY = (pg, sel) => pg.ev(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2}; })()`);
    const clickEl = async (pg, sel) => {
      const q = await elXY(pg, sel);
      await pg.move(q.x, q.y);
      await pg.mouse('mousePressed', q.x, q.y);
      await pg.mouse('mouseReleased', q.x, q.y);
      await sleep(150);
    };
    await clickEl(A, '#btn-projects');
    check('项目：点"项目"出下拉菜单（新建、打开、重命名、复制、保存、删除）', await A.ev(`!document.querySelector('#proj-menu').hidden && [...document.querySelectorAll('#proj-menu [data-m]')].map((b) => b.dataset.m).join() === 'new,open,rename,dup,save,del'`));
    await A.shot('40-项目菜单');
    await clickEl(A, '#proj-menu [data-m=save]');
    await until(A, `${L}.cloud.state === 'saved'`);
    check('项目：点菜单项以后菜单收起', await A.ev(`document.querySelector('#proj-menu').hidden`));
    const keys1 = await A.ev(`Object.keys(__fakeCloud.data).sort().join(',')`);
    check('项目：菜单里"保存"存到云端（列表 + 电路分段）', /\bidx\b/.test(keys1) && /idx_0/.test(keys1) && /p_\w+_0/.test(keys1) && (await A.ev(`${L}.projects.list[0].synced`)) === true, keys1);
    // 新建：菜单"新建项目…"弹窗，输名字、点"创建"
    await clickEl(A, '#btn-projects');
    await clickEl(A, '#proj-menu [data-m=new]');
    check('项目：点"新建项目"才弹窗，名字默认"未命名电路"', await A.ev(`document.querySelector('#dlg').classList.contains('open') && document.querySelector('#dlg-input').value === '未命名电路'`));
    await A.cdp.send('Input.insertText', {text: '加法器草稿'});
    await A.shot('40b-新建项目弹窗');
    await clickEl(A, '#dlg-ok');
    await sleep(200);
    check('项目：新建项目，画布清空', (await A.ev(`${L}.projects.list.length`)) === 2 && (await A.ev(`${L}.projects.cur.name`)) === '加法器草稿' && (await A.ev(`${L}.world.doc.parts.length`)) === 0 && !(await A.ev(`document.querySelector('#dlg').classList.contains('open')`)));
    await A.ev(`${L}.ed.addPartAtCenter('relay'); ${L}.ed.addPartAtCenter('battery')`);
    await sleep(700);
    const curId = await A.ev(`${L}.projects.cur.id`);
    // 重命名：菜单"重命名…"弹窗
    await clickEl(A, '#btn-projects');
    await clickEl(A, '#proj-menu [data-m=rename]');
    await A.cdp.send('Input.insertText', {text: '我的半加器'});
    await A.cdp.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r'});
    await A.cdp.send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13});
    await sleep(300);
    check('项目：重命名', (await A.ev(`${L}.projects.cur.name`)) === '我的半加器' && (await A.ev(`document.querySelector('#proj-name').textContent`)) === '我的半加器');
    await clickEl(A, '#btn-projects');
    await clickEl(A, '#proj-menu [data-m=open]');
    check('项目：菜单"打开项目…"出项目列表', await A.ev(`document.querySelector('#projects').classList.contains('open') && document.querySelectorAll('#proj-list .proj-row').length === 2`));
    await A.shot('41-我的项目-两个');
    await A.ev(`document.querySelector('#projects').classList.remove('open')`);
    // 打开示例不盖掉当前项目
    await A.ev(`(() => { const s = document.querySelector('#sel-example'); s.value = '3'; s.dispatchEvent(new Event('change')); })()`);
    await sleep(800);
    check('项目：打开示例不盖掉自己的项目', (await A.ev(`${L}.projects.readDoc('${curId}').parts.length`)) === 2 && (await A.ev(`${L}.projects.list.length`)) === 2 && (await A.ev(`!!${L}.projects.draft`)));
    check('项目：示例草稿时菜单里"复制""删除"不能点', await A.ev(`document.querySelector('#proj-menu [data-m=dup]').disabled && document.querySelector('#proj-menu [data-m=del]').disabled`));
    // 打开项目：从列表里点
    await A.ev(`document.querySelector('#proj-menu [data-m=open]').click()`);
    await sleep(200);
    await A.ev(`document.querySelector('#proj-list .proj-row[data-id="${curId}"] .proj-main').click()`);
    await sleep(500);
    check('项目：从列表打开项目', (await A.ev(`${L}.projects.cur && ${L}.projects.cur.id`)) === curId && (await A.ev(`${L}.world.doc.parts.length`)) === 2);
    await until(A, `${L}.cloud.state === 'saved' && ${L}.projects.list.every((p) => p.synced)`);
    // Ctrl+S 保存
    await A.ev(`${L}.ed.addPartAtCenter('switch')`);
    await sleep(700);
    await A.cdp.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, modifiers: 2});
    await A.cdp.send('Input.dispatchKeyEvent', {type: 'keyUp', key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, modifiers: 2});
    await until(A, `${L}.projects.list.every((p) => p.synced)`);
    check('项目：Ctrl+S 保存到云端', (await A.ev(`${L}.projects.list.every((p) => p.synced)`)) && /已保存到 B 站云端/.test(await A.ev(`document.querySelector('#hint').textContent`)));
    await A.ev(`${L}.ed.undo()`);
    // 页面切到后台时存到云端
    await A.ev(`${L}.ed.addPartAtCenter('lamp')`);
    await sleep(700);
    await A.ev(`Object.defineProperty(document, 'visibilityState', {value: 'hidden', configurable: true}); document.dispatchEvent(new Event('visibilitychange'))`);
    await until(A, `${L}.projects.list.every((p) => p.synced)`);
    await A.ev(`Object.defineProperty(document, 'visibilityState', {value: 'visible', configurable: true})`);
    check('项目：切到后台时存到云端', await A.ev(`${L}.projects.list.every((p) => p.synced)`));
    const dump = await A.ev(`JSON.stringify(__fakeCloud.data)`);
    const writesA = await A.ev(`__fakeCloud.writes`);
    console.log(`  设备 A 一共写了 ${writesA} 次云端，用了 ${Object.keys(JSON.parse(dump)).length} 个键`);

    // 设备 B：换一台设备（本地什么都没有），同一个账号
    const B = await openPage(1440, 900, false, fakeToy(JSON.parse(dump)));
    await until(B, `${L}.projects.list.length === 2`);
    const namesB = await B.ev(`${L}.projects.list.map((p) => p.name).sort().join('、')`);
    check('项目：换设备打开，项目都在', namesB === '一盏灯、我的半加器', namesB);
    await sleep(300);
    check('项目：换设备打开，接着上次改的那个项目', (await B.ev(`${L}.projects.cur && ${L}.projects.cur.name`)) === '我的半加器' && (await B.ev(`${L}.world.doc.parts.length`)) === 3);
    // B 上删掉"一盏灯"
    const lampId = await B.ev(`${L}.projects.list.find((p) => p.name === '一盏灯').id`);
    await B.ev(`document.querySelector('#proj-menu [data-m=open]').click()`);
    await sleep(200);
    await B.ev(`document.querySelector('#proj-list .proj-row[data-id="${lampId}"] [data-a="删除"]').click()`);
    await sleep(100);
    check('项目：删除前弹窗确认', await B.ev(`document.querySelector('#dlg').classList.contains('open') && /一盏灯/.test(document.querySelector('#dlg-text').textContent)`));
    await B.ev(`document.querySelector('#dlg-ok').click()`);
    await until(B, `${L}.cloud.state === 'saved' && !Object.keys(__fakeCloud.data).some((k) => k.startsWith('p_${lampId}'))`);
    check('项目：删除项目，云端的段也删掉', (await B.ev(`${L}.projects.list.length`)) === 1 && !(await B.ev(`Object.keys(__fakeCloud.data).some((k) => k.startsWith('p_${lampId}'))`)));
    const dump2 = await B.ev(`JSON.stringify(__fakeCloud.data)`);
    // 回到设备 A：读到 B 删了
    await A.ev(`__fakeCloud.data = ${dump2}`);
    await A.ev(`${L}.projects.pull()`);
    check('项目：别的设备上删了，这台设备上也没了', (await A.ev(`${L}.projects.list.map((p) => p.name).join()`)) === '我的半加器');
    // 存满：一个很大的电路存不进云端，本地照样存着
    await A.ev(`(() => { const d = JSON.parse(JSON.stringify(${L}.world.doc)); const p = d.parts[0]; d.parts = Array.from({length: 1500}, (_, i) => ({...p, id: 'x' + i, label: '很长的名字很长的名字' + i})); ${L}.projects.create('大电路', d); ${L}.projects.open('${curId}'); })()`);
    await A.ev(`${L}.projects.push()`);
    check('项目：云端存满时提示，本地照样有', (await A.ev(`${L}.cloud.state`)) === 'full' && (await A.ev(`${L}.projects.list.length`)) === 2);
    await A.ev(`${L}.projects.remove(${L}.projects.list.find((p) => p.name === '大电路').id)`);
    await A.ev(`${L}.projects.push()`);
    check('项目：删掉大的以后又能存到云端', (await A.ev(`${L}.cloud.state`)) === 'saved' && (await A.ev(`Object.keys(__fakeCloud.data).length`)) <= 128);
    check('项目：设备 A、B 没有脚本报错', A.problems.length === 0 && B.problems.length === 0, [...A.problems, ...B.problems].join('；'));
    A.cdp.close();
    B.cdp.close();

    // 设备 C：没登录 B 站
    const C = await openPage(1440, 900, false, fakeToy({}, true));
    await until(C, `${L}.cloud.state === 'nologin'`);
    check('项目：没登录时提示只存在这台设备上', (await C.ev(`${L}.cloud.state`)) === 'nologin' && /没登录 B 站/.test(await C.ev(`document.querySelector('#hint').textContent`)), await C.ev(`document.querySelector('#hint').textContent`));
    await C.ev(`${L}.ed.rotate('lamp')`);
    await sleep(800);
    await C.ev(`document.querySelector('#proj-menu [data-m=open]').click()`);
    await sleep(200);
    check('项目：没登录也能存成项目（本地），列表里写着没登录', (await C.ev(`${L}.projects.list.length`)) === 1 && /没登录 B 站/.test(await C.ev(`document.querySelector('#proj-cloud').textContent`)) && /只在这台设备上/.test(await C.ev(`document.querySelector('#proj-list').textContent`)));
    await C.shot('42-我的项目-没登录');
    // 登录以后回到页面：传上去
    await C.ev(`__fakeCloud.nologin = false; document.dispatchEvent(new Event('visibilitychange'))`);
    await until(C, `${L}.cloud.state === 'saved'`);
    check('项目：登录以后回到页面，本地的项目传到云端', (await C.ev(`${L}.cloud.state`)) === 'saved' && (await C.ev(`Object.keys(__fakeCloud.data).some((k) => k.startsWith('p_'))`)));
    C.cdp.close();

    // 设备 D：2026-11-29 那一版存在云端的一份电路（lab_meta、lab_0……）
    const legacyDoc = JSON.stringify({v: 1, parts: [{id: 'b', kind: 'battery', x: 0, z: 0, rot: 0, label: '电池', props: {}}], wires: [], seq: 5});
    const D = await openPage(1440, 900, false, fakeToy({lab_meta: JSON.stringify({n: 1, ts: 1764400000000}), lab_0: legacyDoc}));
    await until(D, `${L}.projects.list.length === 1 && ${L}.cloud.state === 'saved'`);
    check('项目：上一版云端的存档变成一个项目，旧的键删掉', (await D.ev(`${L}.projects.list[0].name`)) === '我的电路（旧存档）' && !(await D.ev(`Object.keys(__fakeCloud.data).some((k) => k.startsWith('lab_'))`)));
    D.cdp.close();
  }

  // ---- 手机（390 × 844，触屏） ----
  const ph = await openPage(390, 844, true);
  await sleep(1500);
  check('手机：默认 2.5D', (await ph.ev('window.__lab.view.mode')) === '2.5d');
  await ph.shot('10-手机');
  // 手机的元器件栏：左右滑是滚动（不放元器件），点一下放一个
  // 现在只有 4 种元器件、正好排得下；以后元器件多了才会超出。这里临时复制 6 个出来，让它超出屏幕，检查能不能滑
  await ph.ev(`(() => { const l = document.querySelector('#palette-list'); const it = document.querySelector('.pal-item[data-kind="relay"]'); for (let i = 0; i < 6; i++) { const c = it.cloneNode(true); c.dataset.kind = 'clone'; l.appendChild(c); } })()`);
  const pal = await ph.ev(`(() => { const p = document.querySelector('#palette'); const it = document.querySelector('.pal-item[data-kind="switch"]').getBoundingClientRect(); return {sw: p.scrollWidth, cw: p.clientWidth, x: it.left + it.width / 2, y: it.top + it.height / 2}; })()`);
  const nParts = await ph.ev('window.__lab.world.doc.parts.length');
  const touch = (type, x, y) => ph.cdp.send('Input.dispatchTouchEvent', {type, touchPoints: type === 'touchEnd' ? [] : [{x: x + ph.off.x, y: y + ph.off.y}]});
  await touch('touchStart', pal.x, pal.y);
  for (let i = 1; i <= 10; i++) {
    await touch('touchMove', pal.x - i * 18, pal.y);
    await sleep(16);
  }
  await touch('touchEnd', 0, 0);
  await sleep(300);
  const scrolled = await ph.ev('document.querySelector("#palette").scrollLeft');
  check('手机：元器件栏左右滑不会放元器件', (await ph.ev('window.__lab.world.doc.parts.length')) === nParts);
  check('手机：元器件多了以后元器件栏能左右滑', pal.sw > pal.cw && scrolled > 50, `栏宽 ${pal.cw}，内容宽 ${pal.sw}，往左滑 180 像素以后滚动了 ${scrolled}`);
  await ph.ev(`document.querySelectorAll('.pal-item[data-kind="clone"]').forEach((e) => e.remove()); document.querySelector('#palette').scrollLeft = 0`);
  const tapAt = await ph.ev(`(() => { const it = document.querySelector('.pal-item[data-kind="lamp"]').getBoundingClientRect(); return {x: it.left + it.width / 2, y: it.top + it.height / 2}; })()`);
  await touch('touchStart', tapAt.x, tapAt.y);
  await touch('touchEnd', 0, 0);
  await sleep(300);
  check('手机：点一下元器件放到画面中间', (await ph.ev('window.__lab.world.doc.parts.length')) === nParts + 1);
  await ph.ev('window.__lab.ed.undo(); window.__lab.ed.select(null)');
  await ph.ev('window.__lab.ed.toggle("sw")');
  await ph.ev('window.__lab.ed.select({part: "lamp"})');
  await sleep(700);
  await ph.shot('11-手机-选中灯泡');
  const fps = await ph.ev('new Promise((r) => { const f0 = window.__lab.frames(); setTimeout(() => r(window.__lab.frames() - f0), 1000); })');
  console.log(`  手机模拟（本机显卡）1 秒画了 ${fps} 帧（参考，不代表真手机）`);
  for (const mode of ['2.5d', '3d']) {
    if ((await ph.ev('window.__lab.view.mode')) !== mode) {
      await ph.ev('document.querySelector("#view-bar [data-act=mode]").click()');
      await sleep(500);
    }
    await ph.ev('window.__lab.ed.select(null)');
    for (let i = 0; i < 5; i++) {
      await ph.ev(`(() => { const s = document.querySelector('#sel-example'); s.value = '${i}'; s.dispatchEvent(new Event('change')); })()`);
      await sleep(900);
      await ph.shot(`30-手机-示例${i + 1}-${mode}`);
    }
  }
  await ph.ev(`document.querySelector('#btn-projects').click()`);
  await sleep(300);
  await ph.shot('43a-手机-项目菜单');
  check('手机：项目菜单在屏幕里', await ph.ev(`(() => { const r = document.querySelector('#proj-menu').getBoundingClientRect(); return !document.querySelector('#proj-menu').hidden && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()`));
  await ph.ev(`document.querySelector('#proj-menu [data-m=open]').click()`);
  await sleep(300);
  await ph.shot('43-手机-我的项目');
  check('手机：项目列表在屏幕里', await ph.ev(`(() => { const r = document.querySelector('#projects .help-card').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })()`));
  await ph.ev(`document.querySelector('#projects').classList.remove('open')`);
  check('手机：画布工具栏不超出屏幕', await ph.ev(`(() => { const r = document.querySelector('#view-bar').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })()`), await ph.ev(`JSON.stringify(document.querySelector('#view-bar').getBoundingClientRect())`));
  check('手机：没有脚本报错', ph.problems.length === 0, ph.problems.join('；'));
  ph.cdp.close();
} finally {
  clearTimeout(killer);
  proc.kill('SIGKILL');
  server.close();
}
const bad = results.filter((r) => !r.ok).length;
console.log(bad ? `${bad} 项没通过` : `全部 ${results.length} 项通过`);
console.log(`截图在 ${outDir}`);
process.exit(bad ? 1 : 0);
