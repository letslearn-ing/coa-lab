// 电路求解的数值检查：和手算的比。用法：node tools/sim-test.mjs
import * as esbuild from 'esbuild';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const out = await esbuild.build({entryPoints: [path.join(here, '../src/circuit.ts')], bundle: true, format: 'esm', write: false});
const {solve} = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
let fail = 0;
const near = (name, got, want, tol = 1e-6) => {
  const ok = Math.abs(got - want) <= tol * Math.max(1, Math.abs(want));
  if (!ok) fail++;
  console.log(`${ok ? '✓' : '✗'} ${name}: 算出 ${got.toPrecision(8)}，手算 ${want.toPrecision(8)}`);
};
const R = (a, b, r, tag) => ({t: 'R', a, b, r, tag});
const V = (p, n, v, r, tag) => ({t: 'V', p, n, v, r, tag});
// 1. 一节电池（1.5 V、内阻 0.2）+ 合上的开关（0.001）+ 灯（5）+ 三根导线（各 0.01）
{
  const s = solve([V('b+', 'b-', 1.5, 0.2, 'bat'), R('b+', 's1', 0.01, 'w1'), R('s1', 's2', 0.001, 'sw'), R('s2', 'l1', 0.01, 'w2'), R('l1', 'l2', 5, 'lamp'), R('l2', 'b-', 0.01, 'w3')]);
  const I = 1.5 / (0.2 + 0.03 + 0.001 + 5);
  near('串联一圈：电流', s.amp.get('lamp'), I);
  near('串联一圈：电池输出电流', s.amp.get('bat'), I);
  near('串联一圈：电池端电压', s.volt.get('b+') - s.volt.get('b-'), 1.5 - 0.2 * I);
}
// 2. 两盏灯并联（各 5 Ω），导线电阻 0
{
  const s = solve([V('p', 'n', 1.5, 0.2, 'bat'), R('p', 'n', 5, 'l1'), R('p', 'n', 5, 'l2')]);
  const I = 1.5 / (0.2 + 2.5);
  near('并联：总电流', s.amp.get('bat'), I);
  near('并联：每盏灯', s.amp.get('l1'), I / 2);
}
// 3. 开关断开：没有回路，电流为 0
{
  const s = solve([V('p', 'n', 1.5, 0.2, 'bat'), R('p', 'x', 0.01, 'w'), R('y', 'n', 5, 'lamp')]);
  near('断路：电流', s.amp.get('lamp'), 0, 1e-6);
}
// 4. 两节电池串联（3 V，内阻共 0.4）带灯
{
  const s = solve([V('a', 'g', 1.5, 0.2, 'b1'), V('c', 'a', 1.5, 0.2, 'b2'), R('c', 'g', 5, 'lamp')]);
  near('两节串联：电流', s.amp.get('lamp'), 3 / 5.4);
}
// 5. 短路：电池两头直接接一根导线
{
  const s = solve([V('p', 'n', 1.5, 0.2, 'bat'), R('p', 'n', 0.01, 'w')]);
  near('短路：电流', s.amp.get('bat'), 1.5 / 0.21);
}
console.log(fail ? `${fail} 项不对` : '全部一致');
process.exit(fail ? 1 : 0);
