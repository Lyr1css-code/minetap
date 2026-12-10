/* ===== MineTap Economy: зачарования, престиж, квесты, рынок, рулетка =====
 * Подключается в index.html ПЕРЕД app.js. app.js вызывает
 * MineTapEconomy.init(ctx), renderUpgradesExtra(list), renderQuests(list),
 * renderMarket(). ctx = window.MineTap.
 */
window.MineTapEconomy = (function () {
  'use strict';

  let ctx = null;
  const ENCHANTS = [
    { id: 'luck',   name: 'Удача',            icon: '🍀', max: 5, costs: [2, 4, 6, 8, 10],   desc: '+6% за уровень — шанс x2 награды за блок' },
    { id: 'blast',  name: 'Взрывная волна',    icon: '💥', max: 5, costs: [2, 4, 6, 8, 10],   desc: 'Каждый 10-й удар: крит x(3+ур.)' },
    { id: 'magnet', name: 'Магнит пёрлов',     icon: '🧲', max: 3, costs: [5, 10, 15],        desc: '0.5%/ур. — 1 🟣 при сломе в Алмазной+ лиге' },
  ];

  // Порог престижа: 10M за первое перерождение, далее x2.5 за каждую звезду
  const PRESTIGE_BASE = 10000000;
  const PRESTIGE_GROWTH = 2.5;

  const QUESTS = [
    { id: 'q_blocks',   icon: '⛏️', title: 'Сломать 50 блоков руды', need: 50, stat: 'blocks',  rewardMult: 25, rewardItem: 'ore' },
    { id: 'q_rainbow',  icon: '🌈', title: 'Поймать 2 Радужные руды', need: 2,  stat: 'rainbow', rewardMult: 50, rewardItem: 'ore' },
    { id: 'q_transfer', icon: '💸', title: 'Сделать 1 перевод другу', need: 1,  stat: 'transfers', rewardItem: 'pearl' },
    // Особые квесты — награда Эндер-пёрлами
    { id: 'q_blocks_300',  icon: '💚', title: 'ОСОБЫЙ: Сломать 300 блоков руды',   need: 300, stat: 'blocks',    rewardPearls: 2 },
    { id: 'q_transfers_5', icon: '💚', title: 'ОСОБЫЙ: Сделать 5 переводов друзьям', need: 5,   stat: 'transfers', rewardPearls: 2 },
    { id: 'q_rainbow_5',   icon: '💚', title: 'ОСОБЫЙ: Поймать 5 Радужных руд',      need: 5,   stat: 'rainbow',   rewardPearls: 3 },
  ];

  const CRATES = [
    { id: 'bronze',    name: 'Бронзовый сундук',   cost: 500000,  icon: '🟤', art: 'wood',
      desc: 'Бусты, добивание блока, пёрл' },
    { id: 'diamond',   name: 'Алмазный сундук',    cost: 5000000, icon: '💎', art: 'obsidian',
      desc: 'Мощные бусты, авто-удар, пёрлы' },
    { id: 'netherite', name: 'Незеритовый сундук', cost: 50000000, icon: '⬛', art: 'netherite',
      desc: 'Топ-бусты, пак пёрл' },
  ];

  // Пул рулетки: weight — скрытый вес шанса (в UI проценты не показываем).
  // Чем жирнее приз, тем меньше вес; jackpot ~0.5%.
  const ROULETTE_PRIZES = [
    { id: 'power',   label: '⚡ x2 Урон кирки (10 мин)', icon: '⚡', short: 'x2 УРОН', w: 120 },
    { id: 'speed',   label: '🚀 x2 Автодобыча (15 мин)', icon: '🚀', short: 'x2 ДОХОД', w: 100 },
    { id: 'pearls',  label: '🟣 +2 Эндер-пёрла', icon: '🟣', short: '+2 ПЁРЛА', w: 130 },
    { id: 'rainbow', label: '🌈 Радужная руда (20 сек)', icon: '🌈', short: 'РАДУГА', w: 80 },
    { id: 'ore2',    label: '🟡 x2 Руда (2–3 мин)', icon: '🟡', short: 'x2 РУДА', w: 70 },
    { id: 'mega',    label: '💎 x3 Всё (5 мин)', icon: '💎', short: 'x3 БУСТ', w: 60 },
    { id: 'ore3',    label: '🔥 x3 Руда (1 мин)', icon: '🔥', short: 'x3 РУДА', w: 40 },
    { id: 'auto',    label: '🤖 Авто-удар (1–2 мин)', icon: '🤖', short: 'АВТО', w: 50 },
    { id: 'crit',    label: '💥 x2 Крит-удар (2 мин)', icon: '💥', short: 'КРИТ x2', w: 40 },
    { id: 'finish',  label: '⚔️ Добивание текущего блока', icon: '⚔️', short: 'ДОБИТИЕ', w: 50 },
    { id: 'jackpot', label: '💎 ДЖЕКПОТ!', icon: '💎', short: 'ДЖЕКПОТ', w: 4 },
  ];

  // Взвешенный рандом — проценты не раскрываются игроку
  function rollWeightedPrize() {
    const total = ROULETTE_PRIZES.reduce((s, p) => s + (p.w || 0), 0);
    let r = Math.random() * total;
    for (const p of ROULETTE_PRIZES) {
      r -= (p.w || 0);
      if (r <= 0) return p.id;
    }
    return ROULETTE_PRIZES[0].id;
  }

  // ---------- Пиксель-арт иконки (MC-стиль, сетка 16x16, crispEdges) ----------
  // parts: [x, y, w, h, color] в координатах 16x16
  function pxSVG(parts) {
    let rects = '';
    for (const p of parts) {
      rects += '<rect x="' + p[0] + '" y="' + p[1] + '" width="' + p[2] + '" height="' + p[3] + '" fill="' + p[4] + '"/>';
    }
    return '<svg class="px-icon" viewBox="0 0 16 16" width="16" height="16" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' + rects + '</svg>';
  }

  // Сундук: деревянный (wood), обсидиан+алмаз (obsidian), незерит (netherite)
  function chestIcon(kind) {
    const P = {
      wood: {
        edge: '#120a05', lid: '#8a5a2b', lidHi: '#b57e42', lidLo: '#5f3c1c', seam: '#33200f',
        body: '#7c4e26', bodyLo: '#4a2d15',
        band: '#aeb9c2', bandHi: '#e2eaf0', bandLo: '#66727c',
        lock: '#ffd24a', lockDk: '#a06a10', key: '#3a2408',
      },
      obsidian: {
        edge: '#060310', lid: '#2c1c4e', lidHi: '#503288', lidLo: '#1a0f30', seam: '#100826',
        body: '#251743', bodyLo: '#140b28',
        band: '#5ff5ff', bandHi: '#c8fbff', bandLo: '#2fa8c4',
        lock: '#d8fbff', lockDk: '#2fa8c4', key: '#0a3c50',
      },
      netherite: {
        edge: '#08080e', lid: '#2b2b34', lidHi: '#454552', lidLo: '#17171f', seam: '#0e0e16',
        body: '#22222c', bodyLo: '#101018',
        band: '#b39ae0', bandHi: '#e2d2ff', bandLo: '#6b5596',
        lock: '#f0e6ff', lockDk: '#8a6cc0', key: '#241640',
      },
    }[kind] || null;
    if (!P) return '';
    if (open) {
      // Открытый сундук: поднятая крышка, тёмная чаша, проблески клада
      return pxSVG([
        [0, 0, 16, 2, P.lid], [0, 0, 16, 1, P.lidHi],
        [0, 0, 1, 16, P.edge], [0, 15, 16, 1, P.edge], [15, 0, 1, 16, P.edge],
        [1, 2, 14, 5, '#0a0614'],
        [1, 2, 14, 1, P.lidHi], [1, 6, 14, 1, P.lidLo],
        [4, 4, 2, 1, P.lock], [10, 4, 2, 1, P.lock], [7, 5, 2, 1, P.lock],
        [1, 7, 14, 1, P.seam],
        [1, 8, 14, 6, P.body], [1, 14, 14, 1, P.bodyLo],
        [4, 1, 2, 14, P.band], [10, 1, 2, 14, P.band],
        [4, 1, 2, 1, P.bandHi], [10, 1, 2, 1, P.bandHi],
        [4, 13, 2, 1, P.bandLo], [10, 13, 2, 1, P.bandLo],
      ]);
    }
    return pxSVG([
      [0, 0, 16, 1, P.edge], [0, 15, 16, 1, P.edge], [0, 0, 1, 16, P.edge], [15, 0, 1, 16, P.edge],
      [1, 1, 14, 1, P.lidHi], [1, 2, 14, 4, P.lid], [1, 6, 14, 1, P.lidLo],
      [1, 7, 14, 1, P.seam],
      [1, 8, 14, 6, P.body], [1, 14, 14, 1, P.bodyLo],
      [4, 1, 2, 14, P.band], [10, 1, 2, 14, P.band],
      [4, 1, 2, 1, P.bandHi], [10, 1, 2, 1, P.bandHi],
      [4, 13, 2, 1, P.bandLo], [10, 13, 2, 1, P.bandLo],
      [7, 7, 2, 4, P.lock], [7, 9, 2, 1, P.key], [7, 10, 1, 1, P.key],
    ]);
  }

  // Колесо рулетки — статичная пиксельная иконка (без вращения)
  function wheelIcon() {
    return pxSVG([
      [5, 1, 6, 1, '#f0b83a'], [4, 2, 8, 1, '#f0b83a'], [3, 3, 10, 2, '#f0b83a'],
      [2, 5, 12, 2, '#f0b83a'], [2, 7, 12, 2, '#f0b83a'], [3, 9, 10, 2, '#f0b83a'],
      [4, 11, 8, 1, '#f0b83a'], [5, 12, 6, 1, '#f0b83a'],
      [4, 3, 4, 3, '#5ff5ff'], [8, 3, 4, 3, '#ff6bd8'],
      [4, 7, 4, 3, '#7dff6a'], [8, 7, 4, 3, '#ffd24a'],
      [7, 6, 2, 2, '#201408'],
      [7, 0, 2, 1, '#ff4d4d'], [6, 1, 4, 1, '#ff4d4d'], [7, 2, 2, 1, '#c03030'],
    ]);
  }

  // ---------- Утилиты ----------
  const $ = (id) => document.getElementById(id);
  function esc(s) { return ctx.escapeHtml ? ctx.escapeHtml(s) : String(s); }
  function toast(m) { ctx.showToast(m); }
  function haptic(t) { if (ctx.haptic) ctx.haptic(t); }

  function sectionTitle(text) {
    const d = document.createElement('div');
    d.className = 'section-title';
    d.textContent = text;
    return d;
  }

  // ---------- Зачарования ----------
  function enchantLevel(id) { return (ctx.state.enchants && ctx.state.enchants[id]) || 0; }
  function enchantCost(def) { return def.costs[enchantLevel(def.id)] || null; }

  function buyEnchant(def, btn) {
    const lvl = enchantLevel(def.id);
    if (lvl >= def.max) return;
    const cost = enchantCost(def);
    if ((ctx.state.pearls || 0) < cost) { toast('Нужно ' + cost + ' 🟣 Эндер-пёрлов!'); return; }
    ctx.state.pearls -= cost;
    ctx.state.enchants[def.id] = lvl + 1;
    ctx.logLocalTx('pearl_spend', 'Зачарование: ' + def.name + ' → ур. ' + (lvl + 1), -cost);
    haptic('success');
    ctx.save();
    if (ctx.dbUpsert) ctx.dbUpsert(); // зачарования сразу в БД
    ctx.renderAll();
    toast('🪄 ' + def.name + ' улучшено до ур. ' + (lvl + 1));
  }

  function renderEnchants(list) {
    list.appendChild(sectionTitle('🪄 ЗАЧАРОВАНИЯ (за 🟣 Эндер-пёрлы)'));
    for (const def of ENCHANTS) {
      const lvl = enchantLevel(def.id);
      const maxed = lvl >= def.max;
      const cost = maxed ? null : enchantCost(def);
      const afford = !maxed && (ctx.state.pearls || 0) >= cost;
      const pips = Array.from({ length: def.max }, (_, i) =>
        '<span class="enchant-pip' + (i < lvl ? ' on' : '') + '"></span>').join('');

      const card = document.createElement('div');
      card.className = 'card';
      card.innerHTML =
        '<div class="card-icon" style="font-size:22px">' + def.icon + '</div>' +
        '<div class="card-info">' +
          '<div class="card-title">' + def.name + '</div>' +
          '<div class="card-desc">' + def.desc + '</div>' +
          '<span class="enchant-pips">' + pips + '</span>' +
        '</div>' +
        '<button class="btn buy-btn enchant-btn" ' + (maxed ? 'disabled' : '') + '>' +
          (maxed ? 'MAX' : (ctx.pearlIcon ? ctx.pearlIcon(12) + ' ' : '🟣 ') + cost) +
        '</button>';
      const btn = card.querySelector('.enchant-btn');
      btn.addEventListener('click', () => buyEnchant(def, btn));
      list.appendChild(card);
    }
  }

  // ---------- Престиж ----------
  function prestigeCost() {
    return Math.floor(PRESTIGE_BASE * Math.pow(PRESTIGE_GROWTH, ctx.state.netherStars || 0));
  }
  function prestigeEligible() {
    return ctx.leagueIndex() === 5 && ctx.state.balance >= prestigeCost();
  }

  function renderPrestige(list) {
    const eligible = prestigeEligible();
    const stars = ctx.state.netherStars || 0;
    const card = document.createElement('div');
    card.className = 'card prestige-card' + (eligible ? ' eligible' : '');
    card.innerHTML =
      '<div class="card-icon" style="font-size:22px">⭐</div>' +
      '<div class="card-info">' +
        '<div class="card-title">Перерождение шахты</div>' +
        '<div class="card-desc">Сброс руды, кирки и зданий → +1 ⭐ Звезда Нижнего мира (+50% ко всему доходу). У вас: ' + stars + ' ⭐</div>' +
      '</div>' +
      '<button class="btn buy-btn" id="btnPrestige" ' + (eligible ? '' : 'disabled') + '>' +
        (eligible ? 'ПЕРЕРОДИТЬСЯ' : (ctx.leagueIndex() < 5 ? 'НУЖЕН НЕЗЕРИТ' : ctx.fmt(prestigeCost()) + ' РУДЫ')) +
      '</button>';
    list.appendChild(card);
    const btn = card.querySelector('#btnPrestige');
    if (btn && eligible) btn.addEventListener('click', confirmPrestige);
  }

  function confirmPrestige() {
    const wrap = document.createElement('div');
    wrap.className = 'modal';
    wrap.innerHTML =
      '<div class="modal-card">' +
        '<h3>⭐ ПЕРЕРОЖДЕНИЕ ШАХТЫ</h3>' +
        '<p>Руда, тир кирки и все здания будут сброшены. Вы навсегда получите <b>+1 ⭐ Звезду Нижнего мира</b> — каждая звезда даёт <b>+50% ко всему доходу</b>.</p>' +
        '<p class="prestige-warn">Это действие необратимо!</p>' +
        '<button class="btn btn-primary btn-block" id="btnPrestigeYes">ДА, ПЕРЕРОДИТЬСЯ</button>' +
        '<button class="btn btn-neon btn-block" id="btnPrestigeNo" style="margin-top:10px">ОТМЕНА</button>' +
      '</div>';
    document.body.appendChild(wrap);
    requestAnimationFrame(() => wrap.classList.remove('hidden'));
    wrap.querySelector('#btnPrestigeNo').onclick = () => wrap.remove();
    wrap.querySelector('#btnPrestigeYes').onclick = async () => {
      wrap.remove();
      // Пробуем серверный RPC; при отсутствии — локальный сброс
      if (ctx.sb && ctx.tgId != null) {
        try {
          const { data, error } = await ctx.sb.rpc('prestige_reset', { p_user_id: ctx.tgId });
          if (!error && data && data.ok) {
            ctx.adoptServerBalance(data.new_balance || 0);
          }
        } catch (e) { /* RPC может отсутствовать — локальный сброс ниже */ }
      }
      ctx.state.balance = 0;
      ctx.state.upgrades = {};
      ctx.state.pickaxeTier = 1;
      ctx.state.oreTier = 1;   // руда тоже сбрасывается — откроется заново по балансу
      ctx.state.block = null;
      ctx.state.netherStars = (ctx.state.netherStars || 0) + 1;
      ctx.logLocalTx('prestige', 'Престиж: +' + ctx.state.netherStars + ' ⭐ Звезда Нижнего мира', 0);
      haptic('success');
      ctx.save();
      if (ctx.dbUpsert) ctx.dbUpsert(); // тиры кирки/руды сразу в БД
      ctx.renderAll();
      toast('⭐ Перерождение! У вас ' + ctx.state.netherStars + ' ⭐ — доход x' + (1 + 0.5 * ctx.state.netherStars).toFixed(1));
    };
  }

  // ---------- Ежедневные квесты ----------
  function questProgress(q) {
    const qs = ctx.ensureQuestsDay();
    return qs[q.stat] || 0;
  }
  function questDone(q) { return questProgress(q) >= q.need; }
  function questClaimed(q) { return !!(ctx.state.quests && ctx.state.quests.claimed && ctx.state.quests.claimed[q.id]); }
  function questReward(q) {
    if (q.rewardItem === 'pearl' || q.rewardPearls) {
      const n = q.rewardPearls || 1;
      return (ctx.pearlIcon ? ctx.pearlIcon(12) : n + ' 🟣') + ' ' + n + ' пёрл' + (n > 1 ? 'а' : '');
    }
    return ctx.fmt(q.rewardMult * ctx.curLeague().blockReward) + ' ' + ctx.curItem();
  }

  function claimQuest(q, btn) {
    if (!questDone(q) || questClaimed(q)) return;
    if (btn) btn.disabled = true; // мгновенная блокировка повторного клика
    ctx.ensureQuestsDay();
    if (!ctx.state.quests.claimed) ctx.state.quests.claimed = {};
    ctx.state.quests.claimed[q.id] = true; // сразу блокируем повторный клик
    let rewardText;
    try {
      if (q.rewardItem === 'pearl' || q.rewardPearls) {
        const n = q.rewardPearls || 1;
        ctx.state.pearls = (ctx.state.pearls || 0) + n;
        rewardText = (ctx.pearlIcon ? ctx.pearlIcon(12) : '') + ' ' + n + ' Эндер-пёрл' + (n > 1 ? 'а' : '');
      } else {
        const oreReward = q.rewardMult * ctx.curLeague().blockReward;
        ctx.earnOre(oreReward);
        rewardText = '+' + ctx.fmt(oreReward) + ' ' + ctx.curItem();
      }
      ctx.logLocalTx('quest', 'Квест: ' + q.title + ' — ' + rewardText, q.rewardItem === 'pearl' ? 0 : q.rewardMult * ctx.curLeague().blockReward);
      haptic('success');
      ctx.save();
      if (ctx.dbUpsert) ctx.dbUpsert(); // quest_progress + баланс/пёрлы сразу в Supabase
      toast('✅ Квест получен: ' + rewardText);
    } catch (e) {
      console.error('[quest] claim failed', e);
      toast('⚠️ Квест получен, но не удалось обновить данные');
    } finally {
      // Перерисовка ВСЕГДА — кнопка мгновенно становится «✅ ПОЛУЧЕНО»
      try { ctx.renderAll(); } catch (e) { console.error('[quest] render failed', e); }
    }
  }

  function renderQuests(list) {
    ctx.ensureQuestsDay();
    list.appendChild(sectionTitle('📋 ЕЖЕДНЕВНЫЕ КВЕСТЫ'));
    for (const q of QUESTS) {
      const prog = Math.min(questProgress(q), q.need);
      const done = questDone(q);
      const claimed = questClaimed(q);
      const card = document.createElement('div');
      card.className = 'card quest-card';
      card.innerHTML =
        '<div class="card-icon" style="font-size:22px">' + q.icon + '</div>' +
        '<div class="card-info">' +
          '<div class="card-title">' + q.title + '</div>' +
          '<div class="card-desc">Прогресс: ' + prog + '/' + q.need + '</div>' +
          '<div class="quest-bar"><div class="quest-fill" style="width:' + (prog / q.need * 100) + '%"></div></div>' +
        '</div>' +
        '<div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px">' +
          '<span class="task-reward">' + questReward(q) + '</span>' +
          (claimed
            ? '<span class="task-done">✅ ПОЛУЧЕНО</span>'
            : '<button class="btn buy-btn" ' + (done ? '' : 'disabled') + '>ЗАБРАТЬ</button>') +
        '</div>';
      const btn = card.querySelector('button');
      if (btn) btn.addEventListener('click', (e) => claimQuest(q, e.currentTarget));
      list.appendChild(card);
    }
  }

  // ---------- Анимации: рулетка и сундуки ----------
  function prizeIconHtml(p) {
    if (p && p.id === 'pearls' && ctx.pearlIcon) return ctx.pearlIcon(22);
    return (p && p.icon) || '🎁';
  }

  function rewardIconHtml(reward) {
    const l = (reward && reward.label) || '';
    if (l.indexOf('🟣') >= 0 || l.indexOf('пёрл') >= 0 || l.indexOf('Пёрл') >= 0) {
      return ctx.pearlIcon ? ctx.pearlIcon(38) : '🟣';
    }
    if (l.indexOf('ДЖЕКПОТ') >= 0) return '💎';
    if (l.indexOf('Крит') >= 0) return '💥';
    if (l.indexOf('Авто') >= 0) return '🤖';
    if (l.indexOf('Добив') >= 0) return '⚔️';
    if (l.indexOf('уст') >= 0) return '⚡';           // Буст / Мега-буст
    if (l.indexOf('Руда') >= 0) {
      const ore = ctx.curLeague && ctx.curLeague().ore;
      return ore ? '<img src="' + ore + '" alt="" style="width:42px;height:42px">' : '💰';
    }
    if (l.indexOf('Фрагмент') >= 0) return '🎴';
    const ore = ctx.curLeague && ctx.curLeague().ore;
    return ore ? '<img src="' + ore + '" alt="" style="width:42px;height:42px">' : '💰';
  }

  // Лента призов: ~38 случайных карт, стоп ровно на выпавшем призе.
  // Promise резолвится по клику «ЗАБРАТЬ» / клику по фону.
  function playRouletteAnim(prizeId) {
    return new Promise((resolve) => {
      const def = ROULETTE_PRIZES.find((p) => p.id === prizeId) || ROULETTE_PRIZES[0];
      const CARD_W = 96, STEP = 106;
      const seq = [];
      for (let i = 0; i < 38; i++) seq.push(ROULETTE_PRIZES[Math.floor(Math.random() * ROULETTE_PRIZES.length)]);
      seq.push(def);

      const overlay = document.createElement('div');
      overlay.className = 'anim-overlay';
      let cards = '';
      seq.forEach((p, i) => {
        cards += '<div class="rx-card' + (i === seq.length - 1 ? ' rx-win' : '') +
          (p.id === 'jackpot' ? ' rx-jack' : '') + '">' +
          '<div class="rx-ico">' + prizeIconHtml(p) + '</div>' +
          '<div class="rx-name">' + esc(p.short || p.label) + '</div></div>';
      });
      overlay.innerHTML =
        '<div class="rx-pointer"></div>' +
        '<div class="rx-window"><div class="rx-tape">' + cards + '</div></div>' +
        '<div class="rx-result hidden">' +
          '<div class="rx-ico-big">' + prizeIconHtml(def) + '</div>' +
          '<div class="rx-label' + (prizeId === 'jackpot' ? ' rx-jack-label' : '') + '">' + esc(def.label) + '</div>' +
          '<button class="btn btn-primary" id="rxClaim">ЗАБРАТЬ</button>' +
        '</div>';
      document.body.appendChild(overlay);

      const tape = overlay.querySelector('.rx-tape');
      const winCard = overlay.querySelector('.rx-win');
      const result = overlay.querySelector('.rx-result');

      requestAnimationFrame(() => {
        const winW = overlay.querySelector('.rx-window').clientWidth;
        const targetCenter = (seq.length - 1) * STEP + CARD_W / 2;
        const offset = winW / 2 - targetCenter;
        tape.style.transition = 'transform 3.3s cubic-bezier(0.12, 0.85, 0.2, 1)';
        tape.style.transform = 'translateX(' + offset + 'px)';
      });

      setTimeout(() => {
        if (winCard) winCard.classList.add('rx-win-on');
        result.classList.remove('hidden');
        if (ctx.haptic) ctx.haptic('success');
      }, 3450);

      const done = () => { overlay.remove(); resolve(); };
      overlay.querySelector('#rxClaim').addEventListener('click', done);
      overlay.addEventListener('click', (e) => { if (e.target === overlay) done(); });
    });
  }

  const CRATE_PX_COLORS = {
    wood:      ['#ffd24a', '#b57e42', '#e2eaf0', '#ff9d5c'],
    obsidian:  ['#5ff5ff', '#bffcff', '#ff6bd8', '#ffd24a'],
    netherite: ['#e2d2ff', '#b39ae0', '#ffd24a', '#5ff5ff'],
  };

  function spawnChestParticles(host, art, n) {
    const colors = CRATE_PX_COLORS[art] || CRATE_PX_COLORS.wood;
    const cx = host.clientWidth / 2, cy = host.clientHeight * 0.42;
    for (let i = 0; i < (n || 12); i++) {
      const p = document.createElement('div');
      p.className = 'chest-px';
      const s = 4 + Math.floor(Math.random() * 5);
      p.style.width = s + 'px'; p.style.height = s + 'px';
      p.style.background = colors[i % colors.length];
      p.style.left = cx + 'px'; p.style.top = cy + 'px';
      host.appendChild(p);
      const dx = (Math.random() - 0.5) * 160;
      const dy = -40 - Math.random() * 90;
      p.animate([
        { transform: 'translate(0,0)', opacity: 1 },
        { transform: 'translate(' + dx + 'px,' + (dy + 70) + 'px)', opacity: 0 },
      ], { duration: 600 + Math.random() * 400, easing: 'cubic-bezier(.2,.7,.3,1)' }).onfinish = () => p.remove();
    }
  }

  // Сцена открытия: тряска 1.1с → крышка открывается, частицы, карта награды.
  // onReveal вызывается в момент выпадения — там начисляется награда.
  function playCrateAnim(crate, reward, onReveal) {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'anim-overlay';
      overlay.innerHTML =
        '<div class="chest-scene">' +
          '<div class="chest-glow"></div>' +
          '<div class="chest-box" id="chestBox">' + chestIcon(crate.art, false) + '</div>' +
          '<div class="chest-reward hidden" id="chestReward">' +
            '<div class="cr-ico">' + rewardIconHtml(reward) + '</div>' +
            '<div class="cr-name">' + esc(reward.label) + '</div>' +
            '<div class="cr-sub">из ' + esc(crate.name) + '</div>' +
          '</div>' +
        '</div>';
      document.body.appendChild(overlay);

      const scene = overlay.querySelector('.chest-scene');
      const box = overlay.querySelector('#chestBox');
      const rw = overlay.querySelector('#chestReward');
      const glow = overlay.querySelector('.chest-glow');

      spawnChestParticles(scene, crate.art, 8);
      setTimeout(() => box.classList.add('shake'), 40);

      setTimeout(() => {
        box.classList.remove('shake');
        box.classList.add('opened');
        box.innerHTML = chestIcon(crate.art, true);
        spawnChestParticles(scene, crate.art, 18);
        if (glow) glow.classList.add('on');
        rw.classList.remove('hidden');
        if (onReveal) onReveal();
        if (ctx.haptic) ctx.haptic('success');
      }, 1180);

      const close = () => { overlay.remove(); resolve(); };
      setTimeout(close, 1180 + 2100);
      overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    });
  }

  // ---------- Рулетка за 🟣 ----------
  let rouletteBusy = false;
  async function spinRoulette(btn) {
    if (rouletteBusy) return;
    const hasTicket = (ctx.state.rouletteTickets || 0) > 0;
    if (!hasTicket && (ctx.state.pearls || 0) < 1) { toast('Нужен 1 🟣 Эндер-пёрл или 🎟️ билет для рулетки!'); return; }
    rouletteBusy = true;
    if (btn) btn.disabled = true;
    try {
      // Приз выбираем локально взвешенным рандомом — серверный RPC
      // только фиксирует прокрут, его приз игнорируем (новых id он не знает)
      const prize = rollWeightedPrize();
      if (hasTicket) {
        ctx.state.rouletteTickets -= 1;
        ctx.save();
      } else {
        if (ctx.sb && ctx.tgId != null) {
          try {
            await ctx.sb.rpc('spin_pearl_roulette', { p_user_id: ctx.tgId });
          } catch (e) { /* RPC может отсутствовать — спин всё равно локальный */ }
        }
        ctx.state.pearls -= 1;
        ctx.save(); // валюта списана сразу — анимация только показывает результат
        ctx.logLocalTx('pearl_spend', 'Рулетка: списан 1 🟣', -1);
        if (ctx.logRemoteTx) ctx.logRemoteTx('pearl_spend', 'Рулетка: списан 1 🟣', -1);
      }
      if (typeof renderMarket === 'function') renderMarket(); // обновить счётчик билетов/пёрл
      await playRouletteAnim(prize); // ждём «ЗАБРАТЬ»
      const oreAmt = applyRoulettePrize(prize) || 0;
      const txTitle = prize === 'jackpot'
        ? 'Рулетка: 💎 ДЖЕКПОТ!'
        : 'Рулетка: ' + rouletteLabel(prize);
      ctx.logLocalTx('roulette', txTitle, oreAmt);
      if (ctx.logRemoteTx) ctx.logRemoteTx('roulette', txTitle, oreAmt);
      haptic('success');
      ctx.save();
      if (ctx.dbUpsert) ctx.dbUpsert();
      ctx.renderAll();
      toast('🎡 Выпало: ' + rouletteLabel(prize));
    } finally {
      rouletteBusy = false;
      if (btn) btn.disabled = false;
    }
  }

  function rouletteLabel(id) {
    const p = ROULETTE_PRIZES.find((x) => x.id === id);
    return p ? p.label : id;
  }

  // Возвращает количество начисленной руды (для истории транзакций)
  function applyRoulettePrize(prize) {
    const st = ctx.state;
    const setBoost = (key, minutes) => {
      st.boosts = st.boosts || {};
      st.boosts[key] = Date.now() + minutes * 60000;
    };
    switch (prize) {
      case 'power': setBoost('powerUntil', 10); return 0;
      case 'speed': setBoost('speedUntil', 15); return 0;
      case 'all': case 'mega': setBoost('allUntil', 5); return 0;
      case 'ore2': setBoost('ore2Until', 2 + Math.random()); return 0;   // x2 Руда 2–3 мин
      case 'ore3': setBoost('ore3Until', 1); return 0;                  // x3 Руда 1 мин
      case 'auto': setBoost('autoUntil', 1 + Math.random()); return 0;  // Авто-удар 1–2 мин
      case 'crit': setBoost('critUntil', 2); return 0;                  // Крит x2 2 мин
      case 'rainbow':
        if (window.MineTapMechanics && MineTapMechanics.requestRainbowBlocks) {
          MineTapMechanics.requestRainbowBlocks();
        } else {
          st.boosts = st.boosts || {};
          st.boosts.rainbowBlocks = 1;
        }
        return 0;
      case 'finish':
        if (window.MineTapMechanics && MineTapMechanics.instantKillBlock) {
          MineTapMechanics.instantKillBlock();
        }
        return 0;
      case 'pearls': st.pearls = (st.pearls || 0) + 2; return 0;
      case 'jackpot': { // 💎 ДЖЕКПОТ: пачка пёрл + x3 Руда
        st.pearls = (st.pearls || 0) + 5;
        setBoost('ore3Until', 1);
        return 0;
      }
      default: // запасной вариант — пёрл, прямой руды в рулетке больше нет
        st.pearls = (st.pearls || 0) + 1;
        return 0;
    }
  }

  // ---------- Сундуки ----------
  let crateBusy = false;
  async function openCrate(crate, btn) {
    if (crateBusy) return;
    if (Math.floor(ctx.state.balance || 0) < crate.cost) { toast('Недостаточно руды для ' + crate.name); return; }
    crateBusy = true;
    if (btn) btn.disabled = true;
    try {
      const res = await ctx.spendBalance(crate.cost, 'Открытие: ' + crate.name);
      if (!res.ok) { toast(res.error === 'Недостаточно ресурсов' ? 'Недостаточно руды!' : (res.error || 'Не удалось открыть')); return; }
      const reward = rollCrate(crate.id);
      // Сцена открытия ~3.3с; награда начисляется в момент выпадения (onReveal)
      let revealed = false;
      await playCrateAnim(crate, reward, () => {
        revealed = true;
        applyCrateReward(crate.id, reward);
        ctx.save();
        if (ctx.dbUpsert) ctx.dbUpsert(); // баланс/пёрлы/бусты сразу в Supabase
        ctx.renderAll();
      });
      if (!revealed) { // страховка: сцена прервана до выпадения
        applyCrateReward(crate.id, reward);
        ctx.save();
        if (ctx.dbUpsert) ctx.dbUpsert();
      }
      const txTitle = 'Сундук: ' + reward.label;
      ctx.logLocalTx('crate', txTitle, reward.amount || 0);
      if (ctx.logRemoteTx) ctx.logRemoteTx('crate', txTitle, reward.amount || 0);
      haptic('success');
      ctx.save();
      if (ctx.dbUpsert) ctx.dbUpsert();
      ctx.renderAll();
      toast('📦 ' + crate.name + ': ' + reward.label);
    } finally {
      crateBusy = false;
      if (btn) btn.disabled = false;
    }
  }

  // ---------- Сундуки: взвешенные пулы (веса скрыты, в UI нет процентов) ----------
  function pickWeighted(pool) {
    let total = 0;
    for (const it of pool) total += it.w || 0;
    let r = Math.random() * total;
    for (const it of pool) {
      r -= it.w || 0;
      if (r <= 0) return it.make();
    }
    return pool[0].make();
  }

  function pearlsReward(n) {
    return { label: n + ' 🟣 Эндер-пёрл' + (n > 1 ? 'ов' : ''), amount: 0,
      apply: () => { ctx.state.pearls = (ctx.state.pearls || 0) + n; } };
  }
  function ticketReward() {
    return { label: '🎟️ Билет рулетки +1', amount: 0,
      apply: () => { ctx.state.rouletteTickets = (ctx.state.rouletteTickets || 0) + 1; } };
  }
  function setBoost(key, minutes) {
    ctx.state.boosts = ctx.state.boosts || {};
    ctx.state.boosts[key] = Date.now() + minutes * 60000;
  }
  function boostReward(label, key, minutes) {
    return { label: label, amount: 0, apply: () => setBoost(key, minutes) };
  }
  const boostOre2 = () => boostReward('Буст x2 Руда (2–3 мин)', 'ore2Until', 2 + Math.random());
  const boostOre3 = () => boostReward('Буст x3 Руда (1 мин)', 'ore3Until', 1);
  const boostAuto = () => boostReward('Авто-удар (1–2 мин)', 'autoUntil', 1 + Math.random());
  const boostCrit = () => boostReward('Крит-удар x2 (2 мин)', 'critUntil', 2);
  const boostPower = () => boostReward('Буст x2 Урон (10 мин)', 'powerUntil', 10);
  const boostSpeed = () => boostReward('Буст x2 Доход (15 мин)', 'speedUntil', 15);
  const boostAll = () => boostReward('Мега-буст x3 (5 мин)', 'allUntil', 5);
  const finishReward = () => ({ label: 'Добивание текущего блока', amount: 0,
    apply: () => { if (window.MineTapMechanics && MineTapMechanics.instantKillBlock) MineTapMechanics.instantKillBlock(); } });

  // Веса = проценты, сумма каждого пула строго 100.
  // Раскладка: ~70% бусты/добивание, ~20% пёрлы, ~10% 🎟️ билеты.
  const CRATE_POOLS = {
    bronze: [ // дешёвый (сумма = 100)
      { w: 24, make: boostOre2 },
      { w: 20, make: boostPower },
      { w: 12, make: boostSpeed },
      { w: 10, make: boostCrit },
      { w: 6,  make: finishReward },
      { w: 20, make: () => pearlsReward(1) },
      { w: 8,  make: ticketReward },
    ],
    diamond: [ // средний (сумма = 100)
      { w: 20, make: boostOre2 },
      { w: 14, make: boostAuto },
      { w: 12, make: boostCrit },
      { w: 10, make: boostAll },
      { w: 8,  make: boostOre3 },
      { w: 6,  make: boostSpeed },
      { w: 20, make: () => pearlsReward(2 + Math.floor(Math.random() * 2)) },
      { w: 10, make: ticketReward },
    ],
    netherite: [ // дорогой (сумма = 100)
      { w: 16, make: boostCrit },
      { w: 14, make: boostAuto },
      { w: 12, make: boostAll },
      { w: 10, make: boostOre3 },
      { w: 10, make: boostPower },
      { w: 8,  make: finishReward },
      { w: 20, make: () => pearlsReward(5) },
      { w: 10, make: ticketReward },
    ],
  };

  function rollCrate(id) {
    const pool = CRATE_POOLS[id] || CRATE_POOLS.bronze;
    return pickWeighted(pool);
  }

  function applyCrateReward(id, reward) { if (reward && reward.apply) reward.apply(); }

  // ---------- Рендер рынка ----------
  async function renderMarket() {
    const list = $('marketList');
    if (!list) return;
    list.innerHTML = '';

    // Рулетка
    const tickets = ctx.state.rouletteTickets || 0;
    list.appendChild(sectionTitle('🎡 РУЛЕТКА'));
    const rouletteCard = document.createElement('div');
    rouletteCard.className = 'card market-roulette';
    rouletteCard.innerHTML =
      '<div class="card-icon">' + wheelIcon() + '</div>' +
      '<div class="card-info">' +
        '<div class="card-title">Колесо фортуны</div>' +
        '<div class="card-desc">Бусты, пёрлы, билеты, Джекпот. ' +
          (tickets > 0
            ? '🎟️ Билетов: <b>' + tickets + '</b> — спин бесплатно'
            : 'Цена: 1 ' + (ctx.pearlIcon ? ctx.pearlIcon(12) : '🟣') + ' или 🎟️ из сундуков') +
        '</div>' +
      '</div>' +
      '<button class="btn buy-btn" id="btnRoulette">' +
        (tickets > 0 ? '🎟️ ' + tickets : (ctx.pearlIcon ? ctx.pearlIcon(12) : '🟣') + ' 1') +
      '</button>';
    list.appendChild(rouletteCard);
    rouletteCard.querySelector('#btnRoulette').addEventListener('click', (e) => spinRoulette(e.target));

    // Сундуки
    list.appendChild(sectionTitle('📦 ШАХТЁРСКИЕ СУНДУКИ'));
    for (const crate of CRATES) {
      const afford = Math.floor(ctx.state.balance || 0) >= crate.cost;
      const card = document.createElement('div');
      card.className = 'card';
      card.innerHTML =
        '<div class="card-icon">' + chestIcon(crate.art) + '</div>' +
        '<div class="card-info">' +
          '<div class="card-title">' + crate.name + '</div>' +
          '<div class="card-desc">' + crate.desc + '</div>' +
        '</div>' +
        '<button class="btn buy-btn" ' + (afford ? '' : 'disabled') + '>' + ctx.curItem() + ' ' + ctx.fmt(crate.cost) + '</button>';
      card.querySelector('button').addEventListener('click', (e) => openCrate(crate, e.currentTarget));
      list.appendChild(card);
    }
  }

  // ---------- Точка входа из app.js ----------
  function renderUpgradesExtra(list) {
    renderEnchants(list);
    renderPrestige(list);
  }

  function init(c) {
    ctx = c;
  }

  return {
    init: init,
    renderUpgradesExtra: renderUpgradesExtra,
    renderQuests: renderQuests,
    renderMarket: renderMarket,
    applyRoulettePrize: applyRoulettePrize,
  };
})();
