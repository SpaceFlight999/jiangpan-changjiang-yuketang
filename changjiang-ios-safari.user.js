// ==UserScript==
// @name         江畔 · 长江雨课堂连播与练习（iOS Safari 版）
// @namespace    local.jiangpan.changjiang.ios
// @version      1.3.0
// @description  适配 iOS/iPadOS Safari（Stay / Userscripts / Tampermonkey）：视频连播、DeepSeek / Gemini API 连续自主答题、空自测自动跳过与答错重试。
// @match        https://changjiang.yuketang.cn/*
// @noframes
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.xmlHttpRequest
// @connect      *
// ==/UserScript==

(async () => {
  'use strict';

  const ORIGIN = 'https://changjiang.yuketang.cn';
  const ID = 'jiangpan-study';
  if (window.top !== window || location.origin !== ORIGIN || document.getElementById(ID)) return;
  const all = (root, selector) => Array.from(root.querySelectorAll(selector));
  const clean = str => (str || '').replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const text = node => clean(node?.textContent);
  function shown(el) {
    if (!el?.isConnected || !el.getClientRects().length || el.closest('[hidden],[inert],[aria-hidden="true"]')) return false;
    const style = el.ownerDocument.defaultView.getComputedStyle(el);
    return style.visibility === 'visible' && style.opacity !== '0';
  }
  const visible = (root, sel) => all(root, sel).find(shown);
  const locked = el => !!el.closest(':disabled,[disabled],[aria-disabled="true"],.is-disabled,.is-disable,.disabled,.is-locked,.leaf-detail-disable')
    || !!el.querySelector('.icon--suo,.icon-suoding,.project-nav-item__lock');
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  // 按学生页白名单选择作用范围。地址参数、登录信息和其它页面内容都不参与题目提取。
  function route(doc) {
    const { origin, pathname } = doc.location;
    if (origin !== ORIGIN) return null;
    const path = pathname.replace(/\/+$/, '');
    let m = path.match(/^\/ai-workspace\/lms-graph\/([^/]+)(?:\/(video|exercise|self-test|node|project-overview)(?:\/[^/]+)*)?$/)
      || path.match(/^\/pro\/lms\/[^/]+\/([^/]+)\/(studycontent|video|homework)(?:\/[^/]+)*$/);
    if (m) {
      const type = m[2] === 'video' ? 'video' : /^(exercise|self-test|homework)$/.test(m[2]) ? 'exercise' : 'list';
      return { doc, path, course: m[1], type };
    }
    m = path.match(/^\/v2\/web\/(studentLog|xcloud\/video-student|(?:cloud\/student\/)?exercise|iframe-exercise|iframe-self-test)\/([^/]+)(?:\/[^/]+){0,2}$/);
    if (!m) return null;
    const type = m[1] === 'studentLog' ? 'list' : m[1].endsWith('video-student') ? 'video' : 'exercise';
    return { doc, path, course: m[2], type };
  }

  function currentPage() {
    const root = route(document);
    if (!root) return null;
    if (root.type === 'video') return root;
    for (const frame of all(document, 'iframe')) {
      if (!shown(frame) || !frame.contentDocument) continue;
      const inner = route(frame.contentDocument);
      if (inner?.course === root.course && (root.type === 'list' || inner.type === 'exercise')) return inner;
    }
    return root;
  }

  const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const compactScreen = () => window.innerWidth <= 520 || /iPhone|iPod/i.test(navigator.userAgent);
  const LS_PREFIX = 'jiangpan-ios:';
  const hasSyncGM = typeof GM_getValue === 'function' && typeof GM_setValue === 'function';
  const hasAsyncGM = typeof GM === 'object' && !!GM && typeof GM.getValue === 'function' && typeof GM.setValue === 'function';
  const storageKind = hasSyncGM ? 'GM' : hasAsyncGM ? 'GM4' : 'LS';
  async function getSetting(key, fallback) {
    try {
      if (hasSyncGM) {
        const v = GM_getValue(key, undefined);
        if (v !== undefined) return v;
      }
    } catch { /* fallback */ }
    try {
      if (hasAsyncGM) {
        const v = await GM.getValue(key, undefined);
        if (v !== undefined) return v;
      }
    } catch { /* fallback */ }
    try {
      const raw = localStorage.getItem(LS_PREFIX + key);
      if (raw !== null) return JSON.parse(raw);
    } catch { /* ignore */ }
    return fallback;
  }
  async function putSetting(key, value) {
    let ok = false;
    try { if (hasSyncGM) { GM_setValue(key, value); ok = true; } } catch { /* ignore */ }
    try { if (hasAsyncGM) { await GM.setValue(key, value); ok = true; } } catch { /* ignore */ }
    try { localStorage.setItem(LS_PREFIX + key, JSON.stringify(value)); ok = true; } catch { /* ignore */ }
    return ok;
  }
  const PRESETS = {
    deepseek: { url: 'https://api.deepseek.com/v1', model: 'deepseek-chat', label: 'DeepSeek' },
    gemini: { url: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-3.8-flash', label: 'Gemini' },
    openai: { url: 'https://api.openai.com/v1', model: 'gpt-4o-mini', label: 'OpenAI 兼容' },
  };
  const prefs = { speed: 0, mute: isIOS, skip: true, autoQuiz: false, autoSubmit: false, deepThink: true, autoRetry: true, autoNext: true, ...(await getSetting('settings', {})) };
  const apiCfg = { provider: 'deepseek', ...PRESETS.deepseek, key: '', ...(await getSetting('api', {})) };
  const apiReady = () => !!(apiCfg.url.trim() && apiCfg.model.trim() && apiCfg.key.trim());
  let page = null;
  let running = false;
  let practiceLoop = false;
  let bound = null;
  let change = null;
  let batch = null;
  let aiBusy = false;
  let autoSolvedPath = '';
  let exerciseEnteredAt = 0;

  // 目录中的类型标签与标题分开，避免把标题里含“视频”的测试误判为视频。
  const LEAF = '.leaf-item,.project-nav-leaf,.leaf-detail';
  const TITLE = '.leaf-item-title,.project-nav-leaf__title,.leaf-title .title,.text.text-ellipsis';
  const TREE = '.learning-space-student-chapter-nav,.learning-space-student-knowledge-nav,.learning-space-student-project-nav,.study-content__container,.course-content,.nav-list,.leaf-list';
  const EXPAND = [
    '.nav-item-node-inner > .expand-icon:not(.is-expanded)',
    '.nav-item-title:not(.is-expand) > .expand-icon.icon-jiantoudan-xiangxia',
    '.project-nav-item__expand:not(.is-expanded)',
    '.chapter-list > .header .icon--xialajiantouxiangyou',
    '.section-list > .header .icon--xialajiantouxiangyou',
  ].join(',');
  const ACTIVE = '.is-active,.is-actived,[aria-current="true"],[aria-current="page"]';
  const mediaTitle = doc => text(doc.querySelector('.learning-space-control-unit .unit-title,.header-bar .title'));
  function position(doc) {
    const item = doc.querySelector(':is(' + LEAF + '):is(' + ACTIVE + ')');
    return { item, name: text(item?.querySelector(TITLE)), title: mediaTitle(doc) };
  }
  function moved(before, after) {
    if (before.title && after.title && before.title !== after.title) return true;
    return before.item && after.item && before.item !== after.item
      && (before.item.isConnected || before.name !== after.name);
  }
  function isVideo(item) {
    const tag = text(item.querySelector('.leaf-item-tag,.project-nav-leaf__tag,.leaf-title .unit-tag'));
    return tag ? /^(视频|视频课|视频片段|片段|video|clip)$/i.test(tag) : !!item.querySelector('.icon--shipin');
  }
  function isExercise(item) {
    if (item.querySelector('.exam-proctor') || /监考|考试/.test(text(item))) return false;
    const tag = text(item.querySelector('.leaf-item-tag,.project-nav-leaf__tag,.leaf-title .unit-tag'));
    return tag ? /^(作业|练习|自测|习题|章节测验|随堂测验|homework|exercise|self-test)$/i.test(tag)
      : !!item.querySelector('.icon--zuoye');
  }
  const isTargetLeaf = item => isVideo(item) || (prefs.autoQuiz && isExercise(item));
  function completed(item) {
    return !!item.querySelector('.icon-yuanquangou,.icon-yuanquangou-mianzhuang')
      || /已完成|(?:^|\D)100\s*%/.test(text(item.querySelector('.progress-wrap,.progress-time,.leaf-item-status,.project-nav-leaf__status')));
  }
  const SIDEBAR_OPEN = '.learning-space-student .menu-nav-btn,.header-bar .catalogue,.nav-btn.icon-zhankai,.icon-zhankai1';
  const hasNav = doc => !!(visible(doc, TREE) || visible(doc, SIDEBAR_OPEN)
    || visible(doc, '.learning-space-control-unit .control-right .unit-arrow.arrow-reverse:not(.is-disable),.header-bar .btn-next'));
  function nextStep(doc, first, onlyExercise = false) {
    const filter = visible(doc, '.nav-search input,.study-content__container .search-input input');
    if (filter?.value.trim()) return { reason: '请清空目录搜索，再继续' };
    const wantLeaf = el => onlyExercise ? isExercise(el) : isTargetLeaf(el);
    const tree = visible(doc, TREE);
    if (!tree) {
      const show = visible(doc, SIDEBAR_OPEN);
      if (show && !locked(show)) return { expand: show };
    }
    if (tree) {
      const nodes = all(tree, LEAF + ',' + EXPAND + ',.nav-item-title.is-active,.project-nav-item__title.is-active').filter(shown);
      let at = nodes.findIndex(el => el.matches(LEAF) && el.matches(ACTIVE));
      if (at < 0 && !first) {
        const title = mediaTitle(doc);
        const same = nodes.filter(el => title && el.matches(LEAF) && wantLeaf(el) && text(el.querySelector(TITLE)) === title);
        if (same.length === 1) at = nodes.indexOf(same[0]);
      }
      if (at < 0) at = nodes.findIndex(el => el.matches('.nav-item-title.is-active,.project-nav-item__title.is-active'));
      if (at >= 0 || first) {
        for (const el of nodes.slice(at + 1)) {
          if (locked(el)) continue;
          if (el.matches(EXPAND)) return { expand: el };
          if (el.matches(LEAF) && wantLeaf(el) && !(prefs.skip && completed(el))) return { target: el };
        }
        if (nodes.length) return { reason: onlyExercise ? '目录中没有后续待做的练习或自测' : prefs.autoQuiz ? '目录中没有后续可处理的课程项' : '目录中没有后续可播放的视频' };
      }
    }
    if (!first) {
      // 只用课程自己的“下一单元”，不用通用“下一题”；纯练习连续模式无目录时允许使用知识点底部下一项。
      const next = visible(doc, '.learning-space-control-unit .control-right .unit-arrow.arrow-reverse,.header-bar .btn-next')
        || (onlyExercise && visible(doc, '.nav-footer .nav-next:not(.is-disabled)'));
      if (next && !locked(next)) return { target: next };
      if (next) return { reason: onlyExercise ? '本单元练习已全部完成' : '本单元已播完，请查看课程目录' };
    }
    return { reason: tree ? '无法确定当前位置，请打开要学习的课程节' : '请展开课程目录或打开一个课程节' };
  }

  function mainVideo(doc) {
    const candidates = all(doc, 'video').filter(v =>
      shown(v) && !v.closest('.other-video,.digital-human-video-box,.comment-item,.el-dialog,[role="dialog"],.problem-common')
      && v.duration !== Infinity);
    const main = candidates.filter(v => v.closest('.learning-center-player,.xt_video_player_wrap,.xtplayer,.video-main,.main-video,.video-container'));
    return (main.length ? main : candidates).sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  }

  // 仅在点击切节时写入短效交接标记，允许同一标签页的整页跳转。
  const HANDOFF = ID + ':next';
  function takeHandoff() {
    try {
      const raw = sessionStorage.getItem(HANDOFF);
      sessionStorage.removeItem(HANDOFF);
      return JSON.parse(raw);
    } catch { return null; }
  }
  const incoming = takeHandoff();
  const sourceOf = v => v.currentSrc || v.getAttribute('src') || v.querySelector('source')?.src || '';
  function cancelChange() {
    if (change?.clicked) takeHandoff();
    change = null;
  }
  function stop(message, pause = false) {
    running = false;
    practiceLoop = false;
    cancelChange();
    if (bound && pause && !bound.video.paused) bound.video.pause();
    if (bound?.mutedByUs) applyMute(bound, false);
    status(message);
  }
  function samePage(a, b) {
    return a && b && a.doc === b.doc && a.path === b.path;
  }
  function promptOpen(doc) {
    return visible(doc, '[role="dialog"][aria-modal="true"],.el-message-box,.el-dialog,.el-overlay-dialog,.v-modal,.problem-common');
  }
  async function advance(first, fromExercise = false) {
    const activeLoop = running || (fromExercise && practiceLoop);
    if (!activeLoop || change || !page) return;
    const onlyExercise = fromExercise && practiceLoop && !running;
    const navDoc = fromExercise && !visible(page.doc, TREE) ? document : page.doc;
    const move = change = { page, media: bound, clicked: false };
    const start = position(navDoc);
    const valid = () => (running || (fromExercise && practiceLoop)) && move === change && samePage(move.page, currentPage())
      && (first || fromExercise || (bound === move.media && bound?.video.ended && bound.src === sourceOf(bound.video)));
    if (!first && !fromExercise) {
      status('本节已播完，正在查找下一节');
      await sleep(1400); // 给网页本身的记录和自动切换留出时间。
    }
    const opened = new Set();
    for (let i = 0; i < 120 && valid(); i++) {
      const doc = navDoc;
      if (!first && !fromExercise) {
        // 有些课先切高亮，过几秒才替换 video.src。此时不要再点一次。
        const now = position(doc);
        if (moved(start, now) || moved(move.media.position, now)) {
          move.deadline = Date.now() + 15000;
          status('网页正在切换视频');
          return;
        }
      }
      if (!fromExercise && (promptOpen(doc) || (doc !== document && promptOpen(document)))) {
        stop('请先处理页面提示，再继续连播');
        return;
      }
      const step = nextStep(doc, first, onlyExercise);
      if (step.reason) {
        stop(step.reason);
        return;
      }
      if (step.expand) {
        if (opened.has(step.expand)) {
          stop('目录未展开，请手动展开后重试');
          return;
        }
        opened.add(step.expand);
        status('正在自动展开后续章节');
        step.expand.click();
        await sleep(360);
        continue;
      }
      if (!valid()) break;
      move.clicked = true;
      move.deadline = Date.now() + 15000;
      try {
        sessionStorage.setItem(HANDOFF, JSON.stringify({
          course: page.course, path: page.path, until: move.deadline,
          mode: onlyExercise ? 'practice' : 'video',
        }));
      } catch { /* 禁用站点存储时，页内切换仍可用。 */ }
      status(isExercise(step.target) ? '正在打开下一节练习' : '正在打开视频');
      step.target.click();
      schedule();
      return;
    }
    if (move === change) {
      cancelChange();
      if (validPage(move) && opened.size >= 120) stop('已展开多级目录，请确认下一节');
      else schedule();
    }
  }
  const validPage = move => samePage(page, move.page) && samePage(page, currentPage());
  const playerBox = v => v.closest('.xt_video_player_container,.xt_video_player_wrap,.xtplayer,.learning-center-player,.video-main,.main-video,.video-container') || v.ownerDocument;
  function hoverClick(holder, target) {
    if (holder) {
      holder.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 0, clientY: 0 }));
      holder.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 10, clientY: 10 }));
    }
    target.click();
    if (holder) holder.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, clientX: 0, clientY: 0 }));
  }
  // XtPlayer 会在 timeupdate 与定时器里按内部倍速/静音状态覆盖 video 属性，需走播放器自身控件。
  function ensureInline(v) {
    try {
      v.playsInline = true;
      v.setAttribute('playsinline', '');
      v.setAttribute('webkit-playsinline', '');
      v.setAttribute('x5-playsinline', 'true');
    } catch { /* ignore */ }
  }
  function applySpeed(link) {
    if (!prefs.speed) return;
    const v = link.video;
    const items = all(playerBox(v), '.xt_video_player_speed li[data-speed],ul[data-type="speed"] li[data-speed],[data-speed]');
    if (items.length) {
      const target = items.find(el => Math.abs(Number(el.getAttribute('data-speed')) - prefs.speed) < 0.01);
      if (target) {
        if (!target.classList.contains('xt_video_player_common_active') || Math.abs(v.playbackRate - prefs.speed) > 0.01) {
          hoverClick(target.closest('.xt_video_player_speed'), target);
        }
        return;
      }
    }
    if (Math.abs(v.playbackRate - prefs.speed) > 0.01) v.playbackRate = prefs.speed;
  }
  function applyMute(link, want) {
    const v = link.video;
    const icon = playerBox(v).querySelector('.xt_video_player_volume .xt_video_player_common_icon');
    if (want) {
      if (icon && !icon.classList.contains('xt_video_player_common_icon_muted')) {
        hoverClick(icon.closest('.xt_video_player_volume'), icon);
        link.mutedByUs = true;
      }
      if (!v.muted) {
        v.muted = true;
        link.mutedByUs = true;
      }
    } else if (link.mutedByUs) {
      if (icon?.classList.contains('xt_video_player_common_icon_muted')) {
        hoverClick(icon.closest('.xt_video_player_volume'), icon);
      }
      v.muted = false;
      link.mutedByUs = false;
    }
  }
  function applyMediaOptions(link) {
    ensureInline(link.video);
    applySpeed(link);
    applyMute(link, prefs.mute);
  }
  async function playOnce() {
    const link = bound;
    if (!running || change || !link || link.attempted) return;
    const v = link.video;
    if (v.ended) { advance(false); return; }
    if (!link.src && !v.readyState) { status('等待视频加载'); return; }
    if (promptOpen(page.doc)) { stop('请先处理页面提示，再继续连播'); return; }
    link.attempted = true;
    status('正在加载视频');
    try {
      applyMediaOptions(link);
      await v.play();
      if (bound === link && running && !v.paused && !change) status('正在连播');
    } catch (error) {
      if (!running || bound !== link || change || link.src !== sourceOf(v)) return;
      if (error.name === 'AbortError' && v.readyState === 0) {
        link.attempted = false;
        return;
      }
      stop(error.name === 'NotAllowedError' ? 'Safari 限制自动播放，请勾选静音或轻点播放器后重试'
        : '播放受阻，请在网页播放器上轻点播放后重试');
    }
  }
  function bind(v) {
    const src = v && sourceOf(v);
    if (bound?.video === v && bound?.src === src) return;
    const old = bound;
    old?.events.abort();
    const mutedByUs = !!old?.mutedByUs && old.video === v;
    if (old?.mutedByUs && old.video !== v) applyMute(old, false);
    bound = null;
    if (!v) { renderTime(); return; }
    ensureInline(v);
    const link = bound = { video: v, src, attempted: false, mutedByUs, speedTries: 0, position: position(v.ownerDocument), events: new AbortController() };
    const on = (type, fn) => v.addEventListener(type, fn, { signal: link.events.signal });
    on('loadedmetadata', () => {
      if (running && !change && sourceOf(v) === link.src) applyMediaOptions(link);
      schedule();
    });
    on('canplay', () => {
      if (running && !change && sourceOf(v) === link.src) applyMediaOptions(link);
    });
    on('emptied', schedule);
    on('loadstart', schedule);
    on('playing', () => {
      link.position = position(v.ownerDocument);
      if (change?.media === link && !change.clicked) cancelChange();
      if (running && !change) {
        applyMediaOptions(link);
        status('正在连播');
      }
    });
    on('pause', () => {
      if (running && !change && !v.ended && !v.seeking && v.readyState > 0) status('视频已暂停，可在播放器继续');
    });
    on('error', () => {
      if (running && !change && v.error) stop('视频加载失败，请检查网页播放器');
    });
    on('timeupdate', renderTime);
    on('ratechange', () => {
      renderTime();
      if (running && !change && prefs.speed && Math.abs(v.playbackRate - prefs.speed) > 0.01 && link.speedTries < 6) {
        link.speedTries++;
        setTimeout(() => {
          if (bound === link && running && !change && sourceOf(v) === link.src) applySpeed(link);
        }, 120);
      }
    });
    on('durationchange', renderTime);
    on('ended', () => {
      if (running && bound === link && v.ended && link.src === sourceOf(v) && samePage(page, currentPage())) advance(false);
    });
    renderTime();
  }
  // 只读题干和选项。先取公式的文本表示，不把位图、渲染副本或答案说明混进去。
  function words(root) {
    if (!root) return '';
    let incomplete = false;
    function walk(el) {
      if (el.nodeType === 3) return el.nodeValue;
      if (el.nodeType !== 1) return '';
      if (el.matches('script[type^="math/tex"]')) return '$' + text(el) + '$';
      if (el.matches('.MathJax,.MathJax_Display,.MathJax_SVG,.MathJax_Preview,.MathJax_SVG_Display,.MathJax_SVG_Hidden')) {
        if (!el.parentElement?.querySelector('script[type^="math/tex"]')) incomplete = true;
        return '';
      }
      if (el.matches('script,style,noscript,template,[hidden],[aria-hidden="true"],.problem-common__body-type-label,.icon-status')) return '';
      if (el !== root && el.ownerDocument.defaultView.getComputedStyle(el).display === 'none') return '';
      if (el.matches('input.blank-input')) return ' ___ ';
      if (el.matches('img,svg,canvas,video,audio,iframe,math,.katex,mjx-container')) {
        const tex = el.getAttribute('data-latex') || el.getAttribute('data-tex')
          || el.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
        if (clean(tex)) return '$' + clean(tex) + '$';
        incomplete = true;
        return '';
      }
      if (el.matches('input,textarea,button,select')) return '';
      if (el.matches('br')) return ' ';
      const content = Array.from(el.childNodes, walk).join('');
      if (el.matches('sup,sub')) return (el.matches('sup') ? '^' : '_') + '{' + content + '}';
      return el.matches('div,p,li,tr,td,th') ? ' ' + content + ' ' : content;
    }
    const result = clean(walk(root));
    return incomplete ? '' : result;
  }

  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const INPUT = 'input[type="radio"],input[type="checkbox"]';
  const chosen = option => option.matches('.is-checked,[aria-checked="true"]')
    || !!option.querySelector('input:checked,.is-checked,[aria-checked="true"]');
  const CHECKBOX = '.problem-options__checkbox,.el-checkbox,.rain-checkbox,.checkboxInput,input[type="checkbox"]';
  const RADIO = '.problem-options__radio,.el-radio,.rain-radio,.radioInput,input[type="radio"]';
  const OPTION_CLICK = '.el-checkbox,.el-radio,.rain-checkbox,.rain-radio,.checkboxInput,.radioInput';
  const hasPart = (root, selector) => root.matches(selector) || !!root.querySelector(selector);
  function inspect(root, opts = {}) {
    const body = root.querySelector('.problem-common__body-content') || root.querySelector('.problem-common__body') || root.querySelector('.problem-body');
    const type = text(root.querySelector('.item-type,.problem-common__body-type-label'));
    if (!body || !shown(body) || root.parentElement.closest('.problem-common,.material-problem,.material-question-mobile')
      || /材料|投票|编程|主观|简答|poll|subjective/i.test(type)) return null;
    if (locked(root) || root.querySelector('.is-teacher-preview')) return 'done';
    if (!opts.allowRetry && root.querySelector('.problem-explain,.problem-answer-result-card')) return 'done';
    if (opts.allowRetry && root.querySelector('.problem-answer-result-card__answer--success,.icon-cu-xuanzhong')) return 'done';
    const stem = words(body);
    const options = all(root, '.problem-common__options .option-item,.list-unstyled-radio .el-radio,.list-unstyled-checkbox .el-checkbox');
    const blanks = all(body, 'input.blank-input');
    if (!stem || (options.length && blanks.length)) return null;
    if (blanks.length) {
      if (blanks.some(input => locked(input) || input.readOnly || !shown(input) || (!opts.allowRetry && input.value))) return 'done';
      return { root, stem, kind: '填', blanks, options, values: [], key: JSON.stringify(['填', stem, blanks.length]) };
    }
    if (options.length < 2 || options.length > 26 || options.some(el => !shown(el))) return null;
    if (options.some(el => locked(el) || (!opts.allowRetry && chosen(el)) || el.querySelector(':disabled,.is-disabled'))) return 'done';
    const values = options.map(el => words(el.querySelector('.option-item__text,.checkboxText,.radioText')));
    if (values.includes('') || new Set(values).size < values.length) return null;
    // 题型文字来自课程正文，优先采用。新版选项可能只有容器与选中状态，没有原生 input。
    const multi = options.every(el => hasPart(el, CHECKBOX));
    const radio = options.every(el => hasPart(el, RADIO));
    let kind = /多选|多项|不定项|双选|multiple[ -]?choice|checkbox/i.test(type) ? '多'
      : /判断|true\s*\/\s*false|judg/i.test(type) ? '判'
      : /单选|单项|single[ -]?choice/i.test(type) ? '单' : null;
    if (!kind) kind = multi && !radio ? '多' : radio && !multi ? '单' : null;
    if (!kind || (multi && radio) || (multi && kind !== '多') || (radio && kind === '多')) return null;
    // 引用了字母或相对顺序的题，换序就视为不同题目。
    const ref = new RegExp('(?:^|[^a-zA-Z])[' + letters.slice(0, values.length) + ']+(?:[^a-zA-Z]|$)');
    const positional = [stem, ...values].some(s => ref.test(s.normalize('NFKC'))
      || /以上|上述|前[一二三四两\d]|第[一二三四五六两\d]+[项个]|all of|none of|both [a-z] and/i.test(s));
    const normal = positional ? values : [...values].sort();
    return { root, stem, kind, blanks, options, values, normal, key: JSON.stringify([kind, stem, normal]) };
  }

  async function digest(str) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
  }
  function compact(items) {
    if (!items.length) return '';
    const rules = [];
    if (items.some(q => q.options.length)) rules.push('题号+字母，多选连写');
    if (items.some(q => q.blanks.length)) rules.push('填空用题号=甲|乙');
    return ['逐行答' + rules.join('，') + '，未知用?',
      ...items.map((q, index) => {
        const title = (index + 1) + q.kind + ' ' + q.stem;
        if (!q.options.length) return title;
        const choices = q.values.map((s, i) => letters[i] + (/^[a-zA-Z]/.test(s) ? '.' : '') + s);
        return title + '\n' + choices.join(' ');
      }),
    ].join('\n');
  }
  function validIndices(q, values) {
    return Array.isArray(values) && values.length > 0 && new Set(values).size === values.length
      && (q.kind === '多' || values.length === 1)
      && values.every(n => Number.isInteger(n) && n >= 0 && n < q.values.length);
  }
  function parseAnswers(str, items) {
    const result = new Map();
    for (const line of str.split(/\r?\n/).map(s => s.trim()).filter(Boolean)) {
      const parts = line.match(/^(\d+)\s*[.、:：]?\s*(.+)$/);
      const q = parts && items[Number(parts[1]) - 1];
      if (!q || result.has(q)) throw Error('请检查题号，每题单独一行且不要重复');
      const raw = parts[2].trim();
      if (raw === '?' || raw === '？') { result.set(q, null); continue; }
      if (q.kind === '填') {
        const values = raw.startsWith('=') ? raw.slice(1).split('|').map(s => s.trim()) : [];
        if (values.length !== q.blanks.length || values.some(s => !s || s.length > 500))
          throw Error('第 ' + parts[1] + ' 题应使用 = 后接 ' + q.blanks.length + ' 个答案，多空用 | 分开');
        result.set(q, values);
      } else {
        const ids = [...raw.replace(/[\s,，、]/g, '').toUpperCase()].map(c => letters.indexOf(c));
        if (!validIndices(q, ids)) throw Error('请检查第 ' + parts[1] + ' 题的选项字母和数量');
        result.set(q, ids.map(i => q.normal.indexOf(q.values[i])));
      }
    }
    return result;
  }

  let scanId = 0;
  function clearBatch() {
    scanId++;
    batch = null;
    ui.work.hidden = true;
    ui.prompt.value = ui.answers.value = '';
    ui.remember.checked = false;
    ui.stats.textContent = ui.note.textContent = '';
    ui.read.disabled = false;
  }
  const memoryKey = course => 'practice-v1:' + course;
  async function readPractice() {
    sync(); // 用户可能在 iframe 刚加载完成、定时刷新前点下读取。
    if (page?.type !== 'exercise' || !samePage(page, currentPage())) return;
    clearBatch();
    const id = scanId;
    const scope = page;
    ui.read.disabled = true;
    const questions = new Map();
    let done = 0, manual = 0, total = 0;
    for (const el of all(scope.doc, '.problem-common').filter(shown)) {
      total++;
      const q = inspect(el);
      if (!q) { manual++; continue; }
      if (q === 'done') { done++; continue; }
      if (!questions.has(q.key)) questions.set(q.key, { ...q, roots: [] });
      questions.get(q.key).roots.push(el);
    }
    const groups = [...questions.values()];
    const bank = await getSetting(memoryKey(scope.course), {});
    for (const q of groups) {
      if (!q.options.length) continue;
      q.id = await digest(q.key);
      if (validIndices(q, bank[q.id])) q.saved = bank[q.id];
    }
    if (id !== scanId || !samePage(scope, currentPage())) return;
    const items = groups.filter(q => !q.saved);
    batch = { scope, groups, items, manual, done, total };
    ui.read.disabled = false;
    ui.read.textContent = '重新读取';
    ui.stats.textContent = total ? `共 ${total} 题，已答或锁定 ${done}，需手动 ${manual}，合并重复 ${total - done - manual - groups.length}，记忆命中 ${groups.length - items.length}。`
      : '没有读到可见题目。请打开练习正文，等加载完成后重读。';
    ui.work.hidden = !groups.length;
    ui.promptBlock.hidden = !items.length;
    ui.prompt.value = compact(items);
    ui.answers.value = '';
    ui.fill.textContent = items.length === groups.length ? '预填答案' : '预填答案和记忆';
    ui.fill.disabled = false;
    ui.rememberLabel.hidden = !items.some(q => q.options.length);
    ui.forget.hidden = !Object.keys(bank).length;
    ui.note.textContent = '';
    status(items.length ? `待答 ${items.length} 题` : groups.length ? '可用本课记忆预填' : '没有待答的文字题');
    return batch;
  }

  const SYS_FAST = '你是严谨的中国高校课程助教。只按要求格式输出最终答案，不要解释、前缀或代码块。';
  const SYS_DEEP = '你是严谨的中国高校课程考试专家。请逐题仔细核对题干关键词（尤其“不正确/不属于/错误/除外”等否定词）与每个选项（多选题严格核实每项对错，不漏选也不多选），在<think>中用极简一句完成核对，最后只在<ans>标签内严格按要求格式逐行输出最终答案，不要在<ans>内添加任何解释。';
  const courseTopic = () => clean(mediaTitle(document) || document.title.replace(/[-|·—]*\s*长江雨课堂.*$/i, '')).slice(0, 40);
  function gmRequest(details) {
    return new Promise((resolve, reject) => {
      const reqFn = typeof GM_xmlhttpRequest === 'function'
        ? GM_xmlhttpRequest
        : (typeof GM === 'object' && GM && typeof GM.xmlHttpRequest === 'function' ? GM.xmlHttpRequest.bind(GM) : null);
      if (!reqFn) {
        reject(Error('当前 Safari 脚本扩展不支持跨域请求，请使用 Stay、Userscripts 或 Tampermonkey'));
        return;
      }
      let settled = false;
      const done = (ok, val) => { if (!settled) { settled = true; ok ? resolve(val) : reject(val); } };
      try {
        const ret = reqFn({
          timeout: 45000,
          ...details,
          onload: res => done(true, res),
          onerror: () => done(false, Error('网络请求失败，请检查接口地址、网络代理或扩展跨域权限')),
          ontimeout: () => done(false, Error('模型响应超时（45 秒），请稍后重试')),
        });
        if (ret && typeof ret.then === 'function') {
          ret.then(res => { if (res && typeof res.status === 'number') done(true, res); },
            () => done(false, Error('网络请求失败，请检查接口地址或 Safari 扩展跨域权限')));
        }
      } catch {
        done(false, Error('发起模型请求异常，请检查 Safari 扩展权限'));
      }
    });
  }
  function cleanReply(raw, items = null) {
    const str = raw || '';
    const ansBlocks = [...str.matchAll(/<ans>([\s\S]*?)<\/ans>/gi)];
    const body = ansBlocks.length ? ansBlocks[ansBlocks.length - 1][1] : str;
    const lines = body
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/```[a-z]*\s*([\s\S]*?)```/gi, '$1')
      .replace(/\*\*|__/g, '')
      .replace(/^\s*[-*•]\s*/gm, '')
      .split(/\r?\n/)
      .map(s => s.trim())
      .filter(Boolean);
    if (!items?.length) return lines.join('\n');
    const normalized = [];
    for (let line of lines) {
      // 容错模型在多选时常输出“1多 A、B、C。”、“1. [A/B/C]”或单题省略题号“ABC”
      if (items.length === 1 && !/^\d/.test(line)) {
        const bare = line.replace(/^(?:答案|选项|答)?\s*[:：]?\s*/, '').replace(/[。；;.]+$/, '').trim();
        if (bare && /^[A-Za-z\s,，、;；./|()（）[\]【】+与和及]+$/.test(bare)) line = '1' + bare;
      }
      const m = line.match(/^(\d+)\s*(?:[单多判填]选?题?)?\s*[.、:：]?\s*(.+)$/);
      if (!m) continue;
      const q = items[Number(m[1]) - 1];
      if (!q) { normalized.push(line); continue; }
      let rhs = m[2].trim().replace(/[。；;]+$/, '').trim();
      if (q.kind !== '填' && rhs !== '?' && rhs !== '？') {
        const cleaned = rhs.replace(/^(?:选|答案|选项|为)?\s*[:：]?\s*/, '')
          .replace(/[\s,，、;；./|()（）[\]【】+与和及]/g, '')
          .toUpperCase();
        if (/^[A-Z]+$/.test(cleaned)) {
          rhs = [...new Set(cleaned)].join('');
        }
      }
      normalized.push(m[1] + rhs);
    }
    return (normalized.length ? normalized : lines).join('\n');
  }
  async function callModel(promptText, opts = {}) {
    if (!apiReady()) throw Error('请先展开「模型 API 设置」填写接口地址、模型名和 API Key');
    const base = apiCfg.url.trim().replace(/\/+$/, '');
    const model = apiCfg.model.trim();
    const key = apiCfg.key.trim();
    const useDeep = !opts.fast && prefs.deepThink;
    const sys = useDeep ? SYS_DEEP : SYS_FAST;
    const topic = !opts.fast ? courseTopic() : '';
    const userPrompt = topic ? '课程参考：' + topic + '\n' + promptText : promptText;
    let url, headers, payload;
    if (apiCfg.provider === 'gemini') {
      url = /generateContent$/i.test(base)
        ? base
        : base + '/models/' + encodeURIComponent(model) + ':generateContent';
      headers = { 'Content-Type': 'application/json', 'x-goog-api-key': key };
      payload = {
        systemInstruction: { parts: [{ text: sys }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: { temperature: 0 },
      };
    } else {
      url = /\/chat\/completions$/i.test(base) ? base : base + '/chat/completions';
      headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key };
      payload = {
        model,
        temperature: 0,
        messages: [
          { role: 'system', content: sys },
          { role: 'user', content: userPrompt },
        ],
      };
    }
    const res = await gmRequest({ method: 'POST', url, headers, data: JSON.stringify(payload) });
    let data = null;
    try { data = JSON.parse(res.responseText || '{}'); } catch { /* handled below */ }
    if (res.status < 200 || res.status >= 300) {
      const msg = data?.error?.message || data?.message || '';
      if (res.status === 401 || res.status === 403) throw Error('API Key 无效或无权限（HTTP ' + res.status + '）');
      if (res.status === 429) throw Error('模型接口限流或额度不足（HTTP 429）');
      throw Error('模型接口报错（HTTP ' + res.status + (msg ? '：' + msg.slice(0, 240) : '') + '）');
    }
    const raw = apiCfg.provider === 'gemini'
      ? (data?.candidates?.[0]?.content?.parts || []).filter(p => !p.thought && p.text).map(p => p.text).join('\n')
      : data?.choices?.[0]?.message?.content;
    const cleaned = cleanReply(raw, opts.items);
    if (!cleaned) throw Error('模型未返回有效文本，请检查模型名或重试');
    return cleaned;
  }
  const BTN_SEL = 'button,.el-button,.rain-btn,.rain-text-btn,.submit-btn,.btn-submit,[role="button"],a.btn,.problem-fixedbar [class*="btn"]';
  const findActionBtn = (root, re) => all(root, BTN_SEL)
    .filter(el => shown(el) && !locked(el) && !el.closest('#' + ID) && re.test(text(el)))
    .pop();
  async function clickSubmit(doc) {
    const docs = doc === document ? [document] : [doc, document];
    const re = /^(提交|重新提交|提交答案|提交作业|确认提交|保存并提交|submit)$/i;
    let btn = null;
    // Vue 在点选选项后可能异步解除 RainBtn 的 disabled 状态，短轮询等待按钮可用。
    for (let i = 0; i < 8 && !btn; i++) {
      for (const d of docs) {
        btn = findActionBtn(d, re);
        if (btn) break;
      }
      if (!btn) await sleep(100);
    }
    if (!btn) return false;
    btn.click();
    await sleep(320);
    for (const d of docs) {
      const modal = visible(d, '.el-message-box,.el-dialog');
      if (!modal) continue;
      const ok = findActionBtn(modal, /^(确定|确认|确认提交|提交|ok|confirm)$/i);
      if (ok) { ok.click(); await sleep(300); break; }
    }
    return true;
  }

  async function fillQuestion(q, values, opts = {}) {
    if (q.kind === '填') {
      if (q.blanks.some((el, i) => el.maxLength >= 0 && values[i].length > el.maxLength)) return false;
      for (const [i, input] of q.blanks.entries()) {
        if ((!opts.replace && input.value) || locked(input)) return false;
        input.value = values[i];
        for (const event of ['input', 'change']) input.dispatchEvent(new Event(event, { bubbles: true }));
      }
      return q.blanks.every((el, i) => el.value === values[i]);
    }
    const targets = values.map(n => q.options[q.values.indexOf(q.normal[n])]);
    if (targets.some(el => !el || !shown(el) || locked(el))) return false;
    // Vue 2 的 el-checkbox 共享同一数组 v-model，每次点击后需让出微任务/短延时，避免下一次点击读到旧数组覆盖前一项。
    const toggleOpt = async (el, want) => {
      const primary = el.querySelector(INPUT) || el.querySelector(OPTION_CLICK) || el;
      primary.click();
      await sleep(60);
      if (chosen(el) !== want) {
        const fallback = el.querySelector('.checkboxInput,.radioInput,.option-item__label') || el;
        if (fallback !== primary) {
          fallback.click();
          await sleep(60);
        }
      }
    };
    if (opts.replace) {
      // 重试时网页可能保留了上次勾选的选项：先取消多余勾选，再勾选新目标。
      if (q.kind === '多') {
        for (const el of q.options) if (chosen(el) && !targets.includes(el) && !locked(el)) await toggleOpt(el, false);
        for (const el of targets) if (!chosen(el)) await toggleOpt(el, true);
      } else {
        for (const el of targets) if (!chosen(el)) await toggleOpt(el, true);
        for (const el of q.options) if (chosen(el) && !targets.includes(el) && !locked(el)) await toggleOpt(el, false);
      }
      return q.options.every(el => chosen(el) === targets.includes(el));
    }
    for (const el of targets) {
      if (chosen(el)) return false;
      await toggleOpt(el, true);
    }
    return q.options.every(el => chosen(el) === targets.includes(el));
  }

  const displayCombo = (q, values) => values
    .map(n => q.values.indexOf(q.normal[n]))
    .filter(i => i >= 0)
    .sort((a, b) => a - b)
    .map(i => letters[i])
    .join('');

  function isWrongResult(doc, root) {
    if (root?.querySelector('.problem-answer-result-card__answer--success,.icon-cu-xuanzhong')) return false;
    if (root?.querySelector('.problem-answer-result-card__answer--danger,.icon-cuowu,.icon-cu-cha,.icon--banduibancuo,.icon-yuanquancha-mianzhuang1')) return true;
    const docs = doc === document ? [document] : [doc, document];
    for (const d of docs) {
      for (const el of all(d, '.el-message--error,.rain-message,.problem-answer-result-card,.xt_video_player_alert,[role="alert"]').filter(shown)) {
        const s = text(el);
        if (/回答正确|答对了|恭喜|棒棒哒/.test(s)) return false;
        if (/回答错误|回答半对|答错了|作答错误|答案错误|再试一次|别气馁/.test(s)) return true;
      }
    }
    if (root && /回答错误|回答半对|答错了|作答错误|答案错误|再试一次/.test(text(root)) && !/回答正确|答对了/.test(text(root))) return true;
    return !!findActionBtn(doc, /^(重新作答|再试一次|重做)$/);
  }

  function nextUntriedFallback(q, triedSet) {
    const n = q.values.length;
    if (q.kind !== '多') {
      for (let i = 0; i < n; i++) {
        if (!triedSet.has(letters[i])) return [q.normal.indexOf(q.values[i])];
      }
      return null;
    }
    // 多选按常见 2~N 项组合顺序枚举未尝试过的组合（最多尝试前若干个）。
    const pick = (start, k, acc) => {
      if (acc.length === k) {
        const code = acc.map(i => letters[i]).join('');
        return triedSet.has(code) ? null : acc.map(i => q.normal.indexOf(q.values[i]));
      }
      for (let i = start; i <= n - (k - acc.length); i++) {
        const found = pick(i + 1, k, [...acc, i]);
        if (found) return found;
      }
      return null;
    };
    for (let k = 2; k <= n; k++) {
      const found = pick(0, k, []);
      if (found) return found;
    }
    for (let i = 0; i < n; i++) {
      if (!triedSet.has(letters[i])) return [q.normal.indexOf(q.values[i])];
    }
    return null;
  }

  async function pickAlternative(q, triedSet) {
    if (q.kind !== '多') {
      const left = [];
      for (let i = 0; i < q.values.length; i++) if (!triedSet.has(letters[i])) left.push(i);
      if (!left.length) return null;
      if (left.length === 1) return [q.normal.indexOf(q.values[left[0]])];
    }
    if (apiReady()) {
      try {
        const prompt = '以下题目之前的作答已被系统判错，请排除错误答案后重新选择最可能的正确答案，不要重复已排除选项：\n'
          + compact([q]) + '\n【已排除错误答案：' + [...triedSet].join('、') + '】';
        const reply = await callModel(prompt, { items: [q] });
        const parsed = parseAnswers(reply, [q]).get(q);
        if (parsed && validIndices(q, parsed) && !triedSet.has(displayCombo(q, parsed))) return parsed;
      } catch { /* 模型失败或重复错项时回退到确定性枚举 */ }
    }
    return nextUntriedFallback(q, triedSet);
  }

  async function retryWrongOnDoc(doc, entries, opts = {}) {
    if (!prefs.autoRetry || !entries.length) return { ok: true, retried: 0 };
    const triedByKey = new Map();
    for (const e of entries) {
      if (!e.q.options.length) continue;
      if (!triedByKey.has(e.q.key)) triedByKey.set(e.q.key, new Set());
      triedByKey.get(e.q.key).add(displayCombo(e.q, e.values));
    }
    let retried = 0;
    for (let attempt = 0; attempt < 5; attempt++) {
      await sleep(600);
      if (opts.guard && !opts.guard()) return { ok: false, retried };
      const wrongEntries = entries.filter(e => e.q.options.length && shown(e.root) && isWrongResult(doc, e.root));
      if (!wrongEntries.length) return { ok: true, retried };
      const retryBtn = findActionBtn(doc, /^(重新作答|再试一次|重做)$/);
      if (retryBtn) {
        retryBtn.click();
        await sleep(320);
      }
      let changed = 0;
      for (const e of wrongEntries) {
        const fresh = shown(e.root) && inspect(e.root, { allowRetry: true });
        if (!fresh || fresh === 'done' || fresh.key !== e.q.key) continue;
        const triedSet = triedByKey.get(e.q.key) || new Set();
        status(`第 ${attempt + 1} 次判错，自动换选另一项…`);
        const alt = await pickAlternative(fresh, triedSet);
        if (!alt) continue;
        if (!(await fillQuestion(fresh, alt, { replace: true }))) continue;
        e.values = alt;
        triedSet.add(displayCombo(fresh, alt));
        triedByKey.set(e.q.key, triedSet);
        changed++;
        await sleep(30);
      }
      if (!changed) return { ok: false, retried };
      retried++;
      const resubmitted = await clickSubmit(doc);
      if (!resubmitted) return { ok: false, retried };
    }
    await sleep(500);
    const stillWrong = entries.some(e => e.q.options.length && shown(e.root) && isWrongResult(doc, e.root));
    return { ok: !stillWrong, retried };
  }

  async function fillPractice(opts = {}) {
    const current = batch;
    if (!current || ui.fill.disabled) return null;
    const { scope, groups, items, manual } = current;
    const answers = parseAnswers(ui.answers.value, items);
    const skipped = items.filter(q => answers.get(q) === null || !answers.has(q)).length;
    const jobs = groups.map(q => [q, q.saved || answers.get(q)]).filter(([, value]) => value);
    if (!jobs.length) throw Error('请先填入答案，每行一题');
    const onPage = () => batch === current && samePage(scope, currentPage());
    if (!onPage() || jobs.some(([q]) => q.roots.some(el => !shown(el) || inspect(el)?.key !== q.key)))
      throw Error('页面或作答状态已变化，请重新读取');
    ui.fill.disabled = true;
    const remember = opts.remember ?? ui.remember.checked;
    const bank = await getSetting(memoryKey(scope.course), {});
    const filledEntries = [];
    let filled = 0, failed = 0;
    for (const [group, values] of jobs) {
      for (const root of group.roots) {
        if (!onPage()) return null;
        const q = shown(root) && inspect(root);
        if (q?.key !== group.key || !(await fillQuestion(q, values))) { failed++; continue; }
        filled++;
        filledEntries.push({ group, q, root, values });
        await sleep(25);
      }
    }
    if (!onPage()) return null;
    let submitted = false;
    let retryRes = { ok: true, retried: 0 };
    if (opts.allowAutoSubmit && prefs.autoSubmit) {
      if (manual === 0 && failed === 0 && skipped === 0 && filled > 0) {
        submitted = await clickSubmit(scope.doc);
        if (submitted) retryRes = await retryWrongOnDoc(scope.doc, filledEntries, { guard: onPage });
      }
    }
    if (!onPage()) return null;
    let added = 0;
    if (remember && (!submitted || retryRes.ok)) {
      for (const e of filledEntries) {
        if (!e.group.saved && e.group.id && !bank[e.group.id]) {
          bank[e.group.id] = e.values;
          added++;
        }
      }
    }
    let memoryNote = '';
    if (added) {
      const saved = await putSetting(memoryKey(scope.course), Object.fromEntries(Object.entries(bank).slice(-500)));
      memoryNote = saved ? ' 已记住 ' + added + ' 题。' : ' 无法保存记忆。';
      if (saved) ui.forget.hidden = false;
    }
    if (opts.allowAutoSubmit && prefs.autoSubmit) {
      if (manual === 0 && failed === 0 && skipped === 0 && filled > 0) {
        if (!submitted) {
          ui.note.textContent = `已预填 ${filled} 题，未找到可用提交按钮，请手动提交。${memoryNote}`;
          status('预填结束，未找到提交按钮');
        } else if (retryRes.ok) {
          const rNote = retryRes.retried ? `（判错后自动换选重试 ${retryRes.retried} 次通过）` : '';
          ui.note.textContent = `已预填 ${filled} 题并自动提交${rNote}。${memoryNote}`;
          status(retryRes.retried ? '自动换选重试后已提交' : '已自动提交');
        } else {
          ui.note.textContent = `已提交但仍有判错且无法继续重试（已尝试换选 ${retryRes.retried} 次），请核对。`;
          status('判错重试未通过，请核对');
        }
      } else {
        ui.note.textContent = `已预填 ${filled} 题，未确认 ${failed} 题（另有需手动 ${manual} 题、跳过 ${skipped} 题），已跳过自动提交，请人工核对。${memoryNote}`;
        status('含待核对题目，未自动提交');
      }
    } else {
      ui.note.textContent = `已预填 ${filled} 题，未确认 ${failed} 题。请在网页核对，继续前重新读取。${memoryNote}`;
      status('预填结束，未点击提交');
    }
    return { filled, failed, skipped, manual, submitted, retryOk: retryRes.ok };
  }

  function isEmptyExercise(doc) {
    if (all(doc, '.problem-common').some(shown)) return false;
    const re = /暂无题目|请选择其它适合你的知识点|请选择其他适合你的知识点|请切换其他知识点|暂无自测|暂无练习|暂无作业|没有题目|暂无数据/;
    for (const d of (doc === document ? [document] : [doc, document])) {
      for (const el of all(d, '.el-empty,.empty,.empty-box,.no-data,.no-problem,[class*="empty"],[class*="nodata"],[class*="no-data"],p,div,span').filter(shown)) {
        if (el.closest('#' + ID) || el.closest(TREE) || el.children.length > 2) continue;
        const s = text(el);
        if (s.length <= 60 && re.test(s)) return true;
      }
    }
    return false;
  }

  async function solvePractice(opts = {}) {
    if (aiBusy) return;
    aiBusy = true;
    const shouldAdvance = () => (opts.auto || practiceLoop || running) && hasNav(document);
    try {
      const scope = currentPage();
      if (!scope || scope.type !== 'exercise') return;
      for (let round = 0; round < 50; round++) {
        const cur = await readPractice();
        if (!cur || !samePage(scope, currentPage())) return;
        if (!cur.groups.length) {
          if (cur.manual > 0) {
            if (running || practiceLoop) stop('练习含需手动处理的题目，已暂停连续答题');
            return;
          }
          if (shouldAdvance()) {
            status(cur.total === 0 ? '本节暂无题目，自动跳至下一节' : '本节练习已完成，查找下一节');
            await sleep(450);
            advance(false, true);
          }
          return;
        }
        if (cur.items.length) {
          status('正在调用 ' + (PRESETS[apiCfg.provider]?.label || '模型') + ' 答题…');
          const reply = await callModel(ui.prompt.value, { items: cur.items });
          if (!samePage(scope, currentPage()) || batch !== cur) return;
          ui.answers.value = reply;
        }
        const res = await fillPractice({ allowAutoSubmit: true, remember: ui.remember.checked });
        if (!res) return;
        if (!res.submitted) {
          if (running || practiceLoop) stop(prefs.autoSubmit ? '练习未完全自动提交，请人工核对' : 'AI 已预填练习，请核对后手动提交');
          return;
        }
        // 逐题展示页面：如果存在可点的“下一题”按钮则继续答下一题
        await sleep(500);
        const nextBtn = findActionBtn(scope.doc, /^下一题$/);
        if (nextBtn) {
          nextBtn.click();
          await sleep(600);
          continue;
        }
        if (shouldAdvance()) {
          status('本节练习已提交，查找下一节');
          await sleep(800);
          advance(false, true);
        }
        return;
      }
    } catch (error) {
      ui.note.textContent = error.message;
      status('AI 答题受阻');
      if (running || practiceLoop) stop('AI 答题失败：' + error.message);
    } finally {
      aiBusy = false;
      put(ui.aiSolve, practiceLoop ? '停止连续答题' : 'AI 自主答题');
    }
  }

  async function solveVideoPopup(doc) {
    if (aiBusy || !page || page.type !== 'video') return;
    aiBusy = true;
    const scope = page;
    try {
      const questions = new Map();
      let manual = 0;
      for (const el of all(doc, '.problem-common').filter(shown)) {
        const q = inspect(el);
        if (!q) { manual++; continue; }
        if (q === 'done') continue;
        if (!questions.has(q.key)) questions.set(q.key, { ...q, roots: [] });
        questions.get(q.key).roots.push(el);
      }
      const groups = [...questions.values()];
      if (!groups.length) {
        if (manual > 0) stop('随堂题含图片或不支持题型，请手动处理');
        return;
      }
      if (manual > 0) {
        stop('随堂题含需手动处理的题目，请先处理后继续');
        return;
      }
      const bank = await getSetting(memoryKey(scope.course), {});
      for (const q of groups) {
        if (!q.options.length) continue;
        q.id = await digest(q.key);
        if (validIndices(q, bank[q.id])) q.saved = bank[q.id];
      }
      const items = groups.filter(q => !q.saved);
      let answers = new Map();
      if (items.length) {
        status('正在用 AI 回答随堂题…');
        const reply = await callModel(compact(items), { items });
        if (!running || !samePage(scope, currentPage())) return;
        answers = parseAnswers(reply, items);
      }
      const filledEntries = [];
      let filled = 0, failed = 0;
      for (const group of groups) {
        const values = group.saved || answers.get(group);
        if (!values) { failed++; continue; }
        for (const root of group.roots) {
          const q = shown(root) && inspect(root);
          if (q?.key !== group.key || !(await fillQuestion(q, values))) failed++;
          else {
            filled++;
            filledEntries.push({ group, q, root, values });
          }
          await sleep(25);
        }
      }
      if (failed > 0 || !filled) {
        stop('随堂题未能全部预填，请手动核对');
        return;
      }
      if (!prefs.autoSubmit) {
        stop('随堂题已由 AI 预填，请核对后提交并继续播放');
        return;
      }
      const submitted = await clickSubmit(doc);
      if (submitted) await retryWrongOnDoc(doc, filledEntries, { guard: () => running && samePage(scope, currentPage()) });
      await sleep(500);
      const resume = findActionBtn(doc, /^(继续播放|继续观看|继续|关闭)$/);
      if (resume) resume.click();
      status('随堂题已提交，恢复连播');
      if (bound) { bound.attempted = false; playOnce(); }
    } catch (error) {
      stop('随堂题 AI 作答失败：' + error.message);
    } finally {
      aiBusy = false;
    }
  }
  // 独立面板。只有固定模板进入 innerHTML，页面文字只写入 textContent 或 value。
  const host = document.createElement('aside');
  host.id = ID;
  host.hidden = true;
  const shadow = host.attachShadow({ mode: 'open' });
  const logo = `<svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
    <rect width="32" height="32" rx="9" fill="currentColor"/>
    <path d="M12 6.8 22 12l-10 5.2z" fill="#fff"/>
    <path d="M6 21q5-3 10-1t10-1m-19 6q4-2.6 9-1t9-1" stroke="#94f0cc" fill="none" stroke-width="1.8" stroke-linecap="round"/>
  </svg>`;
  shadow.innerHTML = `<style>
    :host{all:initial;position:fixed;z-index:2147483000;
      right:calc(12px + env(safe-area-inset-right,0px));
      bottom:calc(14px + env(safe-area-inset-bottom,0px));
      max-width:calc(100vw - 24px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px));
      font:14px/1.55 -apple-system,BlinkMacSystemFont,"PingFang SC","Helvetica Neue",sans-serif;
      --accent:#006751;--hover:#00503f;--ink:#142e2b;--muted:#506662;--line:#dbe6e3;--paper:#fff;--soft:#eef6f3;
      --track:#d3e5de;--warn:#964712;--edge:#849b94;--ring:#137a66;color:var(--ink);color-scheme:light;text-align:left}
    :host([hidden]),[hidden]{display:none!important}
    *{box-sizing:border-box}svg{flex:none;color:var(--accent)}button,select,input,textarea{font:inherit;color:inherit;accent-color:var(--accent)}
    button,select,label{cursor:pointer;touch-action:manipulation}button,select,textarea{background:var(--paper);border:1px solid var(--edge);border-radius:8px}
    button{padding:0 12px;min-height:40px;font-weight:600;transition:background-color .16s,color .16s}
    button:hover,select:hover{background:var(--soft)}button:disabled{opacity:.55;cursor:default}
    button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible{outline:3px solid var(--ring);outline-offset:2px}
    .row,header,label,#mini{display:flex;align-items:center;gap:8px}.row,header{justify-content:space-between}
    #mini,section{background:var(--paper);border:1px solid var(--line);border-radius:16px;box-shadow:0 6px 28px #0e31251c,0 1px 5px #0e312516}
    section{width:348px;max-width:100%;max-height:calc(100vh - 88px);max-height:calc(100dvh - 88px - env(safe-area-inset-bottom,0px));overflow:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
    #mini{margin-left:auto;padding:5px 12px 5px 6px;max-width:100%;font-size:13px}
    #mini:hover{background:var(--soft)}header{padding:10px 10px 10px 16px;border-bottom:1px solid var(--line)}
    strong{font-size:17px;letter-spacing:1px}header span{font-size:13px;color:var(--muted);margin-right:auto}
    #fold{border:0;background:transparent;min-width:40px;padding:0;line-height:1}#fold:hover{background:var(--soft)}
    #fold svg{vertical-align:middle;color:var(--muted)}
    .inside{padding:16px 18px 12px}#status{font-weight:650;font-size:16px;overflow-wrap:anywhere}
    #status::before{display:inline-block;content:"";height:8px;width:8px;border-radius:100%;background:var(--edge);margin:0 9px 2px 0}
    :host([data-on]) #status::before{background:#0ca879}
    #title{margin:5px 0;color:var(--muted);overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
    #timeline{margin:16px 0 8px}.track{height:5px;background:var(--track);border-radius:5px;overflow:hidden}
    #bar{height:100%;background:var(--accent);width:0}
    .time{margin-top:5px;font:13px/1.6 Consolas,monospace;font-variant-numeric:tabular-nums;color:var(--muted)}
    .actions{display:flex;gap:8px;margin-top:12px}.actions>*{flex:1;min-width:0}
    .primary{color:white;background:var(--accent);border-color:transparent;min-height:44px}.primary:hover{background:var(--hover)}
    #toggle{flex:1.7;display:flex;align-items:center;justify-content:center;gap:9px}
    #toggle::before{content:"";width:0;border:6px solid transparent;border-right:none;border-left:10px solid currentColor}
    :host([data-on]) #toggle::before{width:4px;height:12px;border:0;border-inline:3px solid currentColor}
    select{padding:0 6px;max-width:120px}
    .checks{justify-content:flex-start;gap:16px;flex-wrap:wrap;margin:6px 0 -6px}
    label{min-height:36px;font-size:13px}input{margin:0;width:16px;height:16px}
    .sub,footer{font-size:12px;line-height:1.65;color:var(--muted)}
    .sub{margin:8px 0 0;overflow-wrap:anywhere}.sub:empty{display:none}
    #note{color:var(--warn)}#read,#fill,#aiSolve{width:100%;margin-top:10px}
    .field{display:block;width:100%;margin-top:6px;padding:7px 9px;font-size:13px;background:var(--paper);border:1px solid var(--edge);border-radius:8px}
    #apiBox{margin-top:12px;padding-top:10px;border-top:1px solid var(--line)}
    #apiBox summary{cursor:pointer;font-size:13px;font-weight:600;color:var(--muted);user-select:none}
    #apiBox summary:hover{color:var(--ink)}
    #apiBox select{width:100%;max-width:none;min-height:36px;margin-top:8px}
    .api-actions{display:flex;gap:8px;margin-top:8px}.api-actions>*{flex:1;min-height:36px;font-size:13px}
    textarea{display:block;resize:vertical;width:100%;min-height:64px;padding:8px 10px;font-size:13px;line-height:1.55}
    textarea[readonly]{background:var(--soft);border-color:transparent}
    #copy,#forget{padding:0 5px;color:var(--accent);border:none;min-height:36px;font-size:13px}
    #forget{margin:3px 0 0 -5px;color:var(--muted)}
    footer{padding:0 18px 8px;gap:4px;border-top:1px solid var(--line)}
    #diagnose{padding:0 4px;min-height:32px;font-size:12px;font-weight:400;color:var(--muted);border:none}
    #diagnosis{padding:0 18px 10px;word-break:break-word;user-select:text}
    input:not([type="checkbox"]),select,textarea{font-size:16px!important}
    @media (pointer:coarse),(max-width:520px){button,label,select,summary,#fold,#diagnose,#forget,#copy{min-height:44px}input[type="checkbox"]{width:20px;height:20px}section{width:min(360px,calc(100vw - 24px))}}
    @media (prefers-reduced-motion:reduce){button{transition:none}}
    @media (prefers-color-scheme:dark){
      :host{color-scheme:dark;--paper:#162723;--line:#31483f;--ink:#f0f8f5;--muted:#b6ccc5;--accent:#83e5be;
        --track:#34594d;--soft:#253f37;--warn:#ffbc84;--edge:#799589;--ring:#9fecce;--hover:#a0f2d0}
      .primary{color:#0c352b}svg[viewBox="0 0 32 32"]{color:#086e57}
    }
  </style>
  <button id="mini" aria-label="展开江畔面板" hidden>${logo}<span id="miniText">江畔</span></button>
  <section aria-label="长江雨课堂学习助手">
    <header>${logo}<strong>江畔</strong><span id="mode">课程连播</span>
      <button id="fold" aria-label="收起面板" title="收起面板 (Esc)"><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>
    </header>
    <div class="inside">
      <div id="status" role="status" aria-live="polite"></div>
      <div id="play">
        <div id="title"></div>
        <div id="timeline">
          <div class="track"><div id="bar"></div></div>
          <div class="row time"><span id="time"></span><span id="actual"></span></div>
        </div>
        <div class="actions"><button class="primary" id="toggle">开始连播</button>
          <select id="speed" aria-label="播放速度">
            <option value="0">跟随网页</option><option value="1">1 倍速</option>
            <option value="1.25">1.25 倍速</option><option value="1.5">1.5 倍速</option><option value="2">2 倍速</option>
          </select>
        </div>
        <div class="row checks">
          <label><input type="checkbox" id="skip">跳过已完成</label>
          <label><input type="checkbox" id="mute">静音播放</label>
          <label><input type="checkbox" id="autoQuiz">连播自动答题</label>
          <label id="playAutoSubmitWrap" hidden><input type="checkbox" id="playAutoSubmit">并自动提交</label>
        </div>
      </div>
      <div id="practice" hidden>
        <p class="sub" id="stats"></p>
        <button id="aiSolve" class="primary">AI 自主答题</button>
        <button id="read">读取本页练习</button>
        <div class="row checks">
          <label><input type="checkbox" id="autoSubmit">预填后自动提交</label>
          <label><input type="checkbox" id="autoRetry">答错自动换项重试</label>
          <label><input type="checkbox" id="autoNext">答完自动下一节</label>
        </div>
        <div id="work" hidden>
          <div id="promptBlock">
            <div class="row"><label for="prompt">精简题目</label><button id="copy">复制题目</button></div>
            <textarea id="prompt" readonly rows="4" spellcheck="false"></textarea>
            <label for="answers">粘贴答案，每行一题</label>
            <textarea id="answers" rows="3" autocomplete="off" spellcheck="false" placeholder="1B&#10;2AC&#10;3=甲|乙"></textarea>
            <label id="rememberLabel"><input type="checkbox" id="remember">记住本课已核对的选择和判断题</label>
          </div>
          <button id="fill" class="primary">预填答案</button>
        </div>
        <p class="sub" role="status" id="note"></p>
        <p class="sub">只处理可见文字题。已排除考试页；勾选「预填后自动提交」时仅在全题无遗漏时提交。</p>
        <button id="forget" hidden>清除本课记忆</button>
      </div>
      <details id="apiBox">
        <summary>模型 API 设置（DeepSeek / Gemini）</summary>
        <select id="apiProvider" aria-label="模型服务商">
          <option value="deepseek">DeepSeek（OpenAI 兼容）</option>
          <option value="gemini">Gemini（Google AI Studio）</option>
          <option value="openai">自定义 OpenAI 兼容</option>
        </select>
        <input class="field" id="apiUrl" type="url" autocomplete="off" placeholder="接口 Base URL">
        <input class="field" id="apiModel" type="text" autocomplete="off" placeholder="模型名，如 deepseek-chat / gemini-3.8-flash">
        <input class="field" id="apiKey" type="password" autocomplete="off" placeholder="API Key（仅存本机油猴存储）">
        <label><input type="checkbox" id="deepThink">深度思考提准确率（多花少量输出 token）</label>
        <div class="api-actions">
          <button id="apiSave" type="button">保存配置</button>
          <button id="apiTest" type="button">测试连接</button>
        </div>
        <p class="sub" id="apiMsg" role="status"></p>
      </details>
    </div>
    <footer class="row"><span id="apiBadge">本地运行 · 未配置模型</span><button id="diagnose" aria-expanded="false">页面诊断</button></footer>
    <div class="sub" id="diagnosis" hidden></div>
  </section>`;
  const ui = Object.fromEntries(all(shadow, '[id]').map(el => [el.id, el]));
  const panel = shadow.querySelector('section');
  if (compactScreen()) { panel.hidden = true; ui.mini.hidden = false; }
  document.body.append(host);

  function put(el, value) {
    if (el.textContent !== value) el.textContent = value;
  }
  function status(message) {
    put(ui.status, message);
    put(ui.toggle, running ? '暂停连播' : '开始连播');
    put(ui.aiSolve, practiceLoop ? '停止连续答题' : 'AI 自主答题');
    host.toggleAttribute('data-on', running || practiceLoop);
    put(ui.miniText, running ? '连播中' : practiceLoop ? '答题中' : page?.type === 'exercise' ? '练习' : '江畔');
  }
  function formatTime(seconds) {
    if (!Number.isFinite(seconds)) return '--:--';
    const n = Math.max(0, Math.floor(seconds));
    return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60].slice(n >= 3600 ? 0 : 1)
      .map(v => String(v).padStart(2, '0')).join(':');
  }
  function renderTime() {
    const v = bound?.video;
    ui.timeline.hidden = !v;
    if (!v) return;
    put(ui.time, formatTime(v.currentTime) + ' / ' + formatTime(v.duration));
    put(ui.actual, v.playbackRate + '×');
    ui.bar.style.width = (v.duration ? Math.min(100, 100 * v.currentTime / v.duration) : 0) + '%';
  }
  function fold(compact) {
    panel.hidden = compact;
    ui.mini.hidden = !compact;
    (compact ? ui.mini : ui.fold).focus({ preventScroll: true });
  }
  ui.fold.onclick = () => fold(true);
  ui.mini.onclick = () => fold(false);
  shadow.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) fold(true);
    if (event.target.matches('textarea,select,button,input')) event.stopPropagation();
  });
  for (const key of ['speed', 'skip', 'mute', 'autoQuiz', 'autoSubmit', 'autoRetry', 'deepThink', 'autoNext']) {
    if (key === 'speed') ui.speed.value = String(prefs.speed);
    else ui[key].checked = prefs[key];
    ui[key].onchange = () => {
      prefs[key] = key === 'speed' ? Number(ui[key].value) : ui[key].checked;
      putSetting('settings', prefs);
      if (key === 'autoQuiz') ui.playAutoSubmitWrap.hidden = !prefs.autoQuiz;
      if (key === 'autoSubmit') ui.playAutoSubmit.checked = prefs.autoSubmit;
      if (bound && key === 'speed') bound.speedTries = 0;
      if (running && bound && (key === 'speed' || key === 'mute')) applyMediaOptions(bound);
    };
  }
  ui.playAutoSubmitWrap.hidden = !prefs.autoQuiz;
  ui.playAutoSubmit.checked = prefs.autoSubmit;
  ui.playAutoSubmit.onchange = () => {
    prefs.autoSubmit = ui.autoSubmit.checked = ui.playAutoSubmit.checked;
    putSetting('settings', prefs);
  };
  function refreshApiBadge() {
    const label = PRESETS[apiCfg.provider]?.label || '自定义';
    put(ui.apiBadge, apiReady() ? '本地运行 · 已配置 ' + label : '本地运行 · 未配置模型');
  }
  async function saveApiConfig(silent = false) {
    apiCfg.provider = ui.apiProvider.value;
    apiCfg.url = ui.apiUrl.value.trim();
    apiCfg.model = ui.apiModel.value.trim();
    apiCfg.key = ui.apiKey.value.trim();
    const ok = await putSetting('api', apiCfg);
    refreshApiBadge();
    if (!silent) ui.apiMsg.textContent = ok ? (apiReady() ? '配置已保存到本机' : '已保存，请补全 Key/地址/模型名') : '保存失败，请检查油猴权限';
  }
  ui.apiProvider.value = apiCfg.provider in PRESETS ? apiCfg.provider : 'deepseek';
  ui.apiUrl.value = apiCfg.url;
  ui.apiModel.value = apiCfg.model;
  ui.apiKey.value = apiCfg.key;
  refreshApiBadge();
  ui.apiProvider.onchange = () => {
    const prev = PRESETS[apiCfg.provider];
    const next = PRESETS[ui.apiProvider.value];
    if (next) {
      if (!ui.apiUrl.value.trim() || ui.apiUrl.value.trim() === prev?.url) ui.apiUrl.value = next.url;
      if (!ui.apiModel.value.trim() || ui.apiModel.value.trim() === prev?.model) ui.apiModel.value = next.model;
    }
    saveApiConfig(true);
  };
  for (const el of [ui.apiUrl, ui.apiModel, ui.apiKey]) el.onchange = () => saveApiConfig(true);
  ui.apiSave.onclick = () => { saveApiConfig(false); };
  ui.apiTest.onclick = async () => {
    await saveApiConfig(true);
    ui.apiTest.disabled = true;
    ui.apiMsg.textContent = '正在测试连接…';
    try {
      const reply = await callModel('只回复 OK', { fast: true });
      ui.apiMsg.textContent = '连接成功：' + reply.slice(0, 24);
    } catch (error) {
      ui.apiMsg.textContent = error.message;
    } finally {
      ui.apiTest.disabled = false;
    }
  };
  ui.aiSolve.onclick = () => {
    if (practiceLoop) { stop('已停止连续答题'); return; }
    sync();
    if (!page || page.type !== 'exercise') return;
    if (prefs.autoNext && hasNav(document)) {
      practiceLoop = true;
      put(ui.aiSolve, '停止连续答题');
    }
    autoSolvedPath = page.path;
    solvePractice({ auto: practiceLoop });
  };
  ui.read.onclick = () => readPractice().catch(() => {
    ui.read.disabled = false;
    ui.note.textContent = '读取遇到异常，请重新读取或查看页面诊断';
  });
  ui.copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(ui.prompt.value);
      ui.note.textContent = '精简题目已复制';
    } catch {
      ui.prompt.focus();
      ui.prompt.select();
      try {
        ui.prompt.setSelectionRange(0, ui.prompt.value.length);
        ui.note.textContent = document.execCommand('copy') ? '精简题目已复制' : '请长按已选中的题目并点拷贝';
      } catch {
        ui.note.textContent = '请长按已选中的题目并点拷贝';
      }
    }
  };
  ui.fill.onclick = () => fillPractice({ allowAutoSubmit: true }).catch(error => { ui.note.textContent = error.message; });
  ui.forget.onclick = async () => {
    if (!page || !samePage(page, currentPage()) || !confirm('清除本课程记住的所有选项？此操作无法撤销。')) return;
    if (!(await putSetting(memoryKey(page.course), {}))) { ui.note.textContent = '清除失败，请检查油猴权限'; return; }
    clearBatch();
    ui.forget.hidden = true;
    status('本课记忆已清除');
  };
  ui.diagnose.onclick = () => {
    ui.diagnosis.hidden = !ui.diagnosis.hidden;
    ui.diagnose.setAttribute('aria-expanded', String(!ui.diagnosis.hidden));
    if (page && !ui.diagnosis.hidden) {
      const d = page.doc;
      ui.diagnosis.textContent = [
        '江畔 iOS 1.3.0 (' + storageKind + ')', page.type, d === document ? '主页面' : '同源子页面',
        '视频 ' + all(d, 'video').filter(shown).length, '目录项 ' + all(d, LEAF).filter(shown).length,
        '当前项 ' + all(d, LEAF).filter(el => el.matches(ACTIVE) && shown(el)).length,
        '题目 ' + all(d, '.problem-common').filter(shown).length,
        '内嵌页 ' + all(document, 'iframe').filter(shown).length,
      ].join(' · ');
    }
  };
  // Vue 会复用路径、播放器或两者。切页时把旧媒体隔离到新源就绪，防止再次消费 ended。
  let stale = null;
  let until = 0;
  let firstSync = true;
  let queued = 0;
  const observer = new MutationObserver(records => {
    if (records.some(r => r.type === 'attributes' || [...r.addedNodes, ...r.removedNodes]
      .some(n => n.nodeType === 1 && (n.matches('video,source,iframe,.problem-common') || n.querySelector('video,iframe,.problem-common'))))) schedule();
  });
  const watch = doc => observer.observe(doc, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
  function schedule() {
    if (!queued) queued = setTimeout(sync, 120);
  }
  function sync() {
    clearTimeout(queued);
    queued = 0;
    const next = currentPage();
    const arrivingPractice = firstSync && incoming && incoming.mode === 'practice' && Date.now() < incoming.until
      && next?.course === incoming.course && next.type === 'exercise' && incoming.path !== next.path;
    const arriving = firstSync && incoming && incoming.mode !== 'practice' && Date.now() < incoming.until && next?.course === incoming.course
      && (next.type === 'video' || (prefs.autoQuiz && next.type === 'exercise')) && incoming.path !== next.path;
    firstSync = false;
    if (!next) {
      if (page) {
        stop('已离开课程');
        clearBatch();
        bind(null);
        page = stale = null;
        autoSolvedPath = '';
        observer.disconnect();
        host.hidden = true;
      }
      return;
    }

    if (!samePage(next, page)) {
      if (running && (next.course !== page?.course || (next.type !== 'video' && !(prefs.autoQuiz && next.type === 'exercise')))) stop('已停止连播');
      if (practiceLoop && (next.course !== page?.course || next.type !== 'exercise')) practiceLoop = false;
      stale = running && bound ? bound : null;
      cancelChange();
      bind(null);
      clearBatch();
      page = next;
      autoSolvedPath = '';
      exerciseEnteredAt = Date.now();
      observer.disconnect();
      watch(document);
      if (page.doc !== document) watch(page.doc);
      if (!host.isConnected) (document.body || document.documentElement).append(host);
      host.hidden = false;
      ui.diagnosis.hidden = true;
      ui.diagnose.setAttribute('aria-expanded', 'false');
      const practice = page.type === 'exercise';
      ui.play.hidden = practice;
      ui.practice.hidden = !practice;
      ui.mode.textContent = practice ? '文字练习' : '课程连播';
      ui.read.textContent = '读取本页练习';
      ui.forget.hidden = true; if (practice) getSetting(memoryKey(page.course), {}).then(b => { if (page?.course === next.course && page.type === 'exercise') ui.forget.hidden = !Object.keys(b || {}).length; });
      if (arriving) running = true;
      if (arrivingPractice) practiceLoop = true;
      until = Date.now() + 20000;
      const autoActive = practiceLoop || (running && prefs.autoQuiz);
      status(practice ? (autoActive ? '正在自动处理本页练习' : '整理本页练习')
        : page.type === 'list' ? '从目录中选择视频' : running ? '正在切换视频' : '准备连播');
    }
    if (change?.deadline && Date.now() >= change.deadline) stop('未检测到切换，请查看新标签页或手动选节');
    if (page.type === 'exercise') {
      const autoActive = practiceLoop || (running && prefs.autoQuiz);
      if (autoActive && !aiBusy && !change && autoSolvedPath !== page.path) {
        if (all(page.doc, '.problem-common').some(shown)) {
          autoSolvedPath = page.path;
          solvePractice({ auto: true });
        } else if (isEmptyExercise(page.doc)) {
          if (Date.now() - exerciseEnteredAt >= 350) {
            autoSolvedPath = page.path;
            status('本节暂无题目，自动跳至下一节');
            advance(false, true);
          } else {
            setTimeout(sync, 380);
          }
        } else if (Date.now() - exerciseEnteredAt >= 6500) {
          autoSolvedPath = page.path;
          status('本节无可见题目，自动跳至下一节');
          advance(false, true);
        }
      }
      return;
    }
    if (page.type === 'list') {
      put(ui.title, '从目录中首个符合条件的课程项开始');
      return;
    }
    const doc = page.doc;
    const v = mainVideo(doc);
    const title = mediaTitle(doc);
    put(ui.title, title || (v ? '视频播完后自动切换下一节' : '等待网页播放器'));
    if (stale && v === stale.video && sourceOf(v) === stale.src && (v.ended || !v.readyState)) {
      if (Date.now() > until) { stale = null; stop('新视频还未加载，请手动播放'); }
      return;
    }
    if (v) stale = null;
    if (change?.media && v && (change.media.video !== v || change.media.src !== sourceOf(v))) cancelChange();
    bind(v);
    if (running && !change && prefs.autoQuiz && !aiBusy
      && all(doc, '.problem-common').some(el => shown(el) && inspect(el) !== 'done')) {
      solveVideoPopup(doc);
      return;
    }
    if (running && !change) {
      if (v && (bound.src || v.readyState)) playOnce();
      else if (Date.now() > until) stop('未找到可播放的视频，请检查页面');
    }
  }

  ui.toggle.onclick = () => {
    if (running) { stop('已暂停连播', true); return; }
    sync();
    if (!page || page.type === 'exercise') return;
    running = true;
    until = Date.now() + 20000;
    status('等待视频加载');
    if (page.type === 'list') { advance(true); return; }
    if (bound) {
      bound.attempted = false;
      bound.speedTries = 0;
      playOnce();
    }
  };
  window.addEventListener('popstate', schedule);
  window.addEventListener('hashchange', schedule);
  window.addEventListener('pageshow', schedule);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });
  document.addEventListener('load', event => {
    if (event.target.tagName === 'IFRAME') schedule();
  }, true);
  sync();
  setInterval(sync, 1200); // iOS Safari 扩展普遍无 onurlchange，定期同步 SPA 路由与内嵌页面。
})();
