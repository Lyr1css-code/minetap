/* ===== MineTap Mechanics: ломание блоков, кирка, трещины, радужная руда =====
 * Модуль подключается в index.html ПЕРЕД app.js.
 * app.js вызывает MineTapMechanics.init(ctx) и передаёт общий контекст:
 *   ctx.state, ctx.league(), ctx.leagueIndex(), ctx.$, ctx.fmt,
 *   ctx.spendEnergy(n), ctx.earnOre(n), ctx.save(), ctx.renderHeader(),
 *   ctx.renderEnergy(), ctx.renderLeague(), ctx.showToast(), ctx.haptic(),
 *   ctx.getBoosts(), ctx.onBlockBroken(info), ctx.logLocalTx()
 */
window.MineTapMechanics = (function () {
  'use strict';

  let ctx = null;
  const $ = (id) => document.getElementById(id);

  // ---------- Радужная руда ----------
  const RAINBOW_MIN_MS = 180000;   // 3 минуты
  const RAINBOW_MAX_MS = 300000;   // 5 минут
  const RAINBOW_DURATION_MS = 20000;
  const RAINBOW_BLOCKS = 3;

  const rainbow = { active: false, endsAt: 0, blocksLeft: 0, nextAt: 0, timerInt: 0 };
  const els = {};
  let hitCount = 0;
  let autoNextAt = 0; // следующий авто-удар при активном бусте «Авто-удар»
  let lastCrit = false;
  let lastBoostRender = 0;
  let lastLeagueIdx = -1;
  let lastPickKey = '';

  function rand(a, b) { return a + Math.random() * (b - a); }

  // ---------- Кирка: аутентичные текстуры предметов Minecraft 1.20.4 ----------
  const PICK_TEX = {
    1: 'wooden', 2: 'stone', 3: 'iron',
    4: 'golden', 5: 'diamond', 6: 'netherite',
  };
  const PICK_NAMES = { 1: 'Деревянная', 2: 'Каменная', 3: 'Железная', 4: 'Золотая', 5: 'Алмазная', 6: 'Незеритовая' };

  function pickaxeSVG(tier, skin) {
    const tex = PICK_TEX[tier] || PICK_TEX[1];
    // Скины-лимитки: цветовой фильтр поверх базовой текстуры тира
    let filter = '';
    if (skin === 'obsidian_pick') filter = ' hue-rotate(250deg) saturate(1.6) brightness(0.75)';
    else if (skin === 'emerald_vein') filter = ' hue-rotate(90deg) saturate(1.8) brightness(1.1)';
    return '<img class="pick-svg pick-img" src="assets/pickaxes/' + tex + '.png" alt="" ' +
      'style="image-rendering:pixelated' + (filter ? ';filter:' + filter + '"' : '"') + ' draggable="false">';
  }

  function pickSkin() {
    const skins = (ctx.state.ownedSkins || []);
    for (const s of skins) {
      const slug = typeof s === 'string' ? s : (s && s.slug);
      if (slug === 'obsidian_pick' || slug === 'emerald_vein') return slug;
    }
    return null;
  }

  // ---------- Трещины: настоящие текстуры destroy_stage_0..9 из Minecraft ----------
  function crackURI(stage) {
    const s = Math.max(0, Math.min(9, stage | 0));
    return 'url("assets/cracks/stage_' + s + '.png")';
  }

  // ---------- Блок руды ----------
  function ensureBlock() {
    const st = ctx.state;
    const L = ctx.league();
    const b = st.block;
    // «Мёртвый» блок живёт только 260мс анимации слома; если dead завис (старый сейв,
    // сбой исключения) — воскрешаем автоматически, иначе блок невозможно пробить никогда
    const stuckDead = !!(b && b.dead && (!b.deadAt || Date.now() - b.deadAt > 2000));
    const broken = !b || stuckDead || !isFinite(b.hp) || !isFinite(b.maxHp) || !(b.maxHp > 0) ||
      b.maxHp !== L.blockHp || b.leagueIdx !== ctx.leagueIndex();
    if (broken) {
      st.block = { hp: L.blockHp, maxHp: L.blockHp, leagueIdx: ctx.leagueIndex(), dead: false };
      updateCracks(0);
      updateHpBar();
    }
    return st.block;
  }

  function newBlock() {
    const st = ctx.state;
    const L = ctx.league();
    st.block = { hp: L.blockHp, maxHp: L.blockHp, leagueIdx: ctx.leagueIndex(), dead: false };
    updateCracks(0);
    updateHpBar();
    if (els.oreBlock) {
      // Снимаем ВСЕ анимационные классы и делаем reflow — иначе block-break
      // (forwards, opacity:0) или shake могут «залипнуть» и блок станет невидимым
      els.oreBlock.classList.remove('block-break', 'shake', 'block-spawn');
      void els.oreBlock.offsetWidth;
      els.oreBlock.classList.add('block-spawn');
    }
  }

  function damagePct() {
    const b = ctx.state.block;
    if (!b || !b.maxHp) return 0;
    return 1 - Math.max(0, b.hp) / b.maxHp;
  }

  // 10 стадий разрушения: stage = min(9, floor(урон% * 10)) — как destroy_stage в Minecraft
  function crackStage() {
    const p = damagePct();
    if (p <= 0) return 0;
    return Math.min(9, Math.floor(p * 10));
  }

  function updateCracks(forceStage) {
    if (!els.cracks) return;
    const stage = forceStage !== undefined ? forceStage : crackStage();
    if (stage <= 0) { els.cracks.style.backgroundImage = 'none'; return; }
    els.cracks.style.backgroundImage = crackURI(stage);
  }

  function updateHpBar() {
    if (!els.hpFill) return;
    const b = ctx.state.block;
    const pct = b && b.maxHp ? Math.max(0, Math.min(100, (b.hp / b.maxHp) * 100)) : 100;
    els.hpFill.style.width = pct.toFixed(1) + '%';
    // Цвет шкалы: зелёный >50%, жёлто-оранжевый 20–50%, красный <20%
    els.hpFill.className = 'block-hp-fill ' + (pct > 50 ? 'hp-high' : pct >= 20 ? 'hp-mid' : 'hp-low');
    if (els.hpText && b) {
      els.hpText.textContent = '❤️ ' + ctx.fmt(Math.max(0, Math.ceil(b.hp))) + ' / ' + ctx.fmt(b.maxHp) + ' HP';
    }
  }

  // ---------- Урон и награда ----------
  // Базовый урон кирки по её тиру (независим от руды)
  function pickDmg() {
    const tier = ctx.state.pickaxeTier || 1;
    return (ctx.PICKAXE_DMG && ctx.PICKAXE_DMG[tier]) || ctx.tapPower() || 1;
  }

  function hitDamage(L) {
    const st = ctx.state;
    const sharp = 1 + 0.2 * ((st.upgrades && st.upgrades.sharpness) || 0);
    const beacon = 1 + 0.15 * ((st.upgrades && st.upgrades.beacon) || 0);
    const boosts = ctx.getBoosts ? ctx.getBoosts() : {};
    let dmg = pickDmg() * sharp * beacon;
    if (boosts.power) dmg *= 2;
    if (boosts.crit) dmg *= 2;   // 💥 Крит-удар x2 из рулетки/сундуков
    if (rainbow.active) dmg *= 1.5;
    const blast = (st.enchants && st.enchants.blast) || 0;
    lastCrit = blast > 0 && hitCount > 0 && hitCount % 10 === 0;
    if (lastCrit) dmg *= (3 + blast);
    // Без Math.round: иначе урон 1 × 1.4 (острота) округлялся до 1 и прокачка не работала
    return Math.max(1, dmg);
  }

  function blockReward(L) {
    const st = ctx.state;
    const up = st.upgrades || {};
    let r = L.blockReward * L.pickMult;
    r *= 1 + 0.08 * (up.beacon || 0);         // Маяк: +8% ручной добычи за уровень
    r *= 1 + 0.5 * (st.netherStars || 0);     // ⭐ Звёзды Нижнего мира: +50% ко всему доходу

    const boosts = ctx.getBoosts ? ctx.getBoosts() : {};
    if (boosts.all) r *= 3;                   // Мега-буст x3
    if (boosts.ore3) r *= 3;                  // 🟠 x3 Руда
    else if (boosts.ore2) r *= 2;             // 🟡 x2 Руда
    const rainbowMult = rainbow.active ? 3 : 1; // Радужная руда x3, иначе строго x1
    r *= rainbowMult;
    const luck = (st.enchants && st.enchants.luck) || 0;
    if (luck > 0 && Math.random() < 0.06 * luck) r *= 2; // Удача: x2
    // Math.max(1, NaN) === NaN — поэтому проверяем isFinite явно:
    // награда за блок гарантированно конечное число >= 1
    const reward = Math.floor(r);
    return isFinite(reward) && reward > 0 ? reward : 1;
  }

  // ---------- Эффекты ----------
  function swingPickaxe() {
    if (!els.pick) return;
    els.pick.classList.remove('swing', 'deny');
    void els.pick.offsetWidth;
    els.pick.classList.add('swing');
  }

  function denyPickaxe() {
    if (!els.pick) return;
    els.pick.classList.remove('swing', 'deny');
    void els.pick.offsetWidth;
    els.pick.classList.add('deny');
  }

  function blockShake() {
    if (!els.oreBlock) return;
    els.oreBlock.classList.remove('shake');
    void els.oreBlock.offsetWidth;
    els.oreBlock.classList.add('shake');
  }

  // Вылетающие эффекты живут внутри #screen-mining: при скрытии вкладки
  // (display:none) они исчезают вместе с ней и не перекрывают другие экраны.
  // Спавн только когда шахта активна — авто-удар в фоне не засоряет UI.
  function fxAppend(el) {
    const scr = document.getElementById('screen-mining');
    if (!scr || !scr.classList.contains('active')) { el.remove(); return false; }
    let layer = document.getElementById('fxLayer');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'fxLayer';
      layer.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;';
      scr.appendChild(layer);
    }
    layer.appendChild(el);
    return true;
  }

  function spawnFloat(x, y, text, cls) {
    const el = document.createElement('div');
    el.className = 'float-num' + (cls ? ' ' + cls : '');
    el.innerHTML = text;
    el.style.left = x + 'px';
    el.style.top = (y - 36) + 'px';
    if (!fxAppend(el)) return;
    setTimeout(() => el.remove(), 950);
  }

  // Пиксельные осколки с гравитацией (Web Animations API: разлёт + падение вниз)
  function spawnPixels(x, y, rainbowMode, count, burst) {
    const colors = ctx.league().px;
    const n = count || 12;
    for (let i = 0; i < n; i++) {
      const p = document.createElement('div');
      p.className = 'pxp';
      const angle = Math.random() * Math.PI * 2;
      const speed = (burst ? 3.2 : 2.2) + Math.random() * (burst ? 3.4 : 2.2); // px/ms
      const vx = Math.cos(angle) * speed;
      const vy = Math.sin(angle) * speed - (burst ? 5.5 : 4); // начальный бросок вверх
      const size = burst ? 5 + Math.floor(Math.random() * 5) : 4 + Math.floor(Math.random() * 3);
      p.style.left = x + 'px';
      p.style.top = y + 'px';
      p.style.width = p.style.height = size + 'px';
      p.style.background = rainbowMode
        ? 'hsl(' + Math.floor(Math.random() * 360) + ',100%,60%)'
        : colors[Math.floor(Math.random() * colors.length)];
      if (!fxAppend(p)) continue;
      // Траектория: горизонталь равномерно, вертикаль с гравитацией ~0.0035 px/ms^2
      const dur = burst ? 750 : 600;
      const frames = [];
      const steps = 7;
      for (let s = 0; s <= steps; s++) {
        const t = dur * s / steps;
        const gx = x + vx * t;
        const gy = y + vy * t + 0.0018 * t * t; // g ≈ 3.6 px/ms^2 в пересчёте
        frames.push({ transform: 'translate(' + (gx - x) + 'px,' + (gy - y) + 'px) scale(' + (1 - s / steps * 0.5) + ')', opacity: s === steps ? 0 : 1 });
      }
      try {
        if (p.animate) {
          const anim = p.animate(frames, { duration: dur, easing: 'linear' });
          if (anim && 'onfinish' in anim) anim.onfinish = () => p.remove();
          else setTimeout(() => p.remove(), dur + 50);
        } else {
          p.style.animation = 'pxpFly .6s steps(6) forwards';
          setTimeout(() => p.remove(), 650);
        }
      } catch (e) { p.remove(); }
    }
  }

  // ---------- Удар по блоку (вызывается из app.js по pointerdown) ----------
  function hitBlock(e) {
    if (!ctx) return false;
    const st = ctx.state;
    const L = ctx.league();
    let block = ensureBlock();

    // Блок уже сломан и ждёт респавна — тап мгновенно респавнит новый блок
    // и наносит удар, чтобы нажатия не «сгорали» в окне анимации слома
    if (block.dead) {
      newBlock();
      block = ctx.state.block;
    }

    // Жёсткая привязка: тир кирки должен соответствовать лиге блока
    const myTier = st.pickaxeTier || 1;
    if (myTier < L.pickTier) {
      denyPickaxe();
      blockShake();
      ctx.showToast('⚠️ Нужна ' + (PICK_NAMES[L.pickTier] || 'более мощная') + ' кирка, чтобы добывать эту руду!');
      return true;
    }

    // v34: энергия удалена — удары по блоку без ограничений

    st.totalTaps = (st.totalTaps || 0) + 1;
    hitCount++;

    const dmg = hitDamage(L);
    const wasCrit = lastCrit;
    block.hp -= dmg;

    swingPickaxe();
    const cx = e && e.clientX ? e.clientX : window.innerWidth / 2;
    const cy = e && e.clientY ? e.clientY : window.innerHeight / 2;
    spawnPixels(cx, cy, rainbow.active, 6); // 6 пиксельных осколков за удар
    spawnFloat(cx, cy, '-' + (dmg % 1 ? dmg.toFixed(1) : ctx.fmt(dmg)) + (wasCrit ? ' 💥' : ''), wasCrit ? 'crit' : '');
    if (ctx.haptic) ctx.haptic('light');

    if (block.hp <= 0) {
      onBreak(cx, cy);
    } else {
      updateCracks();
      updateHpBar();
    }

    ctx.save();
    ctx.renderHeader();
    return true;
  }

  // ---------- Слом блока: награда ----------
  function onBreak(x, y) {
    const st = ctx.state;
    const L = ctx.league();
    st.block.dead = true; // блок «мёртв» до респавна — защита от повторных наград за спам-клики
    st.block.deadAt = Date.now(); // метка времени для самолечения зависшего dead-флага
    const reward = blockReward(L);

    // Магнит пёрлов: только Алмазная/Незеритовая лига
    const mag = (st.enchants && st.enchants.magnet) || 0;
    if (mag > 0 && ctx.leagueIndex() >= 4 && Math.random() < 0.005 * mag) {
      st.pearls = (st.pearls || 0) + 1;
      ctx.showToast('Выбит Эндер-пёрл из руды!');
      if (els.pearlsTop && ctx.pearlIcon) els.pearlsTop.innerHTML = ctx.pearlIcon(14) + ' <span>' + st.pearls + '</span>';
    }

    // Квестовые счётчики
    if (ctx.onBlockBroken) ctx.onBlockBroken({ rainbow: rainbow.active });

    ctx.earnOre(reward);
    // Финальный взрыв: 16 пиксельных осколков текстуры блока + всплывающая награда
    spawnPixels(x, y, rainbow.active, 16, true);
    if (els.oreBlock) {
      const r = els.oreBlock.getBoundingClientRect();
      spawnPixels(r.left + r.width / 2, r.top + r.height / 2, rainbow.active, 10, true);
    }
    spawnFloat(x, y - 20, '+' + ctx.fmt(reward) + ' ' + ctx.itemIcon(), 'gain');
    if (ctx.haptic) ctx.haptic('success');

    // Радужная руда: счётчик сломанных блоков
    if (rainbow.active) {
      rainbow.blocksLeft--;
      updateRainbowTimer(); // мгновенное обновление счётчика блоков в DOM
      if (rainbow.blocksLeft <= 0) endRainbowMode();
    }

    // Анимация раскола и новый блок
    const brokenBlock = st.block; // ссылка на сломанный блок — fallback не должен трогать следующий
    if (els.oreBlock) {
      els.oreBlock.classList.add('block-break');
      setTimeout(() => {
        try {
          // Если блок уже респаунился по тапу — не трогаем ни классы, ни HP:
          // block-break может принадлежать слому следующего блока
          if (st.block === brokenBlock) {
            els.oreBlock.classList.remove('block-break');
            newBlock();
          }
        } catch (e) {
          // Если респавн упал с исключением — принудительно воскрешаем блок,
          // иначе dead-флаг и opacity:0 зависнут навсегда
          if (st.block === brokenBlock) {
            st.block = { hp: L.blockHp, maxHp: L.blockHp, leagueIdx: ctx.leagueIndex(), dead: false };
          }
          if (els.oreBlock) els.oreBlock.classList.remove('block-break', 'shake');
          updateCracks(0);
          updateHpBar();
        }
      }, 160); // был 260мс — сокращаем мёртвое окно, чтобы блок быстрее возрождался
      // Fallback: гарантированный сброс через 900мс, если основной таймаут
      // не сработал (throttling фоновой вкладки, исключение и т.п.).
      // Не трогаем классы, если уже идёт слом следующего блока.
      setTimeout(() => {
        const newBreak = st.block !== brokenBlock && st.block && st.block.dead;
        if (st.block === brokenBlock && st.block && st.block.dead) {
          st.block = { hp: L.blockHp, maxHp: L.blockHp, leagueIdx: ctx.leagueIndex(), dead: false };
          updateCracks(0);
          updateHpBar();
        }
        if (els.oreBlock && !newBreak) {
          els.oreBlock.classList.remove('block-break', 'shake');
          void els.oreBlock.offsetWidth;
        }
      }, 900);
    } else {
      newBlock();
    }
    updateCracks(0);
    updateHpBar();
  }

  // ---------- Радужная руда ----------
  // Единая точка входа: активирует режим, запоминает конец по Date.now(),
  // запускает интервальный UI-тик (250мс) — не зависит от rAF/gameLoop
  function startRainbow(now, durationMs, blocks) {
    rainbow.active = true;
    rainbow.endsAt = Date.now() + (durationMs || RAINBOW_DURATION_MS);
    rainbow.blocksLeft = blocks || RAINBOW_BLOCKS;
    rainbow.nextAt = 0;
    if (rainbow.timerInt) clearInterval(rainbow.timerInt);
    rainbow.timerInt = setInterval(tickRainbowUI, 250);
    if (els.oreImg) els.oreImg.classList.add('rainbow-ore');
    if (els.rainbowTimer) els.rainbowTimer.classList.remove('hidden');
    updateRainbowTimer();
    ctx.showToast('🌈 РАДУЖНАЯ РУДА x3 — успей сломать ' + rainbow.blocksLeft + ' блока!');
    if (ctx.haptic) ctx.haptic('success');
  }

  // Единственная функция завершения: сброс флага/множителя (x3 исчезает вместе
  // с active), остановка интервала, скрытие плашки, обычный вид блока
  function endRainbowMode() {
    if (rainbow.timerInt) { clearInterval(rainbow.timerInt); rainbow.timerInt = 0; }
    rainbow.active = false;
    rainbow.blocksLeft = 0;
    rainbow.endsAt = 0;
    rainbow.nextAt = Date.now() + rand(RAINBOW_MIN_MS, RAINBOW_MAX_MS);
    if (els.oreImg) els.oreImg.classList.remove('rainbow-ore');
    if (els.rainbowTimer) els.rainbowTimer.classList.add('hidden');
  }

  // Интервальный тик UI: обновляет текст и завершает режим по времени/блокам
  function tickRainbowUI() {
    if (!rainbow.active) return;
    if (Date.now() >= rainbow.endsAt || rainbow.blocksLeft <= 0) {
      endRainbowMode();
      return;
    }
    updateRainbowTimer();
  }

  function updateRainbowTimer() {
    if (!els.rainbowTimer) return;
    const left = Math.max(0, Math.ceil((rainbow.endsAt - Date.now()) / 1000));
    els.rainbowTimer.textContent = '🌈 РАДУЖНАЯ РУДА x3! Осталось: ' + left + 'с (блоков: ' + rainbow.blocksLeft + ')';
  }

  // Приз рулетки/кейса: мгновенная радужная руда на N блоков
  function requestRainbowBlocks(n) {
    if (rainbow.active) {
      rainbow.blocksLeft += n || RAINBOW_BLOCKS;
      rainbow.endsAt = Math.max(rainbow.endsAt, Date.now() + 60000);
      updateRainbowTimer();
    } else {
      startRainbow(Date.now(), 60000, n || RAINBOW_BLOCKS);
    }
  }

  // ---------- Бусты над блоком ----------
  function renderBoosts(now) {
    if (!els.boostsBar) return;
    const boosts = ctx.getBoosts ? ctx.getBoosts() : {};
    const chips = [];
    if (boosts.power && boosts.power > now) chips.push(['⚡', 'x2 Урон', boosts.power]);
    if (boosts.speed && boosts.speed > now) chips.push(['🚀', 'x2 Доход', boosts.speed]);
    if (boosts.all && boosts.all > now) chips.push(['💎', 'x3 Всё', boosts.all]);
    if (boosts.ore2 && boosts.ore2 > now) chips.push(['🟡', 'x2 Руда', boosts.ore2]);
    if (boosts.ore3 && boosts.ore3 > now) chips.push(['🟠', 'x3 Руда', boosts.ore3]);
    if (boosts.auto && boosts.auto > now) chips.push(['🤖', 'Авто-удар', boosts.auto]);
    if (boosts.crit && boosts.crit > now) chips.push(['💥', 'x2 Крит', boosts.crit]);
    if (!chips.length) { els.boostsBar.innerHTML = ''; els.boostsBar.classList.add('hidden'); return; }
    els.boostsBar.classList.remove('hidden');
    els.boostsBar.innerHTML = chips.map(c =>
      '<span class="boost-chip">' + c[0] + ' ' + c[1] + ' <b>' + fmtLeft(c[2] - now) + '</b></span>'
    ).join('');
  }

  function fmtLeft(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }

  // Мгновенный добив текущего блока с полной наградой (приз «Добивание»)
  function instantKillBlock() {
    if (!ctx) return;
    ensureBlock();
    const st = ctx.state;
    if (st.block.dead) return;
    const r = els.oreBlock ? els.oreBlock.getBoundingClientRect() : null;
    const cx = r ? r.left + r.width / 2 : window.innerWidth / 2;
    const cy = r ? r.top + r.height / 2 : window.innerHeight / 2;
    onBreak(cx, cy);
  }

  // ---------- Тик (вызывается из gameLoop app.js) ----------
  function tick(dt, now) {
    if (!ctx) return;
    now = now || Date.now();

    if (!rainbow.active) {
      if (!rainbow.nextAt) rainbow.nextAt = now + rand(RAINBOW_MIN_MS, RAINBOW_MAX_MS);
      // Буст «мгновенная радужная руда» из рулетки/кейсов
      const boosts = ctx.getBoosts ? ctx.getBoosts() : {};
      if (boosts.rainbowBlocks > 0) {
        const n = boosts.rainbowBlocks;
        if (ctx.state.boosts) ctx.state.boosts.rainbowBlocks = 0;
        startRainbow(now, 120000, n);
      } else if (now >= rainbow.nextAt) {
        startRainbow(now);
      }
    } else {
      // Страховка: интервал tickRainbowUI — основной драйвер, здесь только
      // гарантированное завершение, если интервал по какой-то причине не тикал
      if (now >= rainbow.endsAt || rainbow.blocksLeft <= 0) endRainbowMode();
    }

    // Авто-удар ⚡ из призов: бьёт блок каждые ~0.4с, пока активен буст
    const bst = ctx.getBoosts ? ctx.getBoosts() : {};
    if (bst.auto && now >= autoNextAt) {
      const L2 = ctx.league();
      if ((ctx.state.pickaxeTier || 1) >= L2.pickTier) {
        autoNextAt = now + 400;
        hitBlock({ clientX: window.innerWidth / 2, clientY: window.innerHeight / 2 });
      } else {
        autoNextAt = now + 1000; // кирка слабая — не спамим тостами
      }
    }

    if (now - lastBoostRender > 500) {
      lastBoostRender = now;
      renderBoosts(now);
    }
  }

  // ---------- Обновление кирки/HP при смене лиги или скина ----------
  function refresh() {
    if (!ctx) return;
    const st = ctx.state;
    const idx = ctx.leagueIndex();
    const L = ctx.league();
    const pickKey = (st.pickaxeTier || 1) + '|' + (pickSkin() || '');

    if (idx !== lastLeagueIdx) {
      lastLeagueIdx = idx;
      ensureBlock();
      if (ctx.renderLeague) ctx.renderLeague();
    }
    if (pickKey !== lastPickKey) {
      lastPickKey = pickKey;
      if (els.pick) els.pick.innerHTML = pickaxeSVG(st.pickaxeTier || 1, pickSkin());
    }
    updateHpBar();
  }

  // ---------- Инициализация DOM ----------
  function init(c) {
    ctx = c;
    const wrap = document.querySelector('.ore-wrap');
    const oreBlock = $('oreBlock');
    const oreImg = $('oreImg');
    if (!wrap || !oreBlock) return;

    els.oreBlock = oreBlock;
    els.oreImg = oreImg;
    els.pearlsTop = $('pearlsTop');

    // HP-бар под блоком: используем статичную разметку #blockHpBar из index.html,
    // фолбэк — создаём старую .block-hp структуру внутри ore-wrap
    if ($('blockHpBar')) {
      els.hpFill = $('blockHpFill');
      els.hpText = $('blockHpText');
    } else {
      const hp = document.createElement('div');
      hp.className = 'block-hp';
      hp.innerHTML = '<div class="block-hp-fill" id="blockHpFill"></div><span class="block-hp-text" id="blockHpText"></span>';
      wrap.insertBefore(hp, wrap.querySelector('.tap-hint'));
      els.hpFill = $('blockHpFill');
      els.hpText = $('blockHpText');
    }

    // Трещины поверх блока
    const cracks = document.createElement('div');
    cracks.className = 'block-cracks';
    cracks.id = 'blockCracks';
    oreBlock.appendChild(cracks);
    els.cracks = cracks;

    // Кирка справа над блоком
    const pick = document.createElement('div');
    pick.className = 'pickaxe';
    pick.id = 'pickaxe';
    pick.innerHTML = pickaxeSVG(ctx.state.pickaxeTier || 1, pickSkin());
    wrap.appendChild(pick);
    els.pick = pick;

    // Таймер радужной руды над блоком
    const rt = document.createElement('div');
    rt.className = 'rainbow-timer hidden';
    rt.id = 'rainbowTimer';
    wrap.parentNode.insertBefore(rt, wrap);
    els.rainbowTimer = rt;

    // Полоса активных бустов
    const bb = document.createElement('div');
    bb.className = 'boosts-bar hidden';
    bb.id = 'boostsBar';
    wrap.parentNode.insertBefore(bb, wrap);
    els.boostsBar = bb;

    // Прелоад текстур: трещины всех 10 стадий и кирки всех тиров —
    // иначе каждый новый stage_N.png подгружается с задержкой после удара
    for (let i = 0; i <= 9; i++) { const im = new Image(); im.src = 'assets/cracks/stage_' + i + '.png'; }
    for (const t of ['wooden', 'stone', 'iron', 'golden', 'diamond', 'netherite']) {
      const im = new Image(); im.src = 'assets/pickaxes/' + t + '.png';
    }

    // Первичный блок
    ensureBlock();
    lastLeagueIdx = ctx.leagueIndex();
    lastPickKey = (ctx.state.pickaxeTier || 1) + '|' + (pickSkin() || '');
  }

  return {
    init: init,
    hitBlock: hitBlock,
    tick: tick,
    refresh: refresh,
    requestRainbowBlocks: requestRainbowBlocks,
    instantKillBlock: instantKillBlock,
    isRainbowActive: function () { return rainbow.active; },
    PICK_NAMES: PICK_NAMES,
  };
})();
