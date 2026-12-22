'use strict';
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const code = fs.readFileSync(path.join(__dirname, '..', 'changjiang.user.js'), 'utf8');
const clip = fs.readFileSync(path.join(__dirname, 'clip.webm'));
const origin = 'https://changjiang.yuketang.cn';
const graph = '/ai-workspace/lms-graph/123';
const videoPage = graph + '/video/1';
const exercise = graph + '/exercise/801';
const panel = '#jiangpan-study';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const view = (p, id) => p.locator(panel + ' #' + id);
const status = p => view(p, 'status').textContent();
const click = (p, id) => view(p, id).click();
const until = (p, match) => p.locator(panel + ' #status').filter({ hasText: match }).waitFor({ state:'visible' });
const html = body => `<!doctype html><html lang="zh"><meta charset="utf-8"><style>
 body{font:16px "Microsoft YaHei";margin:20px;color:#193434;background:#f1f4f7}
 label,.option-item{display:block}video{width:420px;height:240px;background:#111}
 i{display:inline-block;width:20px;height:20px} .problem-common{padding:8px}
 iframe{width:720px;height:680px;border:0} .is-active{color:green}
 </style><body><script>
    window.clicked = [];
    window.submits = 0;
    document.addEventListener('submit', e => { window.submits++; e.preventDefault() });
    document.addEventListener('click', e => {
      const item = e.target.closest('[data-id],#next,#previous,.nav-next,#submit');
      if (item) window.clicked.push(item.dataset.id || item.id || item.className);
    });
 </script>${body}</body></html>`;
const media = (id = 1) => `<div class="learning-space-video"><div class="learning-center-player"><video muted preload="auto" src="/fixture/${id}.webm" controls></video></div></div>`;
const row = (id, tag = '视频', extra = '', icon = '') => `<div class="nav-item-leaf-box"><div class="leaf-item ${extra}" data-id="${id}"><div class="leaf-item-left"><span class="leaf-item-tag">${tag}</span><span class="leaf-item-title">视频 ${id}</span></div><div class="leaf-item-status">${icon}</div></div></div>`;
const active = row(1, '视频', 'is-active');
const catalog = list => `<nav class="learning-space-student-chapter-nav"><div class="nav-list">${list}</div></nav>`;
const arrows = disabled => `<div class="learning-space-control-unit"><div class="control-left"><span class="unit-title">视频 1</span></div><div class="control-right"><i id="previous" class="unit-arrow"></i><i id="next" class="unit-arrow arrow-reverse ${disabled ? 'is-disable' : ''}"></i></div></div>`;
let browser;
before(async () => {
  browser = await chromium.launch(process.env.BROWSER_BIN
    ? {executablePath:process.env.BROWSER_BIN} : {channel:process.env.BROWSER_CHANNEL || 'msedge'});
});
after(async () => { await browser?.close(); });

async function fixture(t, url, body, more = {}, config = {}) {
  const context = await browser.newContext({viewport:{width:1100,height:780}, serviceWorkers:'block', ...config});
  const errors = [], network = [];
  const routes = {[url.split('?')[0]]:body, ...more};
  await context.route('**/*', r => {
    const u = new URL(r.request().url());
    if (u.origin === origin && r.request().method() === 'GET') {
      if (/^\/fixture\/\d+\.webm$/.test(u.pathname)) return r.fulfill({contentType:'video/webm', body:clip});
      if (u.pathname in routes) return r.fulfill({contentType:'text/html; charset=utf-8', body:html(routes[u.pathname])});
    }
    network.push(r.request().method() + ' ' + u.origin + u.pathname);
    return r.abort();
  });
  // 隔离测试页只实现油猴的两个存储函数。用浏览器真实 HTMLMediaElement 播放本地样片。
  await context.addInitScript({ content: `
    window.GM_getValue = (key, def) => JSON.parse(localStorage.getItem('tm:'+key) || 'null') ?? def;
    window.GM_setValue = (key, value) => localStorage.setItem('tm:'+key, JSON.stringify(value));
    window.gmRequests = [];
    window.GM_xmlhttpRequest = details => {
      window.gmRequests.push({ method: details.method, url: details.url, headers: details.headers, data: details.data });
      setTimeout(() => {
        if (typeof window.__mockGM === 'function') {
          try {
            const out = window.__mockGM(details);
            if (out?.error) details.onerror?.(out.error);
            else details.onload?.({ status: out?.status ?? 200, responseText: typeof out?.body === 'string' ? out.body : JSON.stringify(out?.body ?? {}) });
          } catch (e) { details.onerror?.(e); }
        } else {
          details.onerror?.(new Error('unmocked GM_xmlhttpRequest'));
        }
      }, 15);
    };
    window.onurlchange = null;
    document.addEventListener("DOMContentLoaded", () => { ${code}\n });
  `});
  const p = await context.newPage();
  p.setDefaultTimeout(6200);
  p.on('pageerror', e => errors.push(e.message));
  if (process.env.TRACE) {
    p.on('console',msg=>console.log('BROWSER',msg.text()));
    p.on('pageerror',e=>console.log('PAGE ERROR',e.stack));
  }
  t.after(async () => {
    await context.close();
    assert.deepEqual(network, [], '不应有测试页面和本地视频之外的请求');
    assert.deepEqual(errors, [], '浏览器运行时错误');
  });
  await p.goto(origin + url, {waitUntil:'load'});
  return p;
}
const clicks = p => p.evaluate(() => window.clicked);
const start = async p => { await view(p, 'speed').selectOption('2'); await click(p, 'toggle'); };
const mediaReady = p => p.waitForFunction(() => document.querySelector('video')?.readyState >= 2);

test('作用域和元数据只允许本站学生功能，无未授权凭据读取或表单直提', () => {
  assert.equal(code.match(/@match/g).length, 1);
  assert.match(code, /@match\s+https:\/\/changjiang\.yuketang\.cn\/\*/);
  assert.match(code, /@grant\s+window\.onurlchange/);
  assert.match(code, /@grant\s+GM_xmlhttpRequest/);
  assert.match(code, /@connect\s+\*/);
  assert.doesNotMatch(code, /@require|document\.cookie|\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|\.currentTime\s*=|visibilityState|\.submit\(|unsafeWindow|\.requestSubmit\(/);
});
test('真实视频结束只切一次，跨过作业、已完成和未解锁视频', async t => {
  const tree = catalog(active + row(2,'作业') + row(3,'视频','','<i class="icon-suoding"></i>')
    + row(4,'视频','','<i class="icon-yuanquangou"></i>') + row(5,'片段') + row(6));
  const p = await fixture(t, videoPage, tree + media() + arrows(false) + '<div class="nav-footer"><div class="nav-next">下一个知识点</div></div>');
  await mediaReady(p);
  assert.equal(await p.locator('video').evaluate(v=>v.paused), true);
  await start(p);
  await until(p, '正在连播');
  assert.equal(await p.locator('video').evaluate(v=>v.playbackRate), 2);
  await until(p, '本节已播完');
  await p.locator('video').evaluate(v=>v.dispatchEvent(new Event('ended')));
  await p.waitForFunction(()=>window.clicked.length > 0);
  await wait(500);
  assert.deepEqual(await clicks(p), ['5']);
});
test('同一播放器更换地址和源，自动续播且末节停止', async t => {
  const p = await fixture(t, videoPage, catalog(active + row(2)) + media() + arrows(true));
  await p.evaluate(() => {
    const next = document.querySelector('[data-id="2"]');
    next.onclick=()=>{
      document.querySelector('.is-active').classList.remove('is-active');
      next.classList.add('is-active');
      history.pushState({}, '', '/ai-workspace/lms-graph/123/video/2');
      setTimeout(()=>{document.querySelector('video').src='/fixture/2.webm'}, 310);
    };
  });
  await start(p);
  await p.waitForFunction(()=>location.pathname.endsWith('/video/2'));
  await p.waitForFunction(()=>document.querySelector('video').currentSrc.includes('2.webm') && !document.querySelector('video').paused);
  await until(p, '没有后续');
  assert.deepEqual(await clicks(p), ['2']);
  assert.equal(await view(p,'toggle').innerText(), '开始连播');
});
test('关闭暂停自动续播时手动暂停不会被强制恢复，停用会取消待切节动作', async t => {
  const p = await fixture(t, videoPage, catalog(active + row(2)) + media());
  await mediaReady(p);
  await view(p, 'autoResume').uncheck();
  await click(p,'toggle');
  await until(p,'正在连播');
  await p.locator('video').evaluate(v=>v.pause());
  await wait(1750);
  assert.equal(await p.locator('video').evaluate(v=>v.paused),true);
  assert.match(await status(p),/暂停/);
  await p.locator('video').evaluate(v => v.play());
  await until(p,'本节已播完');
  await click(p,'toggle');
  await wait(1550);
  assert.deepEqual(await clicks(p),[]);
});
test('网站自己切节时，旧的延迟回调不会多跳一次', async t => {
  const p = await fixture(t, videoPage, catalog(active + row(2) + row(3)) + media());
  await p.evaluate(()=>{
    document.querySelector('video').addEventListener('ended', () => {
      history.pushState({}, '', '/ai-workspace/lms-graph/123/video/2');
      document.querySelector('.is-active').classList.remove('is-active');
      document.querySelector('[data-id="2"]').classList.add('is-active');
      document.querySelector('video').src='/fixture/2.webm';
    }, {once:true});
  });
  await start(p);
  await p.waitForFunction(()=>document.querySelector('video').currentSrc.includes('2.webm') && !document.querySelector('video').paused);
  await until(p,'本节已播完');
  assert.deepEqual(await clicks(p),[]);
  await p.waitForFunction(()=>window.clicked.length);
  assert.deepEqual(await clicks(p),['3']);
});
test('展开下一章后再选择视频，不跨过折叠目录', async t => {
  const p = await fixture(t, videoPage, catalog(active + '<div class="nav-item-title"><i class="expand-icon icon-jiantoudan-xiangxia"></i></div><div id="later"></div>' + row(4)) + media());
  await p.evaluate(r=>{
    const el=document.querySelector('.nav-item-title');
    el.onclick=()=>{el.classList.add('is-expand'); document.querySelector('#later').innerHTML=r};
  }, row(2,'自测')+row(3));
  await start(p);
  await p.waitForFunction(()=>window.clicked.length);
  assert.deepEqual(await clicks(p),['3']);
});
test('下一单元控件按实际禁用类识别，禁止点击上一单元', async t => {
  const p = await fixture(t, videoPage, media() + arrows(true));
  await start(p);
  await until(p, '本单元已播完');
  assert.deepEqual(await clicks(p),[]);
  await p.locator('#next').evaluate(e=>e.classList.remove('is-disable'));
  await click(p,'toggle');
  await p.waitForFunction(()=>window.clicked.length);
  assert.deepEqual(await clicks(p),['next']);
});
test('目录启动适配同源内嵌旧版 studycontent，跳过非视频', async t => {
  const path = '/pro/lms/sku/123/studycontent';
  const p = await fixture(t,'/v2/web/studentLog/123',`<iframe src="${path}"></iframe>`,{
    [path]:`<div class="study-content__container">
    <div class="leaf-detail" data-id="1"><i class="icon--zuoye"></i></div>
    <div class="leaf-detail leaf-detail-disable" data-id="2"><i class="icon--shipin"></i></div>
    <div class="leaf-detail" data-id="3"><div class="leaf-title"><span class="unit-tag">视频</span></div></div></div>`,
  });
  await click(p, 'toggle');
  const child = p.frames()[1];
  await child.waitForFunction(()=>window.clicked.length);
  assert.deepEqual(await clicks(child),['3']);
  assert.equal(await p.locator(panel).count(),1);
  assert.equal(await child.locator(panel).count(),0);
});
test('浏览器阻止自动播放时给出反馈，允许用户重试', async t => {
  const p=await fixture(t,videoPage,media());
  await p.locator('video').evaluate(v=>{v.play=()=>Promise.reject(new DOMException('blocked','NotAllowedError'))});
  await start(p);
  await until(p,'限制自动播放');
  assert.equal(await view(p,'toggle').innerText(),'开始连播');
  await p.locator('video').evaluate(v=>{delete v.play;v.muted=false});
  await view(p,'mute').check();
  await click(p,'toggle');
  await until(p,'正在连播');
  assert.equal(await p.locator('video').evaluate(v=>v.muted),true);
});
test('交互提示出现后停止等待，无模拟确认点击',async t=>{
  const p=await fixture(t,videoPage,catalog(active+row(2))+media());
  await start(p);
  await until(p,'本节已播完');
  await p.evaluate(()=>{document.body.insertAdjacentHTML('beforeend','<div class="el-dialog"><button id="submit">继续</button></div>')});
  await until(p,'请先处理');
  assert.deepEqual(await clicks(p),[]);
});
// 使用公开前端组件的类名和自行编写的样题，不使用账号或站点数据。
function problem(no, stem, values, type = '单选题', attributes = '') {
  const ctl = type === '多选题' ? 'checkbox' : 'radio';
  return `<article id="q${no}" class="problem-component problem-common homework">
    <section class="problem-common__main">
      <div class="problem-common__title"><div class="item-type">${no}. ${type}</div></div>
      <div class="problem-common__body"><div class="problem-common__body-content"><p>${stem}</p></div></div>
      <ul class="problem-common__options">${values.map((v,i)=>`<li>
        <label class="el-${ctl} option-item problem-options__${ctl}">
          <input type="${ctl}" name="choice${no}" value="${i}" ${attributes}>
          <span class="option-item__label">${String.fromCharCode(65+i)}</span><span class="option-item__text">${v}</span>
        </label></li>`).join('')}</ul>
    </section></article>`;
}
const one = problem(1,'水的化学式是？',['氧气','H<sub>2</sub>O','二氧化碳']);
const repeat = problem(2,'水的化学式是？',['二氧化碳','氧气','H<sub>2</sub>O']);
const many = problem(3,'下列哪些是偶数？',['2','3','4','5'],'多选题');
const judge = problem(4,'所有的质数都是奇数。',['正确','错误'],'判断题');
const blank = '<span class="blank-area"><input class="blank-item-dynamic blank-input" type="text"></span>';
const fill = problem(5,'四季中，春天之后依次是'+blank+'、'+blank+'和冬天。',[],'填空题');
const exerciseBody = `<form>${one+repeat+many+judge+fill}<button id="submit">提交</button></form>`;
const read = async p=>{await click(p,'read'); await view(p,'work').waitFor({state:'visible'})};
const answer = async (p,s)=>{await view(p,'answers').fill(s);await click(p,'fill')};
const selected = p=>p.evaluate(()=>Array.from(document.querySelectorAll('.option-item input:checked')).map(el=>el.name+'='+el.value));
const safety = async p=>assert.deepEqual(await p.evaluate(()=>[window.submits, window.clicked]),[0,[]]);

test('同源嵌入的练习：去重、乱序回填、单多选、判断、填空及零提交', async t=>{
  const framePath='/v2/web/iframe-exercise/123/801';
  const p=await fixture(t,exercise,`<iframe class="exercise-iframe" id="iframeExerciseId" src="${framePath}"></iframe>`,{[framePath]:exerciseBody});
  await read(p);
  const frame=p.frames()[1];
  assert.match(await view(p,'stats').innerText(), /共 5 题.*合并重复 1/);
  const prompt=await view(p,'prompt').inputValue();
  assert.equal(prompt.match(/水的/g).length,1);
  assert.match(prompt,/H_\{2\}O/);
  assert.match(prompt,/2多.*偶数/);
  assert.match(prompt,/3判.*质数/);
  assert.match(prompt,/4填.*___.*___/);
  assert.doesNotMatch(prompt,/html|提交|choice|checkbox|<p>|https:/);
  await answer(p,'1B\n2AC\n3B\n4=夏天|秋天');
  await until(p,'预填结束');
  assert.deepEqual(await selected(frame),['choice1=1','choice2=2','choice3=0','choice3=2','choice4=1']);
  assert.deepEqual(await frame.locator('.blank-input').evaluateAll(inputs=>inputs.map(e=>e.value)),['夏天','秋天']);
  assert.match(await view(p,'note').innerText(),/已预填 5 题，未确认 0 题/);
  await safety(p);
  await safety(frame);
});
test('已选、锁定、图片、隐藏、投票、选项缺失与重复选项不进入提示词',async t=>{
  const p=await fixture(t,exercise,one+repeat+problem(3,'不可编辑',['甲','乙'],'单选题','disabled')
    + problem(4,'请看图<img alt="不可靠说明">',['甲','乙']) + problem(5,'图形选项',['甲','<canvas></canvas>'])
    + problem(6,'重复选项',['甲','甲']) + problem(7,'不完整',['甲','乙']).replace('option-item__text','missing')
    + '<div hidden>'+many+'</div>' + problem(9,'投票',['喜欢','不喜欢'],'投票题')
    + '<div class="problem-explain">泄漏数据</div>');
  await p.locator('#q1 input').first().check();
  await read(p);
  const prompt=await view(p,'prompt').inputValue();
  assert.match(prompt,/水的化学式/);
  assert.doesNotMatch(prompt,/不可编辑|看图|图形|重复|不完整|偶数|喜欢|泄漏/);
  assert.match(await view(p,'stats').innerText(),/已答或锁定 2，需手动 5/);
  await answer(p,'1C');
  await until(p,'预填结束');
  assert.deepEqual(await selected(p),['choice1=0','choice2=2']);
});
test('校验失败时整批不填写，读题后被手工改动也不会覆盖',async t=>{
  const p=await fixture(t,exercise,exerciseBody);
  await read(p);
  for(const bad of ['1Z','1AC','1B\n2AAC','1B\n4=只有一空','1A\n1B','5C','答案：B']){
    await answer(p,bad);
    assert.ok(await view(p,'note').innerText());
    assert.deepEqual(await selected(p),[]);
  }
  await p.locator('#q3 input').first().check();
  await answer(p,'1B\n2AC');
  assert.match(await view(p,'note').innerText(),/重新读取/);
  assert.deepEqual(await selected(p),['choice3=0']);
  await safety(p);
});
test('选项引用及词序不同的题保持分开，公式文本只保留一次',async t=>{
  const m = '<span class="MathJax">重复的渲染片段</span><script type="math/tex">x^2+1</script>';
  const p=await fixture(t,graph+'/self-test/22',problem(1,'选择正确结果',['甲','乙','以上皆是'])+
    problem(2,'选择正确结果',['乙','甲','以上皆是'])+problem(3,'当 x=1 时 '+m+' 等于？',['1','2','3'])+
    problem(4,'数值<img data-latex="2^3">等于？',['6','8'])+problem(5,'不可识别<svg></svg>',['甲','乙']));
  await read(p);
  const prompt=await view(p,'prompt').inputValue();
  assert.equal(prompt.match(/选择正确结果/g).length,2);
  assert.match(prompt,/\$x\^2\+1\$/);
  assert.match(prompt,/\$2\^3\$/);
  assert.doesNotMatch(prompt,/重复的渲染片段|不可识别/);
  await answer(p,'1?\n2？\n3B\n4B');
  await until(p,'预填结束');
  assert.deepEqual(await selected(p),['choice3=1','choice4=1']);
});
test('勾选才保存，重开同课程按选项内容匹配，隔离其它课程且可清除',async t=>{
  const another=graph+'/exercise/802', different='/ai-workspace/lms-graph/999/exercise/802';
  const p=await fixture(t,exercise,one,{[another]:repeat,[different]:repeat});
  await read(p);
  await view(p,'remember').check();
  await answer(p,'1B');
  await until(p,'预填结束');
  const raw=await p.evaluate(()=>localStorage.getItem('tm:practice-v1:123'));
  assert.ok(raw && !/水的|氧气|H_|乙/.test(raw));
  await p.goto(origin+another);
  await read(p);
  assert.match(await view(p,'stats').innerText(),/记忆命中 1/);
  assert.equal(await view(p,'prompt').inputValue(),'');
  await click(p,'fill');
  await until(p,'预填结束');
  assert.deepEqual(await selected(p),['choice2=2']);
  await p.goto(origin+different);
  await read(p);
  assert.match(await view(p,'stats').innerText(),/记忆命中 0/);
  await p.goto(origin+another);
  p.once('dialog',dialog=>dialog.accept());
  await click(p,'forget');
  await read(p);
  assert.match(await view(p,'stats').innerText(),/记忆命中 0/);
  assert.equal(await p.evaluate(()=>localStorage.getItem('tm:practice-v1:123')),'{}');
});
test('离开学习页、考试、教师及直播路径均无操作面板',async t=>{
  const p=await fixture(t,videoPage,media());
  await start(p);
  for(const url of [graph+'/quiz/23','/pro/lms/sku/123/exam/90','/v2/web/cloud/teacher/exercise/123/5/3','/ai-workspace/','/web']){
    await p.evaluate(url=>{history.pushState({},'',url);window.dispatchEvent(new PopStateEvent('popstate'))},url);
    await p.locator(panel).waitFor({state:'hidden'});
    await wait(170);
    assert.equal(await p.locator(panel).isVisible(),false);
  }
  assert.deepEqual(await clicks(p),[]);
});
test('整页跳转使用一次性标记，下一节播放后刷新不会重新启动',async t=>{
  const target=graph+'/video/2';
  const p=await fixture(t,videoPage,catalog(active+row(2))+media(),{
    [target]:catalog(row(1)+row(2,'视频','is-active'))+media(2)
  });
  await p.locator('[data-id="2"]').evaluate((el,next)=>{el.onclick=()=>location.assign(next)},target);
  await start(p);
  await p.waitForURL(origin+target);
  await until(p,'正在连播');
  assert.equal(await view(p,'speed').inputValue(),'2');
  assert.equal(await p.evaluate(()=>sessionStorage.getItem('jiangpan-study:next')),null);
  await p.reload();
  await until(p,'准备连播');
  assert.equal(await p.locator('video').evaluate(v=>v.paused),true);
});
test('面板适配窄屏和深色模式，支持键盘收起、复原与状态诊断',async t=>{
  const p=await fixture(t,videoPage+'?private=not-for-diagnosis',catalog(active+row(2))+arrows(false)+media(),{},
    {viewport:{width:375,height:560},reducedMotion:'reduce'});
  await mediaReady(p);
  const measure=async()=>{
    const info=await p.locator(panel+' section').evaluate(el=>{
      const box=el.getBoundingClientRect();
      return [box.left>=0,box.right<=innerWidth,box.top>=0,box.bottom<=innerHeight,el.scrollWidth<=el.clientWidth+1];
    });
    assert.deepEqual(info,[true,true,true,true,true]);
  };
  await measure();
  if(process.env.SAMPLE_DIR) await p.locator(panel).screenshot({path:path.join(process.env.SAMPLE_DIR,'video.png')});
  await view(p,'toggle').focus();
  await p.keyboard.press('Escape');
  assert.ok(await view(p,'mini').isVisible());
  await p.keyboard.press('Enter');
  assert.ok(await view(p,'toggle').isVisible());
  await click(p,'diagnose');
  const data=await view(p,'diagnosis').innerText();
  assert.match(data,/视频 1.*目录项 2.*当前项 1/);
  assert.doesNotMatch(data,/private|123|https|not-for/);
  await p.emulateMedia({colorScheme:'dark'});
  await p.setViewportSize({width:680,height:345});
  await measure();
  if(process.env.SAMPLE_DIR) await p.locator(panel).screenshot({path:path.join(process.env.SAMPLE_DIR,'dark.png')});
});
test('离线用量样本，十道自编选择题含两组重复',async t=>{
  const examples=[
    ['我国最长的河流是？',['黄河','长江','珠江','淮河']],
    ['下列哪些数是质数？',['2','3','4','9'],'多选题'],
    ['一个三角形的内角和为多少度？',['90','120','180','360']],
    ['水在标准大气压下的沸点是多少摄氏度？',['0','50','100','150']],
    ['我国最长的河流是？',['淮河','珠江','黄河','长江']],
    ['光合作用消耗的气体主要是？',['氧气','氮气','二氧化碳','氢气']],
    ['下列哪些是常见的输入设备？',['鼠标','打印机','键盘','音箱'],'多选题'],
    ['二进制数 101 对应的十进制数是？',['3','4','5','6']],
    ['下列哪些数是质数？',['4','9','3','2'],'多选题'],
    ['抽取一个标准六面骰子的点数，出现偶数的概率为？',['1/3','1/2','2/3','5/6']]
  ];
  const parts=examples.map((args,i)=>problem(i+1,...args));
  const p=await fixture(t,exercise,parts.join(''));
  await read(p);
  assert.match(await view(p,'stats').innerText(),/共 10 题.*合并重复 2/);
  const packed=await view(p,'prompt').inputValue();
  const [prefix]=packed.split('\n');
  assert.equal(packed.split('\n').length,17);
  const line=([stem,opts,type],i)=> (i+1)+(type?'多':'单')+' '+stem+'\n'+opts.map((s,j)=>String.fromCharCode(65+j)+s).join(' ');
  const lines=examples.map(line);
  const metrics={
    html:[prefix,...parts].join('\n'),
    single:examples.map(item=>['只答选项字母',line(item,0).slice(1)].join('\n')),
    together:[prefix,...lines].join('\n'),
    packed,
  };
  if(process.env.SAMPLE_DIR){
    fs.writeFileSync(path.join(process.env.SAMPLE_DIR,'sample.json'),JSON.stringify(metrics,null,2));
    await p.locator(panel).screenshot({path:path.join(process.env.SAMPLE_DIR,'questions.png')});
  }
  await view(p,'remember').check();
  await answer(p,'1B\n2AB\n3C\n4C\n5C\n6AC\n7C\n8B');
  await until(p,'预填结束');
  assert.match(await view(p,'note').innerText(),/已预填 10 题，未确认 0 题/);
  await p.reload();
  await read(p);
  assert.equal(await view(p,'prompt').inputValue(),'');
  assert.match(await view(p,'stats').innerText(),/记忆命中 8/);
  await safety(p);
});
test('网页先更新目录高亮，慢于结束延时才换源，不得越过第二节',async t=>{
  const p=await fixture(t,videoPage,catalog(active+row(2)+row(3))+media()+arrows(false));
  await p.evaluate(()=>{
    const v=document.querySelector('video');
    v.addEventListener('ended',()=>{
      setTimeout(()=>{
        document.querySelector('.is-active').classList.remove('is-active');
        document.querySelector('[data-id="2"]').classList.add('is-active');
        document.querySelector('.unit-title').textContent='视频 2';
      },100);
      setTimeout(()=>{v.src='/fixture/2.webm'},2100);
    }, {once:true});
  });
  await start(p);
  await p.waitForFunction(()=>document.querySelector('video').currentSrc.includes('2.webm') && !document.querySelector('video').paused);
  assert.deepEqual(await clicks(p),[]);
  await p.waitForFunction(()=>window.clicked.length);
  assert.deepEqual(await clicks(p),['3']);
});
test('同路径切换视频源的播放控件与已完成状态互不干扰',async t=>{
  const p=await fixture(t,videoPage,catalog(active+row(2,'视频','','<i class="icon-yuanquangou"></i>')+row(3))+media());
  await view(p,'skip').uncheck();
  await p.locator('[data-id="2"]').evaluate(el=>{
    el.onclick=()=>{
      document.querySelector('.is-active').classList.remove('is-active');
      el.classList.add('is-active');
      document.querySelector('video').src='/fixture/2.webm';
    };
  });
  await start(p);
  await p.waitForFunction(()=>document.querySelector('video').currentSrc.includes('2.webm') && !document.querySelector('video').paused);
  await p.waitForFunction(()=>window.clicked.length===2);
  assert.deepEqual(await clicks(p),['2','3']);
});
test('多个视频取课程播放器，进入其他课程后需重新启用',async t=>{
  const p=await fixture(t,videoPage,media()+'<div class="comment-item"><video id="demo" muted src="/fixture/8.webm" style="width:600px;height:380px"></video></div>');
  await mediaReady(p);
  await click(p,'toggle');
  await until(p,'正在连播');
  assert.equal(await p.locator('#demo').evaluate(v=>v.paused),true);
  await p.evaluate(()=>{
    history.pushState({},'','/ai-workspace/lms-graph/456/video/27');
    document.querySelector('video').src='/fixture/27.webm';
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await until(p,'准备连播');
  assert.equal(await p.locator('video').first().evaluate(v=>v.paused),true);
});
test('同页面读题后练习已换题且题号相同，旧答案不预填',async t=>{
  const p=await fixture(t,exercise,one);
  await read(p);
  await p.locator('#q1 .problem-common__body-content p').evaluate(el=>{el.textContent='下列气体中支持呼吸的是？'});
  await answer(p,'1B');
  assert.match(await view(p,'note').innerText(),/重新读取/);
  assert.deepEqual(await selected(p),[]);
});
test('无原生输入的新式选项按题型文字识别并可回填',async t=>{
  const modern=(no,stem,values,type)=>`<article id="m${no}" class="problem-common modern">
    <div class="item-type">${no}. ${type}</div>
    <div class="problem-common__body"><div class="problem-common__body-content"><p>${stem}</p></div></div>
    <ul class="problem-common__options">${values.map((v,i)=>`<li class="option-item" data-choice="${no}:${i}">
      <span class="option-item__label">${String.fromCharCode(65+i)}</span>
      <span class="${type==='多选题'?'checkboxInput':'radioInput'}"></span>
      <span class="option-item__text">${v}</span></li>`).join('')}</ul></article>`;
  const body=modern(1,'水的化学式是？',['氧气','H<sub>2</sub>O','二氧化碳'],'单选题')
    +modern(2,'哪些是偶数？',['2','3','4','5'],'多选题')
    +modern(3,'所有的质数都是奇数。',['正确','错误'],'判断题')
    +`<script>document.addEventListener('click',e=>{const o=e.target.closest('.modern .option-item');if(!o)return;
      const q=o.closest('.modern'),multi=!!q.querySelector('.checkboxInput');
      q.querySelectorAll('.option-item').forEach(x=>multi?(x===o&&x.classList.toggle('is-checked')):x.classList.toggle('is-checked',x===o));
    });</script>`;
  const p=await fixture(t,exercise,body);
  await read(p);
  assert.match(await view(p,'stats').innerText(),/共 3 题，已答或锁定 0，需手动 0/);
  assert.match(await view(p,'prompt').inputValue(),/2多.*哪些是偶数/);
  await answer(p,'1B\n2AC\n3B');
  await until(p,'预填结束');
  assert.deepEqual(await p.locator('.option-item.is-checked').evaluateAll(els=>els.map(el=>el.dataset.choice)),['1:1','2:0','2:2','3:1']);
  assert.match(await view(p,'note').innerText(),/已预填 3 题，未确认 0 题/);
  await safety(p);
});
test('题型文字与选项控件类型矛盾时跳过，纯容器选项可按题型识别',async t=>{
  const plain=(no,stem,values,type)=>`<article id="p${no}" class="problem-common plain">
    <div class="item-type">${no}. ${type}</div>
    <div class="problem-common__body"><div class="problem-common__body-content"><p>${stem}</p></div></div>
    <ul class="problem-common__options">${values.map((v,i)=>`<li class="option-item" data-choice="${no}:${i}">
      <span class="option-item__label">${String.fromCharCode(65+i)}</span>
      <span class="option-item__text">${v}</span></li>`).join('')}</ul></article>`;
  const badSingle=problem(1,'控件矛盾单选',['甲','乙'],'多选题').replace('1. 多选题','1. 单选题');
  const badMulti=problem(2,'控件矛盾多选',['甲','乙'],'单选题').replace('2. 单选题','2. 多选题');
  const body=badSingle+badMulti+plain(3,'地球的天然卫星是？',['月球','火星'],'单选题')
    +`<script>document.addEventListener('click',e=>{const o=e.target.closest('.plain .option-item');if(!o)return;
      o.closest('.plain').querySelectorAll('.option-item').forEach(x=>x.classList.toggle('is-checked',x===o));
    });</script>`;
  const p=await fixture(t,exercise,body);
  await read(p);
  assert.match(await view(p,'stats').innerText(),/共 3 题，已答或锁定 0，需手动 2/);
  const prompt=await view(p,'prompt').inputValue();
  assert.match(prompt,/地球的天然卫星/);
  assert.doesNotMatch(prompt,/控件矛盾/);
  await answer(p,'1A');
  await until(p,'预填结束');
  assert.deepEqual(await p.locator('.plain .option-item.is-checked').evaluateAll(els=>els.map(el=>el.dataset.choice)),['3:0']);
  await safety(p);
});
test('XtPlayer 经官方倍速与静音控件生效，不被 timeupdate 重置回 1 倍速', async t => {
  const xtBody = `<div class="xt_video_player_container"><div class="xt_video_player_wrap">
    <video preload="auto" src="/fixture/1.webm" controls></video>
    <xt-speedbutton class="xt_video_player_speed xt_video_player_common">
      <xt-speedvalue class="xt_video_player_common_value">1.00X</xt-speedvalue>
      <ul class="xt_video_player_common_list">
        <li data-speed="2" keyt="2.00">2.00X</li>
        <li data-speed="1.5" keyt="1.50">1.50X</li>
        <li data-speed="1" keyt="1.00" class="xt_video_player_common_active">1.00X</li>
      </ul>
    </xt-speedbutton>
    <xt-volumebutton class="xt_video_player_volume xt_video_player_common">
      <xt-icon class="xt_video_player_common_icon"></xt-icon>
    </xt-volumebutton>
  </div></div>
  <script>
    (() => {
      const v = document.querySelector('video');
      const btn = document.querySelector('.xt_video_player_speed');
      const val = document.querySelector('.xt_video_player_common_value');
      const vol = document.querySelector('.xt_video_player_volume');
      const icon = vol.querySelector('.xt_video_player_common_icon');
      let S = 1, A = false, sx = 0, sy = 0, isMuted = false;
      btn.addEventListener('mouseover', e => { sx = e.clientX; sy = e.clientY; });
      btn.addEventListener('mousemove', e => { A = Math.hypot(e.clientX - sx, e.clientY - sy); });
      btn.addEventListener('mouseout', () => { A = false; sx = sy = 0; });
      btn.querySelectorAll('li').forEach(li => li.addEventListener('click', () => {
        if (!A || li.classList.contains('xt_video_player_common_active')) return;
        S = Number(li.dataset.speed);
        val.textContent = li.textContent;
        v.playbackRate = S;
        btn.querySelectorAll('li').forEach(x => x.classList.toggle('xt_video_player_common_active', x === li));
      }));
      icon.addEventListener('click', () => {
        isMuted = !icon.classList.contains('xt_video_player_common_icon_muted');
        icon.classList.toggle('xt_video_player_common_icon_muted', isMuted);
        v.volume = isMuted ? 0 : 0.8;
      });
      v.addEventListener('timeupdate', () => {
        if (v.playbackRate !== S) v.playbackRate = S;
        if (v.muted) { v.muted = false; if (!isMuted) v.volume = 0.8; }
      });
    })();
  </script>`;
  const p = await fixture(t, videoPage, catalog(active + row(2)) + xtBody);
  await mediaReady(p);
  await view(p, 'mute').check();
  await start(p);
  await until(p, '正在连播');
  await wait(350);
  const state = await p.evaluate(() => {
    const v = document.querySelector('video');
    return {
      rate: v.playbackRate,
      vol: v.volume,
      badge: document.querySelector('.xt_video_player_common_value').textContent,
      mutedIcon: document.querySelector('.xt_video_player_common_icon').classList.contains('xt_video_player_common_icon_muted'),
    };
  });
  assert.deepEqual(state, { rate: 2, vol: 0, badge: '2.00X', mutedIcon: true });
  assert.equal(await view(p, 'actual').innerText(), '2×');
  await click(p, 'toggle');
  const unmuted = await p.evaluate(() => !document.querySelector('.xt_video_player_common_icon').classList.contains('xt_video_player_common_icon_muted'));
  assert.equal(unmuted, true);
});
test('从首页 /web 无刷新 SPA 跳进课程页时自动显示面板', async t => {
  const p = await fixture(t, '/web', '<div id="app">登录与课程首页</div>');
  assert.equal(await p.locator(panel).isVisible(), false);
  await p.evaluate(({ target, body }) => {
    history.pushState({}, '', target);
    document.body.insertAdjacentHTML('beforeend', body);
    window.dispatchEvent(new Event('urlchange'));
  }, { target: videoPage, body: catalog(active + row(2)) + media() });
  await p.locator(panel).waitFor({ state: 'visible' });
  await until(p, '准备连播');
});
test('DeepSeek API 自主答题：去重仅发未知题、自动预填并自动提交，诊断不泄露 Key', async t => {
  const p = await fixture(t, exercise, exerciseBody);
  await p.evaluate(() => {
    window.__mockGM = req => {
      const body = JSON.parse(req.data);
      const userText = body.messages[1].content;
      if (userText === '只回复 OK') return { status: 200, body: { choices: [{ message: { content: 'OK' } }] } };
      return { status: 200, body: { choices: [{ message: { content: '1B\n2AC\n3B\n4=夏天|秋天' } }] } };
    };
  });
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiProvider').selectOption('deepseek');
  await view(p, 'apiKey').fill('mock-deepseek-key-999');
  await click(p, 'apiSave');
  assert.match(await view(p, 'apiBadge').innerText(), /已配置 DeepSeek/);
  await click(p, 'apiTest');
  await p.locator(panel + ' #apiMsg').filter({ hasText: '连接成功' }).waitFor();
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await until(p, '已自动提交');
  assert.deepEqual(await selected(p), ['choice1=1', 'choice2=2', 'choice3=0', 'choice3=2', 'choice4=1']);
  assert.deepEqual(await p.locator('.blank-input').evaluateAll(inputs => inputs.map(e => e.value)), ['夏天', '秋天']);
  assert.deepEqual(await p.evaluate(() => [window.submits, window.clicked]), [1, ['submit']]);
  const reqs = await p.evaluate(() => window.gmRequests);
  assert.equal(reqs.length, 2);
  assert.equal(reqs[1].url, 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(reqs[1].headers.Authorization, 'Bearer mock-deepseek-key-999');
  const sentPrompt = JSON.parse(reqs[1].data).messages[1].content;
  assert.equal(sentPrompt.match(/水的化学式/g).length, 1);
  await click(p, 'diagnose');
  const diag = await view(p, 'diagnosis').innerText();
  assert.doesNotMatch(diag, /mock-deepseek|999/);
});
test('Gemini 原生 API 自主答题：过滤思考与代码块，含图片手动题时禁止自动提交', async t => {
  const body = `<form>${one + problem(2, '请看图<img alt="示意图">', ['甲', '乙'])}<button id="submit">提交</button></form>`;
  const p = await fixture(t, exercise, body);
  await p.evaluate(() => {
    window.__mockGM = () => ({
      status: 200,
      body: { candidates: [{ content: { parts: [{ text: '<think>分析一下</think>\n```text\n1B\n```' }] } }] },
    });
  });
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiProvider').selectOption('gemini');
  assert.equal(await view(p, 'apiModel').inputValue(), 'gemini-3.8-flash');
  await view(p, 'apiKey').fill('mock-gemini-key');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await until(p, '未自动提交');
  assert.deepEqual(await selected(p), ['choice1=1']);
  assert.deepEqual(await p.evaluate(() => [window.submits, window.clicked]), [0, []]);
  const req = await p.evaluate(() => window.gmRequests[0]);
  assert.equal(req.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
  assert.equal(req.headers['x-goog-api-key'], 'mock-gemini-key');
});
test('视频连播开启自动答题：自动解随堂题弹窗并切入目录作业，答完续播下节视频', async t => {
  const body = catalog(active + row(2, '作业') + row(3, '视频')) + media()
    + '<div id="popup-host"></div>';
  const p = await fixture(t, videoPage, body);
  await p.evaluate(({ qHtml, exPath, v3Path }) => {
    window.popupSubmitted = 0;
    window.resumed = 0;
    window.__mockGM = () => ({ status: 200, body: { choices: [{ message: { content: '1B' } }] } });
    const v = document.querySelector('video');
    v.addEventListener('playing', () => {
      if (window.__shownPop) return;
      window.__shownPop = true;
      setTimeout(() => {
        v.pause();
        document.querySelector('#popup-host').innerHTML = `<div class="el-dialog" id="invideo-pop">${qHtml}
          <button id="pop-sub" type="button">提交答案</button>
          <button id="pop-go" type="button" hidden>继续播放</button></div>`;
        document.querySelector('#pop-sub').onclick = () => {
          window.popupSubmitted++;
          document.querySelector('#pop-sub').disabled = true;
          document.querySelectorAll('#invideo-pop input').forEach(i => i.disabled = true);
          document.querySelector('#pop-go').hidden = false;
        };
        document.querySelector('#pop-go').onclick = () => {
          window.resumed++;
          document.querySelector('#popup-host').innerHTML = '';
        };
      }, 150);
    });
    document.querySelector('[data-id="2"]').onclick = () => {
      document.querySelector('.is-active').classList.remove('is-active');
      document.querySelector('[data-id="2"]').classList.add('is-active');
      history.pushState({}, '', exPath);
      document.querySelector('.learning-space-video').innerHTML = `<form id="hw">${qHtml}<button id="submit" type="button">提交作业</button></form>`;
      window.dispatchEvent(new Event('urlchange'));
    };
    document.querySelector('[data-id="3"]').onclick = () => {
      history.pushState({}, '', v3Path);
      window.dispatchEvent(new Event('urlchange'));
    };
  }, { qHtml: one, exPath: exercise, v3Path: graph + '/video/3' });
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-loop-key');
  await click(p, 'apiSave');
  await view(p, 'autoQuiz').check();
  await view(p, 'playAutoSubmit').check();
  await start(p);
  await p.waitForFunction(() => window.popupSubmitted === 1 && window.resumed === 1);
  await p.waitForFunction(() => location.pathname.endsWith('/video/3'), { timeout: 10000 });
  assert.deepEqual(await clicks(p), ['2', 'submit', '3']);
});
test('API 返回 429/401 错误时不提交且保留题目供人工处理', async t => {
  const p = await fixture(t, exercise, `<form>${one}<button id="submit">提交</button></form>`);
  await p.evaluate(() => {
    window.__mockGM = () => ({ status: 429, body: { error: { message: 'quota exceeded' } } });
  });
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-bad-key');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await until(p, 'AI 答题受阻');
  assert.match(await view(p, 'note').innerText(), /429/);
  assert.match(await view(p, 'prompt').inputValue(), /水的化学式/);
  assert.deepEqual(await p.evaluate(() => [window.submits, window.clicked]), [0, []]);
});
test('RainBtn 异步解锁提交按钮时，勾选自动提交后点预填答案也会自动提交', async t => {
  const body = `${one}<div class="problem-fixedbar"><div class="rain-btn box-center pointer disabled" id="rain-sub">提交</div></div>
  <script>
    window.rainSubmits = 0;
    document.addEventListener('change', () => {
      setTimeout(() => document.querySelector('#rain-sub').classList.remove('disabled'), 180);
    });
    document.querySelector('#rain-sub').onclick = () => {
      if (!document.querySelector('#rain-sub').classList.contains('disabled')) window.rainSubmits++;
    };
  </script>`;
  const p = await fixture(t, exercise, body);
  await view(p, 'autoSubmit').check();
  await read(p);
  await answer(p, '1B');
  await until(p, '已自动提交');
  assert.equal(await p.evaluate(() => window.rainSubmits), 1);
  assert.deepEqual(await selected(p), ['choice1=1']);
});
test('判错且网页保留已勾选选项时，单选与多选均自动排除错误项并换选重试至通过', async t => {
  const body = `${problem(1, '我国国防法正式施行年份是？', ['1995年', '1997年', '1999年'])}
    ${problem(2, '下列属于武装力量组成部分的是？', ['人民解放军', '武警部队', '民兵', '保安'], '多选题')}
    <div id="fb"></div>
    <div class="problem-fixedbar"><div class="rain-btn box-center pointer" id="rain-sub">提交</div></div>
    <script>
      window.attempts = [];
      document.querySelector('#rain-sub').onclick = () => {
        const s1 = [...document.querySelectorAll('#q1 input:checked')].map(i => i.value).join(',');
        const s2 = [...document.querySelectorAll('#q2 input:checked')].map(i => i.value).join(',');
        window.attempts.push([s1, s2]);
        const ok1 = s1 === '1', ok2 = s2 === '0,1,2';
        document.querySelector('#q1').querySelector('.problem-answer-result-card')?.remove();
        document.querySelector('#q2').querySelector('.problem-answer-result-card')?.remove();
        document.querySelector('#q1').insertAdjacentHTML('beforeend',
          '<div class="problem-answer-result-card"><span class="' + (ok1 ? 'problem-answer-result-card__answer--success' : 'problem-answer-result-card__answer--danger') + '">' + (ok1 ? '回答正确' : '回答错误，再试一次') + '</span></div>');
        document.querySelector('#q2').insertAdjacentHTML('beforeend',
          '<div class="problem-answer-result-card"><span class="' + (ok2 ? 'problem-answer-result-card__answer--success' : 'problem-answer-result-card__answer--danger') + '">' + (ok2 ? '回答正确' : '回答错误，再试一次') + '</span></div>');
      };
    </script>`;
  const p = await fixture(t, exercise, body);
  await p.evaluate(() => {
    window.retryPrompts = [];
    window.__mockGM = req => {
      const msg = JSON.parse(req.data).messages[1].content;
      if (msg.includes('已排除错误答案')) {
        window.retryPrompts.push(msg);
        if (msg.includes('国防法')) return { status: 200, body: { choices: [{ message: { content: '<think>排除A</think><ans>1B</ans>' } }] } };
        return { status: 200, body: { choices: [{ message: { content: '<think>排除AB</think><ans>1ABC</ans>' } }] } };
      }
      // 首次故意答错（单选 A，多选 AB），验证保留勾选后能自动取消错误勾选并换选
      return { status: 200, body: { choices: [{ message: { content: '<think>初答</think><ans>1A\n2AB</ans>' } }] } };
    };
  });
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-retry-key');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await until(p, '自动换选重试后已提交');
  const attempts = await p.evaluate(() => window.attempts);
  assert.deepEqual(attempts, [['0', '0,1'], ['1', '0,1,2']]);
  assert.deepEqual(await selected(p), ['choice1=1', 'choice2=0', 'choice2=1', 'choice2=2']);
  const prompts = await p.evaluate(() => window.retryPrompts);
  assert.equal(prompts.length, 2);
  assert.match(prompts[0], /已排除错误答案：A/);
  assert.match(prompts[1], /已排除错误答案：AB/);
});
test('深度思考提取 <ans> 并过滤 Gemini 2.5 原生 thought 分段', async t => {
  const p = await fixture(t, exercise, `<div class="learning-space-control-unit"><span class="unit-title">国防教育法规</span></div><form>${one}<button id="submit">提交</button></form>`);
  await p.evaluate(() => {
    window.__mockGM = () => ({
      status: 200,
      body: {
        candidates: [{
          content: {
            parts: [
              { thought: true, text: '先排错：1A 是氧气不对，应选 1B。' },
              { text: '<think>水是 H2O</think><ans>1B</ans>' },
            ],
          },
        }],
      },
    });
  });
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiProvider').selectOption('gemini');
  await view(p, 'apiKey').fill('mock-deep-key');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await until(p, '已自动提交');
  assert.deepEqual(await selected(p), ['choice1=1']);
  const sent = await p.evaluate(() => JSON.parse(window.gmRequests[0].data));
  assert.match(sent.systemInstruction.parts[0].text, /<ans>/);
  assert.match(sent.contents[0].parts[0].text, /课程参考：国防教育法规/);
});
test('多选题兼容 Vue 异步数组 v-model、宽松模型格式及回答半对重试', async t => {
  // 模拟真实 83612.js MultipleChoice：el-checkbox 隐藏原生 input、共享数组 v-model 仅在微任务/nextTick 刷到同级选项
  const vueMulti = `<div id="mq1" class="problem-common">
    <section class="problem-common__main">
      <div class="item-type">1. 不定项选择题</div>
      <div class="problem-common__body"><div class="problem-common__body-content"><p>下列哪些属于国防基本要素？</p></div></div>
      <ul class="problem-common__options">
        ${['政治要素', '经济要素', '科技要素', '娱乐要素'].map((txt, i) => `<li>
          <label class="el-checkbox problem-options__checkbox option-item" data-key="${String.fromCharCode(65 + i)}">
            <span class="el-checkbox__input" style="display:none"><input type="checkbox" value="${String.fromCharCode(65 + i)}"></span>
            <span class="el-checkbox__label"><div class="checkboxInput option-item__label">${String.fromCharCode(65 + i)}</div><span class="option-item__text">${txt}</span></span>
          </label></li>`).join('')}
      </ul>
    </section>
  </div>
  <div class="problem-fixedbar"><div class="rain-btn box-center pointer" id="rain-sub">提交</div></div>
  <script>
    (() => {
      let model = [];
      const labels = [...document.querySelectorAll('#mq1 .el-checkbox')];
      const propSnapshot = new Map(labels.map(el => [el, []]));
      function flush() {
        labels.forEach(el => {
          const k = el.dataset.key, checked = model.includes(k);
          propSnapshot.set(el, [...model]);
          el.classList.toggle('is-checked', checked);
          el.querySelector('input').checked = checked;
        });
      }
      labels.forEach(el => {
        el.querySelector('input').addEventListener('change', () => {
          const k = el.dataset.key;
          // 刻意复现 Vue 2 未 flush 时读取旧数组 prop 导致同步连点丢项的机制
          const base = propSnapshot.get(el);
          model = base.includes(k) ? base.filter(x => x !== k) : [...base, k];
          setTimeout(flush, 15);
        });
      });
      window.multiAttempts = [];
      document.querySelector('#rain-sub').onclick = () => {
        const cur = [...model].sort().join('');
        window.multiAttempts.push(cur);
        document.querySelector('#mq1 .problem-answer-result-card')?.remove();
        const right = cur === 'ABC';
        document.querySelector('#mq1').insertAdjacentHTML('beforeend',
          '<div class="problem-answer-result-card"><i class="iconfont ' + (right ? 'icon-cu-xuanzhong success' : 'icon--banduibancuo danger') + '"></i><span>' + (right ? '回答正确' : '回答半对') + '</span></div>');
      };
    })();
  </script>`;
  const p = await fixture(t, exercise, vueMulti);
  await p.evaluate(() => {
    window.__mockGM = req => {
      const txt = JSON.parse(req.data).messages[1].content;
      if (txt.includes('已排除错误答案')) {
        return { status: 200, body: { choices: [{ message: { content: '<ans>**A/B/C**。</ans>' } }] } };
      }
      // 首次输出带题型前缀、顿号与句号的宽松多选格式（且少选 C 触发“回答半对”）
      return { status: 200, body: { choices: [{ message: { content: '<think>先选AB</think><ans>1多 A、B。</ans>' } }] } };
    };
  });
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-multi-key');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await until(p, '自动换选重试后已提交');
  assert.deepEqual(await p.evaluate(() => window.multiAttempts), ['AB', 'ABC']);
  assert.deepEqual(await p.locator('#mq1 .el-checkbox.is-checked').evaluateAll(els => els.map(e => e.dataset.key)), ['A', 'B', 'C']);
});
test('自测页点击 AI 自主答题后，答完自动展开折叠目录并跳过“暂无题目”空小节继续作答下一节', async t => {
  const st1 = graph + '/self-test/1';
  const st3 = graph + '/self-test/3';
  const st4 = graph + '/self-test/4';
  const body = catalog(
    row(1, '自测', 'is-active')
    + '<div class="nav-item-title"><i class="expand-icon icon-jiantoudan-xiangxia"></i><span>第二章</span></div><div id="ch2"></div>'
  ) + `<main id="stage"><form>${one}<div class="rain-btn" id="submit">提交</div></form></main>`;
  const p = await fixture(t, st1, body);
  await p.evaluate(({ ch2Html, q4, st3, st4 }) => {
    window.solvedSections = [];
    window.apiCalls = 0;
    window.__mockGM = () => {
      window.apiCalls++;
      return { status: 200, body: { choices: [{ message: { content: '<ans>1B</ans>' } }] } };
    };
    const bindSubmit = sec => {
      const btn = document.querySelector('#stage #submit');
      if (btn) btn.onclick = () => {
        window.solvedSections.push(sec);
        btn.classList.add('disabled');
        document.querySelectorAll('#stage input').forEach(i => i.disabled = true);
      };
    };
    bindSubmit('st1');
    const exp = document.querySelector('.nav-item-title');
    exp.onclick = () => {
      exp.classList.add('is-expand');
      document.querySelector('#ch2').innerHTML = ch2Html;
      document.querySelector('[data-id="3"]').onclick = () => {
        document.querySelector('.is-active').classList.remove('is-active');
        document.querySelector('[data-id="3"]').classList.add('is-active');
        history.pushState({}, '', st3);
        document.querySelector('#stage').innerHTML = '<div class="empty-box"><p>暂无题目，请选择其它适合你的知识点</p></div>';
        window.dispatchEvent(new Event('urlchange'));
      };
      document.querySelector('[data-id="4"]').onclick = () => {
        document.querySelector('.is-active').classList.remove('is-active');
        document.querySelector('[data-id="4"]').classList.add('is-active');
        history.pushState({}, '', st4);
        document.querySelector('#stage').innerHTML = `<form>${q4}<div class="rain-btn" id="submit">提交</div></form>`;
        bindSubmit('st4');
        window.dispatchEvent(new Event('urlchange'));
      };
    };
  }, {
    ch2Html: row(2, '视频') + row(3, '自测') + row(4, '自测'),
    q4: problem(1, '我国首部国防法颁布年份？', ['1995', '1997', '2000']),
    st3, st4,
  });
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-chain-key');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await p.locator(panel + ' #status').filter({ hasText: '目录中没有后续待做的练习或自测' }).waitFor({ state: 'visible', timeout: 10000 });
  assert.deepEqual(await p.evaluate(() => window.solvedSections), ['st1', 'st4']);
  assert.equal(await p.evaluate(() => window.apiCalls), 2);
  assert.deepEqual(await clicks(p), ['submit', '3', '4', 'submit']);
});
test('在“暂无题目”空自测页直接点 AI 自主答题，自动跳过并进入下一节作答', async t => {
  const st1 = graph + '/self-test/11';
  const st2 = graph + '/self-test/12';
  const body = catalog(row(11, '自测', 'is-active') + row(12, '自测'))
    + '<main id="stage"><div class="el-empty"><span>暂无题目，请选择其它适合你的知识点</span></div></main>';
  const p = await fixture(t, st1, body);
  await p.evaluate(({ q2, st2 }) => {
    window.done12 = 0;
    window.__mockGM = () => ({ status: 200, body: { choices: [{ message: { content: '<ans>1B</ans>' } }] } });
    document.querySelector('[data-id="12"]').onclick = () => {
      document.querySelector('.is-active').classList.remove('is-active');
      document.querySelector('[data-id="12"]').classList.add('is-active');
      history.pushState({}, '', st2);
      document.querySelector('#stage').innerHTML = `<form>${q2}<div class="rain-btn" id="submit">提交</div></form>`;
      document.querySelector('#stage #submit').onclick = () => { window.done12++; };
      window.dispatchEvent(new Event('urlchange'));
    };
  }, { q2: one, st2 });
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-empty-key');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await until(p, '目录中没有后续待做的练习或自测');
  assert.equal(await p.evaluate(() => window.done12), 1);
});

test('视频连播连续读取所有类型视频并跨多章节容器，过滤非视频与标题含视频的讨论', async t => {
  const ch1 = `<div class="nav-list">
    ${active}
    ${row('doc1', '图文')}
    ${row('v2', '微课')}
    <div class="leaf-item" data-id="v3"><div class="leaf-item-left"><svg class="icon"><use xlink:href="#icon-a-4shipin"></use></svg><span class="leaf-item-title">第三节导数</span></div></div>
    <div class="leaf-item" data-id="v4"><div class="leaf-item-left"><span class="leaf-item-title">第四节积分</span></div><div class="progress-time">08:35</div></div>
  </div>`;
  const ch2 = `<div class="nav-list">
    ${row('v5', '核心视频')}
    ${row('v6', '录播')}
    <div class="leaf-item" data-id="disc"><div class="leaf-item-left"><span class="leaf-item-tag">讨论</span><span class="leaf-item-title">关于视频的讨论</span></div></div>
  </div>`;
  const p = await fixture(t, videoPage, ch1 + ch2 + media());
  await p.evaluate(() => {
    const ids = ['v2', 'v3', 'v4', 'v5', 'v6'];
    ids.forEach((id, idx) => {
      const el = document.querySelector(`[data-id="${id}"]`);
      el.onclick = () => {
        document.querySelectorAll('.is-active').forEach(x => x.classList.remove('is-active'));
        el.classList.add('is-active');
        history.pushState({}, '', '/ai-workspace/lms-graph/123/video/' + (idx + 2));
        document.querySelector('video').src = `/fixture/${idx + 2}.webm`;
      };
    });
  });
  await start(p);
  await p.locator(panel + ' #status').filter({ hasText: '目录中没有后续可播放的视频' }).waitFor({ state: 'visible', timeout: 22000 });
  assert.deepEqual(await clicks(p), ['v2', 'v3', 'v4', 'v5', 'v6']);
});

test('同页多视频与异步慢加载折叠章节：连续播完本页全部视频并等待展开后继续', async t => {
  const nodeUrl = graph + '/node/10';
  const body = catalog(
    active
    + '<div class="nav-item-title" id="lazy-ch"><i class="expand-icon icon-jiantoudan-xiangxia"></i><span>第二章</span></div><div id="lazy-box"></div>'
  ) + `<div class="learning-space-video">
    <div class="learning-center-player"><video id="vid1" muted preload="auto" src="/fixture/1.webm" controls></video></div>
    <div class="learning-center-player"><video id="vid2" muted preload="auto" src="/fixture/2.webm" controls></video></div>
  </div>`;
  const p = await fixture(t, nodeUrl, body);
  await p.evaluate(v9Html => {
    const ch = document.querySelector('#lazy-ch');
    ch.onclick = () => {
      // 模拟慢网络 550ms 异步展开章节（超过旧版 360ms）
      setTimeout(() => {
        ch.classList.add('is-expand');
        document.querySelector('#lazy-box').innerHTML = v9Html;
      }, 550);
    };
  }, row('v9', '教学视频'));
  await start(p);
  await p.waitForFunction(() => window.clicked.includes('v9'), { timeout: 15000 });
  const ended = await p.evaluate(() => [document.querySelector('#vid1').ended, document.querySelector('#vid2').ended]);
  assert.deepEqual(ended, [true, true]);
  assert.deepEqual(await clicks(p), ['v9']);
});

test('自测完成状态智能多区域爬取与综合判定：无目录标记也能跳过已完成，且不被干扰文本误判', async t => {
  const st1 = graph + '/self-test/101';
  const st2 = graph + '/self-test/102';
  const st3 = graph + '/self-test/103';
  const body = catalog(
    row('st1', '自测', 'is-active')
    + row('st2', '自测')
    + row('st3', '自测')
    + '<div class="leaf-item" data-id="st4"><div class="leaf-item-left"><span class="leaf-item-tag">自测</span><span class="leaf-item-title">第四节自测</span></div><div class="leaf-item-status"></div></div>'
  ) + `<header class="self-test-header" id="st-bar">
      <div class="el-tabs__item">视频 已完成</div>
      <div class="el-tabs__item is-active">自测</div>
      <span class="mastery-badge">已掌握</span>
      <span class="mastery-rate">掌握度：100%</span>
      <span class="done-ratio">已完成 3/3</span>
    </header>
    <aside class="answer-card" id="sheet">
      <span class="card-item is-done">1</span>
      <span class="card-item is-done">2</span>
      <span class="card-item is-done">3</span>
    </aside>
    <div class="overview-cards"><div class="task-card"><span>第四节自测</span><span class="status">已完成</span></div></div>
    <main id="stage"><form>${one}<div class="rain-btn" id="submit">提交</div></form></main>`;
  const p = await fixture(t, st1, body);
  await p.evaluate(({ st2, st3, trapQ }) => {
    window.apiCalls = 0;
    window.st3Submitted = 0;
    window.__mockGM = () => {
      window.apiCalls++;
      return { status: 200, body: { choices: [{ message: { content: '<ans>1B</ans>' } }] } };
    };
    document.querySelector('[data-id="st2"]').onclick = () => {
      document.querySelector('.is-active').classList.remove('is-active');
      document.querySelector('[data-id="st2"]').classList.add('is-active');
      history.pushState({}, '', st2);
      document.querySelector('#st-bar').innerHTML = '<div class="el-tabs__item">视频 已完成</div><div class="el-tabs__item is-active">自测</div>';
      document.querySelector('#sheet').innerHTML = '';
      document.querySelector('#stage').innerHTML = '<div class="self-test-result"><h3>本知识点自测已完成</h3><p>得分 100/100</p><button type="button">再测一次</button></div>';
      window.dispatchEvent(new Event('urlchange'));
    };
    document.querySelector('[data-id="st3"]').onclick = () => {
      document.querySelector('.is-active').classList.remove('is-active');
      document.querySelector('[data-id="st3"]').classList.add('is-active');
      history.pushState({}, '', st3);
      document.querySelector('#st-bar').innerHTML = '<div class="el-tabs__item">视频 已完成</div><div class="el-tabs__item is-active">自测</div><span class="status">未完成</span><span class="ratio">已完成 0/1</span>';
      document.querySelector('#sheet').innerHTML = '';
      document.querySelector('#stage').innerHTML = `<form>${trapQ}<div class="rain-btn" id="submit">提交</div></form>`;
      document.querySelector('#stage #submit').onclick = () => {
        window.st3Submitted++;
        document.querySelectorAll('#stage input').forEach(i => i.disabled = true);
      };
      window.dispatchEvent(new Event('urlchange'));
    };
  }, {
    st2, st3,
    trapQ: problem(1, '某工程已完成 100%，下列说法正确的是？', ['进度为零', '进度已满', '进度未知']),
  });
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-smart-key');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await p.locator(panel + ' #status').filter({ hasText: '目录中没有后续待做的练习或自测' }).waitFor({ state: 'visible', timeout: 12000 });
  assert.equal(await p.evaluate(() => window.apiCalls), 1, '已完成自测 st1/st2/st4 不应消耗任何模型调用');
  assert.equal(await p.evaluate(() => window.st3Submitted), 1, '未完成自测 st3 虽题干含“已完成 100%”与非激活视频标签，仍须正常作答');
  assert.deepEqual(await clicks(p), ['st2', 'st3', 'submit']);
});

test('自测逐题页仅完成部分题目时综合判定为进行中，自动点击答题卡切至未答题完成作答', async t => {
  const st1 = graph + '/self-test/201';
  const q1Done = problem(1, '第一题已完成', ['甲', '乙'], '单选题', 'disabled');
  const q2Todo = problem(2, '水的化学式是？', ['氧气', 'H<sub>2</sub>O', '二氧化碳']);
  const body = `<header class="self-test-header"><span class="ratio">已完成 1/2</span></header>
    <aside class="answer-card">
      <button type="button" class="card-item is-done is-active" id="chip1">1</button>
      <button type="button" class="card-item" id="chip2">2</button>
    </aside>
    <main id="stage"><form>${q1Done}<div class="rain-btn disabled" id="submit">提交</div></form></main>`;
  const p = await fixture(t, st1, body);
  await p.evaluate(q2Html => {
    window.q2Done = 0;
    window.__mockGM = () => ({ status: 200, body: { choices: [{ message: { content: '<ans>1B</ans>' } }] } });
    document.querySelector('#chip2').onclick = () => {
      document.querySelector('#chip1').classList.remove('is-active');
      document.querySelector('#chip2').classList.add('is-active');
      document.querySelector('#stage').innerHTML = `<form>${q2Html}<div class="rain-btn" id="submit">提交</div></form>`;
      document.querySelector('#stage #submit').onclick = () => {
        window.q2Done++;
        document.querySelector('#chip2').classList.add('is-done');
        document.querySelector('.ratio').textContent = '已完成 2/2';
      };
    };
  }, q2Todo);
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-partial-key');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await until(p, '已自动提交');
  assert.equal(await p.evaluate(() => window.q2Done), 1);
  assert.deepEqual(await selected(p), ['choice2=1']);
});

test('自测多选题超过 5 次仍持续纠错直到正确，正确后才跳往下一节', async t => {
  const st1 = graph + '/self-test/301';
  const st2 = graph + '/self-test/302';
  const qMulti = problem(1, '下列哪些属于现代国防特征？', ['全民性', '盈利性', '综合性', '层次性'], '多选题');
  const body = catalog(row('s1', '自测', 'is-active') + row('s2', '自测'))
    + `<main id="stage"><form>${qMulti}<div class="rain-btn" id="submit">提交</div></form></main>`;
  const p = await fixture(t, st1, body);
  await p.evaluate(({ st2 }) => {
    window.tries = [];
    window.jumpedTo2 = 0;
    // 故意让模型前 6 次都猜错，验证脚本超过 5 次后仍继续纠错直到命中 ACD
    const guesses = ['AB', 'AC', 'AD', 'BC', 'BD', 'CD', 'ACD'];
    let idx = 0;
    window.__mockGM = () => {
      const g = guesses[Math.min(idx++, guesses.length - 1)];
      return { status: 200, body: { choices: [{ message: { content: `<ans>1${g}</ans>` } }] } };
    };
    document.querySelector('#submit').onclick = () => {
      const pick = [...document.querySelectorAll('#q1 input:checked')].map(i => 'ABCD'[Number(i.value)]).join('');
      window.tries.push(pick);
      const ok = pick === 'ACD';
      document.querySelector('#q1 .problem-answer-result-card')?.remove();
      document.querySelector('#q1').insertAdjacentHTML('beforeend',
        `<div class="problem-answer-result-card"><span class="${ok ? 'problem-answer-result-card__answer--success' : 'problem-answer-result-card__answer--danger'}">${ok ? '回答正确' : '回答错误'}</span></div>`);
    };
    document.querySelector('[data-id="s2"]').onclick = () => {
      window.jumpedTo2++;
      document.querySelector('.is-active').classList.remove('is-active');
      document.querySelector('[data-id="s2"]').classList.add('is-active');
      history.pushState({}, '', st2);
      document.querySelector('#stage').innerHTML = '<div class="el-empty"><p>暂无题目，请选择其它适合你的知识点</p></div>';
      window.dispatchEvent(new Event('urlchange'));
    };
  }, { st2 });
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-persist-key');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await p.locator(panel + ' #status').filter({ hasText: '目录中没有后续待做的练习或自测' }).waitFor({ state: 'visible', timeout: 22000 });
  const tries = await p.evaluate(() => window.tries);
  assert.equal(tries.length, 7, '必须持续纠错 7 次直到正确');
  assert.equal(tries[tries.length - 1], 'ACD');
  assert.equal(await p.evaluate(() => window.jumpedTo2), 1, '只有答对后才跳往下一节');
});

test('自测提交判错后若被锁定无法继续纠错，坚决停止且绝不跳往下一节', async t => {
  const st1 = graph + '/self-test/311';
  const st2 = graph + '/self-test/312';
  const body = catalog(row('l1', '自测', 'is-active') + row('l2', '自测'))
    + `<main id="stage"><form>${one}<div class="rain-btn" id="submit">提交</div></form></main>`;
  const p = await fixture(t, st1, body);
  await p.evaluate(() => {
    window.jumpedWrong = 0;
    window.__mockGM = () => ({ status: 200, body: { choices: [{ message: { content: '<ans>1A</ans>' } }] } });
    document.querySelector('#submit').onclick = () => {
      document.querySelectorAll('#q1 input').forEach(i => i.disabled = true);
      document.querySelector('#submit').classList.add('disabled');
      document.querySelector('#q1').insertAdjacentHTML('beforeend',
        '<div class="problem-answer-result-card"><span class="problem-answer-result-card__answer--danger">回答错误</span></div>');
    };
    document.querySelector('[data-id="l2"]').onclick = () => { window.jumpedWrong++; };
  });
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-lock-key');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await until(p, '已停止跳转');
  await wait(800);
  assert.equal(await p.evaluate(() => window.jumpedWrong), 0, '判错未纠正时严禁跳转下一节');
  assert.ok((await p.url()).endsWith('/self-test/311'));
});

test('延迟判分与多题部分判错：一题正确不掩盖另一题错误，等待判分完成并纠错至全对才跳下一节', async t => {
  const st1 = graph + '/self-test/321';
  const st2 = graph + '/self-test/322';
  const q1 = problem(1, '水的化学式是？', ['氧气', 'H<sub>2</sub>O', '二氧化碳']);
  const q2 = problem(2, '地球的天然卫星是？', ['火星', '月球', '金星']);
  const body = catalog(row('m1', '自测', 'is-active') + row('m2', '自测'))
    + `<main id="stage"><form>${q1 + q2}<div class="rain-btn" id="submit">提交</div></form></main>`;
  const p = await fixture(t, st1, body);
  await p.evaluate(({ st2 }) => {
    window.subCount = 0;
    window.jumpedAfterAllRight = 0;
    window.__mockGM = req => {
      const msg = JSON.parse(req.data).messages[1].content;
      if (msg.includes('已排除错误答案')) return { status: 200, body: { choices: [{ message: { content: '<ans>1B</ans>' } }] } };
      // 首次 Q1 选对(B)，Q2 故意选错(A)
      return { status: 200, body: { choices: [{ message: { content: '<ans>1B\n2A</ans>' } }] } };
    };
    const sub = document.querySelector('#submit');
    sub.onclick = () => {
      window.subCount++;
      sub.classList.add('loading');
      sub.textContent = '正在提交...';
      // 模拟 950ms 慢网络判分，超过旧版 600ms 固定等待
      setTimeout(() => {
        sub.classList.remove('loading');
        sub.textContent = '提交';
        const v1 = document.querySelector('#q1 input:checked')?.value;
        const v2 = document.querySelector('#q2 input:checked')?.value;
        document.querySelector('#q1 .problem-answer-result-card')?.remove();
        document.querySelector('#q2 .problem-answer-result-card')?.remove();
        // 故意不给 Q2 加 --danger 类，仅放文本“回答错误”，验证 Q1 的“回答正确”不会掩盖 Q2
        document.querySelector('#q1').insertAdjacentHTML('beforeend',
          `<div class="problem-answer-result-card">${v1 === '1' ? '回答正确' : '回答错误'}</div>`);
        document.querySelector('#q2').insertAdjacentHTML('beforeend',
          `<div class="problem-answer-result-card">${v2 === '1' ? '回答正确' : '回答错误'}</div>`);
      }, 950);
    };
    document.querySelector('[data-id="m2"]').onclick = () => {
      window.jumpedAfterAllRight++;
      document.querySelector('.is-active').classList.remove('is-active');
      document.querySelector('[data-id="m2"]').classList.add('is-active');
      history.pushState({}, '', st2);
      document.querySelector('#stage').innerHTML = '<div class="el-empty"><p>暂无题目，请选择其它适合你的知识点</p></div>';
      window.dispatchEvent(new Event('urlchange'));
    };
  }, { st2 });
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-delay-key');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await p.locator(panel + ' #status').filter({ hasText: '目录中没有后续待做的练习或自测' }).waitFor({ state: 'visible', timeout: 14000 });
  assert.equal(await p.evaluate(() => window.subCount), 2, '须等待延迟判分识别 Q2 错误并纠错重提');
  assert.equal(await p.evaluate(() => window.jumpedAfterAllRight), 1);
});

test('仅刷视频模式彻底隐藏 API 与答题控件，无视随堂弹窗与自测项，且可从自测页直接跳去播视频', async t => {
  const st1 = graph + '/self-test/501';
  const v1 = graph + '/video/502';
  const v2 = graph + '/video/503';
  const body = catalog(row('s1', '自测', 'is-active') + row('v1', '视频') + row('s2', '自测') + row('v2', '视频'))
    + `<main id="stage"><form>${problem(1, '不应被作答的自测题', ['甲', '乙'])}<div class="rain-btn" id="submit">提交</div></form></main>`;
  const p = await fixture(t, st1, body);
  await p.evaluate(({ v1, v2, popQ }) => {
    window.apiCalls = 0;
    window.played = [];
    window.s2Clicks = 0;
    window.__mockGM = () => {
      window.apiCalls++;
      return { status: 200, body: { choices: [{ message: { content: '<ans>1A</ans>' } }] } };
    };
    const openVideo = (id, url, clipNo, withPopup) => {
      document.querySelector('.is-active')?.classList.remove('is-active');
      document.querySelector(`[data-id="${id}"]`).classList.add('is-active');
      history.pushState({}, '', url);
      document.querySelector('#stage').innerHTML = `<div class="learning-center-player"><video muted src="/fixture/${clipNo}.webm" preload="auto"></video></div>`
        + (withPopup ? `<div class="popup-box">${popQ}</div>` : '');
      const v = document.querySelector('#stage video');
      v.addEventListener('play', () => window.played.push(id));
      window.dispatchEvent(new Event('urlchange'));
    };
    document.querySelector('[data-id="v1"]').onclick = () => openVideo('v1', v1, 1, false);
    document.querySelector('[data-id="s2"]').onclick = () => { window.s2Clicks++; };
    document.querySelector('[data-id="v2"]').onclick = () => openVideo('v2', v2, 2, true);
  }, { v1, v2, popQ: problem(1, '随堂弹窗题不应在仅刷视频下自动作答', ['对', '错']) });

  // 先在混合模式填好 API Key 并打开连播自动答题，验证切到“仅刷视频”后完全隔离
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-video-only');
  await click(p, 'apiSave');
  await click(p, 'modeVideo');
  assert.equal(await view(p, 'apiBox').isVisible(), false, '仅刷视频应隐藏模型 API 设置');
  assert.equal(await view(p, 'practice').isVisible(), false, '仅刷视频应隐藏刷题面板');
  assert.equal(await view(p, 'autoQuizWrap').isVisible(), false, '仅刷视频应隐藏连播自动答题开关');
  assert.match(await view(p, 'apiBadge').innerText(), /仅刷视频 · 本地零消耗/);
  assert.equal(await view(p, 'toggle').innerText(), '开始仅刷视频');

  // 直接在自测页点“开始仅刷视频”：自动跳到 v1 播放，播完跳过 s2 自测直接到 v2，遇随堂弹窗不调 API 而是暂停等待
  await click(p, 'toggle');
  await p.locator(panel + ' #status').filter({ hasText: '请先处理页面提示，再继续连播' }).waitFor({ state: 'visible', timeout: 14000 });
  assert.deepEqual(await p.evaluate(() => window.played), ['v1'], 'v1 应正常播放，v2 遇弹窗应暂停不自动答');
  assert.equal(await p.evaluate(() => window.s2Clicks), 0, '仅刷视频绝不可点击自测目录项');
  assert.equal(await p.evaluate(() => window.apiCalls), 0, '仅刷视频全程 0 次模型调用');
});

test('仅做题模式隐藏视频控件，从视频页直接跳自测连续做题且绝不播放视频，并持久化模式', async t => {
  const v1 = graph + '/video/601';
  const st1 = graph + '/self-test/602';
  const st2 = graph + '/self-test/604';
  const body = catalog(row('v1', '视频', 'is-active') + row('s1', '自测') + row('v2', '视频') + row('s2', '自测'))
    + `<main id="stage"><div class="learning-center-player"><video muted src="/fixture/1.webm" preload="auto"></video></div></main>`;
  const p = await fixture(t, v1, body);
  await p.evaluate(({ st1, st2, q1, q2 }) => {
    window.videoPlayCount = 0;
    window.v2Clicks = 0;
    window.solved = [];
    document.querySelector('video').addEventListener('play', () => window.videoPlayCount++);
    window.__mockGM = () => ({ status: 200, body: { choices: [{ message: { content: '<ans>1B</ans>' } }] } });
    const openQuiz = (id, url, qHtml) => {
      document.querySelector('.is-active')?.classList.remove('is-active');
      document.querySelector(`[data-id="${id}"]`).classList.add('is-active');
      history.pushState({}, '', url);
      document.querySelector('#stage').innerHTML = `<form>${qHtml}<div class="rain-btn" id="submit">提交</div></form>`;
      document.querySelector('#stage #submit').onclick = () => {
        window.solved.push(id);
        document.querySelector('.problem-common').insertAdjacentHTML('beforeend',
          '<div class="problem-answer-result-card problem-answer-result-card__answer--success">回答正确</div>');
      };
      window.dispatchEvent(new Event('urlchange'));
    };
    document.querySelector('[data-id="s1"]').onclick = () => openQuiz('s1', st1, q1);
    document.querySelector('[data-id="v2"]').onclick = () => { window.v2Clicks++; };
    document.querySelector('[data-id="s2"]').onclick = () => openQuiz('s2', st2, q2);
  }, {
    st1, st2,
    q1: problem(1, '水的化学式是？', ['氧气', 'H<sub>2</sub>O', '二氧化碳']),
    q2: problem(1, '地球的天然卫星是？', ['火星', '月球', '金星']),
  });

  await click(p, 'modeQuiz');
  assert.equal(await view(p, 'play').isVisible(), false, '仅做题应隐藏视频连播控件');
  assert.equal(await view(p, 'practice').isVisible(), true, '仅做题在视频页也直接展示做题面板');
  assert.equal(await view(p, 'aiSolve').innerText(), '从目录开始做题');

  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-quiz-only');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await p.locator(panel + ' #status').filter({ hasText: '目录中没有后续待做的练习或自测' }).waitFor({ state: 'visible', timeout: 14000 });
  assert.equal(await p.evaluate(() => window.videoPlayCount), 0, '仅做题模式绝不播放视频');
  assert.equal(await p.evaluate(() => window.v2Clicks), 0, '仅做题模式绝不点击目录中的视频项');
  assert.deepEqual(await p.evaluate(() => window.solved), ['s1', 's2']);

  // 重新打开视频页后仍保持“仅做题”模式
  await p.goto(origin + v1, { waitUntil: 'load' });
  assert.equal(await view(p, 'modeQuiz').getAttribute('aria-selected'), 'true');
  assert.equal(await view(p, 'play').isVisible(), false);
});

test('数字人视频（.digital-human-video-box.main-video + hide-video Canvas 渲染）可正常识别、2 倍速播放并自动切下一节', async t => {
  const dh1 = graph + '/video/801';
  const dh2 = graph + '/video/802';
  const body = `<style>.hide-video video{opacity:0;visibility:hidden;position:absolute;width:0;height:0;}</style>`
    + catalog(row('d1', '视频', 'is-active') + row('d2', '视频'))
    + `<div class="learning-center-player digital-human">
         <div class="digital-human-video-multiple-box">
           <div class="digital-human-video-box main-video use-canvas-play hide-video" style="width:640px;height:360px">
             <div class="video-view-box">
               <video id="dhMain" class="video-element digital-human-video-element-selector" muted preload="auto" src="/fixture/1.webm"></video>
               <canvas class="canvas-element" width="640" height="360"></canvas>
             </div>
           </div>
           <div class="digital-human-video-box other-video" style="width:640px;height:360px">
             <video id="dhOther" muted preload="auto" src="/fixture/2.webm"></video>
           </div>
         </div>
         <div class="media-controls-subtitle-box"><div class="media-controls-box">
           <div class="right"><div class="list-btn-box rate-btn-box">
             <div class="btn rate-btn">1x</div>
             <div class="config-box rate-config-box">
               <div class="config-item rate-config-item" data-r="2">2x</div>
               <div class="config-item rate-config-item" data-r="1.5">1.5x</div>
               <div class="config-item rate-config-item active" data-r="1">1x</div>
             </div>
           </div></div>
         </div></div>
       </div>`;
  const p = await fixture(t, dh1, body);
  await p.evaluate(({ dh2 }) => {
    window.dhMainPlayed = 0;
    window.dhOtherPlayed = 0;
    window.dhRateClicked = '';
    window.dhNextClicked = 0;
    const vMain = document.querySelector('#dhMain');
    const vOther = document.querySelector('#dhOther');
    vMain.addEventListener('play', () => window.dhMainPlayed++);
    vOther.addEventListener('play', () => window.dhOtherPlayed++);
    document.querySelectorAll('.rate-config-item').forEach(el => {
      el.addEventListener('click', () => {
        window.dhRateClicked = el.textContent.trim();
        document.querySelectorAll('.rate-config-item').forEach(x => x.classList.toggle('active', x === el));
        vMain.playbackRate = Number(el.dataset.r);
      });
    });
    document.querySelector('[data-id="d2"]').onclick = () => {
      window.dhNextClicked++;
      document.querySelector('.is-active')?.classList.remove('is-active');
      document.querySelector('[data-id="d2"]').classList.add('is-active');
      history.pushState({}, '', dh2);
      vMain.src = '/fixture/2.webm';
      vMain.load();
      window.dispatchEvent(new Event('urlchange'));
    };
  }, { dh2 });

  await click(p, 'modeVideo');
  await view(p, 'speed').selectOption('2');
  await view(p, 'mute').check();
  await click(p, 'toggle');
  await p.locator(panel + ' #status').filter({ hasText: '目录中没有后续可播放的视频' }).waitFor({ state: 'visible', timeout: 14000 });
  assert.ok(await p.evaluate(() => window.dhMainPlayed >= 2), '数字人主视频两节均应正常播放');
  assert.equal(await p.evaluate(() => window.dhOtherPlayed), 0, '不应误播 .other-video 待机视频');
  assert.equal(await p.evaluate(() => window.dhRateClicked), '2x', '应通过数字人播放器控件切换 2x 倍速');
  assert.equal(await p.evaluate(() => window.dhNextClicked), 1);
});

test('实时检测网页故意暂停视频：默认开启暂停自动续播时自动点击播放按钮恢复，点暂停连播则保持暂停', async t => {
  const p = await fixture(t, videoPage, catalog(active + row(2)) + `<div class="learning-center-player digital-human">
    <div class="digital-human-video-box main-video" style="width:640px;height:360px">
      <video id="vAuto" muted preload="auto" src="/fixture/1.webm"></video>
    </div>
    <div class="status-box" id="sbox"><div class="play-status-box" id="pbtn" style="width:60px;height:60px">播放</div></div>
  </div>`);
  await mediaReady(p);
  await p.evaluate(() => {
    window.playBtnClicks = 0;
    const v = document.querySelector('#vAuto');
    const sbox = document.querySelector('#sbox');
    document.querySelector('#pbtn').onclick = () => {
      window.playBtnClicks++;
      sbox.classList.remove('status-box-show');
      v.play();
    };
    window.forcePause = () => {
      v.pause();
      sbox.classList.add('status-box-show');
    };
  });
  await click(p, 'toggle');
  await until(p, '正在连播');
  // 模拟网页中途故意暂停并弹出播放覆盖按钮
  await p.evaluate(() => window.forcePause());
  await p.waitForFunction(() => window.playBtnClicks >= 1 && !document.querySelector('#vAuto').paused, null, { timeout: 6000 });
  assert.ok(await p.evaluate(() => window.playBtnClicks >= 1), '应实时检测到暂停并自动点击播放器播放按钮');
  // 用户主动点面板“暂停连播”后，绝不自动恢复
  const beforeClicks = await p.evaluate(() => window.playBtnClicks);
  await click(p, 'toggle');
  await wait(1600);
  assert.equal(await p.locator('#vAuto').evaluate(v => v.paused), true);
  assert.equal(await p.evaluate(() => window.playBtnClicks), beforeClicks);
});

test('雨课堂判断题选项自带 icon-cu-xuanzhong/icon-cu-cha 图标：答对不被误判为错题，答错也能正常换选重试至通过', async t => {
  const st1 = graph + '/self-test/901';
  const st2 = graph + '/self-test/902';
  // 完全复刻 74154.5be8d279.js Judgement 组件 DOM：选项自身永久包含 .icon-cu-xuanzhong（正确）与 .icon-cu-cha（错误）
  const judgeHtml = (id, stem) => `<div id="${id}" class="problem-common"><section class="problem-common__main">
    <div class="problem-common__title"><div class="item-type">1. 判断题</div></div>
    <div class="problem-common__body"><div class="problem-common__body-content"><p>${stem}</p></div></div>
    <ul class="problem-common__options">
      <li><label class="problem-options__radio option-item" data-k="true"><input type="radio" name="${id}" value="true">
        <div class="radioInput option-item__label"><i class="iconfont icon-cu-xuanzhong"></i></div><span class="option-item__text">正确</span></label></li>
      <li><label class="problem-options__radio option-item" data-k="false"><input type="radio" name="${id}" value="false">
        <div class="radioInput option-item__label"><i class="iconfont icon-cu-cha"></i></div><span class="option-item__text">错误</span></label></li>
    </ul></section></div>`;
  const body = catalog(row('j1', '自测', 'is-active') + row('j2', '自测'))
    + `<main id="stage">${judgeHtml('jq1', '扩张型国防的国家通常实行霸权主义政策。')}<div class="rain-btn" id="submit">提交</div><div class="rain-btn" id="nextQ" style="display:none">下一题</div></main>`;
  const p = await fixture(t, st1, body);
  await p.evaluate(({ st2, q2Html }) => {
    window.jStep = 1;
    window.jQ1Sub = 0;
    window.jQ2Sub = 0;
    window.jJumped = 0;
    // 第 1 题直接答对（A=正确），第 2 题先故意答错（A=正确）再自动换选 B=错误 才对
    window.__mockGM = () => ({ status: 200, body: { choices: [{ message: { content: '<ans>1A</ans>' } }] } });
    const bindSubmit = () => {
      document.querySelector('#submit').onclick = () => {
        const root = document.querySelector('.problem-common');
        const picked = root.querySelector('input:checked')?.value;
        root.querySelector('.problem-explain')?.remove();
        root.querySelectorAll('.problem-options__radio').forEach(el => el.classList.remove('success', 'danger'));
        if (window.jStep === 1) {
          window.jQ1Sub++;
          const ok = picked === 'true';
          root.querySelector(`[data-k="${picked}"]`)?.classList.add(ok ? 'success' : 'danger');
          if (ok) root.querySelectorAll('input').forEach(i => { i.disabled = true; });
          root.insertAdjacentHTML('beforeend', `<div class="problem-explain"><div class="problem-answer-result"><i class="iconfont ${ok ? 'icon-cu-xuanzhong success' : 'icon-cu-cha danger'}"></i>${ok ? '回答正确' : '回答错误'}</div></div>`);
          if (ok) document.querySelector('#nextQ').style.display = 'inline-block';
        } else {
          window.jQ2Sub++;
          const ok = picked === 'false';
          root.querySelector(`[data-k="${picked}"]`)?.classList.add(ok ? 'success' : 'danger');
          if (ok) root.querySelectorAll('input').forEach(i => { i.disabled = true; });
          root.insertAdjacentHTML('beforeend', `<div class="problem-explain"><div class="problem-answer-result"><i class="iconfont ${ok ? 'icon-cu-xuanzhong success' : 'icon-cu-cha danger'}"></i>${ok ? '回答正确' : '回答错误'}</div></div>`);
        }
      };
    };
    bindSubmit();
    document.querySelector('#nextQ').onclick = () => {
      window.jStep = 2;
      document.querySelector('#stage').innerHTML = `${q2Html}<div class="rain-btn" id="submit">提交</div>`;
      bindSubmit();
    };
    document.querySelector('[data-id="j2"]').onclick = () => {
      window.jJumped++;
      document.querySelector('.is-active')?.classList.remove('is-active');
      document.querySelector('[data-id="j2"]').classList.add('is-active');
      history.pushState({}, '', st2);
      document.querySelector('#stage').innerHTML = '<div class="el-empty"><p>暂无题目，请选择其它适合你的知识点</p></div>';
      window.dispatchEvent(new Event('urlchange'));
    };
  }, { st2, q2Html: judgeHtml('jq2', '自卫型国防推行对外侵略扩张。') });

  await click(p, 'modeQuiz');
  await p.locator(panel + ' #apiBox summary').click();
  await view(p, 'apiKey').fill('mock-judge-key');
  await click(p, 'apiSave');
  await view(p, 'autoSubmit').check();
  await click(p, 'aiSolve');
  await p.locator(panel + ' #status').filter({ hasText: '目录中没有后续待做的练习或自测' }).waitFor({ state: 'visible', timeout: 14000 });
  assert.equal(await p.evaluate(() => window.jQ1Sub), 1, '第 1 题答对后不应被选项的 icon-cu-cha 误判为错题');
  assert.equal(await p.evaluate(() => window.jQ2Sub), 2, '第 2 题答错后不应被选项的 icon-cu-xuanzhong 误判为已答对，应自动换选重试通过');
  assert.equal(await p.evaluate(() => window.jJumped), 1);
});
