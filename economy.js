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

  const PRESTIGE_COST = 500000000; // 500M руды + Незеритовая лига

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
      desc: 'Буст x2 на 10 мин / мешок руды / 1 🟣 (15%)' },
    { id: 'diamond',   name: 'Алмазный сундук',    cost: 5000000, icon: '💎', art: 'obsidian',
      desc: 'Мешок руды / мега-буст x3 / 2–3 🟣 (30%)' },
    { id: 'netherite', name: 'Незеритовый сундук', cost: 50000000, icon: '⬛', art: 'netherite',
      desc: 'Крупный куш руды / 5 🟣 / фрагмент скина' },
  ];

  const ROULETTE_PRIZES = [
    { id: 'power',   label: '⚡ x2 Мощность кирки (10 мин)' },
    { id: 'speed',   label: '🚀 x2 Пассивная добыча авто-шахт (15 мин)' },
    { id: 'rainbow', label: '🌈 Мгновенная Радужная руда (3 блока)' },
    { id: 'chest',   label: '💰 Сундук шахтёра' },
    { id: 'mega',    label: '💎 Мега-буст x3 на всё (5 мин)' },
    { id: 'pearls',  label: '🟣 +2 Эндер-пёрла' },
  ];

  const LIMITED_FALLBACK = [
    { slug: 'obsidian_pick', name: 'Обсидиановая кирка', total: 100, price: 25000000 },
    { slug: 'emerald_vein', name: 'Изумрудная жила',   total: 50,  price: 15000000 },
  ];

  let limitedItems = null; // кэш из limited_items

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

  // Лимитки: артефакты в духе Minecraft, тёмный контур через base-слой
  const PX_EDGE = '#0b0714';
  function limitedIcon(slug) {
    const s = String(slug || '').toLowerCase();
    // Нейтеритовая кирка с алмазным наконечником
    if (s.indexOf('pick') >= 0) {
      const H = '#6b4423', HD = '#4a2d15', M = '#5fd8f0', MH = '#bffcff', MD = '#2a9ec4';
      return pxSVG([
        [1, 13, 2, 2, PX_EDGE], [3, 12, 1, 2, PX_EDGE], [4, 11, 1, 2, PX_EDGE], [5, 10, 1, 2, PX_EDGE],
        [6, 9, 1, 2, PX_EDGE], [7, 8, 1, 2, PX_EDGE],
        [2, 14, 1, 1, H], [3, 13, 1, 1, H], [4, 12, 1, 1, H], [5, 11, 1, 1, H],
        [6, 10, 1, 1, H], [7, 9, 1, 1, H], [8, 8, 1, 1, H],
        [8, 4, 7, 2, PX_EDGE], [9, 5, 5, 1, PX_EDGE],
        [8, 4, 6, 2, M], [9, 4, 5, 1, MH], [8, 5, 6, 1, MD],
        [6, 5, 2, 1, M], [14, 4, 1, 2, M], [14, 3, 1, 1, MH],
        [7, 6, 2, 2, PX_EDGE], [8, 6, 1, 1, HD],
      ]);
    }
    // Тотем бессмертия
    if (s.indexOf('totem') >= 0) {
      return pxSVG([
        [4, 2, 8, 5, PX_EDGE], [5, 3, 6, 3, '#e0b040'], [6, 3, 4, 1, '#ffe08a'],
        [5, 7, 6, 8, PX_EDGE], [6, 8, 4, 6, '#8a5a2b'], [7, 8, 2, 6, '#a9743c'],
        [5, 14, 6, 1, '#4a2d15'],
        [6, 9, 4, 3, '#e8c88a'], [7, 10, 1, 1, PX_EDGE], [9, 10, 1, 1, PX_EDGE],
      ]);
    }
    // Звезда Незера
    if (s.indexOf('star') >= 0 || s.indexOf('nether') >= 0) {
      return pxSVG([
        [6, 0, 4, 16, PX_EDGE], [7, 1, 2, 14, '#f0e0b8'],
        [0, 6, 16, 4, PX_EDGE], [1, 7, 14, 2, '#f0e0b8'],
        [3, 3, 2, 2, '#c8a870'], [11, 3, 2, 2, '#c8a870'],
        [3, 11, 2, 2, '#c8a870'], [11, 11, 2, 2, '#c8a870'],
        [7, 7, 2, 2, '#fff8e0'], [8, 5, 1, 1, '#8a6a40'], [6, 9, 1, 1, '#8a6a40'],
      ]);
    }
    // Драконье яйцо
    if (s.indexOf('egg') >= 0 || s.indexOf('dragon') >= 0) {
      return pxSVG([
        [6, 1, 4, 1, PX_EDGE], [5, 2, 6, 1, PX_EDGE], [4, 3, 8, 2, PX_EDGE],
        [4, 5, 8, 6, PX_EDGE], [5, 11, 6, 1, PX_EDGE], [6, 12, 4, 1, PX_EDGE], [7, 13, 2, 1, PX_EDGE],
        [6, 2, 4, 1, '#1e1430'], [5, 3, 6, 1, '#1e1430'], [4, 4, 8, 1, '#241a3a'],
        [4, 5, 8, 6, '#1a1030'], [5, 11, 6, 1, '#1a1030'],
        [6, 4, 1, 1, '#8a5ad0'], [9, 5, 1, 1, '#b39ae0'], [5, 7, 1, 1, '#6b4a9e'],
        [9, 8, 1, 1, '#8a5ad0'], [6, 10, 1, 1, '#b39ae0'], [8, 6, 1, 1, '#5a3a80'],
      ]);
    }
    // Изумруд
    if (s.indexOf('emerald') >= 0 || s.indexOf('green') >= 0) {
      return pxSVG([
        [4, 1, 8, 1, PX_EDGE], [3, 2, 10, 1, PX_EDGE], [2, 3, 12, 5, PX_EDGE],
        [3, 8, 10, 2, PX_EDGE], [4, 10, 8, 2, PX_EDGE], [6, 12, 4, 1, PX_EDGE], [7, 13, 2, 1, PX_EDGE],
        [4, 2, 8, 2, '#7dffb0'], [3, 4, 10, 3, '#2fd07a'], [4, 7, 8, 1, '#1a9e52'],
        [5, 10, 6, 1, '#127a3e'], [7, 11, 2, 1, '#0d5a2c'],
        [5, 3, 2, 1, '#d8ffe8'],
      ]);
    }
    // Радужный/эндер-кристалл
    if (s.indexOf('crystal') >= 0 || s.indexOf('rainbow') >= 0 || s.indexOf('prism') >= 0 || s.indexOf('ender') >= 0) {
      return pxSVG([
        [6, 0, 4, 1, PX_EDGE], [5, 1, 6, 2, PX_EDGE], [4, 3, 8, 2, PX_EDGE],
        [5, 5, 6, 2, PX_EDGE], [6, 7, 4, 6, PX_EDGE], [7, 13, 2, 1, PX_EDGE],
        [9, 4, 3, 1, PX_EDGE], [10, 5, 2, 4, PX_EDGE], [11, 9, 1, 3, PX_EDGE],
        [7, 1, 2, 11, '#5ff5ff'], [7, 1, 1, 11, '#d8fbff'],
        [7, 7, 2, 6, '#ff6bd8'], [10, 5, 2, 4, '#ff6bd8'], [11, 9, 1, 3, '#ffc8f0'],
        [5, 13, 7, 2, '#8a5aa8'],
      ]);
    }
    // Корона
    if (s.indexOf('crown') >= 0 || s.indexOf('king') >= 0 || s.indexOf('royal') >= 0) {
      return pxSVG([
        [3, 5, 2, 4, PX_EDGE], [6, 3, 2, 6, PX_EDGE], [9, 5, 2, 4, PX_EDGE],
        [3, 4, 10, 2, PX_EDGE], [3, 10, 10, 3, PX_EDGE],
        [3, 5, 2, 3, '#ffd24a'], [6, 4, 2, 4, '#ffd24a'], [9, 5, 2, 3, '#ffd24a'],
        [3, 6, 10, 1, '#e0a92e'], [3, 10, 10, 2, '#c88a1a'],
        [5, 8, 1, 1, '#ff4d4d'], [8, 8, 1, 1, '#5ff5ff'], [10, 8, 1, 1, '#7dff6a'],
      ]);
    }
    // Заглушка — золотой самородок/гем
    return pxSVG([
      [4, 2, 8, 1, PX_EDGE], [3, 3, 10, 1, PX_EDGE], [2, 4, 12, 5, PX_EDGE],
      [3, 9, 10, 2, PX_EDGE], [4, 11, 8, 2, PX_EDGE], [6, 13, 4, 1, PX_EDGE], [7, 14, 2, 1, PX_EDGE],
      [4, 3, 8, 2, '#ffe08a'], [3, 5, 10, 3, '#f0b83a'], [4, 8, 8, 1, '#c88a1a'],
      [6, 9, 4, 1, '#8a5a10'], [5, 4, 2, 1, '#fff3c8'],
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
    ctx.logLocalTx('upgrade', 'Зачарование: ' + def.name + ' → ур. ' + (lvl + 1), 0);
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
  function prestigeEligible() {
    return ctx.leagueIndex() === 5 && ctx.state.balance >= PRESTIGE_COST;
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
        (eligible ? 'ПЕРЕРОДИТЬСЯ' : (ctx.leagueIndex() < 5 ? 'НУЖЕН НЕЗЕРИТ' : '500M РУДЫ')) +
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

  function claimQuest(q) {
    if (!questDone(q) || questClaimed(q)) return;
    ctx.ensureQuestsDay();
    if (!ctx.state.quests.claimed) ctx.state.quests.claimed = {};
    ctx.state.quests.claimed[q.id] = true; // сразу блокируем повторный клик
    let rewardText;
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
    ctx.renderAll();
    toast('✅ Квест получен: ' + rewardText);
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
      if (btn) btn.addEventListener('click', () => claimQuest(q));
      list.appendChild(card);
    }
  }

  // ---------- Рулетка за 🟣 ----------
  let rouletteBusy = false;
  async function spinRoulette(btn) {
    if (rouletteBusy) return;
    if ((ctx.state.pearls || 0) < 1) { toast('Нужен 1 🟣 Эндер-пёрл для рулетки!'); return; }
    rouletteBusy = true;
    if (btn) btn.disabled = true;
    try {
      let prize = null;
      if (ctx.sb && ctx.tgId != null) {
        try {
          const { data, error } = await ctx.sb.rpc('spin_pearl_roulette', { p_user_id: ctx.tgId });
          if (!error && data && data.ok && data.prize) prize = data.prize;
        } catch (e) { /* RPC может отсутствовать */ }
      }
      if (!prize) {
        // Локальный фолбэк — тот же список призов
        prize = ROULETTE_PRIZES[Math.floor(Math.random() * ROULETTE_PRIZES.length)].id;
      }
      ctx.state.pearls -= 1;
      applyRoulettePrize(prize);
      ctx.logLocalTx('roulette', 'Рулетка пёрлов: ' + prize, 0);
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

  function applyRoulettePrize(prize) {
    const st = ctx.state;
    const L = ctx.curLeague();
    switch (prize) {
      case 'power': st.boosts = st.boosts || {}; st.boosts.powerUntil = Date.now() + 10 * 60000; break;
      case 'speed': st.boosts = st.boosts || {}; st.boosts.speedUntil = Date.now() + 15 * 60000; break;
      case 'all': case 'mega': st.boosts = st.boosts || {}; st.boosts.allUntil = Date.now() + 5 * 60000; break;
      case 'rainbow':
        if (window.MineTapMechanics && MineTapMechanics.requestRainbowBlocks) {
          MineTapMechanics.requestRainbowBlocks(3);
        } else {
          st.boosts = st.boosts || {};
          st.boosts.rainbowBlocks = (st.boosts.rainbowBlocks || 0) + 3;
        }
        break;
      case 'pearls': st.pearls = (st.pearls || 0) + 2; break;
      case 'chest': ctx.earnOre(Math.floor(L.blockReward * L.pickMult * 20)); break;
      default: ctx.earnOre(Math.floor(L.blockReward * L.pickMult * 10));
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
      applyCrateReward(crate.id, reward);
      ctx.logLocalTx('crate', 'Сундук: ' + crate.name + ' → ' + reward.label, -crate.cost);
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

  function rollCrate(id) {
    const r = Math.random();
    const L = ctx.curLeague();
    const bag = Math.floor(L.blockReward * L.pickMult * (40 + Math.random() * 60));
    if (id === 'bronze') {
      if (r < 0.15) return { label: '1 🟣 Эндер-пёрл', apply: () => { ctx.state.pearls = (ctx.state.pearls || 0) + 1; } };
      if (r < 0.40) return { label: 'Буст x2 на 10 мин', apply: () => { ctx.state.boosts = ctx.state.boosts || {}; ctx.state.boosts.powerUntil = Date.now() + 10 * 60000; } };
      return { label: 'Мешок руды +' + ctx.fmt(bag), apply: () => ctx.earnOre(bag) };
    }
    if (id === 'diamond') {
      if (r < 0.30) { const n = 2 + Math.floor(Math.random() * 2); return { label: n + ' 🟣 Эндер-пёрла', apply: () => { ctx.state.pearls = (ctx.state.pearls || 0) + n; } }; }
      if (r < 0.55) return { label: 'Мега-буст x3 на 5 мин', apply: () => { ctx.state.boosts = ctx.state.boosts || {}; ctx.state.boosts.allUntil = Date.now() + 5 * 60000; } };
      return { label: 'Мешок руды +' + ctx.fmt(bag * 3), apply: () => ctx.earnOre(bag * 3) };
    }
    // netherite
    if (r < 0.30) return { label: '5 🟣 Эндер-пёрлов', apply: () => { ctx.state.pearls = (ctx.state.pearls || 0) + 5; } };
    if (r < 0.60) return { label: 'Фрагмент скина (3 🟣)', apply: () => { ctx.state.pearls = (ctx.state.pearls || 0) + 3; } };
    return { label: 'Крупный куш +' + ctx.fmt(bag * 8), apply: () => ctx.earnOre(bag * 8) };
  }

  function applyCrateReward(id, reward) { if (reward && reward.apply) reward.apply(); }

  // ---------- Лимитированные предметы ----------
  async function loadLimitedItems() {
    if (limitedItems || !ctx.sb) return limitedItems || LIMITED_FALLBACK;
    try {
      const { data, error } = await ctx.sb.from('limited_items')
        .select('slug,name,total,price,stock').order('price');
      if (!error && data && data.length) { limitedItems = data; return data; }
    } catch (e) { /* таблицы может не быть */ }
    limitedItems = LIMITED_FALLBACK;
    return limitedItems;
  }

  async function buyLimited(item, btn) {
    const price = Math.floor(Number(item.price) || 0);
    if (Math.floor(ctx.state.balance || 0) < price) { toast('Недостаточно руды!'); return; }
    if (btn) btn.disabled = true;
    try {
      if (ctx.flushOreDelta) { try { await ctx.flushOreDelta(); } catch (e) { console.error('[market] flushOreDelta:', e); } }

      // Сначала серверная часть: тираж/серийник через RPC (он же списывает руду)
      let serial = null;
      let newBalance = null;
      let serverDeducted = false;
      let rpcError = null;
      if (ctx.sb && ctx.tgId != null) {
        try {
          const { data, error } = await ctx.sb.rpc('buy_limited_item', {
            p_user_id: ctx.tgId, p_slug: item.slug,
          });
          if (error) rpcError = error.message || String(error);
          else if (data && data.ok === false) { toast(data.error || 'Тираж закончился'); return; }
          else if (data) {
            serverDeducted = true;
            serial = data.serial || data.instance || null;
            if (typeof data.new_balance === 'number') newBalance = data.new_balance;
          } else rpcError = 'Пустой ответ сервера';
        } catch (e) { rpcError = (e && e.message) || String(e); }
      } else {
        rpcError = 'Supabase client недоступен';
      }
      if (rpcError) console.error('[market] buy_limited_item:', rpcError);

      // Мгновенное локальное списание + выдача предмета — работает и при падении RPC
      ctx.state.balance -= price;
      ctx.logLocalTx('upgrade', 'Лимитированный предмет: ' + item.name, -price);
      ctx.state.ownedSkins = ctx.state.ownedSkins || [];
      ctx.state.ownedSkins.push({ slug: item.slug, serial: serial || ('x' + Date.now()), name: item.name });
      if (ctx.normalizeSkins) ctx.state.ownedSkins = ctx.normalizeSkins(ctx.state.ownedSkins); // единый формат {slug, serial}
      haptic('success');
      ctx.save();

      if (serverDeducted) {
        // Сервер уже списал цену — «гасим» локальное списание в дельте,
        // иначе ближайший dbUpsert спишет её второй раз
        if (newBalance == null && ctx.sb) {
          try {
            const { data } = await ctx.sb.from('players').select('balance').eq('tg_id', ctx.tgId).maybeSingle();
            if (data && typeof data.balance === 'number') newBalance = data.balance;
          } catch (e) { /* ниже отработает ветка отката */ }
        }
        if (newBalance != null && ctx.adoptServerBalance) {
          ctx.adoptServerBalance(newBalance, price);
        } else {
          // Не знаем серверную правду — отменяем локальное списание,
          // чтобы dbUpsert не списал цену повторно
          ctx.state.balance += price;
        }
      }
      // rpcError → списание остаётся в pending-дельте и уйдёт через dbUpsert

      if (ctx.dbUpsert) ctx.dbUpsert();
      ctx.renderAll();
      toast('🎴 ' + item.name + (serial ? ' #' + serial : '') + ' — твой навсегда!');
    } catch (e) {
      console.error('[market] buyLimited:', e);
      toast('Покупка не удалась');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ---------- Рендер рынка ----------
  async function renderMarket() {
    const list = $('marketList');
    if (!list) return;
    list.innerHTML = '';

    // Рулетка
    list.appendChild(sectionTitle('🎡 РУЛЕТКА ЗА ЭНДЕР-ПЁРЛЫ'));
    const rouletteCard = document.createElement('div');
    rouletteCard.className = 'card market-roulette';
    rouletteCard.innerHTML =
      '<div class="card-icon">' + wheelIcon() + '</div>' +
      '<div class="card-info">' +
        '<div class="card-title">Колесо фортуны</div>' +
        '<div class="card-desc">6 призов: бусты, радужная руда, сундук, пёрлы. Цена: 1 ' + (ctx.pearlIcon ? ctx.pearlIcon(12) : '🟣') + '</div>' +
      '</div>' +
      '<button class="btn buy-btn" id="btnRoulette">' + (ctx.pearlIcon ? ctx.pearlIcon(12) : '🟣') + ' 1</button>';
    list.appendChild(rouletteCard);
    rouletteCard.querySelector('#btnRoulette').addEventListener('click', (e) => spinRoulette(e.target));

    // Сундуки
    list.appendChild(sectionTitle('📦 ШАХТЁРСКИЕ СУНДУКИ (сжигание руды)'));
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

    // Лимитированные предметы
    list.appendChild(sectionTitle('🎴 ЛИМИТИРОВАННЫЕ КОЛЛЕКЦИИ'));
    const items = await loadLimitedItems();
    for (const item of items) {
      const stock = item.stock !== undefined ? item.stock : (item.total - (item.sold || 0));
      const afford = Math.floor(ctx.state.balance || 0) >= Math.floor(item.price || 0) && stock > 0;
      const owned = (ctx.state.ownedSkins || []).filter((s) => (typeof s === 'string' ? s : s.slug) === item.slug);
      const card = document.createElement('div');
      card.className = 'card limited-card';
      card.innerHTML =
        '<div class="card-icon">' + limitedIcon(item.slug) + '</div>' +
        '<div class="card-info">' +
          '<div class="card-title">' + esc(item.name) + ' <span class="limited-stock">(' + stock + '/' + (item.total || '?') + ')</span></div>' +
          '<div class="card-desc">' + (item.price ? ctx.curItem() + ' ' + ctx.fmt(item.price) : 'Бесплатно') +
            (owned.length ? ' • У тебя: ' + owned.map((o) => '#' + (o.serial || '?')).join(', ') : '') + '</div>' +
          '<div class="card-desc limited-note">Лимитированный актив: доступен для перепродажи на будущей бирже проекта</div>' +
        '</div>' +
        '<button class="btn buy-btn" ' + (afford ? '' : 'disabled') + '>' + (stock <= 0 ? 'ТИРАЖ КОНЧИЛСЯ' : 'КУПИТЬ') + '</button>';
      card.querySelector('button').addEventListener('click', (e) => buyLimited(item, e.currentTarget));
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
