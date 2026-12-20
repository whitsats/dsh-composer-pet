/*
 * dsh-composer-pet · 客户端半
 *
 * 一只站在输入卡片上沿的像素宠物（内置三只：螃蟹 / Deepy 鲸鱼 / 鲸鱼娘）。
 * 状态由宿主的 DOM 属性驱动：
 *   [data-chat-running]  本轮在跑   → thinking
 *   [data-streaming]     正在出字   → typing
 * 其余时间待机循环、偶尔张望/举钳；跑完一轮播一次 happy；长时间无动作就睡。
 *
 * 美术复用自 dsh-claude-style（MIT，见 NOTICE）的吉祥物雪碧图。
 */
window.__ModuleLoader__.load({
  id: 'dsh-composer-pet',
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;
    "use strict";

    var DATA = /*__PETS__*/;
    var PET_ORDER = DATA.order || [];
    var PETS = DATA.pets || {};

    /* ── 选哪一只 ─────────────────────────────────────────────────────────
       优先级：localStorage（设置页写的） > 下面的 PET 常量 > 列表第一只。
       状态名按规范名取图；某只缺某个状态时用它的 aliases 顶（如 Deepy 没有
       idle-wave，就映射到 idle-spout）。 */
    var PET = 'crab';
    function resolvePet() {
      var want = PET;
      try {
        var saved = window.localStorage.getItem('dsh-composer-pet');
        if (saved) want = saved;
      } catch (e) { /* 隐私模式等，忽略 */ }
      return PETS[want] ? want : (PET_ORDER[0] || want);
    }
    var PET_NAME = resolvePet();
    var CUR = PETS[PET_NAME] || { states: {}, aliases: {}, scale: 2 };
    var SHEETS = CUR.states;
    var ALIAS = CUR.aliases || {};
    function sheetOf(name) { return SHEETS[name] || SHEETS[ALIAS[name]] || null; }

    var SCALE = CUR.scale || 2;   // 美术像素 → 屏幕像素

    /* 换一只：设置页调它。SHEETS/SCALE 等是 var，直接换掉引用即可。 */
    function usePet(name) {
      if (!PETS[name]) return false;
      PET_NAME = name;
      CUR = PETS[name];
      SHEETS = CUR.states;
      ALIAS = CUR.aliases || {};
      SCALE = CUR.scale || 2;
      try { window.localStorage.setItem('dsh-composer-pet', name); } catch (e) {}
      if (pet) pet.apply('idle');
      return true;
    }
    var INSET = 8;        // 距卡片右端的内缩
    var Z = 50;           // 宿主标尺：对话区 ≤20，菜单 ≥100，弹窗 ≥1000 → 取 50
    var IDLE_MIN = 4000;  // 待机姿态持续区间
    var IDLE_MAX = 9500;
    var SLEEP_AFTER = 120000;
    var SETTLE_MS = 250;  // 状态迟滞：候选状态要连续这么久才真正切换
    var DONE_MS = 450;    // 完成迟滞：running 要稳定为假这么久才算"这一轮跑完"
    /*
     * 隐藏判定必须**按时间**，不能按调用次数。
     *
     * 踩过的坑：原来用"连续 4 拍量不到卡片就隐藏"，而滚动监听是 capture:true ——
     * 流式输出时对话区每帧都在滚，一秒几十次调用，4 次"失败"在 60ms 内就凑齐，
     * 于是宠物以 ~10Hz 快速消失又出现（看着就是闪）。现在要求卡片**连续消失
     * 1.2 秒**才隐藏，正常重渲染的瞬间抖动完全够不上。
     */
    var HIDE_AFTER_MS = 1200;

    var ONESHOT = {
      happy: 1500, error: 2200, waking: 1200, notification: 1700,
      'poke-left': 850, 'poke-right': 850, tickle: 1200, drag: 900,
      'idle-laptop': 2000, music: 2600, conducting: 2600, compacting: 2200
    };
    var FPS = {
      idle: 6, 'idle-look': 6, 'idle-wave': 8, thinking: 9, typing: 12, building: 12,
      happy: 9, error: 7, sleeping: 3, waking: 6, _: 10
    };

    var STYLE_ID = 'dsh-composer-pet-style';
    var CSS = [
      '.dsh-cp-root{position:fixed;z-index:' + Z + ';pointer-events:none;overflow:hidden;opacity:0;transition:opacity .18s ease}',
      '.dsh-cp-root[data-ready]{opacity:1}',
      '.dsh-cp-layer{position:absolute;left:0;top:0;background-repeat:no-repeat}',
      '.dsh-cp-ink{background:var(--dsw-alias-label-tertiary,#91888a);',
      '-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat}',
      '.dsh-cp-hit{position:absolute;pointer-events:' + (POKE ? 'auto' : 'none') + ';cursor:' + (POKE ? 'pointer' : 'default') + '}'
    ].join('');

    function node(tag, cls) {
      var e = document.createElement(tag);
      if (cls) e.className = cls;
      return e;
    }

    function styleOnce() {
      if (document.getElementById(STYLE_ID)) return;
      var s = node('style');
      s.id = STYLE_ID;
      s.textContent = CSS;
      document.head.appendChild(s);
    }

    /*
     * 找落脚点。
     *
     * 规矩：**默认站在输入卡片的上沿**；只有当某个面板"紧贴"在卡片上方时，
     * 才把脚抬到那个面板的上沿去（否则会被它压住）。
     *
     * "紧贴"的判据是**底边**，不是上沿：
     *   - 首页（新建会话）的 [data-composer-seat] 是包住整个 hero 的大容器，
     *     它上沿离卡片两百多像素 —— 按上沿判会把宠物送到屏幕顶上（踩过）；
     *     但它的底边在卡片下方，按底边判它压根不是"上方的东西"，直接排除。
     *   - 队列条、审批面板这类真贴在卡片上方的东西，底边就在卡片上沿往上几像素。
     */
    /*
     * 是否接受鼠标。
     *
     * **默认关闭**：宠物浮在输入框上方，下面往往压着队列的删除/展开按钮、
     * 发送按钮一类的控件。它的可点击区一旦吃掉指针，用户就点不动那些按钮
     * （"挡住了提交"就是这么来的）。所以整只宠物 pointer-events:none，
     * 鼠标直接穿透到下面 —— 这是 claude-style 也遵守的底线（它只有静止的
     * 吉祥物才接受指针，其余一律穿透）。
     *
     * 想要"戳一下它会缩"的互动，把这个改成 true 即可；代价是那一小块会
     * 吃掉指针。
     */
    var POKE = false;
    var MAX_GAP = 80;     // 面板底边与卡片上沿之间最多允许的空隙
    /*
     * 输入框上方可能有这些"贴着的面板"，宠物要站到它们上面去，否则会被压住。
     *
     * [data-queue-dock] 是**排队消息条**（宿主里 QueueDock 的根节点，带
     * data-queue-dock 属性）—— 就是那条"还有 … 分成三个文件吗 / 插话发送
     * 全部排队消息"。上一轮我误把 [data-pending-steering] 当成了它，其实那是
     * **对话流里的消息节点**；放进候选会让宠物跳到上面那条消息去，所以撤掉。
     */
    var LIFT_CANDIDATES = [
      '[data-queue-dock]',
      '[data-composer-dock]',
      '[data-conversation-composer-overlay]',
      '[data-composer-seat]'
    ];

    /*
     * 只认"看得见"的那个。首页与对话两个输入框可能同时留在 DOM 里（另一个
     * display:none），`querySelector` 会返回文档里第一个 —— 量到隐藏元素的
     * rect 全是 0，宠物就会飞到屏幕左上角或干脆不显示。
     */
    function firstVisible(selector) {
      var list = document.querySelectorAll(selector);
      for (var i = 0; i < list.length; i++) {
        var r = list[i].getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return { el: list[i], rect: r };
      }
      return null;
    }

    /*
     * 选中哪张卡片要**粘住**。首页与对话两张卡片可能同时存在于 DOM 且都可见
     * （切换时的一瞬间），每次都取"第一个可见的"就会在两者之间来回跳 ——
     * 那就是宠物忽左忽右的闪。
     */
    var stickyCard = null;

    function pickCard() {
      if (stickyCard && stickyCard.isConnected) {
        var r = stickyCard.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return { el: stickyCard, rect: r };
      }
      var hit = firstVisible('[data-composer-card]');
      stickyCard = hit ? hit.el : null;
      return hit;
    }

    /*
     * 首页（hero / 新会话）阶段判定。
     *
     * 标记是从宿主打包产物里查出来的（`dsh-client-ui-conversation` 的样式里写着
     * `.root[data-phase=hero] .scrollBody{justify-content:center;…}`，以及
     * `dsh-client-ui-brand-official` 只在 hero 时渲染 `[data-home-whale]`）。
     *
     * 为什么需要它：首页在卡片上方紧贴着一整片 hero（标题、工作区选择），
     * 结构判据会把这片 hero 当成"贴在输入框上方的面板"，于是宠物被抬到标题那一层
     * —— 用户看到的就是"首页浮在半空"。首页永远没有排队消息条，所以这里直接
     * 不抬升，稳稳站在卡片上沿。
     *
     * 注意：**只看卡片的祖先**，不要对整篇文档 query。
     * 当初用 `document.querySelector('[data-phase="hero"]')` 时，被测试页里一个
     * 同样叫 data-phase 的按钮命中，导致对话中也判成首页、永远不抬升 —— 属性名
     * 是公共的，限定在卡片的祖先链上才安全。
     */
    function isHeroPhase(cardEl) {
      var el = cardEl;
      for (var i = 0; el && i < 10; i++) {
        try {
          if (el.getAttribute) {
            if (el.getAttribute('data-phase') === 'hero') return true;
            if (el.getAttribute('data-content-phase') === 'hero') return true;
          }
        } catch (e) { /* 忽略 */ }
        el = el.parentElement;
      }
      // 首页的像素鲸鱼画布：只在 hero 时渲染，且是 canvas，不会误伤别的元素
      try {
        if (document.querySelector('canvas[data-home-whale]')) return true;
      } catch (e) { /* 忽略 */ }
      return false;
    }

    /*
     * 结构化抬升：**不依赖 DSH 的属性名**。
     *
     * 从卡片往上走两层，看每一层的"前面的兄弟"：只要它可见、和卡片横向有重叠、
     * 底边紧贴卡片上沿之上（缝隙 ≤ STRUCT_GAP）、高度不像一整列对话
     * （≤ MAX_PANEL_H）、也不是可滚动容器（消息流），就认定它是"紧贴在输入框
     * 上方的面板"（排队条、审批条那一类）。
     *
     * 只走两层：再往上就是页面级的大容器，抬上去只会让宠物浮在半空。
     */
    var MAX_PANEL_H = 460;
    var STRUCT_GAP = 24;   // 结构判据的缝隙收紧：队列条是**贴着**卡片的

    // 可滚动 = 消息流那类，不是"贴着输入框的小面板"。这条用来把消息列表挡在外面，
    // 否则对话很短时它也会满足"在上方、缝隙小、不太高"，宠物就会跳到消息上面去。
    function isScrollPane(el) {
      try {
        var css = getComputedStyle(el);
        if (!css) return false;
        var oy = css.overflowY;
        if (oy !== 'auto' && oy !== 'scroll') return false;
        return el.scrollHeight > el.clientHeight + 4;
      } catch (e) {
        return false;
      }
    }

    function structuralLift(cardEl, cr) {
      var top = cr.top;
      var el = cardEl;
      for (var level = 0; el && level < 1; level++) {
        var prev = el.previousElementSibling;
        while (prev) {
          var r = prev.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && r.height <= MAX_PANEL_H &&
              r.right > cr.left && r.left < cr.right &&
              r.bottom <= cr.top + 2 && cr.top - r.bottom <= STRUCT_GAP &&
              !isScrollPane(prev)) {
            if (r.top < top) top = r.top;
          }
          prev = prev.previousElementSibling;
        }
        el = el.parentElement;
      }
      return top;
    }

    /*
     * 自动诊断。
     *
     * 触发条件：宿主界面里**明明有队列条**（[data-queue-dock] 可见），但算出来的
     * 落脚点却和它的上沿对不上 —— 说明我对真实结构的假设错了。
     * 这时候把卡片周围三层的真实结构（标签、data-* 属性、class、矩形）发给宿主半，
     * 落成 diag/<时间戳>.json，我读它就能一次修对，不用再猜。
     * 每次页面加载最多发一次，避免刷屏。
     */
    var diagSent = false;

    function describeEl(el) {
      var r = el.getBoundingClientRect();
      var attrs = {};
      var list = el.attributes || [];
      for (var i = 0; i < list.length; i++) {
        var n = list[i].name;
        if (n.indexOf('data-') === 0 || n === 'class' || n === 'hidden' || n === 'aria-expanded') {
          attrs[n] = String(list[i].value).slice(0, 110);
        }
      }
      return {
        tag: el.tagName ? el.tagName.toLowerCase() : '?',
        attrs: attrs,
        rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]
      };
    }

    function dumpComposer(cardEl, cr, top, dock) {
      var out = {
        at: new Date().toISOString(),
        window: [window.innerWidth, window.innerHeight],
        card: describeEl(cardEl),
        cardTop: Math.round(cr.top),
        computedTop: Math.round(top),
        queueDock: describeEl(dock.el),
        levels: []
      };
      var el = cardEl, level = 0;
      while (el && level < 5) {
        var entry = { level: level, self: describeEl(el), prevSiblings: [], children: [] };
        var p = el.previousElementSibling, n = 0;
        while (p && n < 6) { entry.prevSiblings.push(describeEl(p)); p = p.previousElementSibling; n++; }
        var kids = el.children || [], m = 0;
        for (var i = 0; i < kids.length && m < 10; i++) {
          if (kids[i] === cardEl) continue;
          entry.children.push(describeEl(kids[i]));
          m++;
        }
        out.levels.push(entry);
        el = el.parentElement; level++;
      }
      return out;
    }

    function maybeDiag(cardEl, cr, top) {
      try {
        if (diagSent) return;
        var dock = firstVisible('[data-queue-dock]');
        if (!dock) return;
        // 已经站在队列条上沿了 → 正常，不用报
        if (Math.abs(top - dock.rect.top) <= 2) return;
        diagSent = true;
        var body = JSON.stringify({ kind: 'diag', dump: dumpComposer(cardEl, cr, top, dock) });
        try {
          fetch('/composer-pet/request', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: body
          }).catch(function () { /* 报不上去就算了，不能影响宠物 */ });
        } catch (e) { /* 同上 */ }
      } catch (e) { /* 诊断本身绝不能抛 */ }
    }

    /*
     * 栈顶：真实界面里，队列条和输入卡片是**被同一个容器包着的**（宿主里叫
     * composerStack）。实测结构（1440×868 窗口）：
     *
     *   卡片          data-composer-card   top=740  h=98
     *   队列条        data-queue-dock      top=703  h=40   （底边 743，压进卡片 3px）
     *   共同容器      composerStack        top=703  h=165  ← 上沿正好等于队列条上沿
     *   队列条的 wrapper   display:contents  rect 全 0     ← 所以按"兄弟"找永远找不到
     *
     * 结论：不要找"兄弟"，要往上找**包住卡片、且高度不大的那个容器**，
     * 它的上沿就是整个输入区栈的上沿 —— 有队列条时是队列条上沿，没有时就是卡片上沿。
     */
    var MAX_STACK_H = 520;    // 容器再高就是页面级包裹了，不能用来抬升
    var MAX_LIFT_H = 340;     // 最多允许抬这么高（队列条不会比这更高）
    var MAX_STACK_TAIL = 80;  // 容器底边与卡片底边允许的差

    /*
     * 容器里必须真的有"紧贴卡片上方"的内容。
     *
     * 只按"包住卡片、不太高"判会出事：窗口变矮时，**整页包裹层**的高度也可能
     * 小于阈值，于是宠物被抬到屏幕顶上（pointer 测试页 420px 窗口就复现了：
     * 宠物跑到 y=-44）。要求容器内存在一个可见元素、其底边紧贴卡片上沿之上，
     * 就能把"只是恰好包着卡片"的空容器排除掉。
     */
    function hasContentAbove(container, cardEl, cr) {
      var nodes = container.querySelectorAll('*');
      var limit = Math.min(nodes.length, 400);
      for (var i = 0; i < limit; i++) {
        var n = nodes[i];
        if (n === cardEl || cardEl.contains(n)) continue;
        var r = n.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 &&
            r.top < cr.top &&
            r.bottom <= cr.top + 16 &&
            cr.top - r.bottom <= STRUCT_GAP) {
          return true;
        }
      }
      return false;
    }

    function stackTop(cardEl, cr) {
      var top = cr.top;
      var el = cardEl.parentElement;
      /*
       * 取**最近的**合格容器就停，不要一路往上取最上层。
       *
       * 最上层那种写法在长窗口下没问题，但窗口一矮，**整页包裹层**的高度也会
       * 落进阈值内（pointer 测试页 420px 窗口、q1 demo 424px 窗口都复现过：
       * 宠物被抬到 y=0）。从近到远找，第一个"包住卡片、且内部真有紧贴卡片的
       * 上方内容"的容器，就是宿主那个 composerStack —— 它的上沿正是队列条上沿。
       */
      for (var i = 0; el && i < 6; i++) {
        var r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && r.height <= MAX_STACK_H &&
            r.top < top &&
            r.bottom >= cr.bottom - 2 &&
            Math.abs(r.bottom - cr.bottom) <= MAX_STACK_TAIL &&
            cr.top - r.top <= MAX_LIFT_H &&
            hasContentAbove(el, cardEl, cr)) {
          top = r.top;
          break;
        }
        el = el.parentElement;
      }
      return top;
    }

    function anchorBox() {
      var card = pickCard();
      if (!card) return null;
      var cr = card.rect;

      /*
       * 首页（hero / 新会话）永远站在卡片上沿。
       *
       * 首页在卡片上方紧贴着一整片 hero（标题、工作区选择），如果照常抬升，
       * 宠物就会浮到标题那一层 —— 那是用户第一轮截图报的"位置不对"。
       * 首页也永远不会有排队消息条，所以这里直接不抬。
       */
      var top = cr.top;

      if (!isHeroPhase(card.el)) {
        // ① 栈顶：包住卡片的那个小容器（有队列条时就是队列条上沿）
        top = stackTop(card.el, cr);

        // ② 属性：已知的那几个标记，作为补充
        for (var i = 0; i < LIFT_CANDIDATES.length; i++) {
          var hit = firstVisible(LIFT_CANDIDATES[i]);
          if (!hit || hit.el === card.el) continue;
          var r = hit.rect;
          if (r.right <= cr.left || r.left >= cr.right) continue;
          /*
           * 底边允许**压进卡片一点点**：只有 1 条排队消息时，队列条底边实测
           * 比卡片上沿低 3px（743 vs 740）。之前用 `<= cr.top + 1`，它就永远
           * 匹配不上 —— 这正是"队列条没抬上去"的直接原因。
           */
          if (r.bottom > cr.top + 16) continue;
          if (cr.top - r.bottom > MAX_GAP) continue;
          if (r.top < top) top = r.top;
        }

        // ③ 结构：卡片上方紧贴着的面板（对 demo / 其它宿主布局的兜底）
        var s = structuralLift(card.el, cr);
        if (s < top) top = s;
      }

      maybeDiag(card.el, cr, top);
      return { top: top, right: cr.right };
    }

    function Pet() {
      this.state = 'idle';
      this.frame = 0;
      this.acc = 0;
      this.until = 0;
      this.idleAt = 0;
      this.nextIdle = 0;
      this.wasRunning = false;
      this.sawRunningAt = 0;     // 最近一次看到"在跑"的时刻
      this.celebrated = false;   // 这一轮是否已经庆祝过
      this.pokeFlip = false;
      this.lastLayout = 0;
      this.lastSense = 0;
      this.lastLeft = null;      // 记住上次写进去的位置，没变就不写
      this.lastTop = null;
      this.pendingState = null;
      this.pendingSince = 0;
      this.lostSince = 0;        // 卡片开始量不到的时刻（0=当前量得到）
      this.sense = { running: false, streaming: false };
      this.build();
    }

    Pet.prototype.build = function () {
      var root = node('div', 'dsh-cp-root');
      var body = node('div', 'dsh-cp-layer dsh-cp-body');
      var ink = node('div', 'dsh-cp-layer dsh-cp-ink');
      var hit = node('div', 'dsh-cp-hit');
      root.appendChild(body);
      root.appendChild(ink);
      root.appendChild(hit);
      this.root = root; this.body = body; this.ink = ink; this.hit = hit;
      var self = this;
      // POKE 关闭时这块是穿透的，监听器挂上去也不会被触发；保留是为了打开开关后
      // "戳一下它会缩"仍然能用。
      if (POKE) {
        hit.addEventListener('pointerdown', function (e) {
          e.preventDefault();
          e.stopPropagation();
          self.pokeFlip = !self.pokeFlip;
          self.play(self.pokeFlip ? 'poke-left' : 'poke-right');
        });
      }
      document.body.appendChild(root);
      this.apply('idle');
    };

    Pet.prototype.apply = function (name) {
      var s = sheetOf(name);
      if (!s) return;
      this.state = name;
      this.frame = 0;
      this.acc = 0;
      var w = s.w * SCALE, h = s.h * SCALE;
      var winW = s.cw * SCALE, winH = s.ch * SCALE;
      this.root.style.width = winW + 'px';
      this.root.style.height = (s.ground * SCALE) + 'px';
      // 像素画用 pixelated 保持硬边；高分辨率的美术（Deepy）要平滑缩放，
      // 否则缩小时会掉行 —— claude-style 的文档专门交代过这一点。
      var ir = CUR.smooth ? 'auto' : 'pixelated';
      [this.body, this.ink].forEach(function (l) {
        l.style.width = w + 'px';
        l.style.height = h + 'px';
        l.style.imageRendering = ir;
      });
      this.body.style.backgroundImage = 'url("' + s.body + '")';
      this.body.style.backgroundSize = w + 'px ' + h + 'px';
      if (s.ink) {
        this.ink.style.display = '';
        this.ink.style.webkitMaskImage = 'url("' + s.ink + '")';
        this.ink.style.maskImage = 'url("' + s.ink + '")';
        this.ink.style.webkitMaskSize = w + 'px ' + h + 'px';
        this.ink.style.maskSize = w + 'px ' + h + 'px';
      } else {
        this.ink.style.display = 'none';
      }
      this.winW = winW;
      this.winH = winH;
      this.ground = s.ground * SCALE;
      // 窗口尺寸变了，位置必须重算（否则 layout 的"没变就不写"会把它卡住）
      this.lastLeft = null;
      this.lastTop = null;
      // 只有身体那一小块吃鼠标（这块随状态变，所以放这里而不是每拍都写）
      this.hit.style.left = Math.round(winW * 0.12) + 'px';
      this.hit.style.top = Math.round(this.ground * 0.35) + 'px';
      this.hit.style.width = Math.round(winW * 0.76) + 'px';
      this.hit.style.height = Math.round(this.ground * 0.6) + 'px';
      this.draw();
      this.layout();
    };

    Pet.prototype.draw = function () {
      var s = sheetOf(this.state);
      if (!s) return;
      /*
       * 按**播放清单**取帧，不要用 frame % (cols*rows)。
       * 雪碧图里有些窗口是空的（最后一行填不满、个别状态中间还有洞），
       * 播到空白窗口宠物就整只消失一下 —— 那正是之前那个闪烁。
       * 构建脚本已经把有内容的窗口列成 s.idx，这里照着走。
       */
      var list = s.idx || null;
      var n = list ? list.length : s.frames;
      var i = list ? list[this.frame % n] : (this.frame % n);
      var col = i % s.cols;
      var row = Math.floor(i / s.cols);
      var x = -col * s.cw * SCALE;
      var y = -row * s.ch * SCALE;
      var pos = x + 'px ' + y + 'px';
      this.body.style.backgroundPosition = pos;
      this.ink.style.backgroundPosition = pos;
      this.ink.style.webkitMaskPosition = pos;
      this.ink.style.maskPosition = pos;
    };

    Pet.prototype.layout = function () {
      var box = anchorBox();
      var bad = !box;
      if (!bad) bad = (box.right === 0 && box.top === 0);
      if (bad) {
        // 按时间：卡片连续消失 HIDE_AFTER_MS 才隐藏。中途只要量到一次就清账。
        var t = performance.now();
        if (this.lostSince === 0) this.lostSince = t;
        if (t - this.lostSince >= HIDE_AFTER_MS && this.root.hasAttribute('data-ready')) {
          this.root.removeAttribute('data-ready');
        }
        return false;
      }
      this.lostSince = 0;
      // 位置没变就别写样式 —— 每拍都写一遍会让浏览器反复失效重排，
      // 在某些合成路径上表现成闪烁。
      var left = Math.round(box.right - INSET - this.winW);
      var top = Math.round(box.top - this.ground);
      if (left !== this.lastLeft) { this.root.style.left = left + 'px'; this.lastLeft = left; }
      if (top !== this.lastTop) { this.root.style.top = top + 'px'; this.lastTop = top; }
      if (!this.root.hasAttribute('data-ready')) this.root.setAttribute('data-ready', '');
      return true;
    };

    /**
     * 带迟滞的状态切换：候选状态要连续稳定 SETTLE_MS 才落地。
     * 宿主属性在流式过程中可能断续出现，没有这层就会 typing/thinking 反复横跳。
     */
    Pet.prototype.want = function (name, now) {
      if (this.state === name) {
        this.pendingState = null;
        return;
      }
      if (this.pendingState !== name) {
        this.pendingState = name;
        this.pendingSince = now;
        return;
      }
      if (now - this.pendingSince >= SETTLE_MS) {
        this.pendingState = null;
        this.apply(name);
      }
    };

    Pet.prototype.play = function (name, holdMs) {
      this.apply(name);
      this.until = performance.now() + (holdMs || ONESHOT[name] || 1400);
      return this;
    };

    Pet.prototype.busy = function () { return ONESHOT[this.state] !== undefined; };

    Pet.prototype.step = function (now, dt) {
      if (!this.root.isConnected) document.body.appendChild(this.root);
      if (now - this.lastLayout > 250) {
        this.lastLayout = now;
        this.layout();
      }
      if (now - this.lastSense > 200) {
        this.lastSense = now;
        this.sense = {
          running: !!document.querySelector('[data-chat-running]'),
          streaming: !!document.querySelector('[data-streaming]')
        };
      }
      var s = this.sense;

      if (this.busy()) {
        if (now >= this.until) {
          this.idleAt = now;
          this.nextIdle = now + IDLE_MIN + Math.random() * (IDLE_MAX - IDLE_MIN);
          this.apply('idle');
        }
      } else if (s.streaming) {
        this.want('typing', now);
        this.idleAt = now;
        this.sawRunningAt = now;
        this.celebrated = false;
      } else if (s.running) {
        this.want('thinking', now);
        this.idleAt = now;
        this.sawRunningAt = now;
        this.celebrated = false;
      } else {
        this.pendingState = null;
        // 完成判定也迟滞：流式过程中 running 会断续消失（步骤之间、工具调用之间），
        // 一见到"不跑了"就庆祝，一轮里就会 happy/idle/thinking 反复重启 —— 看着就是闪。
        if (!this.celebrated && this.sawRunningAt && now - this.sawRunningAt >= DONE_MS) {
          this.celebrated = true;
          this.play('happy');
          this.idleAt = now;
        } else if (this.state === 'sleeping') {
          /* 睡着就一直睡，等上面判醒 */
        } else if (this.state === 'idle') {
          if (now - this.idleAt > SLEEP_AFTER) {
            this.play('sleeping', 60000);
          } else if (now >= this.nextIdle) {
            this.play(Math.random() < 0.5 ? 'idle-look' : 'idle-wave');
            this.nextIdle = now + IDLE_MIN + Math.random() * (IDLE_MAX - IDLE_MIN);
          }
        }
      }
      this.wasRunning = s.running;

      var fps = FPS[this.state] || FPS._;
      var s2 = SHEETS[this.state];
      this.acc += dt;
      var frameMs = 1000 / fps;
      if (this.acc >= frameMs) {
        var adv = Math.floor(this.acc / frameMs);
        this.acc -= adv * frameMs;
        if (ONESHOT[this.state] !== undefined) {
          this.frame = Math.min(this.frame + adv, s2.frames - 1);
        } else {
          this.frame = (this.frame + adv) % s2.frames;
        }
        this.draw();
      }
    };

    /* ── 「插件」页里的选择区 ──────────────────────────────────────────────
       用宿主官方槽位 `plugins.tab`（插件页自己的「已安装」之后追加一个标签页）。
       三个内置宠物 + 一个「＋ 新增」。

       「新增」不在这里生成图片 —— 浏览器里没有生成能力。它把你的描述与参考图
       提交到宿主半的一条路由，落成 requests/ 下的一个请求文件；agent 读它、
       生成素材、重建插件，然后新宠物就出现在这一排里。点一下不满意就再来一轮。 */
    var UI_CSS = [
      '.dsh-cp-ui{display:flex;flex-direction:column;gap:16px;padding:6px 2px;font:13px/1.6 var(--dsw-font-family,system-ui,sans-serif)}',
      '.dsh-cp-ui-head{display:flex;flex-direction:column;gap:4px}',
      '.dsh-cp-ui-title{font-size:14px;font-weight:600}',
      '.dsh-cp-ui-desc{opacity:.72}',
      '.dsh-cp-ui-row{display:flex;flex-wrap:wrap;gap:8px}',
      '.dsh-cp-ui-card{display:flex;align-items:center;gap:12px;padding:10px 16px 10px 10px;border-radius:12px;',
      'cursor:pointer;border:1px solid var(--dsw-alias-border-l1,#3a3f46);background:transparent;color:inherit;font:inherit}',
      '.dsh-cp-ui-card:hover{border-color:var(--dsw-alias-border-l2,#5a6068)}',
      '.dsh-cp-ui-card[data-on]{border-color:var(--dsw-alias-brand-primary,#4c6ef5);',
      'background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4c6ef5) 12%,transparent)}',
      '.dsh-cp-ui-thumb{width:' + THUMB + 'px;height:' + THUMB + 'px;flex:0 0 ' + THUMB + 'px;border-radius:6px;',
      'overflow:hidden;display:flex;align-items:flex-end;justify-content:center}',
      '.dsh-cp-ui-thumb>i{display:block;background-repeat:no-repeat}',
      '.dsh-cp-ui-add{border-style:dashed;padding:10px 18px}',
      '.dsh-cp-ui-form{display:flex;flex-direction:column;gap:10px;padding:14px;border-radius:12px;',
      'border:1px solid var(--dsw-alias-border-l1,#3a3f46)}',
      '.dsh-cp-ui textarea{width:100%;box-sizing:border-box;min-height:78px;padding:10px;border-radius:8px;',
      'border:1px solid var(--dsw-alias-border-l1,#3a3f46);background:transparent;color:inherit;font:inherit;resize:vertical}',
      '.dsh-cp-ui button{font:inherit;padding:7px 14px;border-radius:8px;cursor:pointer;',
      'border:1px solid var(--dsw-alias-border-l1,#3a3f46);background:transparent;color:inherit}',
      '.dsh-cp-ui button[data-primary]{border-color:transparent;background:var(--dsw-alias-brand-primary,#4c6ef5);color:#fff}',
      '.dsh-cp-ui-hint{opacity:.62;font-size:12px}',
      '.dsh-cp-ui-ok{color:var(--dsw-alias-state-success,#2f9e44)}',
      '.dsh-cp-ui-bad{color:var(--dsw-alias-state-error,#e03131)}'
    ].join('');

    /*
     * 缩略图：外层是裁剪窗口，内层只放**一格**。
     *
     * 直接缩整张雪碧图是错的：格子高度往往小于缩略图，下一行的立绘就漏进来了
     * （一格里会出现两只螃蟹）。所以内层元素的尺寸就设成一格，背景偏移到第一帧，
     * 由外层 overflow:hidden 裁掉其余帧。
     */
    var THUMB = 52;
    function thumbParts(name) {
      var p = PETS[name];
      var empty = { inner: {} };
      if (!p) return empty;
      var key = p.states.idle ? 'idle' : Object.keys(p.states)[0];
      var st = p.states[key];
      if (!st) return empty;
      var sc = Math.min(THUMB / st.cw, THUMB / st.ch);
      return {
        scale: sc,
        inner: {
          width: (st.cw * sc) + 'px',
          height: (st.ch * sc) + 'px',
          backgroundImage: 'url("' + st.body + '")',
          backgroundSize: (st.w * sc) + 'px ' + (st.h * sc) + 'px',
          backgroundPosition: '0 0',
          imageRendering: p.smooth ? 'auto' : 'pixelated'
        }
      };
    }

    /* 一个设置页：标题 + 说明 + 一排可选卡片 + 「＋ 新增」。
       排版照着 claude-style 的设置行（title / desc / 控件）来。 */
    function PetPage() {
      var React = require('react');
      var e = React.createElement;
      var s0 = React.useState(PET_NAME), name = s0[0], setName = s0[1];
      var s1 = React.useState(false), adding = s1[0], setAdding = s1[1];
      var s2 = React.useState(''), desc = s2[0], setDesc = s2[1];
      var s3 = React.useState(null), status = s3[0], setStatus = s3[1];
      var fileRef = React.useRef(null);

      function pick(n) {
        if (usePet(n)) setName(n);
      }

      function send(image) {
        fetch('/composer-pet/request', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ description: desc, image: image || null })
        }).then(function (r) { return r.json(); }).then(function (j) {
          setStatus(j && j.ok
            ? { ok: true, text: '已提交（' + (j.id || '') + '）。告诉 agent 一声，它生成好就会出现在这一排。' }
            : { ok: false, text: '提交失败：' + ((j && j.error) || '未知原因') });
        }).catch(function (err) {
          setStatus({ ok: false, text: '提交失败：' + err.message });
        });
      }

      function submit() {
        if (!desc.trim() && !(fileRef.current && fileRef.current.files[0])) {
          setStatus({ ok: false, text: '写一句描述，或者传一张参考图。' });
          return;
        }
        var f = fileRef.current && fileRef.current.files && fileRef.current.files[0];
        if (f) {
          var fr = new FileReader();
          fr.onload = function () { send(String(fr.result)); };
          fr.onerror = function () { send(null); };
          fr.readAsDataURL(f);
        } else {
          send(null);
        }
      }

      var cards = PET_ORDER.map(function (n) {
        return e('button', {
          key: n, className: 'dsh-cp-ui-card', 'data-on': n === name ? '' : undefined,
          onClick: function () { pick(n); }
        },
          e('span', { className: 'dsh-cp-ui-thumb' }, e('i', { style: thumbParts(n).inner })),
          e('span', null, PETS[n].label || n));
      });

      cards.push(e('button', {
        key: '__add', className: 'dsh-cp-ui-card dsh-cp-ui-add',
        onClick: function () { setAdding(!adding); }
      }, '＋ 新增一只'));

      var form = adding ? e('div', { className: 'dsh-cp-ui-form' },
        e('div', null, '描述你想要的宠物，或传一张参考图（一帧就够）。'),
        e('textarea', {
          value: desc, placeholder: '例：一只橘色的小章鱼，圆脑袋，两只大眼睛，戴着耳机',
          onChange: function (ev) { setDesc(ev.target.value); }
        }),
        e('input', { type: 'file', accept: 'image/*', ref: fileRef }),
        e('div', { className: 'dsh-cp-ui-hint' },
          '提交后我会按它生成整套动作帧（待机 / 思考 / 打字 / 高兴 / 睡觉…），再重建插件。'),
        e('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
          e('button', { 'data-primary': '', onClick: submit }, '提交'),
          status ? e('span', { className: status.ok ? 'dsh-cp-ui-ok' : 'dsh-cp-ui-bad' }, status.text) : null)
      ) : null;

      return e('div', { className: 'dsh-cp-ui' },
        e('div', { className: 'dsh-cp-ui-head' },
          e('div', { className: 'dsh-cp-ui-title' }, '吉祥物'),
          e('div', { className: 'dsh-cp-ui-desc' },
            '选一只站在输入卡片上沿的伙伴。它会跟着会话状态换动作：出字时敲键盘、思考时眯眼、跑完一轮高兴一下、长时间不动就睡着。')),
        e('div', { className: 'dsh-cp-ui-row' }, cards),
        e('div', { className: 'dsh-cp-ui-hint' }, '选择记在浏览器本地，刷新后保持。'),
        form);
    }

    var UI_STYLE_ID = 'dsh-composer-pet-ui';

    function styleUiOnce() {
      if (document.getElementById(UI_STYLE_ID)) return;
      var s = document.createElement('style');
      s.id = UI_STYLE_ID;
      s.textContent = UI_CSS;
      document.head.appendChild(s);
    }

    /*
     * 注册到「设置」里的一个独立设置页。
     *
     * 形状严格照官方实现（ui-agent-preset / ui-settings-models 都是这么写的）：
     *   - `slots` 在模块级 inject 里声明，之后直接用 `ctx.slots`，不绕 ctx.inject
     *   - register 的字段只有 id / order / label / inject；**不传 locale** ——
     *     那个字段要求传一个已注册的命名空间，我这里全是字面中文，不需要它
     *
     * 整段包在 try/catch 里：设置页是宿主的核心界面，我的页面出问题绝不该把它
     * 一起拖下水。槽位不存在就静默跳过 —— 宠物照常在输入框上待着。
     */
    function registerSettings(ctx) {
      try {
        if (!ctx || !ctx.slots || typeof ctx.slots.inject !== 'function') return false;
        if (ctx.slots.inject('settings.section', function () {
          return ctx.slots.register({
            name: 'settings.section',
            id: 'composer-pet',
            order: 60,
            label: function () { return '输入框宠物'; },
            inject: function () { return {}; }
          }, PetPage);
        }) === undefined) return false;
        styleUiOnce();
        return true;
      } catch (err) {
        /* 设置页拿不到就只丢这一块 */
        return false;
      }
    }

    var pet = null;
    var raf = 0;

    function loop(now) {
      raf = requestAnimationFrame(loop);
      if (!pet) return;
      var last = loop.last || now;
      var dt = Math.min(now - last, 120);
      loop.last = now;
      pet.step(now, dt);
    }

    function apply(ctx) {
      if (typeof document === 'undefined') return;
      // 前端模块万一被加载两次，两只宠物会叠在一起（看起来就是闪）—— 全局只允许挂一只
      if (window.__dshComposerPetMounted) return;
      if (!document.body) {
        document.addEventListener('DOMContentLoaded', function () { apply(ctx); }, { once: true });
        return;
      }
      window.__dshComposerPetMounted = true;
      styleOnce();
      if (!pet) pet = new Pet();
      // 调试钩子挂上实例：测试页需要**确定性地**触发一次重排。
      // （无头浏览器会把 rAF 节流到几乎不跑，光靠它验证不出位置对不对。）
      try {
        if (window.__dshComposerPet) {
          window.__dshComposerPet.instance = pet;
          window.__dshComposerPet.layout = function () { pet.layout(); };
        }
      } catch (e) { /* 忽略 */ }
      if (!raf) {
        raf = requestAnimationFrame(loop);
      }
      // 滚动/缩放只在下一帧重排一次。流式输出时对话区每帧都在滚，
      // 不节流的话这里会被打几十次/秒 —— 那是上一个闪烁的直接成因。
      var queued = false;
      function relayout() {
        if (queued) return;
        queued = true;
        requestAnimationFrame(function () {
          queued = false;
          if (pet) pet.layout();
        });
      }
      window.addEventListener('resize', relayout, { passive: true });
      document.addEventListener('scroll', relayout, { passive: true, capture: true });
      registerSettings(ctx);
    }

    module.exports.name = 'dsh-composer-pet';
    module.exports.apply = apply;
    // 只声明确定存在的服务：`slots` 是客户端核心服务，宿主设置页与所有
    // 贡献设置项/侧栏条目的插件都靠它。声明不存在的服务会让 fiber 停在 PENDING。
    module.exports.inject = ['slots'];

    // 调试钩子：只有显式打开时才挂到全局，正常运行不污染 window。
    // test/thumb.html 靠它用真实数据验证缩略图排版。
    try {
      if (typeof window !== 'undefined' && window.__DSH_COMPOSER_PET_DEBUG) {
        window.__dshComposerPet = {
          pets: PETS, order: PET_ORDER, thumbParts: thumbParts, thumb: THUMB,
          name: PET_NAME, usePet: usePet, pet: function () { return CUR_NAME; },
          // 供测试页直接检查锚点计算过程（只读，不改任何状态）
          anchor: anchorBox, stackTop: stackTop, isHero: isHeroPhase
        };
      }
    } catch (e) { /* 忽略 */ }

    return module.exports;
  }
});
