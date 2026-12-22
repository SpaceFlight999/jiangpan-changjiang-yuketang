# 江畔 · iOS / iPadOS Safari 使用手册（v1.5.2）

本手册适用于 **iPhone / iPad 上的 Safari 浏览器**，配套脚本为 [`changjiang-ios-safari.user.js`](../changjiang-ios-safari.user.js)。

> **安全与隐私提示**：脚本及压缩包**不含任何 API Key、账号或 Cookie**。你在面板中填写的 API Key 仅保存在本机 Safari 扩展存储中。

---

## 一、安装脚本（三种主流 iOS Safari 扩展任选其一）

### 方案 A：Stay（推荐，免费易用、支持直链导入）
1. 在 App Store 搜索安装 **Stay - 浏览器扩展**（或 Stay 2）。
2. 打开 iPhone/iPad **设置 → Safari 浏览器 → 扩展 → Stay**，开启 **「允许扩展」**，并在下方网站权限中将 `changjiang.yuketang.cn`（或所有网站）设为 **「允许」**。
3. 打开 Stay App → 点击右上角 **「+」→「从链接添加」**，粘贴直链安装（最方便）：
   ```text
   https://raw.githubusercontent.com/SpaceFlight999/jiangpan-changjiang-yuketang/main/changjiang-ios-safari.user.js
   ```
   或者从本仓库下载 [`changjiang-ios-safari.user.js`](../changjiang-ios-safari.user.js) 后通过「文件」导入 Stay。

### 方案 B：Userscripts（完全免费开源）
1. 在 App Store 搜索安装开源扩展 **Userscripts**（开发者 Justin Wasack）。
2. 在 **设置 → Safari 浏览器 → 扩展 → Userscripts** 开启扩展与站点权限，并在 Userscripts App 中指定一个 iCloud /「我的 iPhone」脚本文件夹。
3. 将 [`changjiang-ios-safari.user.js`](../changjiang-ios-safari.user.js) 放入该文件夹（或直接在 Safari 打开直链后点扩展图标导入）。本脚本已原生兼容 Userscripts 的异步 `GM.getValue` / `GM.setValue` / `GM.xmlHttpRequest` 接口。

### 方案 C：Tampermonkey for Safari（付费）
1. 安装后在 Safari 扩展设置中开启授权。
2. 在 Tampermonkey 管理面板导入 [`changjiang-ios-safari.user.js`](../changjiang-ios-safari.user.js) 或通过上方直链安装。

---

## 二、在 iPhone / iPad Safari 中打开课程

1. 用 Safari 打开 [长江雨课堂网页版](https://changjiang.yuketang.cn/web) 并登录。
2. **iPhone 用户强烈建议**：点击 Safari 地址栏左侧的 **「大小 / 页面菜单」→「请求桌面网站」**（iPad 默认即为桌面模式），以进入完整的新学习空间、章节目录与内嵌练习。
3. 进入课程后，手机端屏幕右下角会自动出现一个不遮挡内容的 **「江畔」小胶囊**（避开底部手势条），轻点即可展开操作面板；点右上角 `−` 可随时收起。

---

## 三、iOS 专属适配特性

- **三大独立工作模式一键切换（混合 / 仅刷视频 / 仅做题）**：面板顶部内置触控友好的三模式分段切换条，自动同步保存到扩展存储（`GM` / `GM4` / `localStorage`）。切至 **「仅刷视频」** 时彻底隐藏模型 API 与答题开关，全程零 API 干预，遇到练习页自动跳过只播视频；切至 **「仅做题」** 时隐藏视频连播控件，在视频页/目录页可直接点「从目录开始做题」自动跳过视频连续作答自测与练习，绝不播放视频；**「混合」** 模式按页面类型自动协同。
- **多扩展兼容**：同时兼容 `GM_*` 同步接口（Stay / Tampermonkey）、`GM.*` 异步接口（Userscripts 开源扩展），无扩展存储时自动降级 `localStorage`。点「页面诊断」可查看当前识别到的存储模式（`GM` / `GM4` / `LS`）与工作模式。
- **防自动放大与安全区**：所有输入框与下拉框固定 `16px` 字号，点击填写 API Key 或选倍速时不会触发 iOS Safari 页面自动放大；面板避开刘海/灵动岛与底部手势条（`env(safe-area-inset-*)`）。
- **全目录视频连播、数字人播放器与防意外暂停**：跨多章节容器与多种视频标签/SVG 图标连续读取全部视频，支持同页多视频、异步折叠章节展开及新版 **数字人 Canvas 渲染视频**（`.digital-human-video-box.main-video`）；默认开启 **「暂停自动续播」** 实时检测视频意外暂停并自动点击播放按钮恢复；自动给 `<video>` 添加 `playsinline` / `webkit-playsinline`，避免 iPhone 强行弹出系统全屏播放器遮挡面板；首次在 iOS 上默认勾选 **「静音播放」** 以配合 Safari 自动播放策略；同时兼容 `XtPlayer` 桌面、数字人 `.rate-config-item` 与 H5 移动端倍速列表（`ul[data-type="speed"]`）。
- **智能自测完成判定与严格零错误纠错**：支持 **DeepSeek**、**Gemini（默认 `gemini-3.8-flash`）** 与 **自定义 OpenAI 兼容**，综合爬取页面掌握度、进度条、答题卡、得分/重测区与界面任务卡片判定自测完成状态（0 模型调用跳过已完成自测；部分完成自动跳转未答题），包含深度思考提准确率、多选题 Vue 异步勾选、雨课堂 `RainBtn` 自动提交、等待延迟判分、判错/半对持续换选纠错至完全正确（最多 32 次重试，绝不跳过未纠正错题）与跳过「暂无题目」空小节。
- **适配路径与排除范围**：与桌面版一致，支持 `/ai-workspace/lms-graph/...`、`/pro/lms/...`、`/v2/web/...` 学生视频、目录与练习/自测页；严格排除登录页、`/exam/`、`/quiz/`、教师页与直播页。

---

## 四、iOS 系统限制与挂机建议（必读）

1. **息屏或切后台会暂停**：iOS / iPadOS 系统在锁屏、切到其他 App 或切换到 Safari 其它标签页时会冻结网页 JS 并暂停视频，用户脚本无法绕过系统限制。
   - **iPhone 挂机**：将「设置 → 显示与亮度 → 自动锁定」临时调长或设为「永不」，调低屏幕亮度并保持 Safari 在前台。
   - **iPad 挂机**：可用 **分屏（Split View）** 或 **台前调度（Stage Manager）** 把 Safari 放一侧，另一侧正常做其他事。
2. **首次连播被 Safari 拦截**：若提示「Safari 限制自动播放」，请先确保勾选了 **静音播放**，或手动轻点一次网页视频播放按钮后再点 **开始连播**。
3. **首次 AI 请求跨域授权**：在 Stay / Userscripts 首次点击 **测试连接** 或 **AI 自主答题** 时，若扩展弹出允许访问 `api.deepseek.com` 或 `generativelanguage.googleapis.com` 的提示，点允许即可。

---

相关文档：[项目首页 README](../README.md) · [桌面 Edge 详细用户手册](./USER_MANUAL.md) · [验证记录](./verification.md)
