// 网站版（dist-web/，lab.letslearn.ing）的检查：在无界面 Chrome 里打开、自动操作，逐项打印结果。
// 用法：先 npm run build，再 node tools/check-web.mjs [截图目录]
//       查线上的：LAB_URL=https://lab.letslearn.ing/ node tools/check-web.mjs [截图目录]（不用本机的 dist-web/）
// 查：不加载 B 站 SDK、不请求别的网址；标题和“← LetsLearning”；看得见的文字里没有“B 站”；
//     保存到文件 → 从文件打开，电路原样回来；坏文件打不开、也不弄坏已有项目；手机上返回入口在屏幕里；没有脚本报错。
// Chrome 用本机装的（新版无界面模式），用临时的空白配置；别的位置用环境变量 CHROME 指定。
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(here, '../dist-web');
const outDir = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'coa-lab-check-web'));
fs.mkdirSync(outDir, {recursive: true});
const chrome =
  process.env.CHROME ??
  ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
const labUrl = process.env.LAB_URL;
if (!labUrl && !fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('没有 dist-web/：先 npm run build');
  process.exit(2);
}
if (!chrome) {
  console.error('找不到 Chrome，用环境变量 CHROME 指定');
  process.exit(2);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? `：${detail}` : ''}`);
};

// 静态服务：网站版放在根路径（lab.letslearn.ing/）
const types = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css'};
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.join(dist, rel === '/' ? 'index.html' : rel);
  if (!file.startsWith(dist) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {'Content-Type': types[path.extname(file)] ?? 'application/octet-stream'}).end(fs.readFileSync(file));
});
if (!labUrl) await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = labUrl ? new URL(labUrl).href : `http://127.0.0.1:${server.address().port}/`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-lab-web-chrome-'));
const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-lab-web-dl-'));
const browser = spawn(chrome, ['--headless', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], {stdio: ['ignore', 'ignore', 'pipe']});
const port = await new Promise((resolve) => {
  let err = '';
  browser.stderr.on('data', (d) => {
    err += d;
    const m = err.match(/DevTools listening on ws:\/\/[^:]+:(\d+)\//);
    if (m) resolve(Number(m[1]));
  });
});
const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const connect = async (url) => {
  const ws = new WebSocket(url);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    } else {
      for (const l of listeners) l(msg);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const i = ++id;
      pending.set(i, resolve);
      ws.send(JSON.stringify({id: i, method, params}));
    });
  return {ws, send, on: (f) => listeners.push(f)};
};
const top = await connect(version.webSocketDebuggerUrl);
await top.send('Browser.setDownloadBehavior', {behavior: 'allow', downloadPath: downloads, eventsEnabled: true});
const page = await connect(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
const errors = [];
const outside = [];
page.on((msg) => {
  if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
  // “清空”会弹浏览器自带的确认框（实验室本来就这样），检查时自动点“确定”
  if (msg.method === 'Page.javascriptDialogOpening') void page.send('Page.handleJavaScriptDialog', {accept: true});
  if (msg.method === 'Network.requestWillBeSent') {
    const u = msg.params.request.url;
    if (!u.startsWith(base) && !u.startsWith('data:') && !u.startsWith('blob:')) outside.push(u);
  }
});
await page.send('Runtime.enable');
await page.send('Network.enable');
await page.send('Page.enable');
await page.send('DOM.enable');
const js = async (expr) => (await page.send('Runtime.evaluate', {expression: expr, returnByValue: true, awaitPromise: true})).result?.result?.value;
const shot = async (name) => {
  const r = await page.send('Page.captureScreenshot', {format: 'png'});
  fs.writeFileSync(path.join(outDir, name), Buffer.from(r.result.data, 'base64'));
};
const menu = async (m) => {
  await js(`document.querySelector('#btn-projects').click()`);
  await wait(300);
  await js(`document.querySelector('#proj-menu [data-m=${m}]').click()`);
  await wait(300);
};
const counts = () => js(`document.querySelector('#status-count')?.textContent ?? ''`);
const setFile = async (file) => {
  const {result: doc} = await page.send('DOM.getDocument', {depth: -1});
  const {result: q} = await page.send('DOM.querySelector', {nodeId: doc.root.nodeId, selector: 'input[type=file]'});
  await page.send('DOM.setFileInputFiles', {nodeId: q.nodeId, files: [file]});
  await wait(1200);
};

await page.send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 900, deviceScaleFactor: 1, mobile: false});
await page.send('Page.navigate', {url: base});
await wait(5000);

check('不加载 B 站 SDK，也不请求别的网址', outside.length === 0, outside.slice(0, 3).join(' '));
check('页面里没有 window.toy', await js('typeof window.toy === "undefined"'));
check('标题是“计组模拟实验室 · LetsLearning”', (await js('document.title')) === '计组模拟实验室 · LetsLearning');
const back = await js(`(() => { const a = document.querySelector('a.back'); return a && { href: a.href, text: a.textContent.trim(), w: a.getBoundingClientRect().width }; })()`);
check('左上角有“← LetsLearning”，回到 letslearn.ing', !!back && back.href === 'https://letslearn.ing/' && back.w > 0, JSON.stringify(back));
check('状态栏写“存在这台设备的浏览器里”', (await js(`document.querySelector('#status-cloud')?.textContent`)) === '存在这台设备的浏览器里');
await js(`document.querySelector('#btn-projects').click()`);
await wait(300);
const items = await js(`[...document.querySelectorAll('#proj-menu button')].map((b) => b.textContent.trim())`);
check('项目菜单里有“保存到文件…”“从文件打开…”', items.includes('保存到文件…') && items.includes('从文件打开…'), items.join(' / '));
await shot('web-1-menu.png');
await js(`document.querySelector('#btn-projects').click()`);
await menu('open');
const listNote = await js(`document.querySelector('#proj-cloud')?.textContent ?? ''`);
check('“打开项目”里讲存在浏览器、可以保存到文件', listNote.includes('浏览器') && listNote.includes('保存到文件'), listNote);
await shot('web-2-list.png');
await js(`document.querySelector('#projects').classList.remove('open')`);
await js(`document.querySelector('#btn-help')?.click()`);
await wait(300);
const allText = await js(`document.body.innerText + [...document.querySelectorAll('#proj-menu, .modal, #help, #projects')].map((e) => e.textContent).join(' ')`);
check('看得见的文字里没有“B 站”', !allText.includes('B 站') && !allText.includes('B站'), (allText.match(/.{0,12}B ?站.{0,12}/) ?? [''])[0]);
await js(`document.querySelectorAll('.modal.open, #help.open').forEach((e) => e.classList.remove('open'))`);
await page.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
await wait(300);

// 保存到文件
const before = await counts();
await menu('export');
let file = null;
for (let i = 0; i < 20 && !file; i++) {
  await wait(300);
  file = fs.readdirSync(downloads).find((f) => f.endsWith('.coa-lab.json'));
}
let saved = null;
try {
  saved = file ? JSON.parse(fs.readFileSync(path.join(downloads, file), 'utf8')) : null;
} catch {
  saved = null;
}
check('“保存到文件”下载了 .coa-lab.json', !!saved && saved.app === 'coa-lab' && saved.format === 1 && Array.isArray(saved.doc?.parts), file ?? '没有下载');
check('文件里的元器件、导线数和画面上一样', !!saved && before.startsWith(`${saved.doc.parts.length} 个元器件 · ${saved.doc.wires.length} 根导线`), `${before}`);

// 从文件打开：清空画面再打开，应该原样回来，并且存成一个新项目
// 先清空（改了示例草稿会自动存成一个项目，半秒以后存），存好以后再数项目
await js(`document.querySelector('#btn-clear')?.click()`);
await wait(1200);
const nBefore = await js(`JSON.parse(localStorage.getItem('coa-lab:index') ?? '{"list":[]}').list.length`);
await menu('import');
await setFile(path.join(downloads, file ?? 'none'));
const after = await counts();
const nAfter = await js(`JSON.parse(localStorage.getItem('coa-lab:index') ?? '{"list":[]}').list.length`);
check('“从文件打开”：电路原样回来', after === before, `打开前 ${before}，打开后 ${after}`);
check('“从文件打开”存成了一个新项目', nAfter === nBefore + 1, `项目数 ${nBefore} → ${nAfter}`);
await shot('web-3-imported.png');

// 坏文件：打不开，提示原因，项目数不变
const bad = path.join(downloads, 'bad.coa-lab.json');
fs.writeFileSync(bad, JSON.stringify({app: 'coa-lab', format: 1, name: '坏的', doc: {v: 1, parts: [{id: 'p1', kind: 'rocket', x: 0, z: 0, rot: 0, label: '', props: {}}], wires: [], seq: 2}}));
await menu('import');
await setFile(bad);
const hint = await js(`document.querySelector('#hint')?.textContent ?? document.body.innerText.match(/没打开[^\\n]*/)?.[0] ?? ''`);
const nBad = await js(`JSON.parse(localStorage.getItem('coa-lab:index') ?? '{"list":[]}').list.length`);
check('坏文件打不开，说明原因，项目数不变', hint.includes('没打开') && nBad === nAfter, hint);

// 手机
await page.send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 2, mobile: true});
await page.send('Page.reload');
await wait(4000);
const mBack = await js(`(() => { const r = document.querySelector('a.back')?.getBoundingClientRect(); return r ? { left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width) } : null; })()`);
check('手机：“← LetsLearning”在屏幕里', !!mBack && mBack.w > 0 && mBack.left >= 0 && mBack.right <= 390, JSON.stringify(mBack));
await shot('web-4-phone.png');
check('没有脚本报错', errors.length === 0, errors.slice(0, 3).join(' | '));

page.ws.close();
top.ws.close();
browser.kill();
if (!labUrl) server.close();
await wait(500);
for (const d of [profile, downloads]) {
  try {
    fs.rmSync(d, {recursive: true, force: true});
  } catch {
    // Chrome 还没完全退出时可能删不干净
  }
}
const failed = results.filter((ok) => !ok).length;
console.log(failed ? `${failed} 项没通过（共 ${results.length} 项）` : `全部 ${results.length} 项通过`);
console.log(`截图在 ${outDir}`);
process.exit(failed ? 1 : 0);
