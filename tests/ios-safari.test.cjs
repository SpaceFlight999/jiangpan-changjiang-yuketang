'use strict';
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const code = fs.readFileSync(path.join(__dirname, '..', 'changjiang-ios-safari.user.js'), 'utf8');
const clip = fs.readFileSync(path.join(__dirname, 'clip.webm'));
const origin = 'https://changjiang.yuketang.cn';
const graph = '/ai-workspace/lms-graph/123';
const videoPage = graph + '/video/1';
const exercise = graph + '/exercise/801';
const panel = '#jiangpan-study';
const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';

const view = (p, id) => p.locator(panel + ' #' + id);
const click = (p, id) => view(p, id).click();
const until = (p, match, timeout = 8000) =>
  p.locator(panel + ' #status').filter({ hasText: match }).waitFor({ state: 'visible', timeout });

const html = body => `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>
 body{font:16px -apple-system,"PingFang SC",sans-serif;margin:12px;color:#193434;background:#f1f4f7}
 label,.option-item{display:block}video{width:100%;max-width:360px;height:200px;background:#111}
 i{display:inline-block;width:20px;height:20px}.problem-common{padding:8px}.is-active{color:green}
 </style><body><script>
   window.clicked = [];
   window.submits = 0;
   document.addEventListener('submit', e => { window.submits++; e.preventDefault(); });
   document.addEventListener('click', e => {
     const item = e.target.closest('[data-id],#submit,.rain-btn');
     if (item) window.clicked.push(item.dataset.id || item.id || item.className);
   });
 </script>${body}</body></html>`;

function problem(no, stem, values, type = '单选题') {
  const ctl = type === '多选题' ? 'checkbox' : 'radio';
  return `<article id="q${no}" class="problem-common problem-mobile">
    <div class="item-type">${no}. ${type}</div>
    <div class="problem-common__body"><div class="problem-common__body-content"><p>${stem}</p></div></div>
    <ul class="problem-common__options">${values.map((v, i) => `<li>
      <label class="el-${ctl} option-item problem-options__${ctl}">
        <input type="${ctl}" name="choice${no}" value="${i}">
        <span class="option-item__label">${String.fromCharCode(65 + i)}</span><span class="option-item__text">${v}</span>
      </label></li>`).join('')}</ul></article>`;
}
const row = (id, tag = '视频', extra = '') =>
  `<div class="nav-item-leaf-box"><div class="leaf-item ${extra}" data-id="${id}"><div class="leaf-item-left"><span class="leaf-item-tag">${tag}</span><span class="leaf-item-title">节 ${id}</span></div><div class="leaf-item-status"></div></div></div>`;
const catalog = list => `<nav class="learning-space-student-chapter-nav"><div class="nav-list">${list}</div></nav>`;

let browser;
before(async () => {
  browser = await chromium.launch(process.env.BROWSER_BIN
    ? { executablePath: process.env.BROWSER_BIN }
    : { channel: process.env.BROWSER_CHANNEL || 'msedge' });
});
after(async () => { await browser?.close(); });

async function iosFixture(t, url, body, { gmMode = 'gm4', more = {}, viewport = { width: 390, height: 844 } } = {}) {
  const context = await browser.newContext({
    viewport,
    isMobile: true,
    hasTouch: true,
    userAgent: IOS_UA,
    serviceWorkers: 'block',
  });
  const errors = [], network = [];
  const routes = { [url.split('?')[0]]: body, ...more };
  await context.route('**/*', r => {
    const u = new URL(r.request().url());
    if (u.origin === origin && r.request().method() === 'GET') {
      if (/^\/fixture\/\d+\.webm$/.test(u.pathname)) return r.fulfill({ contentType: 'video/webm', body: clip });
      if (u.pathname in routes) return r.fulfill({ contentType: 'text/html; charset=utf-8', body: html(routes[u.pathname]) });
    }
    network.push(r.request().method() + ' ' + u.origin + u.pathname);
    return r.abort();
  });

  const gmShim = gmMode === 'gm4'
    ? `
      window.gmRequests = [];
      window.GM = {
        getValue: async (k, def) => {
          const raw = localStorage.getItem('gm4:' + k);
          return raw === null ? def : JSON.parse(raw);
        },
        setValue: async (k, v) => { localStorage.setItem('gm4:' + k, JSON.stringify(v)); },
        xmlHttpRequest: details => {
          window.gmRequests.push({ url: details.url, headers: details.headers, data: details.data });
          return new Promise((resolve, reject) => setTimeout(() => {
            if (typeof window.__mockGM !== 'function') return reject(new Error('unmocked'));
            const out = window.__mockGM(details);
            const res = { status: out?.status ?? 200, responseText: typeof out?.body === 'string' ? out.body : JSON.stringify(out?.body ?? {}) };
            details.onload?.(res);
            resolve(res);
          }, 15));
        },
      };
    `
    : gmMode === 'sync'
      ? `
      window.gmRequests = [];
      window.GM_getValue = (k, def) => {
        const raw = localStorage.getItem('gm3:' + k);
        return raw === null ? def : JSON.parse(raw);
      };
      window.GM_setValue = (k, v) => localStorage.setItem('gm3:' + k, JSON.stringify(v));
      window.GM_xmlhttpRequest = details => {
        window.gmRequests.push({ url: details.url, headers: details.headers, data: details.data });
        setTimeout(() => {
          const out = window.__mockGM?.(details) || {};
          details.onload?.({ status: out.status ?? 200, responseText: JSON.stringify(out.body ?? {}) });
        }, 15);
      };
    `
      : `/* 纯 localStorage 兜底环境：无 GM_getValue 与 GM.getValue */`;

  await context.addInitScript({
    content: `
      ${gmShim}
      document.addEventListener('DOMContentLoaded', () => { ${code}\n });
    `,
  });

  const p = await context.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', e => errors.push(e.message));
  t.after(async () => {
    await context.close();
    assert.deepEqual(network, [], '不应有测试页与样片之外的外部请求');
    assert.deepEqual(errors, [], 'iOS Safari 运行时错误');
  });
  await p.goto(origin + url, { waitUntil: 'load' });
  return p;
}

test('iOS Safari 元数据同时声明 GM3/GM4 权限，不含 window.onurlchange 或 Cookie 读取', () => {
  assert.match(code, /@match\s+https:\/\/changjiang\.yuketang\.cn\/\*/);
  assert.match(code, /@grant\s+GM_getValue/);
  assert.match(code, /@grant\s+GM\.getValue/);
  assert.match(code, /@grant\s+GM\.setValue/);
  assert.match(code, /@grant\s+GM\.xmlHttpRequest/);
  assert.match(code, /@connect\s+\*/);
  assert.doesNotMatch(code, /window\.onurlchange|@require|document\.cookie|\bfetch\(|XMLHttpRequest|WebSocket|visibilityState|unsafeWindow/);
});

test('模拟免费 Userscripts（仅异步 GM.*）：iPhone 默认收起胶囊、16px 防缩放、重载恢复配置并用 Gemini 自动提交', async t => {
  const one = problem(1, '水的化学式是？', ['氧气', 'H<sub>2</sub>O', '二氧化碳']);
  const p = await iosFixture(t, exercise, `<form>${one}<div class="rain-btn" id="submit">提交</div></form>`, { gmMode: 'gm4' });
  // 手机窄屏默认以小胶囊收起，不遮挡课程内容
  await view(p, 'mini').waitFor({ state: 'visible' });
  assert.equal(await p.locator(panel + ' section').isVisible(), false);
  await click(p, 'mini');
  await p.locator(panel + ' section').waitFor({ state: 'visible' });

  // 检查 iOS 16px 防自动放大与窄屏不横向溢出
  await p.locator(panel + ' #apiBox summary').click();
  const layout = await p.locator(panel).evaluate(host => {
    const s = host.shadowRoot;
    const sec = s.querySelector('section');
    const box = sec.getBoundingClientRect();
    const fonts = [...s.querySelectorAll('input:not([type="checkbox"]),select,textarea')]
      .map(el => parseFloat(getComputedStyle(el).fontSize));
    return {
      inBounds: box.left >= 0 && box.right <= innerWidth && sec.scrollWidth <= sec.clientWidth + 1,
      minInputFont: Math.min(...fonts),
    };
  });
  assert.equal(layout.inBounds, true);
  assert.ok(layout.minInputFont >= 16, 'iOS Safari 输入控件字号必须 >= 16px 防自动放大');

  // 页面诊断显示 GM4 存储引擎
  await click(p, 'diagnose');
  assert.match(await view(p, 'diagnosis').innerText(), /江畔 iOS 1\.5\.2 \(GM4\)/);

  // 保存 Gemini 配置并重载页面验证异步 GM.getValue 恢复
  await view(p, 'apiProvider').selectOption('gemini');
  await view(p, 'apiKey').fill('mock-ios-gemini');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await p.reload({ waitUntil: 'load' });
  await click(p, 'mini');
  assert.match(await view(p, 'apiBadge').innerText(), /已配置 Gemini/);

  // 注入 Mock GM.xmlHttpRequest 并执行 AI 自主答题 + RainBtn 自动提交
  await p.evaluate(() => {
    window.__mockGM = () => ({
      status: 200,
      body: { candidates: [{ content: { parts: [{ thought: true, text: '推理' }, { text: '<ans>1B</ans>' }] } }] },
    });
  });
  await click(p, 'aiSolve');
  await until(p, '已自动提交');
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('input:checked')].map(i => i.value)), ['1']);
  assert.deepEqual(await p.evaluate(() => window.clicked), ['submit']);
  const req = await p.evaluate(() => window.gmRequests[0]);
  assert.equal(req.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
});

test('iOS Safari 视频页默认开启静音、自动补齐 playsinline 并操作 H5 移动端倍速菜单', async t => {
  const h5Video = `<div class="xt_video_player_container"><div class="xt_video_player_wrap">
    <video preload="auto" src="/fixture/1.webm" controls></video>
    <xt-listset class="xt_video_player_list_set"><ul data-type="speed">
      <li data-speed="2" keyt="2.00">2.00X</li>
      <li data-speed="1" keyt="1.00" class="xt_video_player_common_active">1.00X</li>
    </ul></xt-listset>
  </div></div>
  <script>
    (() => {
      const v = document.querySelector('video');
      let S = 1;
      document.querySelectorAll('ul[data-type="speed"] li').forEach(li => li.addEventListener('click', () => {
        S = Number(li.dataset.speed);
        v.playbackRate = S;
        li.parentElement.querySelectorAll('li').forEach(x => x.classList.toggle('xt_video_player_common_active', x === li));
      }));
      v.addEventListener('timeupdate', () => { if (v.playbackRate !== S) v.playbackRate = S; });
    })();
  </script>`;
  const p = await iosFixture(t, videoPage, catalog(row(1, '视频', 'is-active') + row(2, '视频')) + h5Video, { gmMode: 'sync' });
  await click(p, 'mini');
  // iOS 设备默认勾选静音播放
  assert.equal(await view(p, 'mute').isChecked(), true);
  // 自动设置 playsinline 避免强弹全屏
  const inline = await p.locator('video').evaluate(v => [v.playsInline, v.hasAttribute('playsinline'), v.hasAttribute('webkit-playsinline')]);
  assert.deepEqual(inline, [true, true, true]);
  await view(p, 'speed').selectOption('2');
  await click(p, 'toggle');
  await until(p, '正在连播');
  assert.equal(await p.locator('video').evaluate(v => v.playbackRate), 2);
  assert.equal(await view(p, 'actual').innerText(), '2×');
});

test('无 window.onurlchange 时从 /web 无刷新进入空自测页，自动跳过并续做下一节', async t => {
  const st1 = graph + '/self-test/1';
  const st2 = graph + '/self-test/2';
  const p = await iosFixture(t, '/web', '<div id="app">首页</div>', { gmMode: 'gm4' });
  assert.equal(await p.locator(panel).isVisible(), false);
  await p.evaluate(({ st1, st2, navHtml, qHtml }) => {
    window.done2 = 0;
    window.__mockGM = () => ({ status: 200, body: { choices: [{ message: { content: '<ans>1B</ans>' } }] } });
    history.pushState({}, '', st1);
    document.body.innerHTML = navHtml + '<main id="stage"><div class="el-empty"><p>暂无题目，请选择其它适合你的知识点</p></div></main>';
    document.querySelector('[data-id="2"]').onclick = () => {
      document.querySelector('.is-active').classList.remove('is-active');
      document.querySelector('[data-id="2"]').classList.add('is-active');
      history.pushState({}, '', st2);
      document.querySelector('#stage').innerHTML = `<form>${qHtml}<div class="rain-btn" id="submit">提交</div></form>`;
      document.querySelector('#stage #submit').onclick = () => { window.done2++; };
    };
  }, {
    st1, st2,
    navHtml: catalog(row(1, '自测', 'is-active') + row(2, '自测')),
    qHtml: problem(1, '地球的天然卫星是？', ['火星', '月球', '金星']),
  });
  // 不触发 urlchange，验证 iOS Safari 轮询自动感知 SPA 路由并显示小胶囊
  await view(p, 'mini').waitFor({ state: 'visible', timeout: 5000 });
  await click(p, 'mini');
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-ios-ds');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await until(p, '目录中没有后续待做的练习或自测', 10000);
  assert.equal(await p.evaluate(() => window.done2), 1);
});

test('无 GM 存储时自动降级 localStorage 保存偏好与本课记忆', async t => {
  const one = problem(1, '水的化学式是？', ['氧气', 'H<sub>2</sub>O', '二氧化碳']);
  const p = await iosFixture(t, exercise, `<form>${one}</form>`, { gmMode: 'none' });
  await click(p, 'mini');
  await click(p, 'diagnose');
  assert.match(await view(p, 'diagnosis').innerText(), /江畔 iOS 1\.5\.2 \(LS\)/);
  await click(p, 'read');
  await view(p, 'remember').check();
  await view(p, 'answers').fill('1B');
  await click(p, 'fill');
  await until(p, '预填结束');
  await p.reload({ waitUntil: 'load' });
  await click(p, 'mini');
  await click(p, 'read');
  assert.match(await view(p, 'stats').innerText(), /记忆命中 1/);
});

test('iOS 自测判错绝不跳过，持续纠错至回答正确后才切往下一节', async t => {
  const st1 = graph + '/self-test/401';
  const st2 = graph + '/self-test/402';
  const q1 = problem(1, '水的化学式是？', ['氧气', 'H<sub>2</sub>O', '二氧化碳']);
  const body = catalog(row('i1', '自测', 'is-active') + row('i2', '自测'))
    + `<main id="stage"><form>${q1}<div class="rain-btn" id="submit">提交</div></form></main>`;
  const p = await iosFixture(t, st1, body, { gmMode: 'gm4' });
  await p.evaluate(({ st2 }) => {
    window.iosTries = [];
    window.iosJumped = 0;
    window.__mockGM = req => {
      const msg = JSON.parse(req.data).messages[1].content;
      if (msg.includes('已排除错误答案：A、C')) return { status: 200, body: { choices: [{ message: { content: '<ans>1B</ans>' } }] } };
      if (msg.includes('已排除错误答案：A')) return { status: 200, body: { choices: [{ message: { content: '<ans>1C</ans>' } }] } };
      return { status: 200, body: { choices: [{ message: { content: '<ans>1A</ans>' } }] } };
    };
    document.querySelector('#submit').onclick = () => {
      const val = document.querySelector('#q1 input:checked')?.value;
      window.iosTries.push(val);
      const ok = val === '1';
      document.querySelector('#q1 .problem-answer-result-card')?.remove();
      document.querySelector('#q1').insertAdjacentHTML('beforeend',
        `<div class="problem-answer-result-card"><span class="${ok ? 'problem-answer-result-card__answer--success' : 'problem-answer-result-card__answer--danger'}">${ok ? '回答正确' : '回答错误'}</span></div>`);
    };
    document.querySelector('[data-id="i2"]').onclick = () => {
      window.iosJumped++;
      document.querySelector('.is-active').classList.remove('is-active');
      document.querySelector('[data-id="i2"]').classList.add('is-active');
      history.pushState({}, '', st2);
      document.querySelector('#stage').innerHTML = '<div class="el-empty"><p>暂无题目，请选择其它适合你的知识点</p></div>';
    };
  }, { st2 });
  await click(p, 'mini');
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-ios-retry');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await until(p, '目录中没有后续待做的练习或自测', 16000);
  assert.deepEqual(await p.evaluate(() => window.iosTries), ['0', '2', '1']);
  assert.equal(await p.evaluate(() => window.iosJumped), 1);
});

test('iOS Safari 综合判定界面其他区域的自测完成状态，零模型调用跳过已完成自测并续做下一节', async t => {
  const st1 = graph + '/self-test/301';
  const st2 = graph + '/self-test/302';
  const body = catalog(row('st1', '自测', 'is-active') + row('st2', '自测'))
    + `<header class="self-test-header" id="st-head"><span class="badge">已掌握</span><span class="pct">掌握度 100%</span></header>
       <main id="stage"><form>${problem(1, '已完成可重练题', ['甲', '乙'])}<div class="rain-btn" id="submit">提交</div></form></main>`;
  const p = await iosFixture(t, st1, body, { gmMode: 'gm4' });
  await p.evaluate(({ st2, q2 }) => {
    window.iosApiCalls = 0;
    window.st2Done = 0;
    window.__mockGM = () => {
      window.iosApiCalls++;
      return { status: 200, body: { choices: [{ message: { content: '<ans>1B</ans>' } }] } };
    };
    document.querySelector('[data-id="st2"]').onclick = () => {
      document.querySelector('.is-active').classList.remove('is-active');
      document.querySelector('[data-id="st2"]').classList.add('is-active');
      history.pushState({}, '', st2);
      document.querySelector('#st-head').innerHTML = '<span class="badge">未完成</span>';
      document.querySelector('#stage').innerHTML = `<form>${q2}<div class="rain-btn" id="submit">提交</div></form>`;
      document.querySelector('#stage #submit').onclick = () => { window.st2Done++; };
    };
  }, { st2, q2: problem(1, '地球的天然卫星是？', ['火星', '月球', '金星']) });
  await click(p, 'mini');
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-ios-smart');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await until(p, '目录中没有后续待做的练习或自测', 10000);
  assert.equal(await p.evaluate(() => window.iosApiCalls), 1);
  assert.equal(await p.evaluate(() => window.st2Done), 1);
});

test('iOS 三模式独立切换（混合/仅刷视频/仅做题）：仅刷视频零 API 干预，仅做题从视频页跳自测并持久化模式', async t => {
  const v1 = graph + '/video/701';
  const st1 = graph + '/self-test/702';
  const body = catalog(row('iv1', '视频', 'is-active') + row('is1', '自测') + row('iv2', '视频'))
    + `<main id="stage"><div class="learning-center-player"><video muted src="/fixture/1.webm" preload="auto"></video></div></main>`;
  const p = await iosFixture(t, v1, body, { gmMode: 'gm4' });
  await p.evaluate(({ st1, q1 }) => {
    window.iosVideoPlays = 0;
    window.iosIv2Clicks = 0;
    window.iosQuizSolved = 0;
    document.querySelector('video').addEventListener('play', () => window.iosVideoPlays++);
    window.__mockGM = () => ({ status: 200, body: { choices: [{ message: { content: '<ans>1B</ans>' } }] } });
    document.querySelector('[data-id="is1"]').onclick = () => {
      document.querySelector('.is-active')?.classList.remove('is-active');
      document.querySelector('[data-id="is1"]').classList.add('is-active');
      history.pushState({}, '', st1);
      document.querySelector('#stage').innerHTML = `<form>${q1}<div class="rain-btn" id="submit">提交</div></form>`;
      document.querySelector('#stage #submit').onclick = () => {
        window.iosQuizSolved++;
        document.querySelector('.problem-common').insertAdjacentHTML('beforeend',
          '<div class="problem-answer-result-card problem-answer-result-card__answer--success">回答正确</div>');
      };
    };
    document.querySelector('[data-id="iv2"]').onclick = () => { window.iosIv2Clicks++; };
  }, { st1, q1: problem(1, '水的化学式是？', ['氧气', 'H<sub>2</sub>O', '二氧化碳']) });

  await click(p, 'mini');
  // 1. 切到“仅刷视频”：隐藏 API 与刷题开关，窄屏无溢出
  await click(p, 'modeVideo');
  assert.equal(await view(p, 'apiBox').isVisible(), false);
  assert.equal(await view(p, 'autoQuizWrap').isVisible(), false);
  assert.match(await view(p, 'apiBadge').innerText(), /仅刷视频 · 本地零消耗/);
  const noOverflow = await p.locator(panel).evaluate(host => {
    const sec = host.shadowRoot.querySelector('section');
    return sec.scrollWidth <= sec.clientWidth + 1;
  });
  assert.equal(noOverflow, true, 'iOS 390px 窄屏三模式栏不应横向溢出');

  // 2. 切到“仅做题”：隐藏视频区，从视频页直接跳自测且绝不播视频
  await click(p, 'modeQuiz');
  assert.equal(await view(p, 'play').isVisible(), false);
  assert.equal(await view(p, 'practice').isVisible(), true);
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-ios-quiz');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await until(p, '目录中没有后续待做的练习或自测', 12000);
  assert.equal(await p.evaluate(() => window.iosVideoPlays), 0, 'iOS 仅做题绝不播放视频');
  assert.equal(await p.evaluate(() => window.iosIv2Clicks), 0, 'iOS 仅做题跳过后续视频项');
  assert.equal(await p.evaluate(() => window.iosQuizSolved), 1);

  // 3. 重新打开视频页验证异步 GM4 持久化“仅做题”模式
  await p.goto(origin + v1, { waitUntil: 'load' });
  await click(p, 'mini');
  assert.equal(await view(p, 'modeQuiz').getAttribute('aria-selected'), 'true');
  assert.equal(await view(p, 'play').isVisible(), false);
});

test('iOS 数字人视频（.digital-human-video-box.main-video + hide-video）可正常识别并 2 倍速播放', async t => {
  const dh1 = graph + '/video/811';
  const body = `<style>.hide-video video{display:none;}</style>`
    + catalog(row('id1', '视频', 'is-active'))
    + `<div class="learning-center-player digital-human">
         <div class="digital-human-video-multiple-box">
           <div class="digital-human-video-box main-video use-canvas-play hide-video" style="width:360px;height:210px">
             <video id="iosDhMain" muted preload="auto" src="/fixture/1.webm"></video>
             <canvas class="canvas-element" width="360" height="210"></canvas>
           </div>
           <div class="digital-human-video-box other-video" style="width:360px;height:210px">
             <video id="iosDhOther" muted preload="auto" src="/fixture/2.webm"></video>
           </div>
         </div>
         <div class="media-controls-box"><div class="rate-config-box">
           <div class="rate-config-item" data-r="2">2x</div>
           <div class="rate-config-item active" data-r="1">1x</div>
         </div></div>
       </div>`;
  const p = await iosFixture(t, dh1, body, { gmMode: 'sync' });
  await p.evaluate(() => {
    window.iosDhPlayed = 0;
    window.iosDhOther = 0;
    const v = document.querySelector('#iosDhMain');
    v.addEventListener('play', () => window.iosDhPlayed++);
    document.querySelector('#iosDhOther').addEventListener('play', () => window.iosDhOther++);
    document.querySelectorAll('.rate-config-item').forEach(el => {
      el.addEventListener('click', () => { v.playbackRate = Number(el.dataset.r); el.classList.add('active'); });
    });
  });
  await click(p, 'mini');
  await click(p, 'modeVideo');
  await view(p, 'speed').selectOption('2');
  await click(p, 'toggle');
  await until(p, '目录中没有后续可播放的视频', 10000);
  assert.ok(await p.evaluate(() => window.iosDhPlayed >= 1));
  assert.equal(await p.evaluate(() => window.iosDhOther), 0);
  assert.equal(await p.locator('#iosDhMain').evaluate(v => v.playbackRate), 2);
});

test('iOS 实时检测视频意外暂停并自动点击播放按钮续播', async t => {
  const p = await iosFixture(t, videoPage, catalog(row('ip1', '视频', 'is-active')) + `<div class="xt_video_player_container">
    <div class="xt_video_player_wrap">
      <video id="iosPauseV" muted preload="auto" src="/fixture/1.webm"></video>
      <div class="xt_video_player_big_play_btn" id="iosBigPlay" style="display:none;width:64px;height:64px">▶</div>
    </div>
  </div>`, { gmMode: 'sync' });
  await p.evaluate(() => {
    window.iosBigPlayClicks = 0;
    const v = document.querySelector('#iosPauseV');
    const btn = document.querySelector('#iosBigPlay');
    btn.onclick = () => { window.iosBigPlayClicks++; btn.style.display = 'none'; v.play(); };
    window.triggerPause = () => { v.pause(); btn.style.display = 'block'; };
  });
  await click(p, 'mini');
  await click(p, 'toggle');
  await until(p, '正在连播');
  await p.evaluate(() => window.triggerPause());
  await p.waitForFunction(() => window.iosBigPlayClicks >= 1 && !document.querySelector('#iosPauseV').paused, null, { timeout: 6000 });
  assert.ok(await p.evaluate(() => window.iosBigPlayClicks >= 1));
});

test('iOS 判断题选项自带 icon-cu-xuanzhong/icon-cu-cha 图标时不误判为错题，直接跳下一节', async t => {
  const st1 = graph + '/self-test/911';
  const st2 = graph + '/self-test/912';
  const qHtml = `<div id="ij1" class="problem-common"><section class="problem-common__main">
    <div class="problem-common__title"><div class="item-type">1. 判断题</div></div>
    <div class="problem-common__body"><div class="problem-common__body-content"><p>扩张型国防通常实行霸权政策。</p></div></div>
    <ul class="problem-common__options">
      <li><label class="problem-options__radio option-item" data-k="true"><input type="radio" name="ij1" value="true">
        <div class="radioInput option-item__label"><i class="iconfont icon-cu-xuanzhong"></i></div><span class="option-item__text">正确</span></label></li>
      <li><label class="problem-options__radio option-item" data-k="false"><input type="radio" name="ij1" value="false">
        <div class="radioInput option-item__label"><i class="iconfont icon-cu-cha"></i></div><span class="option-item__text">错误</span></label></li>
    </ul></section></div>`;
  const body = catalog(row('ij1', '自测', 'is-active') + row('ij2', '自测'))
    + `<main id="stage">${qHtml}<div class="rain-btn" id="submit">提交</div></main>`;
  const p = await iosFixture(t, st1, body, { gmMode: 'gm4' });
  await p.evaluate(({ st2 }) => {
    window.iosJudgeJumped = 0;
    window.__mockGM = () => ({ status: 200, body: { choices: [{ message: { content: '<ans>1A</ans>' } }] } });
    document.querySelector('#submit').onclick = () => {
      const root = document.querySelector('.problem-common');
      root.querySelector('[data-k="true"]').classList.add('success');
      root.querySelectorAll('input').forEach(i => { i.disabled = true; });
      root.insertAdjacentHTML('beforeend', '<div class="problem-explain"><div class="problem-answer-result"><i class="iconfont icon-cu-xuanzhong success"></i>回答正确</div></div>');
    };
    document.querySelector('[data-id="ij2"]').onclick = () => {
      window.iosJudgeJumped++;
      document.querySelector('.is-active')?.classList.remove('is-active');
      document.querySelector('[data-id="ij2"]').classList.add('is-active');
      history.pushState({}, '', st2);
      document.querySelector('#stage').innerHTML = '<div class="el-empty"><p>暂无题目，请选择其它适合你的知识点</p></div>';
    };
  }, { st2 });
  await click(p, 'mini');
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-ios-judge');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await until(p, '目录中没有后续待做的练习或自测', 12000);
  assert.equal(await p.evaluate(() => window.iosJudgeJumped), 1);
});
