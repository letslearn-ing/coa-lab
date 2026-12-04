// 打包：
//   node build.mjs          → dist/：B 站 Toy 版（加载 Toy SDK，项目能存到 B 站云端）。上传 Toy 用这个。
//   node build.mjs --web    → dist-web/：网站版（lab.letslearn.ing）：不加载 B 站 SDK，项目存在浏览器里，可以保存到文件、从文件打开。
// 两个版本输出都是：index.html（很小，Toy 要求入口 html 解压后 ≤ 1 MB）、assets/app-<指纹>.js、assets/app-<指纹>.css。
// 资源都用相对路径（Toy 的页面在 /toy/<slug>/ 下面；网站版放在哪个路径下都能打开）。
// index.html 里用注释标出两个版本不同的地方：<!--toy-->…<!--/toy--> 只留给 Toy 版，<!--web-->…<!--/web--> 只留给网站版。
// 代码里用 __WEB__ 区分（打包时换成 true / false，用不到的分支会被删掉）。
// 网站版还要 web-public/ 里的文件（网站图标，和 letslearn.ing 一样），原样拷到 dist-web/ 根目录；Toy 版不要。
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const web = process.argv.includes('--web');
const dist = path.join(here, web ? 'dist-web' : 'dist');
const watch = process.argv.includes('--watch');

// 保险：任何字体文件、remotion 的东西进了包就报错（OPPO Sans 不能打进网页包）
const guard = {
  name: 'guard',
  setup(b) {
    b.onResolve({filter: /remotion|\.(ttf|otf|woff2?)$/}, (args) => ({errors: [{text: `不该打进实验室的包：${args.path}（从 ${args.importer}）`}]}));
  },
};

// 只留当前版本的那一段，去掉注释标记
const pickVariant = (t) =>
  t
    .replace(web ? /<!--toy-->[\s\S]*?<!--\/toy-->/g : /<!--web-->[\s\S]*?<!--\/web-->/g, '')
    .replace(/<!--\/?(toy|web)-->/g, '');

const html = () => {
  const meta = JSON.parse(fs.readFileSync(path.join(dist, 'meta.json'), 'utf8'));
  const outs = Object.keys(meta.outputs).map((p) => path.relative(dist, path.resolve(here, p)).split(path.sep).join('/'));
  const js = outs.find((p) => p.endsWith('.js'));
  const css = outs.find((p) => p.endsWith('.css'));
  let t = pickVariant(fs.readFileSync(path.join(here, 'index.html'), 'utf8'));
  t = t.replace('<!--CSS-->', css ? `<link rel="stylesheet" href="./${css}" />` : '');
  t = t.replace('<!--JS-->', `<script type="module" src="./${js}"></script>`);
  fs.writeFileSync(path.join(dist, 'index.html'), t);
  fs.rmSync(path.join(dist, 'meta.json'));
  const size = (p) => fs.statSync(path.join(dist, p)).size;
  const rel = path.relative(here, dist);
  console.log(`${web ? '网站版' : 'Toy 版'}：${rel}/index.html ${size('index.html')} B；${js} ${(size(js) / 1024).toFixed(0)} KB；${css} ${(size(css) / 1024).toFixed(0)} KB`);
};

const opts = {
  entryPoints: {app: path.join(here, 'src/main.ts')},
  bundle: true,
  format: 'esm',
  target: ['es2020', 'safari15'],
  minify: !watch,
  sourcemap: false,
  outdir: path.join(dist, 'assets'),
  entryNames: '[name]-[hash]',
  metafile: true,
  legalComments: 'eof',
  define: {__WEB__: web ? 'true' : 'false'},
  plugins: [guard],
  logLevel: 'warning',
  absWorkingDir: here,
};

fs.rmSync(dist, {recursive: true, force: true});
fs.mkdirSync(dist, {recursive: true});
const result = await esbuild.build(opts);
fs.writeFileSync(path.join(dist, 'meta.json'), JSON.stringify(result.metafile));
html();
if (web) fs.cpSync(path.join(here, 'web-public'), dist, {recursive: true});
