// 课程动画（EP01）的模型：复制在 src/ep01/ 里（和课程动画工程里的一模一样，只有 shared.ts 换成实验室自己的颜色）。
// 课程动画里的模型改了，用项目里的同步脚本拷过来再打包。
export {makeMaterials} from './ep01/three/materials';
export type {Materials} from './ep01/three/materials';
export {createBatteryHolder} from './ep01/models/battery';
export {createLampHolder} from './ep01/models/lamp';
export {createKnifeSwitch} from './ep01/models/knifeSwitch';
export {createRelay} from './ep01/models/relay';
export {createJoint, createWire, filletPolyline, tableRoute, WIRE_R} from './ep01/models/wire';
export type {Wire} from './ep01/models/wire';
