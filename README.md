# 计组模拟实验室（coa-lab）

在浏览器里从 0 搭电路：电池、开关、小灯泡、继电器，三维的模拟实验室。左边元器件栏、中间无限的三维画布、右边属性栏，接上线、合上开关，电流就流起来。

- 网站版：<https://lab.letslearn.ing>
- 也发布在 B 站 Toy（同一套代码打的另一个版本）
- B 站 [LetsLearning](https://space.bilibili.com/25488437)《从0开始的计算机组成原理》的配套实验室，元器件用的是课程动画里的模型

## 功能
- 放、挪、转、删元器件，接线（导线自动绕开元器件，可以加拐点、改颜色），撤销 / 重做
- 直流电路求解（节点电压法）：灯的亮度、电流、继电器吸合都按电路算
- 网格吸附、对齐辅助线；三维 / 2.5D 两种视角，手机上默认 2.5D
- 我的项目：多个项目，自动保存在浏览器里；网站版可以保存到文件、从文件打开（换设备时用文件带过去）；B 站 Toy 版登录后存到 B 站云端

## 开发
需要 Node.js 22 或更高版本。

```bash
npm ci
npm run check        # 类型检查 + 电路求解测试 + 打包两个版本
npm run build        # 网站版 → dist-web/
npm run build:toy    # B 站 Toy 版 → dist/
node tools/check-web.mjs   # 网站版：在无界面 Chrome 里自动操作检查
node tools/check.mjs       # Toy 版：在无界面 Chrome 里自动操作检查
```

两个版本的区别：网站版不加载 B 站的 Toy SDK、项目存在浏览器里（可以保存到文件），左上角有“← LetsLearning”；Toy 版加载 SDK、登录 B 站后存到云端。`index.html` 里用 `<!--web-->…<!--/web-->`、`<!--toy-->…<!--/toy-->` 标出只属于某个版本的部分，代码里用 `__WEB__`（打包时换成 true / false）。

## 结构
- `src/main.ts`：启动、项目的增删改、自动保存
- `src/editor.ts`：放、挪、转、删、接线、撤销；`src/ui.ts`：界面
- `src/circuit.ts`：直流电路求解；`src/parts.ts`：元器件的属性、接线柱、电学参数（给模拟用的设定值，不是某款实物的规格）
- `src/world.ts`：文档 → 三维场景，继电器按 1 毫秒一步推进；`src/viewport.ts`：渲染、镜头、无限网格
- `src/route.ts`：导线走线（A* 绕开元器件）；`src/snap.ts`：吸附和辅助线
- `src/storage.ts`：我的项目（浏览器本地 + B 站云存储）；`src/projectFile.ts`：项目文件（保存到文件、从文件打开，打开时逐项检查）
- `src/ep01/`：课程动画的模型（电池、灯、开关、继电器、导线、接线柱），去掉了注释。不要直接改这里：改课程动画里的，再同步过来

## 发布
推送到 `main` 后，`.github/workflows/deploy.yml` 会类型检查、跑测试、打包网站版，发布到 GitHub Pages（lab.letslearn.ing）。

## 第三方
- [three.js](https://threejs.org/)（MIT），版权声明保留在打包出来的 js 末尾
