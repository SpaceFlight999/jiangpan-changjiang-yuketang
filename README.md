# 江畔 · 长江雨课堂网页版（v1.4.0）

适用于 **Windows（Microsoft Edge + 篡改猴）** 与 **iOS / iPadOS（Safari + Stay / Userscripts / Tampermonkey）**。课程连播支持跨多章节/多容器与多种标签/SVG 图标连续读取全部视频，练习文字提取、去重、本地记忆、预填以及**多区域综合判定自测完成状态**都在本机执行；配置 **DeepSeek / Gemini（或任意 OpenAI 兼容）API** 后，支持练习/自测页一键 AI 连续自主答题、自动展开折叠章节、跳过已完成与「暂无题目」空小节、自动提交与答错换项重试。刷视频本身不消耗任何模型额度。

- **桌面 Edge 详细用户手册**：[docs/USER_MANUAL.md](./docs/USER_MANUAL.md)
- **iOS / iPadOS Safari 使用手册**：[docs/IOS_SAFARI_MANUAL.md](./docs/IOS_SAFARI_MANUAL.md)（独立适配版：[changjiang-ios-safari.user.js](./changjiang-ios-safari.user.js)）
- **适配依据、测试与用量对比**：[docs/verification.md](./docs/verification.md)
- **桌面油猴直接导入包**：[changjiang-tampermonkey.zip](./changjiang-tampermonkey.zip)（无需解压，直接导入 Edge 篡改猴）
- **iOS Safari 分发包**：[jiangpan-ios-safari-v1.4.0.zip](./jiangpan-ios-safari-v1.4.0.zip)（含 iOS 脚本与 Safari 安装手册）
- **桌面完整分发包**：[jiangpan-changjiang-v1.4.0-release.zip](./jiangpan-changjiang-v1.4.0-release.zip)（含脚本、油猴导入包与完整中文用户手册）

> **隐私声明**：本仓库及所有压缩包均**不含任何个人 API Key、账号凭据或 Cookie**。你在面板中填写的 API Key 仅保存在本机浏览器油猴存储中。

## 项目结构

```text
.
├── changjiang.user.js                      # 桌面 Edge 主油猴脚本（v1.4.0）
├── changjiang-ios-safari.user.js           # iOS / iPadOS Safari 专用版（v1.4.0）
├── changjiang-tampermonkey.zip             # 桌面篡改猴直接导入包（仅含 changjiang.user.js）
├── jiangpan-changjiang-v1.4.0-release.zip  # 桌面完整发布包（脚本 + 导入包 + 用户手册）
├── jiangpan-ios-safari-v1.4.0.zip          # iOS Safari 发布包（iOS 脚本 + Safari 手册）
├── README.md                               # 项目概览与快速开始
├── docs/
│   ├── USER_MANUAL.md                      # 桌面 Edge 详细用户手册与适配路径说明
│   ├── IOS_SAFARI_MANUAL.md                # iOS / iPadOS Safari 安装与使用手册
│   ├── verification.md                     # 公开前端适配依据、回归测试与 token 对比
│   └── superpowers/specs/                  # 初始设计规格文档
└── tests/
    ├── browser.test.cjs                    # 桌面 Edge 自动化回归测试（41 项）
    ├── ios-safari.test.cjs                 # iOS Safari 移动端与 GM4 兼容回归测试（6 项）
    └── clip.webm                           # 离线测试样片
```

## 用 Edge 安装

1. 从 [Microsoft Edge 加载项](https://microsoftedge.microsoft.com/addons/detail/tampermonkey/iikmkjmpaadaobahmlepeloendndfphd?gl=CN&hl=zh-CN) 安装发布者为 Jan Biniok 的「篡改猴」。
2. 在地址栏打开 `edge://extensions/`。进「篡改猴 → 详细信息」，开启「允许用户脚本」。找不到开关时参考[油猴权限说明](https://www.tampermonkey.net/faq.php?locale=zh_CN&q=Q209)。
3. 点篡改猴图标，打开「管理面板 → 实用工具 → 导入」，选择 [changjiang-tampermonkey.zip](./changjiang-tampermonkey.zip)，**不用解压**。新标签页会列出「江畔 · 长江雨课堂连播与练习」，确认后点击「导入」。
4. 用 Edge 打开[长江雨课堂网页版](https://changjiang.yuketang.cn/web)，登录并进入课程，刷新已打开的课程页。右下角出现「江畔」就可使用。登录页不显示面板。

备用安装方法：点篡改猴图标打开「管理面板 → + 添加新脚本」，用记事本打开 [changjiang.user.js](./changjiang.user.js) 复制全文，替换默认模板并按 `Ctrl+S` 保存。两种安装方法任选一种；Windows 上直接双击 JS 文件通常只会打开文件，不会完成安装。[Tampermonkey 官方安装说明](https://www.tampermonkey.net/faq.php?locale=zh_CN&q=Q102)

## 课程连播

- 推荐先进入想看的那节视频，点击 **开始连播**。目录页（含知识点/节点页）也可以从已加载的条目开始。默认跟随网页播放速度，可选 1、1.25、1.5、2 倍，进度条右下方显示播放器实际倍速（兼容雨课堂 `XtPlayer` 官方倍速与静音控件）。
- 脚本等视频真正结束，给网页留出切换时间，再连续扫描页面内全部视频及所有可见章节/目录容器（支持「视频 / 片段 / 微课 / 录播 / 核心视频」等视频标签、SVG 视频图标 `icon-a-4shipin`、时长进度标识、同页多播放器与无标签视频列表），自动等待异步折叠章节展开并跨单元/知识点续播，同时排除图文、讨论、作业和未解锁项。「跳过已完成」依据课程显示的完成标记，可取消。勾选 **「连播自动答题」**（及可选 **「并自动提交」**）后，连播过程遇到视频内随堂文字题弹窗或目录中的普通作业/练习项会自动调用已配置的模型答题并继续。
- 点击 **暂停连播** 会取消尚未发出的切节操作。手动暂停网页播放器后可以从原播放器继续。右上角「−」或面板内的 `Esc` 可以收起，收起不影响连播。
- 如果浏览器拦截有声播放，可勾选「静音播放」再开始，或先手动点一下播放器。**后台挂机建议**：将课程拖成独立 Edge 窗口（不要最小化，可被其他窗口覆盖或放至 Windows 第二个虚拟桌面）、在 `edge://settings/system` 将 `changjiang.yuketang.cn` 加入「永不使这些站点休眠」，并开启「静音播放」。旧版 `/v2/web/` 播放器自身会监听窗口失焦事件，网站策略与浏览器限制仍然有效。[浏览器自动播放规则](https://developer.mozilla.org/zh-CN/docs/Web/Media/Guides/Autoplay)

脚本不跳到片尾、不伪造进度、不代点签到或验证。请按课程规则使用。**播放器播完不等于平台已记分**，建议第一次先看两节，再到课程目录核对记录。

## 模型 API 配置与 AI 自主答题

1. 展开面板底部的 **「模型 API 设置（DeepSeek / Gemini）」**：
   - **DeepSeek（OpenAI 兼容）**：默认接口 `https://api.deepseek.com/v1`，默认模型 `deepseek-chat`，填入 DeepSeek API Key 即可。
   - **Gemini（Google AI Studio）**：默认接口 `https://generativelanguage.googleapis.com/v1beta`，默认模型 `gemini-3.8-flash`（也可用 `gemini-3.6-flash` / `gemini-3.5-flash-lite`），填入 AI Studio API Key 即可（免费层无需绑卡）。
   - **自定义 OpenAI 兼容**：可填硅基流动、OneAPI/NewAPI、本地代理等任意 `/chat/completions` 接口与模型名。
   - 点击 **保存配置**，再点 **测试连接** 确认可用（首次跨域请求时如油猴弹出域名放行提示，允许对应 API 域名即可）。
2. 在练习或自测页，直接点击 **AI 自主答题**。脚本会先在本地过滤已答、锁定、图片/无法还原公式的题，再合并重复题并优先复用本课记忆，**仅把剩余未知文字题**发给模型。API 设置里默认勾选 **「深度思考提准确率」**（附带课程主题，在 `<think>` 中逐项核对否定词与多选细节后再输出 `<ans>`，并自动过滤 Gemini 2.5 原生思考分段）；若追求极限省输出 token 可取消勾选。
3. 勾选 **「预填后自动提交」** 后，无论是点 **AI 自主答题** 还是手动点 **预填答案**，只要本页所有可见题目均成功预填且无图片/手动题或未确认项，都会等待页面提交按钮（含雨课堂 `RainBtn`）解除禁用后自动点击提交及二次确认。若有图片题或任意失败项，会停止提交并提示人工核对。考试、测验（`/exam/`、`/quiz/`）、直播和教师页始终不启用面板。
4. 默认开启 **「答错自动换项重试」**、**「答完自动下一节」** 与 **「跳过已完成」**：
   - **智能自测完成状态综合判定**：针对自测题不在左侧目录标「已完成」的情况，脚本会综合爬取页面顶部/侧栏掌握度、进度条、答题卡题号状态、得分/完成比例、重测/查看报告按钮以及界面中对应的任务卡片（并自动屏蔽题干文字、非激活标签和其它章节卡片的干扰），准确区分「已完成」「进行中」「未完成」与「暂无题目」。对已完成自测 0 模型调用直接跳过；对仅完成部分题目的逐题页自动点答题卡或「下一题」继续完成剩余题目。
   - 自动提交后若页面判错/半对且仍允许改选（哪怕网页保留了上次勾选的选项），脚本会自动排除已错选项并切换其它选项（多选题会自动取消多余旧勾选并勾选新项）重新提交，直至通过或用完重试次数，且仅在通过后才写入本课记忆。
   - 点击 **AI 自主答题** 后会自动进入连续模式（按钮变为「停止连续答题」可随时中止），当前节答完会自动展开后续折叠章节/知识点目录并跳至下一节待做自测或练习；遇到「暂无题目，请选择其它适合你的知识点」等无题空小节会自动跳过（不消耗模型额度）。
4. 如需手动操作或暂不配置 API，仍可点击 **读取本页练习 → 复制题目**，在答案框按以下格式每行填写一题后点 **预填答案**：

```text
1B
2AC
3=春天|秋天
4?
```

5. 只有勾选「记住本课已核对的选择和判断题」才会保存此次预填的选择、判断结果。下次命中时，题目不再进入模型请求或复制文本，可点「预填答案和记忆」直接复用。需要重做时点 **清除本课记忆** 再重新读取。

## 数据和适配范围

脚本通过 `@match https://changjiang.yuketang.cn/*` + `window.onurlchange` 适配从首页 `/web` 无刷新（SPA）进入课程的场景，但实际仅在学习空间、旧版课程和学生练习页显示面板（支持同源内嵌练习）；登录页、考试、直播和教师页均保持静默。脚本不读取 Cookie 或登录凭据，不调用平台学习进度接口。

油猴存储仅保存在本机的播放偏好、API 配置（接口地址/模型名/API Key）及自愿保存的本课记忆（每门课最多 500 条题目摘要与选项位置）。仅在用户触发「测试连接」「AI 自主答题」或开启「连播自动答题」遇到未知文字题时，通过 `GM_xmlhttpRequest` 向你配置的模型接口发送精简题目文本。「页面诊断」不包含 API Key、账号、Cookie 或地址参数。

**常见问题**

- **没有面板**　确认正在使用对应站点的学生视频、学习内容或练习页，检查扩展的「允许用户脚本」和站点访问权限，刷新后重试。考试、直播、教师和账号页面不提供自动操作。
- **停在某一节**　展开左侧目录，清空搜索条件，处理网页提示后再点「开始连播」。若原网页打开了新标签页，请在新页查看播放器。
- **练习读不到**　先打开题目正文，等加载完成再读。图片题不使用 OCR，跨域子页面无法直接读取。多页或逐题展示时需要在各页重新读取。
- **仍有问题**　点击「页面诊断」，可复制面板中的版本、页面类型及控件数量。无需提供账号、Cookie、扫码图片或含参数的完整地址。

[详细用户手册（含完整适配路径表）](./docs/USER_MANUAL.md) · [适配依据、测试方法与用量对比](./docs/verification.md)
