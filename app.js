/* ===== ⛏ MineTap — пиксельный майнер ===== */
(function () {
  'use strict';

  // ---------- Telegram WebApp ----------
  const tg = window.Telegram && window.Telegram.WebApp;
  if (tg) {
    tg.ready();
    tg.expand();
    if (tg.setHeaderColor) tg.setHeaderColor('#0b0d13');
    if (tg.setBackgroundColor) tg.setBackgroundColor('#0b0d13');
    if (tg.disableVerticalSwipes) tg.disableVerticalSwipes();
    // Старые клиенты Telegram (напр. v6.0) не поддерживают HapticFeedback —
    // оборачиваем все методы, чтобы они не роняли обработчики ложными ошибками
    if (tg.HapticFeedback) {
      ['impactOccurred', 'notificationOccurred', 'selectionChanged'].forEach((m) => {
        const orig = tg.HapticFeedback[m];
        if (typeof orig === 'function') {
          tg.HapticFeedback[m] = function () {
            try { return orig.apply(tg.HapticFeedback, arguments); }
            catch (e) { /* метод недоступен в этой версии — молча пропускаем */ }
          };
        }
      });
    }
    if (tg.HapticFeedback) tg.HapticFeedback.impactOccurred('light');
  }

  // ---------- Данные игрока ----------
  const user = (tg && tg.initDataUnsafe && tg.initDataUnsafe.user) || null;
  const playerId = user ? user.id : ('guest_' + Math.random().toString(36).slice(2, 10));
  const playerName = user ? (user.first_name || user.username || 'Шахтёр') : 'Шахтёр #1';
  const avatarLetter = (playerName || '?').trim().charAt(0).toUpperCase() || '?';

  const SAVE_KEY = 'minetap_save_v2';
  const SOUND_KEY = 'bytetap_sound';

  // ---------- Supabase ----------
  const SUPABASE_URL = 'https://tsmxqszekjcdfqmvhnhn.supabase.co';
  const SUPABASE_ANON_KEY = 'sb_publishable_V4V6EEd5WSR6NA8XIJ4gjA_BPRp-ZnL';
  const BOT_USERNAME = 'MineTapApp_bot';
  const REQUIRED_CHANNEL = { enabled: false, username: '@MineTapChannel', url: 'https://t.me/MineTapChannel' };
  const GUEST_ID_KEY = 'dt_guest_id';

  let sb = null;
  try {
    if (window.supabase && window.supabase.createClient) {
      sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    }
  } catch (e) { sb = null; }

  // Числовой Telegram ID; в браузере — тестовый ID из localStorage
  let tgId = null;
  if (user) {
    tgId = user.id;
  } else {
    try {
      tgId = parseInt(localStorage.getItem(GUEST_ID_KEY), 10);
      if (!tgId) {
        tgId = 999000000 + Math.floor(Math.random() * 999999);
        localStorage.setItem(GUEST_ID_KEY, String(tgId));
      }
    } catch (e) {
      tgId = 999999999;
    }
  }

  // ---------- Конфиг игры ----------
  const TAP_BASE = 1;

  // Иконки «Верстака» — официальные текстуры предметов Minecraft (assets/*.png)
  // Ребаланс v61: рост цены ~x2 за уровень (первые уровни дешёвые,
  // с 5–7 уровня цена уходит в гору), потолки 15–20, пассивные рейты
  // снижены — активные тапы остаются выгоднее АФК-фарма.
  const UPGRADES = [
    { id: 'sharpness', icon: 'diamond_pickaxe', title: 'Острота кирки', baseCost: 300, growth: 2.0, max: 20, kind: 'sharp' },
    { id: 'wagon', icon: 'chest_minecart', title: 'Вагонетка', baseCost: 1200, growth: 1.95, max: 20, kind: 'rate', rate: 0.8 },
    { id: 'steam', icon: 'anvil', title: 'Паровой бур', baseCost: 18000, growth: 2.0, max: 20, kind: 'rate', rate: 12 },
    { id: 'redstone', icon: 'iron_chestplate', title: 'Редстоун-завод', baseCost: 220000, growth: 2.05, max: 15, kind: 'rate', rate: 180 },
    { id: 'beacon', icon: 'beacon', title: 'Маяк', baseCost: 2500000, growth: 2.1, max: 15, kind: 'rate', rate: 2500, manual: true },
  ];

  // Цены кирок по тирам (руда). Тир 1 — стартовая деревянная.
  const PICKAXE_COSTS = { 2: 2000, 3: 15000, 4: 120000, 5: 1000000, 6: 8000000 };
  // Урон кирки по тиру — независим от руды
  const PICKAXE_DMG = { 1: 1, 2: 4, 3: 15, 4: 55, 5: 210, 6: 800 };
  const PICKAXE_NAMES = { 1: 'Деревянная', 2: 'Каменная', 3: 'Железная', 4: 'Золотая', 5: 'Алмазная', 6: 'Незеритовая' };

  // ---------- Лиги руды (хардкорный ребаланс: порог баланса + тир кирки) ----------
  const LEAGUES = [
    { min: 0,         name: 'Угольная лига',    short: 'Уголь',     ore: 'assets/ores/coal_ore.png',           item: 'assets/items/coal.png',            mined: 'Добыто угля',     click: 'Уголь за блок',     sec: 'Угля в сек.',     pickTier: 1, pickName: 'Деревянная',  pickDmg: 1,   pickMult: 1.0, blockHp: 15,    blockReward: 3,     px: ['#2b2b2b', '#4a4a4a', '#8a8a8a', '#1a1a1a', '#6e6e6e', '#c8c8c8'] },
    { min: 1500,      name: 'Медная лига',      short: 'Медь',      ore: 'assets/ores/copper_ore.png',         item: 'assets/items/copper_ingot.png',    mined: 'Добыто меди',     click: 'Медь за блок',     sec: 'Меди в сек.',     pickTier: 2, pickName: 'Каменная',    pickDmg: 4,   pickMult: 1.15, blockHp: 36,    blockReward: 5,     px: ['#c87533', '#e8955a', '#f0b080', '#8a4a1f', '#6e3a18', '#d08040'] },
    { min: 12000,     name: 'Железная лига',    short: 'Железо',    ore: 'assets/ores/iron_ore.png',           item: 'assets/items/iron_ingot.png',      mined: 'Добыто железа',   click: 'Железо за блок',   sec: 'Железа в сек.',   pickTier: 3, pickName: 'Железная',    pickDmg: 15,  pickMult: 1.3, blockHp: 86,    blockReward: 9,     px: ['#d8d8d8', '#f0f0f0', '#a0a0a0', '#787878', '#c0c0c0', '#909090'] },
    { min: 85000,     name: 'Золотая лига',     short: 'Золото',    ore: 'assets/ores/gold_ore.png',           item: 'assets/items/gold_ingot.png',      mined: 'Добыто золота',   click: 'Золото за блок',   sec: 'Золота в сек.',   pickTier: 4, pickName: 'Золотая',     pickDmg: 55,  pickMult: 1.5, blockHp: 206,   blockReward: 15,    px: ['#ffd166', '#ffe9a8', '#d4a017', '#a8740f', '#b8860b', '#8a5a1f'] },
    { min: 600000,    name: 'Алмазная лига',    short: 'Алмаз',     ore: 'assets/ores/diamond_ore.png',        item: 'assets/items/diamond.png',         mined: 'Добыто алмазов',  click: 'Алмазы за блок',   sec: 'Алмазов в сек.',  pickTier: 5, pickName: 'Алмазная',    pickDmg: 210, pickMult: 1.7, blockHp: 494,   blockReward: 26,    px: ['#00ffff', '#3ce6e6', '#bffbff', '#1899a3', '#0e666d', '#7df9ff'] },
    { min: 4000000,   name: 'Незеритовая лига', short: 'Незерит',   ore: 'assets/ores/ancient_debris.png',     item: 'assets/items/netherite_ingot.png', mined: 'Добыто незерита', click: 'Незерит за блок',  sec: 'Незерита в сек.',  pickTier: 6, pickName: 'Незеритовая', pickDmg: 800, pickMult: 2.0, blockHp: 1186,  blockReward: 44,    px: ['#3a3f4a', '#585e6e', '#22262e', '#7a8296', '#1a1d24', '#4a5160'] },
  ];

  // Руда и кирка — НЕЗАВИСИМЫЕ прогрессии:
  //  - oreTier: какая руда сейчас добывается. Открывается автоматически,
  //    когда баланс >= порога лиги. Никогда не понижается (покупка кирки
  //    не может «уронить» руду — баланс тратится, а тир остаётся).
  //  - pickaxeTier: тир кирки, покупается за руду в Верстаке.
  // Добывать руду тира N может только кирка тира >= N.
  function leagueIndexAt(v, pickTier) {
    v = Number(v) || 0;
    pickTier = pickTier || 6; // при подсчёте доступной руды тир кирки не учитываем
    let idx = 0;
    for (let i = 0; i < LEAGUES.length; i++) {
      if (v >= LEAGUES[i].min && pickTier >= LEAGUES[i].pickTier) idx = i;
    }
    return idx;
  }
  // Максимальная руда, доступная по балансу прямо сейчас
  function balanceOreTier() { return leagueIndexAt(state.balance, 6) + 1; }
  // Текущая лига = открытая руда (state.oreTier), с автоподнятием по балансу
  function leagueIndex() {
    const byBalance = balanceOreTier();
    if (byBalance > (state.oreTier || 1)) {
      state.oreTier = byBalance;
      state.block = null; // новый блок под новую руду
    }
    // Добывается только руда, доступная текущей кирке — иначе мягкая блокировка:
    // oreTier открывается по балансу, но кирка тира N бьёт только руду тира <= N.
    const mineable = Math.min(state.oreTier || 1, state.pickaxeTier || 1);
    return Math.min(5, Math.max(0, mineable - 1));
  }
  function leagueFromBalance(v, pickTier) { return LEAGUES[leagueIndexAt(v, pickTier)]; }
  function curLeague() { return LEAGUES[leagueIndex()]; }
  function curItem() { return '<img class="inline-icon" src="' + curLeague().item + '" alt="">'; }

  const TASKS = [
    {
      id: 'channel', icon: '📜', title: 'Вступи в сквад',
      desc: 'Создай сквад или вступи в существующий — бонус +5%/ур. к добыче',
      reward: 200, link: 'https://t.me/MineTapApp_bot', type: 'link', screen: 'friends'
    },
    {
      id: 'daily', icon: '🎁', title: 'Ежедневная награда',
      desc: 'Серия дней — награда растёт',
      reward: 0, link: null, type: 'instant', daily: true
    },
    {
      id: 'repost', icon: '🔁', title: 'Расскажи друзьям',
      desc: 'Поделись игрой в своём голосовом чате',
      reward: 350, link: 'https://t.me/share/url?url=' + encodeURIComponent('https://t.me/MineTapApp_bot'),
      type: 'share'
    },
  ];

  const INVITE_TIERS = [
    { count: 1, reward: 250, pearls: 1 },
    { count: 5, reward: 1000, pearls: 2 },
    { count: 10, reward: 2500, pearls: 3 },
    { count: 25, reward: 8000, pearls: 5 },
  ];

  const OFFLINE_CAP_SEC = 2 * 3600; // до 2 часов

  // ---------- Состояние ----------
  const state = {
    balance: 0,
    upgrades: {},
    tasksDone: {},
    daily: { lastClaim: 0, streak: 0 }, // lastClaim — ms epoch, источник истины: Supabase
    referrals: 0,
    lastSeen: Date.now(),
    totalTaps: 0,
    // Mega update v16
    pickaxeTier: 1,                    // тир кирки 1..6 (покупается за руду)
    oreTier: 1,                        // открытая руда 1..6 (открывается по балансу, не откатывается)
    enchants: { luck: 0, blast: 0, magnet: 0 }, // зачарования за 🟣
    pearls: 0,                         // 🟣 Эндер-пёрлы
    rouletteTickets: 0,                // 🎟️ бесплатные спины рулетки (клиентские)
    netherStars: 0,                    // ⭐ Звёзды Нижнего мира (престиж)
    quests: { day: '', blocks: 0, rainbow: 0, transfers: 0, claimed: {} },
    boosts: { powerUntil: 0, speedUntil: 0, allUntil: 0, rainbowBlocks: 0,
              ore2Until: 0, ore3Until: 0, autoUntil: 0, critUntil: 0 },
    block: null,                       // {hp,maxHp,leagueIdx} — текущее ломаемое
    boss: { hp: 10000000, myDamage: 0, defeatedRaidDate: '', rewardRaidDate: '' },
  };

  // Серверный баланс и несинхронизированная дельта (см. dbUpsert)
  let serverBalance = 0;
  let spendRpcMissing = false;

  // Быстрая дельта-очередь руды (тапы + пассив): уходит через RPC sync_ore_delta
  // каждые ~300мс, чтобы баланс в БД был почти realtime. Если RPC нет —
  // никуда не девается: dbUpsert по-прежнему пишет remote+delta как раньше.
  let pendingOreDelta = 0;
  let oreSyncBusy = null;
  let syncOreMissing = false;

  // Фоновые серверные списания (optimistic spend_balance) — dbUpsert ждёт их,
  // чтобы дельта-баланс не учёл покупку дважды
  const pendingSpends = new Set();

  function adoptServerBalance(newBal, syncedSpend) {
    if (typeof newBal !== 'number' || !isFinite(newBal)) return;
    // syncedSpend — сумма, которую сервер уже списал этим же действием
    // (напр. RPC покупки): добавляем её обратно к pending-дельте,
    // иначе локальное списание учтётся дважды
    const pending = state.balance - serverBalance + (syncedSpend || 0);
    serverBalance = newBal;
    state.balance = newBal + pending;
  }

  // Списание руды — оптимистичное: локальный баланс уменьшается мгновенно,
  // покупка не ждёт сервер. Серверная часть (flush ore + spend_balance RPC)
  // уходит в фон; при отказе сервера баланс откатывается.
  async function spendBalance(amount, title) {
    amount = Math.floor(Number(amount) || 0);
    if (amount <= 0) return { ok: false, error: 'bad amount' };
    // Проверка по актуальному числовому локальному балансу
    if (Math.floor(state.balance) < amount) {
      return { ok: false, error: 'Недостаточно ресурсов', new_balance: state.balance };
    }
    state.balance -= amount;
    logLocalTx('upgrade', title || 'Покупка', -amount);

    if (!sb || tgId == null || spendRpcMissing) {
      return { ok: true, new_balance: state.balance, local: true };
    }

    const job = (async () => {
      try {
        await flushOreDelta();
        const { data, error } = await sb.rpc('spend_balance', {
          p_user_id: tgId, p_amount: amount, p_title: title || 'Покупка',
        });
        if (error) {
          if (error.code === 'PGRST202' || /could not find|function/i.test(error.message || '')) {
            spendRpcMissing = true;
          }
          return; // сетевая ошибка — дельта списания уйдёт через dbUpsert
        }
        // Успех = нет error и нет явного отказа. data=null/{} тоже успех —
        // RPC без return всё равно коммитит списание. Раньше data.ok===true
        // был обязателен: «молчаливый» успех откатывал покупку локально.
        const rejected = !!(data && (data.ok === false || data.success === false ||
          (typeof data.error === 'string' && data.error)));
        if (!rejected) {
          // Сервер подтвердил списание: new_balance — новая серверная правда.
          // Если RPC не вернул баланс — читаем свежий из players (он уже после
          // списания). Наше локальное списание «гасится» добавлением amount
          // к pending-дельте, иначе adoptServerBalance-математика вычтет дважды.
          let nb = data && typeof data.new_balance === 'number' ? data.new_balance : null;
          if (nb === null) {
            try {
              const { data: pd } = await sb.from('players').select('balance')
                .eq('tg_id', tgId).maybeSingle();
              if (pd && typeof pd.balance === 'number') nb = pd.balance;
            } catch (e) { /* сети нет — разрулит dbUpsert-дельта */ }
          }
          if (nb !== null) {
            const pending = state.balance - serverBalance + amount;
            serverBalance = nb;
            state.balance = nb + pending;
            save();
            renderHeader();
          }
          return;
        }
        // Сервер отклонил списание — откатываем локальное списание
        state.balance += amount;
        save();
        renderAll();
        showToast((data && data.error) || 'Покупка отклонена сервером');
      } catch (e) { /* сеть недоступна — dbUpsert синхронизирует дельту */ }
    })();
    pendingSpends.add(job);
    job.finally(() => pendingSpends.delete(job)).catch(() => {});
    return { ok: true, new_balance: state.balance };
  }

  function pendingDelta() { return state.balance - serverBalance; }

  // Дожидается завершения текущей отправки и сливает всю накопленную дельту.
  // При сетевой ошибке возвращает дельту обратно в очередь — руда не теряется.
  async function flushOreDelta() {
    if (!sb || tgId == null || syncOreMissing) return;
    if (oreSyncBusy) { try { await oreSyncBusy; } catch (e) {} }
    oreSyncBusy = (async () => {
      while (pendingOreDelta >= 1) {
        const delta = Math.floor(pendingOreDelta);
        pendingOreDelta -= delta;
        try {
          const { data, error } = await sb.rpc('sync_ore_delta', {
            p_user_id: tgId, p_delta: delta,
          });
          if (error) {
            if (error.code === 'PGRST202' || /could not find|function/i.test(error.message || '')) {
              syncOreMissing = true; // RPC не развёрнута — дальше работает dbUpsert
              pendingOreDelta += delta;
              break;
            }
            pendingOreDelta += delta; // временная ошибка — вернуть и выйти
            break;
          }
          // Если RPC вернул новый баланс — принимаем его за серверную правду,
          // иначе считаем, что сервер добавил ровно delta
          if (data && typeof data.new_balance === 'number' && isFinite(data.new_balance)) {
            serverBalance = data.new_balance;
          } else {
            serverBalance += delta;
          }
        } catch (e) {
          pendingOreDelta += delta;
          break;
        }
      }
    })();
    try { await oreSyncBusy; } finally { oreSyncBusy = null; }
  }

  // Начисление руды (добыча, награды) — идёт в дельту и синкнется в БД
  function earnOre(n) {
    n = Math.floor(Number(n) || 0);
    if (n <= 0) return;
    state.balance += n;
    if (!syncOreMissing) pendingOreDelta += n;
  }

  // v34: энергия удалена — удары по блоку без ограничений, шкала показывает HP блока

  let soundOn = true;
  try { soundOn = localStorage.getItem(SOUND_KEY) !== '0'; } catch (e) {}

  // ---------- Web Audio: пиксельный звук удара ----------
  let audioCtx = null;
  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  }
  function playPick() {
    if (!soundOn || !audioCtx) return;
    const t = audioCtx.currentTime;
    const sr = audioCtx.sampleRate;

    function noiseBurst(time, dur, filterType, freq, q, gain, decayPow) {
      const len = Math.floor(sr * dur);
      const buf = audioCtx.createBuffer(1, len, sr);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decayPow);
      }
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      const f = audioCtx.createBiquadFilter();
      f.type = filterType;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = audioCtx.createGain();
      g.gain.setValueAtTime(gain, time);
      g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
      src.connect(f); f.connect(g); g.connect(audioCtx.destination);
      src.start(time);
    }

    // 1) Удар кирки по камню: среднечастотный «треск»
    noiseBurst(t, 0.11, 'bandpass', 1400 + Math.random() * 900, 1.2, 0.5, 2.2);
    // 2) Хруст осколков: короткий высокочастотный слой
    noiseBurst(t + 0.005, 0.07, 'highpass', 3200, 0.8, 0.28, 3);
    // 3) Низкий «тупой» удар (масса кирки)
    noiseBurst(t, 0.09, 'lowpass', 300, 0.7, 0.4, 2.5);

    // 4) Синусоидальный «туп» тела инструмента
    const o = audioCtx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(140 + Math.random() * 50, t);
    o.frequency.exponentialRampToValueAtTime(55, t + 0.08);
    const g2 = audioCtx.createGain();
    g2.gain.setValueAtTime(0.22, t);
    g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    o.connect(g2); g2.connect(audioCtx.destination);
    o.start(t); o.stop(t + 0.11);

    // 5) Бриллиантовый «дзинь» — только иногда, как находка алмаза
    if (Math.random() < 0.35) {
      const dt = 0.02 + Math.random() * 0.03;
      const d = audioCtx.createOscillator();
      d.type = 'sine';
      d.frequency.setValueAtTime(1900 + Math.random() * 700, t + dt);
      const dg = audioCtx.createGain();
      dg.gain.setValueAtTime(0.0001, t + dt);
      dg.gain.exponentialRampToValueAtTime(0.07, t + dt + 0.008);
      dg.gain.exponentialRampToValueAtTime(0.0001, t + dt + 0.22);
      d.connect(dg); dg.connect(audioCtx.destination);
      d.start(t + dt); d.stop(t + dt + 0.25);
    }
  }

  // ---------- Утилиты ----------
  const $ = (id) => document.getElementById(id);

  function fmt(n) {
    n = Number(n) || 0;
    if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e4) return (n / 1e3).toFixed(1) + 'K';
    return Math.floor(n).toLocaleString('ru-RU');
  }

  function upgradeLevel(id) { return state.upgrades[id] || 0; }
  function upgradeCost(def) {
    return Math.floor(def.baseCost * Math.pow(def.growth, upgradeLevel(def.id)));
  }

  // Активные бусты (unix ms дедлайны); читается mechanics.js и пассивным доходом
  function getBoosts() {
    const now = Date.now();
    const b = state.boosts || {};
    return {
      power: b.powerUntil > now ? b.powerUntil : 0,
      speed: b.speedUntil > now ? b.speedUntil : 0,
      all: b.allUntil > now ? b.allUntil : 0,
      rainbowBlocks: b.rainbowBlocks || 0,
      ore2: b.ore2Until > now ? b.ore2Until : 0,
      ore3: b.ore3Until > now ? b.ore3Until : 0,
      auto: b.autoUntil > now ? b.autoUntil : 0,
      crit: b.critUntil > now ? b.critUntil : 0,
    };
  }
  function applyBoost(kind, minutes) {
    state.boosts = state.boosts || {};
    const key = kind === 'power' ? 'powerUntil' : kind === 'speed' ? 'speedUntil' : 'allUntil';
    state.boosts[key] = Date.now() + minutes * 60000;
  }

  function tapPower() { return PICKAXE_DMG[state.pickaxeTier || 1] || 1; } // урон кирки по её тиру

  function starMult() { return 1 + 0.5 * (state.netherStars || 0); }
  // Бусты «x2/x3 Руда» из рулетки и сундуков: сильнейший активный выигрывает
  function oreMult() {
    const b = getBoosts();
    return b.ore3 ? 3 : (b.ore2 ? 2 : 1);
  }

  function passivePerSec() {
    let sum = 0;
    for (const def of UPGRADES) {
      if (def.kind === 'rate') sum += def.rate * upgradeLevel(def.id);
    }
    const boosts = getBoosts();
    if (boosts.speed) sum *= 2;
    if (boosts.all) sum *= 3;
    return sum * starMult() * oreMult();
  }
  function passivePerHour() { return passivePerSec() * 3600; }

  // Ручной доход за слом блока (для отображения в инфо-панели)
  function manualReward() {
    const L = curLeague();
    let r = L.blockReward * L.pickMult;
    r *= 1 + 0.08 * upgradeLevel('beacon'); // Маяк: +8% ручной добычи за уровень (было +15%)
    r *= starMult() * oreMult();
    return Math.floor(r);
  }

  function todayKey() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  // ---------- Ежедневный бонус (серия дней, серверный кулдаун 24ч) ----------
  const DAILY_REWARDS = [250, 500, 1000, 2000, 3500];
  const DAILY_COOLDOWN_MS = 24 * 60 * 60 * 1000;
  const DAILY_STREAK_WINDOW_MS = 36 * 60 * 60 * 1000; // стрик живёт, если клеймить не реже чем раз в 36ч

  function dailyInfo() {
    const last = state.daily.lastClaim || 0;
    const now = Date.now();
    const streak = state.daily.streak || 0;
    const nextStreak = (last && now - last < DAILY_STREAK_WINDOW_MS) ? streak + 1 : 1;
    const reward = DAILY_REWARDS[Math.min(nextStreak, 5) - 1];
    const locked = !!(last && now < last + DAILY_COOLDOWN_MS);
    return { locked, nextClaimAt: last ? last + DAILY_COOLDOWN_MS : 0, streak, nextStreak, reward };
  }
  function dailyDesc() {
    const d = dailyInfo();
    return 'День ' + d.nextStreak + ' серии • +' + d.reward;
  }
  function isTaskDone(task) {
    if (task.daily) return dailyInfo().locked;
    return !!state.tasksDone[task.id];
  }

  function fmtCountdown(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    const p = (x) => (x < 10 ? '0' : '') + x;
    return p(h) + ':' + p(m) + ':' + p(ss);
  }

  function updateDailyTimer() {
    const t = $('dailyTimer');
    if (!t) return;
    const d = dailyInfo();
    if (!d.locked) { renderTasks(); return; }
    t.textContent = fmtCountdown(d.nextClaimAt - Date.now());
  }
  setInterval(updateDailyTimer, 1000);

  function showToast(msg) {
    let t = $('toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'toast';
      t.className = 'toast';
      document.body.appendChild(t);
    }
    t.textContent = String(msg).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    t.classList.add('show');
    clearTimeout(t._hideTimer);
    t._hideTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  function notifyDaily(reward, streak) {
    const msg = '🎁 Получено +' + fmt(reward) + ' за День ' + streak + '!';
    try {
      if (tg && tg.showPopup) { tg.showPopup({ message: msg }); return; }
    } catch (e) { /* WebAppMethodUnsupported в старых клиентах — фолбэк на тост */ }
    showToast(msg);
  }

  let dailyBusy = false;
  let dailyRpcMissing = false;
  async function claimDaily(btn) {
    const info = dailyInfo();
    if (info.locked || dailyBusy) return;
    if (btn) btn.disabled = true;
    dailyBusy = true;
    try {
      if (sb && tgId != null && !dailyRpcMissing) {
        const { data, error } = await sb.rpc('claim_daily_reward', { p_user_id: tgId });
        // RPC ещё не развёрнута — проваливаемся в локальный кулдаун ниже
        if (error && (error.code === 'PGRST202' || /could not find/i.test(error.message || ''))) {
          dailyRpcMissing = true;
        } else if (error) {
          // Полный текст ошибки Supabase — message/details/hint критичны для диагностики
          console.error('[daily] rpc error:', error.message,
            '| details:', error.details, '| hint:', error.hint, '| code:', error.code);
          throw error;
        } else if (data && data.ok) {
          if (typeof data.new_balance === 'number') adoptServerBalance(data.new_balance);
          else refreshBalanceFromServer(); // RPC начислил, но баланс не вернул — подтянем
          state.daily.streak = data.streak || info.nextStreak;
          state.daily.lastClaim = Date.now();
          logLocalTx('daily', 'Ежедневная награда — День ' + state.daily.streak, data.reward || info.reward);
          save();
          renderAll();
          notifyDaily(data.reward || info.reward, state.daily.streak);
          return;
        } else if (data && data.next_claim_at) {
          state.daily.lastClaim = new Date(data.next_claim_at).getTime() - DAILY_COOLDOWN_MS;
          if (typeof data.streak === 'number') state.daily.streak = data.streak;
          renderAll();
          showToast(data.error || 'Награда уже получена — подожди');
          return;
        } else {
          showToast((data && data.error) || 'Не удалось получить награду');
          if (btn) btn.disabled = false;
          return;
        }
      }
      // Фолбэк (RPC не развёрнут или офлайн):
      //  • руда — через earnOre → sync_ore_delta (не упираемся в RLS на balance)
      //  • дата/стрик — прямой update в players; при отсутствии колонки
      //    daily_streak повторяем только с last_daily_claim
      if (sb && tgId != null) {
        earnOre(info.reward);
        const iso = new Date().toISOString();
        try {
          let { error: uerr } = await sb.from('players')
            .update({ last_daily_claim: iso, daily_streak: info.nextStreak })
            .eq('tg_id', tgId);
          if (uerr) {
            console.error('[daily] update claim:', uerr.message,
              '| details:', uerr.details, '| hint:', uerr.hint);
            const r2 = await sb.from('players')
              .update({ last_daily_claim: iso }).eq('tg_id', tgId);
            if (r2.error) {
              console.error('[daily] update claim (date only):', r2.error.message,
                '| details:', r2.error.details, '| hint:', r2.error.hint);
            }
          }
        } catch (e) { console.error('[daily] update claim failed', e); }
      } else {
        state.balance += info.reward;
      }
      state.daily.streak = info.nextStreak;
      state.daily.lastClaim = Date.now();
      try { logLocalTx('daily', 'Ежедневная награда — День ' + state.daily.streak, info.reward); } catch (e) {}
      save();
      try { renderAll(); } catch (e) { console.error('[daily] renderAll', e); }
      notifyDaily(info.reward, info.nextStreak);
    } catch (e) {
      console.error('[daily] claim failed', e && (e.message || e),
        e && e.details, e && e.hint);
      showToast('Ошибка сервера — попробуй позже');
      if (btn) btn.disabled = false;
    } finally {
      dailyBusy = false;
    }
  }

  function save() {
    state.lastSeen = Date.now();
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(state));
      localStorage.setItem(SOUND_KEY, soundOn ? '1' : '0');
    } catch (e) {}
    scheduleDbSave();
  }

  // ---------- Облачная синхронизация ----------
  let dbTimer = null;

  // Колонки, появившиеся в mega-update — если их нет в БД, upsert упадёт,
  // тогда повторяем без них (как с photo_url).
  const EXTRA_COLS = ['ender_pearls', 'nether_stars', 'pickaxe_tier', 'ore_tier', 'sharpness_level',
    'enchants', 'owned_skins', 'quest_progress', 'active_boosts'];

  function playerPayload() {
    return {
      tg_id: tgId,
      username: user ? (user.username || null) : null,
      first_name: user ? (user.first_name || null) : null,
      photo_url: user ? (user.photo_url || null) : null,
      balance: Math.floor(state.balance),
      energy: 500, // v34: энергия удалена из игры — колонка оставлена для совместимости схемы
      max_energy: 500,
      tap_power: tapPower(),
      regen_rate: 0,
      passive_income: Math.round(passivePerSec()),
      upgrades: state.upgrades,
      completed_tasks: state.tasksDone,
      last_seen: new Date().toISOString(),
      // v16: новые поля (best-effort)
      ender_pearls: state.pearls || 0,
      nether_stars: state.netherStars || 0,
      pickaxe_tier: state.pickaxeTier || 1,
      ore_tier: state.oreTier || 1,
      sharpness_level: upgradeLevel('sharpness'),
      enchants: state.enchants || {},
      owned_skins: [], // лимитки удалены — затираем старые коллекции у владельцев
      quest_progress: state.quests || {},
      active_boosts: {
        power: state.boosts.powerUntil || 0,
        speed: state.boosts.speedUntil || 0,
        all: state.boosts.allUntil || 0,
        ore2: state.boosts.ore2Until || 0,
        ore3: state.boosts.ore3Until || 0,
        auto: state.boosts.autoUntil || 0,
        crit: state.boosts.critUntil || 0,
        // Босс-рейд: jsonb-колонка active_boosts — лишние ключи безопасны,
        // schema-миграция не нужна. defeated/reward по дате рейда.
        boss_defeated: (state.boss && state.boss.defeatedRaidDate) || '',
        boss_reward: (state.boss && state.boss.rewardRaidDate) || '',
      },
    };
  }

  async function dbUpsert() {
    if (!sb || tgId == null) return;
    try {
      // Ждём фоновые списания — иначе дельта учтёт покупку дважды
      // (локальное списание + spend_balance RPC на сервере)
      if (pendingSpends.size) await Promise.allSettled([...pendingSpends]);
      // Сначала сливаем delta-очередь руды через sync_ore_delta — тогда
      // остаточная дельта ниже содержит только не-рудные изменения
      try { await flushOreDelta(); } catch (e) {}
      // Читаем свежий серверный баланс и пишем его + нашу дельту.
      // Дельта = всё, что изменилось с последней успешной синхронизации
      // (добыча тапами/пассивом, локальные списания). Серверные начисления
      // (чеки, переводы, рефералка, дейли) уже сидят в remote.balance и
      // никогда не затираются — это лечит откат баланса после F5.
      const { data: remote } = await sb.from('players').select('balance').eq('tg_id', tgId).maybeSingle();
      const payload = playerPayload();
      if (remote && typeof remote.balance === 'number') {
        const delta = state.balance - serverBalance;
        serverBalance = remote.balance;
        payload.balance = remote.balance + delta;
      }
      let { error } = await sb.from('players').upsert(payload, { onConflict: 'tg_id' });
      if (error) {
        // Ретрай без новых колонок v16
        const slim = { ...payload };
        EXTRA_COLS.forEach((c) => { delete slim[c]; });
        ({ error } = await sb.from('players').upsert(slim, { onConflict: 'tg_id' }));
        payload._slim = slim;
      }
      if (error && payload.photo_url !== undefined) {
        // Колонки photo_url может не быть — повторяем без неё
        const slim = payload._slim || { ...payload };
        delete slim.photo_url;
        EXTRA_COLS.forEach((c) => { if (!(c in slim) === false) delete slim[c]; });
        ({ error } = await sb.from('players').upsert(slim, { onConflict: 'tg_id' }));
      }
      if (error) console.warn('[supabase] upsert:', error.message);
      else {
        serverBalance = payload.balance; // в БД теперь это значение
        // Upsert уже записал remote+delta (включая руду, если flush упал) —
        // обнуляем очередь, иначе sync_ore_delta начислит её повторно
        pendingOreDelta = 0;
      }
    } catch (e) { console.warn('[supabase] upsert failed', e); }
  }

  function scheduleDbSave() {
    if (!sb || tgId == null) return;
    if (dbTimer) clearTimeout(dbTimer);
    dbTimer = setTimeout(() => { dbTimer = null; dbUpsert(); }, 2500);
  }

  // v34: сохранение при сворачивании/закрытии Mini App.
  // keepalive:true позволяет fetch дожить после выгрузки страницы в Telegram WebView —
  // иначе последние ~2.5с прогресса (дебаунс dbUpsert) терялись.
  function dbUpsertKeepalive() {
    save();
    if (!sb || tgId == null) return;
    // Не шлём абсолютные balance/ender_pearls из локального кэша:
    // руда синхронизируется через sync_ore_delta/дельту dbUpsert,
    // пёрлы — через RPC/покупки. Иначе keepalive может затереть
    // свежие серверные начисления (переводы, чеки, рефералка) старым снимком.
    const kp = playerPayload();
    delete kp.balance;
    delete kp.ender_pearls;
    try {
      fetch(SUPABASE_URL + '/rest/v1/players?on_conflict=tg_id', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': SUPABASE_ANON_KEY,
          'Authorization': 'Bearer ' + SUPABASE_ANON_KEY,
          'Prefer': 'resolution=merge-duplicates',
        },
        body: JSON.stringify(kp),
        keepalive: true,
      }).catch(() => {});
      // Баланс/пёрлы в keepalive не пишем — pendingOreDelta и serverBalance
      // не трогаем, иначе несинхронизированная руда потеряется или учтётся дважды
    } catch (e) {}
  }

  // Загрузка/создание профиля в облаке + рефералка + офлайн-доход по last_seen
  async function initCloud() {
    if (!sb || tgId == null) return;
    try {
      const { data, error } = await sb.from('players').select('*').eq('tg_id', tgId).maybeSingle();
      if (error) { console.warn('[supabase] load:', error.message); return; }

      if (!data) {
        // Создаём строку игрока
        const payload = playerPayload();
        let { error: insErr } = await sb.from('players').insert(payload);
        if (insErr && payload.photo_url !== undefined) {
          delete payload.photo_url;
          ({ error: insErr } = await sb.from('players').insert(payload));
        }
        if (insErr) { console.warn('[supabase] insert:', insErr.message); return; }

        // Рефералка: start_param вида ref_<id>. Бот может делать то же —
        // RPC идемпотентен (referred_by is null), повторный вызов — no-op
        try {
          const sp = tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param;
          if (sp && sp.indexOf('ref_') === 0) {
            const refId = parseInt(sp.slice(4), 10);
            if (refId && refId !== tgId) {
              const { error: rpcErr } = await sb.rpc('register_referral', { new_user_id: tgId, referrer_id: refId });
              if (rpcErr) console.warn('[supabase] register_referral:', rpcErr.message);
            }
          }
        } catch (e) {}
        return;
      }

      // Облако — источник истины (серверные поля имеют абсолютный приоритет)
      if (typeof data.balance === 'number') { serverBalance = data.balance; state.balance = data.balance; }
      if (data.upgrades && typeof data.upgrades === 'object') state.upgrades = data.upgrades;
      if (data.completed_tasks && typeof data.completed_tasks === 'object' && !Array.isArray(data.completed_tasks)) state.tasksDone = data.completed_tasks;
      if ((state.upgrades.regen || 0) > 100) state.upgrades.regen = 100;
      if (typeof data.referrals_count === 'number') state.referrals = data.referrals_count;
      if (data.last_seen) state.lastSeen = new Date(data.last_seen).getTime();
      // Серверный дейли-статус (колонки могут отсутствовать — тогда остаётся локальный)
      if (data.last_daily_claim) state.daily.lastClaim = new Date(data.last_daily_claim).getTime();
      if (typeof data.daily_streak === 'number') state.daily.streak = data.daily_streak;
      // v16: новые серверные поля (best-effort — колонок может не быть)
      if (typeof data.ender_pearls === 'number') state.pearls = data.ender_pearls;
      if (typeof data.nether_stars === 'number') state.netherStars = data.nether_stars;
      if (typeof data.pickaxe_tier === 'number') state.pickaxeTier = Math.min(6, Math.max(1, data.pickaxe_tier));
      if (typeof data.ore_tier === 'number') state.oreTier = Math.min(6, Math.max(1, data.ore_tier));
      if (data.enchants && typeof data.enchants === 'object') {
        state.enchants = Object.assign({ luck: 0, blast: 0, magnet: 0 }, state.enchants, data.enchants);
      }
      if (data.quest_progress && typeof data.quest_progress === 'object') {
        state.quests = Object.assign(state.quests, data.quest_progress);
      }
      if (data.active_boosts && typeof data.active_boosts === 'object') {
        state.boosts.powerUntil = data.active_boosts.power || 0;
        state.boosts.speedUntil = data.active_boosts.speed || 0;
        state.boosts.allUntil = data.active_boosts.all || 0;
        state.boosts.ore2Until = data.active_boosts.ore2 || 0;
        state.boosts.ore3Until = data.active_boosts.ore3 || 0;
        state.boosts.autoUntil = data.active_boosts.auto || 0;
        state.boosts.critUntil = data.active_boosts.crit || 0;
        if (data.active_boosts.boss_defeated && state.boss) {
          state.boss.defeatedRaidDate = data.active_boosts.boss_defeated;
        }
        if (data.active_boosts.boss_reward && state.boss) {
          state.boss.rewardRaidDate = data.active_boosts.boss_reward;
        }
      }
    } catch (e) { console.warn('[supabase] init failed', e); }
  }

  async function refreshReferrals() {
    if (!sb || tgId == null) return;
    try {
      const { data } = await sb.from('players').select('referrals_count').eq('tg_id', tgId).maybeSingle();
      if (data && typeof data.referrals_count === 'number' && data.referrals_count !== state.referrals) {
        state.referrals = data.referrals_count;
        renderFriends();
      }
    } catch (e) {}
  }

  function load() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) {
        const data = JSON.parse(raw);
        Object.assign(state, {
          balance: data.balance || 0,
          upgrades: data.upgrades || {},
          tasksDone: data.tasksDone || {},
          referrals: data.referrals || 0,
          lastSeen: data.lastSeen || Date.now(),
          totalTaps: data.totalTaps || 0,
          daily: data.daily || { lastClaim: 0, streak: 0 },
          pickaxeTier: data.pickaxeTier || 1,
          oreTier: data.oreTier || 1,
          enchants: data.enchants || { luck: 0, blast: 0, magnet: 0 },
          pearls: data.pearls || 0,
          rouletteTickets: data.rouletteTickets || 0,
          netherStars: data.netherStars || 0,
          quests: data.quests || { day: '', blocks: 0, rainbow: 0, transfers: 0, claimed: {} },
          boosts: data.boosts || { powerUntil: 0, speedUntil: 0, allUntil: 0, rainbowBlocks: 0,
                                   ore2Until: 0, ore3Until: 0, autoUntil: 0, critUntil: 0 },
          // Блок не восстанавливаем «мёртвым» — dead:true в сейве навсегда блокировал удары
          block: (data.block && data.block.dead !== true && data.block.hp > 0 &&
            isFinite(data.block.hp) && isFinite(data.block.maxHp) && data.block.maxHp > 0)
            ? data.block : null,
          boss: data.boss || { hp: 10000000, myDamage: 0, defeatedRaidDate: '', rewardRaidDate: '' },
        });
        if ((state.upgrades.regen || 0) > 100) state.upgrades.regen = 100;
        // Миграция старого локального дейли-ключа: если сегодня уже забирали — блокируем на 24ч
        if (!state.daily.lastClaim) {
          try {
            const dd = JSON.parse(localStorage.getItem('dt_daily_bonus'));
            if (dd && dd.last === todayKey()) {
              state.daily = { lastClaim: Date.now(), streak: dd.streak || 1 };
            }
          } catch (e) {}
        }
      }
    } catch (e) {}
  }

  // ---------- Лига: блок руды, иконка валюты, прогресс ----------
  const lgCache = { idx: -1, fill: '', name: '', next: '', info: '' };

  function fmtRate(n) {
    const r = Math.round(n * 100) / 100;
    return r >= 1000 ? fmt(r) : String(r);
  }

  function renderLeague() {
    const idx = leagueIndex();
    const L = LEAGUES[idx];
    const next = LEAGUES[idx + 1];

    if (lgCache.idx !== idx) {
      lgCache.idx = idx;
      $('oreImg').src = L.ore;
      $('curIconTop').src = L.item;
      $('balanceLabel').textContent = L.mined;
    }

    const fill = next
      ? Math.min(100, Math.max(0, ((state.balance - L.min) / (next.min - L.min)) * 100))
      : 100;
    const fillStr = fill.toFixed(1);
    if (lgCache.fill !== fillStr) { lgCache.fill = fillStr; $('leagueFill').style.width = fillStr + '%'; }

    const nameStr = L.name;
    if (lgCache.name !== nameStr) { lgCache.name = nameStr; $('leagueName').textContent = nameStr; }

    const nextStr = next
      ? ('до ' + next.short + ': ' + fmt(next.min - state.balance) + ' руды')
      : 'МАКС. РУДА';
    if (lgCache.next !== nextStr) { lgCache.next = nextStr; $('leagueNext').textContent = nextStr; }

    const infoStr = L.click + ': ~' + fmt(manualReward()) + ' • ' + L.sec + ': +' + fmtRate(passivePerSec());
    if (lgCache.info !== infoStr) {
      lgCache.info = infoStr;
      $('tapInfo').innerHTML = '<img class="inline-icon" src="' + L.item + '"> ' + infoStr;
    }
    if (window.MineTapMechanics) window.MineTapMechanics.refresh();
  }

  // ---------- UI: шапка и статистика ----------
  function renderHeader() {
    $('userName').textContent = playerName;
    $('avatarLetter').textContent = avatarLetter;
    const photo = user && user.photo_url;
    if (photo) {
      const img = $('avatarImg');
      if (img.getAttribute('src') !== photo) {
        img.src = photo;
        img.classList.remove('hidden');
        img.onerror = () => img.classList.add('hidden');
      }
    }
    $('balanceTop').textContent = fmt(state.balance);
    $('balanceMain').innerHTML = fmt(state.balance) + ' ' + curItem();
    $('passiveRate').innerHTML = '+' + fmt(passivePerHour()) + ' ' + curItem() + ' / час';
    $('btnSound').textContent = soundOn ? '🔊' : '🔇';
    const pt = $('pearlsTop');
    if (pt) pt.innerHTML = pearlIcon(14) + ' <span>' + (state.pearls || 0) + '</span>';
    renderLeague();
    scheduleLeaderboardRefresh();
  }

  // Живое обновление топа: пока открыта вкладка «Друзья», при изменении
  // баланса перезапрашиваем лидерборд (debounce 2.5с, только при смене суммы)
  let lbTimer = null, lbLastBal = -1;
  function scheduleLeaderboardRefresh() {
    const scr = $('screen-friends');
    if (!scr || !scr.classList.contains('active')) return;
    const b = Math.floor(state.balance || 0);
    if (b === lbLastBal) return;
    lbLastBal = b;
    if (lbTimer) clearTimeout(lbTimer);
    lbTimer = setTimeout(() => { lbTimer = null; loadLeaderboard(); }, 2500);
  }

  // v34: энергии нет — этот вызов обновляет HP-бару блока через mechanics.refresh()
  function renderEnergy() {
    if (window.MineTapMechanics && window.MineTapMechanics.refresh) window.MineTapMechanics.refresh();
  }

  // ---------- Добыча: клик по руде ----------
  const oreBlock = $('oreBlock');
  let tiltRAF = null;

  oreBlock.addEventListener('pointerdown', (e) => {
    e.preventDefault(); // блокируем скролл/зум и дабл-срабатывание жестов
    ensureAudio();
    playPick();

    // Mega update: полноценное ломание блоков с киркой, HP и трещинами
    if (window.MineTapMechanics) {
      MineTapMechanics.hitBlock(e);
      return;
    }

    const power = tapPower();
    state.balance += power;
    state.totalTaps++;

    // Наклон блока к точке касания + сжатие
    const rect = oreBlock.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = (e.clientX - cx) / (rect.width / 2);
    const dy = (e.clientY - cy) / (rect.height / 2);
    oreBlock.style.transform = 'perspective(900px) rotateX(' + (-dy * 14) + 'deg) rotateY(' + (dx * 16) + 'deg) scale(0.88)';

    if (tiltRAF) cancelAnimationFrame(tiltRAF);
    tiltRAF = requestAnimationFrame(() => { oreBlock.style.transform = ''; });

    // Пиксельные частицы ресурса и камня
    spawnPixels(e.clientX, e.clientY);
    // Вылетающая цифра
    spawnFloat(e.clientX, e.clientY, '+' + fmt(power) + ' ' + curItem());

    if (tg && tg.HapticFeedback) tg.HapticFeedback.impactOccurred('light');

    scheduleDbSave();
    renderHeader();
    renderEnergy();
  });

  // Эффекты тапов — только внутри #screen-mining и только когда шахта
  // активна: иначе авто-удар/частицы рисуются поверх других вкладок.
  function fxAppend(el) {
    const scr = $('screen-mining');
    if (!scr || !scr.classList.contains('active')) { el.remove(); return false; }
    let layer = $('fxLayer');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'fxLayer';
      layer.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;';
      scr.appendChild(layer);
    }
    layer.appendChild(el);
    return true;
  }

  function spawnFloat(x, y, text) {
    const el = document.createElement('div');
    el.className = 'float-num';
    el.innerHTML = text;
    el.style.left = x + 'px';
    el.style.top = (y - 36) + 'px';
    if (!fxAppend(el)) return;
    setTimeout(() => el.remove(), 950);
  }

  function spawnPixels(x, y) {
    const colors = curLeague().px;
    for (let i = 0; i < 12; i++) {
      const p = document.createElement('div');
      p.className = 'pxp';
      const angle = Math.random() * Math.PI * 2;
      const dist = 35 + Math.random() * 70;
      p.style.left = x + 'px';
      p.style.top = y + 'px';
      p.style.width = p.style.height = (4 + Math.floor(Math.random() * 3)) + 'px';
      p.style.background = colors[Math.floor(Math.random() * colors.length)];
      p.style.setProperty('--dx', Math.cos(angle) * dist + 'px');
      p.style.setProperty('--dy', (Math.sin(angle) * dist - 40) + 'px');
      if (!fxAppend(p)) continue;
      setTimeout(() => p.remove(), 600);
    }
  }

  // ---------- Верстак: улучшения, кирки, зачарования, престиж ----------
  function upgradeDesc(def, lvl) {
    if (def.kind === 'sharp') return 'Урон кирки: +20% за уровень (сейчас x' + (1 + 0.2 * lvl).toFixed(1) + ')';
    if (def.kind === 'rate') {
      let d = '+' + def.rate + ' руды/сек';
      if (def.manual) d += ' и +15% ручной добычи';
      return d + ' (ур. ' + lvl + ')';
    }
    if (def.kind === 'energy') return '';
    if (def.kind === 'regen') return '';
    return '';
  }

  async function buyUpgrade(def, btn) {
    const lvl = upgradeLevel(def.id);
    if (lvl >= def.max) return;
    const c = upgradeCost(def);
    btn.disabled = true;
    const res = await spendBalance(c, 'Улучшение: ' + def.title + ' → ур. ' + (lvl + 1));
    btn.disabled = false;
    if (!res.ok) {
      btn.style.animation = 'shake 0.3s';
      setTimeout(() => { btn.style.animation = ''; }, 320);
      showToast(res.error === 'Недостаточно ресурсов' ? 'Недостаточно руды!' : (res.error || 'Покупка не удалась'));
      return;
    }
    state.upgrades[def.id] = lvl + 1;
    if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred('success');
    save();
    dbUpsert(); // сразу пишем уровни в БД — чтобы F5 не откатывал покупку
    renderAll();
  }

  // Карточка покупки следующего тира кирки
  function pickaxeCardHTML() {
    const tier = state.pickaxeTier || 1;
    if (tier >= 6) {
      return '<div class="card"><div class="card-icon">⛏️</div><div class="card-info">' +
        '<div class="card-title">Незеритовая кирка</div>' +
        '<div class="card-desc">Максимальный тир — урон ' + PICKAXE_DMG[6] + ' за удар.</div>' +
        '<span class="card-level">MAX TIER</span></div></div>';
    }
    const nextTier = tier + 1;
    const cost = PICKAXE_COSTS[nextTier];
    const names = PICKAXE_NAMES;
    const dmgs = PICKAXE_DMG;
    const canBuy = state.balance >= cost;
    return '<div class="card pickaxe-card">' +
      '<div class="card-icon">⛏️</div>' +
      '<div class="card-info">' +
        '<div class="card-title">' + names[nextTier] + ' кирка</div>' +
        '<div class="card-desc">Урон ' + dmgs[nextTier] + ' за удар • независима от руды</div>' +
        '<span class="card-level">ТЕКУЩИЙ ТИР: ' + tier + '/6</span>' +
      '</div>' +
      '<button class="btn buy-btn" id="btnBuyPickaxe" ' + (canBuy ? '' : 'disabled') + '>' + curItem() + ' ' + fmt(cost) + '</button>' +
    '</div>';
  }

  async function buyPickaxe(btn) {
    const tier = state.pickaxeTier || 1;
    if (tier >= 6) return;
    const nextTier = tier + 1;
    const cost = PICKAXE_COSTS[nextTier];
    btn.disabled = true;
    const res = await spendBalance(cost, 'Покупка кирки тира ' + nextTier);
    btn.disabled = false;
    if (!res.ok) {
      showToast(res.error === 'Недостаточно ресурсов' ? 'Недостаточно руды для кирки!' : (res.error || 'Покупка не удалась'));
      return;
    }
    state.pickaxeTier = nextTier;
    state.block = null; // новый блок под новую лигу
    if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred('success');
    save();
    dbUpsert(); // тир кирки сразу в БД
    renderAll();
    showToast('⛏️ ' + (nextTier === 2 ? 'Каменная' : nextTier === 3 ? 'Железная' : nextTier === 4 ? 'Золотая' : nextTier === 5 ? 'Алмазная' : 'Незеритовая') + ' кирка куплена!');
  }

  // Секция «Руды»: какие блоки открыты по балансу (независимо от кирки)
  function oresSectionHTML() {
    let html = '<div class="section-title">⛏ РУДЫ (открываются по балансу)</div>';
    for (let i = 0; i < LEAGUES.length; i++) {
      const L = LEAGUES[i];
      const unlocked = state.balance >= L.min;
      const isCurrent = Math.min(state.oreTier || 1, state.pickaxeTier || 1) === i + 1;
      html += '<div class="card ore-row' + (isCurrent ? ' current' : '') + '">' +
        '<img class="mc-item" src="' + L.ore + '" alt="">' +
        '<div class="card-info">' +
          '<div class="card-title">' + L.name + '</div>' +
          '<div class="card-desc">' + (unlocked ? 'Открыта' : 'Нужно ' + fmt(L.min) + ' руды') +
            ' • HP ' + L.blockHp + ' • ~' + fmt(L.blockReward * L.pickMult) + '/слом • кирка: ' + L.pickName + '</div>' +
        '</div>' +
        '<span class="card-level">' + (isCurrent ? 'ДОБЫВАЕТСЯ' : unlocked ? '✓' : '🔒') + '</span>' +
      '</div>';
    }
    return html;
  }

  function renderUpgrades() {
    const list = $('upgradesList');
    if (!list) return;
    list.innerHTML = '';

    // 0) Секция руд (прогрессия по балансу)
    const oresWrap = document.createElement('div');
    oresWrap.innerHTML = oresSectionHTML();
    while (oresWrap.firstChild) list.appendChild(oresWrap.firstChild);

    // 1) Кирка
    const pickWrap = document.createElement('div');
    pickWrap.innerHTML = pickaxeCardHTML();
    list.appendChild(pickWrap.firstElementChild);
    const bp = $('btnBuyPickaxe');
    if (bp) bp.addEventListener('click', () => buyPickaxe(bp));

    // 2) Улучшения верстака
    for (const def of UPGRADES) {
      const lvl = upgradeLevel(def.id);
      const cost = upgradeCost(def);
      const maxed = lvl >= def.max;
      const maxLabel = 'MAX';
      const canBuy = !maxed && state.balance >= cost;

      const card = document.createElement('div');
      card.className = 'card';
      card.innerHTML =
        '<div class="card-icon"><img class="mc-item" src="assets/' + def.icon + '.png" alt=""></div>' +
        '<div class="card-info">' +
          '<div class="card-title">' + def.title + '</div>' +
          '<div class="card-desc">' + upgradeDesc(def, lvl) + '</div>' +
          '<span class="card-level">УР. ' + lvl + (maxed ? ' • ' + maxLabel : '') + '</span>' +
        '</div>' +
        '<button class="btn buy-btn" ' + (maxed ? 'disabled' : '') + '>' +
          (maxed ? maxLabel : curItem() + ' ' + fmt(cost)) +
        '</button>';

      const btn = card.querySelector('.buy-btn');
      btn.addEventListener('click', () => { if (!maxed) buyUpgrade(def, btn); });
      list.appendChild(card);
    }

    // 3) Зачарования + престиж + рыночные секции — из модулей economy.js
    if (window.MineTapEconomy) window.MineTapEconomy.renderUpgradesExtra(list);
  }

  // ---------- Квесты ----------
  function renderTasks() {
    const list = $('tasksList');
    list.innerHTML = '';
    let pending = 0;

    // Ежедневные квесты v16 — из economy.js
    if (window.MineTapEconomy && window.MineTapEconomy.renderQuests) {
      window.MineTapEconomy.renderQuests(list);
    }

    for (const task of TASKS) {
      const done = isTaskDone(task);
      if (!done) pending++;

      const dinfo = task.daily ? dailyInfo() : null;
      const rew = task.daily ? dinfo.reward : task.reward;
      const dsc = task.daily ? dailyDesc() : task.desc;

      let actionHtml;
      if (task.daily) {
        actionHtml = done
          ? '<button class="btn buy-btn" disabled id="dailyClaimBtn">⏳ <span id="dailyTimer">--:--:--</span></button>'
          : '<button class="btn buy-btn" id="dailyClaimBtn">ВЗЯТЬ</button>';
      } else {
        actionHtml = done
          ? '<span class="task-done">✓ ГОТОВО</span>'
          : '<button class="btn buy-btn">ВЗЯТЬ</button>';
      }

      const card = document.createElement('div');
      card.className = 'card';
      card.innerHTML =
        '<div class="card-icon" style="font-size:22px">' + task.icon + '</div>' +
        '<div class="card-info">' +
          '<div class="card-title">' + task.title + '</div>' +
          '<div class="card-desc">' + dsc + '</div>' +
        '</div>' +
        '<div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px">' +
          '<span class="task-reward">+' + curItem() + ' ' + rew + '</span>' +
          actionHtml +
        '</div>';

      if (!done) {
        const btn = card.querySelector('button');
        btn.addEventListener('click', () => doTask(task, btn));
      }
      list.appendChild(card);
    }

    const badge = $('taskBadge');
    if (pending > 0) { badge.textContent = pending; badge.classList.remove('hidden'); }
    else badge.classList.add('hidden');
  }

  function doTask(task, btn) {
    if (task.type === 'instant') {
      if (task.daily) { claimDaily(btn); return; }
      state.balance += task.reward;
      state.tasksDone[task.id] = Date.now();
      if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred('success');
      save();
      renderAll();
      return;
    }

    if (task.screen) {
      const nb = document.querySelector('.nav-btn[data-screen="' + task.screen + '"]');
      if (nb) nb.click();
    } else if (tg && tg.openTelegramLink) tg.openTelegramLink(task.link);
    else window.open(task.link, '_blank');

    setTimeout(() => {
      if (isTaskDone(task)) return;
      state.balance += task.reward;
      state.tasksDone[task.id] = Date.now();
      if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred('success');
      save();
      renderAll();
    }, 4000);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ---------- Топ-10 шахтёров ----------
  const LB_MEDALS = ['🥇', '🥈', '🥉'];

  async function loadLeaderboard() {
    const list = $('leaderboardList');
    if (!list) return;
    if (!sb) {
      list.innerHTML = '<div class="card"><div class="card-info"><div class="card-desc">Облако недоступно</div></div></div>';
      return;
    }
    list.innerHTML = '<div class="card"><div class="card-info"><div class="card-desc">Загрузка...</div></div></div>';
    try {
      // ВАЖНО: .select() должен идти первым — фильтры доступны только после него
      const COLS = 'tg_id, first_name, username, balance, photo_url, nether_stars';
      const COLS_NO_PHOTO = 'tg_id, first_name, username, balance, nether_stars';
      const query = (cols) => sb.from('players').select(cols)
        .gt('balance', 0).order('balance', { ascending: false }).limit(10);

      let { data, error } = await query(COLS);
      if (error) {
        console.error('[supabase] leaderboard:', error);
        // Колонки photo_url может не быть — повторяем без неё
        ({ data, error } = await query(COLS_NO_PHOTO));
      }
      if (error) {
        console.error('[supabase] leaderboard retry:', error);
        list.innerHTML = '<div class="card"><div class="card-info"><div class="card-desc">⚠️ Не удалось загрузить топ — попробуй позже</div></div></div>';
        return;
      }

      list.innerHTML = '';
      if (!data || !data.length) {
        list.innerHTML = '<div class="card"><div class="card-info"><div class="card-desc">Пока нет шахтёров — стань первым!</div></div></div>';
        return;
      }

      // Единая метрика для своего игрока — живой state.balance (синхронизирован
      // с players.balance через sync_ore_delta/spend_balance/dbUpsert). Серверная
      // строка может отставать внутри сессии — подменяем её локальной правдой,
      // пересортировываем и при необходимости добавляем свою строку.
      const myBalance = Math.floor(state.balance || 0);
      const rows = data.map((p) => Object.assign({}, p));
      const meIdx = rows.findIndex((p) => p.tg_id === tgId);
      if (meIdx >= 0) {
        rows[meIdx].balance = myBalance;
      } else if (myBalance > 0) {
        rows.push({
          tg_id: tgId,
          first_name: playerName,
          username: user ? user.username : null,
          balance: myBalance,
          nether_stars: state.netherStars || 0,
        });
      }
      rows.sort((a, b) => (Number(b.balance) || 0) - (Number(a.balance) || 0));
      const top = rows.slice(0, 10);
      const meInTop = top.some((p) => p.tg_id === tgId);

      top.forEach((p, i) => {
        const name = p.first_name
          || (p.username ? '@' + p.username : 'Шахтёр #' + String(p.tg_id).slice(-4));
        const rank = i < 3 ? LB_MEDALS[i] : '#' + (i + 1);
        const lg = leagueFromBalance(Number(p.balance) || 0);
        const ini = (name || '?').trim().charAt(0).toUpperCase() || '?';
        const card = document.createElement('div');
        card.className = 'card lb-row' + (p.tg_id === tgId ? ' me' : '');
        card.innerHTML =
          '<div class="lb-avatar">' + escapeHtml(ini) +
            (p.photo_url
              ? '<img src="' + escapeHtml(p.photo_url) + '" referrerpolicy="no-referrer" onerror="this.remove()">'
              : '') +
          '</div>' +
          '<img class="lb-league" src="' + lg.item + '" title="' + escapeHtml(lg.name) + '">' +
          '<div class="lb-rank r' + (i < 3 ? (i + 1) : 'n') + '">' + rank + '</div>' +
          '<div class="lb-name">' + escapeHtml(name) + (p.nether_stars ? ' <span class="star-badge" title="Звёзд Нижнего мира: ' + p.nether_stars + '">⭐' + p.nether_stars + '</span>' : '') + '</div>' +
          '<div class="lb-score">' + fmt(p.balance) + ' <img class="inline-icon" src="' + lg.item + '"></div>';
        list.appendChild(card);
      });

      // Закреплённая карточка «Вы» — если свой баланс не вошёл в топ-10
      if (!meInTop && myBalance > 0) {
        const lg = leagueFromBalance(myBalance);
        const card = document.createElement('div');
        card.className = 'card lb-row me lb-me';
        card.innerHTML =
          '<div class="lb-avatar">' + escapeHtml(avatarLetter) + '</div>' +
          '<img class="lb-league" src="' + lg.item + '" title="' + escapeHtml(lg.name) + '">' +
          '<div class="lb-rank rn">#' + (rows.findIndex((p) => p.tg_id === tgId) + 1) + '</div>' +
          '<div class="lb-name">' + escapeHtml(playerName) + ' <span class="lb-you">(вы)</span></div>' +
          '<div class="lb-score">' + fmt(myBalance) + ' <img class="inline-icon" src="' + lg.item + '"></div>';
        list.appendChild(card);
      }
    } catch (e) {
      console.error('[supabase] leaderboard failed', e);
      list.innerHTML = '<div class="card"><div class="card-info"><div class="card-desc">Не удалось загрузить топ</div></div></div>';
    }
  }

  // ---------- Игроки (рефералка) ----------
  function renderFriends() {
    $('refLink').textContent = 'https://t.me/' + BOT_USERNAME + '?startapp=ref_' + tgId;
    $('friendsCount').textContent = '👥 Приглашено друзей: ' + (state.referrals || 0);
    const pl = $('pearlsFriends');
    if (pl) pl.innerHTML = pearlIcon(12) + ' Эндер-пёрлы: ' + (state.pearls || 0);
    refreshReferrals();
    loadLeaderboard();
    if (window.MineTapSocial && window.MineTapSocial.renderFriendsExtra) {
      window.MineTapSocial.renderFriendsExtra();
    }

    const list = $('inviteList');
    list.innerHTML = '';
    for (const tier of INVITE_TIERS) {
      const claimed = state.tasksDone['invite_' + tier.count] === true;
      const reached = state.referrals >= tier.count;
      const card = document.createElement('div');
      card.className = 'card';
      card.innerHTML =
        '<div class="card-icon" style="font-size:22px">🎁</div>' +
        '<div class="card-info">' +
          '<div class="card-title">' + tier.count + ' ДРУЗЕЙ</div>' +
          '<div class="card-desc">Награда за ' + tier.count + ' приглашённых шахтёров</div>' +
          '<span class="card-level">' + pearlIcon(12) + ' ' + tier.pearls + ' + ' + curItem() + ' ' + fmt(tier.reward) + '</span>' +
        '</div>' +
        (claimed
          ? '<span class="task-done">✓</span>'
          : '<button class="btn buy-btn" ' + (reached ? '' : 'disabled') + '>' + (reached ? 'ЗАБРАТЬ' : tier.count + ' ШТ') + '</button>');

      const btn = card.querySelector('button');
      if (btn && reached && !claimed) {
        btn.addEventListener('click', () => {
          state.balance += tier.reward;
          state.pearls = (state.pearls || 0) + (tier.pearls || 0);
          state.tasksDone['invite_' + tier.count] = true;
          logLocalTx('referral', 'Награда за ' + tier.count + ' друзей', tier.reward);
          if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred('success');
          save();
          dbUpsert(); // баланс + пёрлы сразу в Supabase
          renderAll();
        });
      }
      list.appendChild(card);
    }
  }

  function setupFriends() {
    $('btnCopyRef').addEventListener('click', async () => {
      const link = $('refLink').textContent;
      try {
        await navigator.clipboard.writeText(link);
      } catch (e) {
        const ta = document.createElement('textarea');
        ta.value = link;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred('success');
      $('btnCopyRef').textContent = '✓ СКОПИРОВАНО';
      setTimeout(() => { $('btnCopyRef').textContent = '📋 Скопировать ссылку'; }, 1500);
    });

    $('btnInvite').addEventListener('click', () => {
      const link = $('refLink').textContent;
      const text = 'Копай ресурсы со мной в MineTap!';
      if (tg && tg.shareURL) tg.shareURL(link, text);
      else if (navigator.share) navigator.share({ title: 'MineTap', text, url: link }).catch(() => {});
      else window.open('https://t.me/share/url?url=' + encodeURIComponent(link) + '&text=' + encodeURIComponent(text), '_blank');
    });

    $('btnRefreshLb').addEventListener('click', () => {
      loadLeaderboard();
      if (tg && tg.HapticFeedback) tg.HapticFeedback.impactOccurred('light');
    });
  }

  // ---------- История операций ----------
  const LOCAL_HIST_KEY = 'mineTapLocalHistory';
  const HIST_TYPES = {
    transfer_in: '📥', transfer_out: '📤',
    check_create: '🎟️', check_claim: '🎟️', check_cancel: '🎟️',
    daily: '🎁', referral: '🎁', upgrade: '⚒️',
    prestige: '⭐', crate: '📦', boss: '⚔️', quest: '📋', roulette: '🎡',
    purchase: '💸', spend: '💸',
  };

  function logLocalTx(type, title, amount) {
    try {
      const entry = { type, title, amount, created_at: new Date().toISOString(), local: true };
      const list = JSON.parse(localStorage.getItem(LOCAL_HIST_KEY)) || [];
      list.unshift(entry);
      localStorage.setItem(LOCAL_HIST_KEY, JSON.stringify(list.slice(0, 100)));
      // Мгновенно показываем запись в открытой истории, не дожидаясь loadHistory
      if (typeof histRows !== 'undefined') histRows.unshift(entry);
    } catch (e) {}
  }

  // Удалённая запись в transactions — для событий без серверного логирования
  // (рулетка, сундуки). Ошибка вставки не должна ломать выдачу приза.
  async function logRemoteTx(type, title, amount) {
    if (!sb || tgId == null) return;
    const base = {
      user_id: tgId, type: type,
      amount: Math.floor(Number(amount) || 0),
      created_at: new Date().toISOString(),
    };
    try {
      // Реальная схема transactions: колонка title (description отсутствует —
      // проверено 42703). Пробуем title, фолбэк на description.
      let { error } = await sb.from('transactions').insert(Object.assign({ title: title }, base));
      if (error) {
        const r2 = await sb.from('transactions').insert(Object.assign({ description: title }, base));
        error = r2.error;
      }
      if (error) console.error('[supabase] tx insert:', error.message || error);
      else if ($('historyModal') && !$('historyModal').classList.contains('hidden')) loadHistory();
    } catch (e) { console.error('[supabase] tx insert failed', e); }
  }
  function localHistory() {
    try { return JSON.parse(localStorage.getItem(LOCAL_HIST_KEY)) || []; } catch (e) { return []; }
  }

  let histFilter = 'all';
  let histRows = [];

  function txIcon(type) {
    if (type === 'pearl_spend') return pearlIcon(16);
    return HIST_TYPES[type] || '📒';
  }
  function txTitle(t) { return t.title || t.description || t.type || 'Операция'; }

  function fmtTxDate(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const p = (x) => String(x).padStart(2, '0');
    return p(d.getDate()) + '.' + p(d.getMonth() + 1) + '.' + d.getFullYear() + ', ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function histPass(t) {
    const amt = Number(t.amount) || 0;
    const type = String(t.type || '');
    if (histFilter === 'in') return amt > 0;
    if (histFilter === 'out') return amt < 0;
    if (histFilter === 'transfer') return type === 'transfer_in' || type === 'transfer_out';
    if (histFilter === 'check') return type.indexOf('check_') === 0;
    return true;
  }

  // ---------- Дедупликация истории ----------
  // Одна операция может попасть в список дважды: локальная запись
  // (localStorage) + серверная строка transactions (RPC spend_balance,
  // logRemoteTx). Считаем записи дубликатами при совпадении типа, суммы
  // и времени (±4с); заголовки сравниваем в первом проходе, а для
  // локальных записей трат — слабое совпадение без заголовка.
  function txTimeMs(t) {
    const d = new Date(t.created_at);
    return isNaN(d) ? 0 : d.getTime();
  }
  function normTxTitle(t) {
    return String(txTitle(t) || '').toLowerCase().replace(/\s+/g, ' ').trim();
  }
  // Серверный RPC spend_balance пишет type='purchase', локальные списания —
  // 'upgrade'. Для дедупликации это одна семья «траты».
  function normTxType(t) {
    const ty = String(t.type || '');
    return (ty === 'purchase' || ty === 'spend' || ty === 'buy') ? 'upgrade' : ty;
  }
  function sameTx(a, b, ignoreTitle) {
    if (normTxType(a) !== normTxType(b)) return false;
    if (Math.abs((Number(a.amount) || 0) - (Number(b.amount) || 0)) > 0.5) return false;
    const ta = txTimeMs(a), tb = txTimeMs(b);
    if (!ta || !tb || Math.abs(ta - tb) > 4000) return false;
    if (ignoreTitle) return true;
    const na = normTxTitle(a), nb = normTxTitle(b);
    return !na || !nb || na === nb;
  }
  const SPEND_TX_TYPES = { upgrade: 1, crate: 1, roulette: 1, transfer_out: 1, transfer_in: 1, check_create: 1, check_claim: 1, check_cancel: 1 };
  function dedupeTxRows(rows) {
    const out = [];
    for (const t of rows) {
      let dup = false;
      for (const k of out) {
        if (sameTx(t, k, false)) { dup = true; break; }
      }
      if (!dup) out.push(t);
    }
    // Второй проход: локальная трата без точного совпадения заголовка
    // с серверной строкой (сервер мог сохранить title в другом формате)
    const res = [];
    for (const t of out) {
      if (t.local && SPEND_TX_TYPES[t.type]) {
        let dup = false;
        for (const k of res) {
          if (!k.local && sameTx(t, k, true)) { dup = true; break; }
        }
        if (dup) continue;
      }
      res.push(t);
    }
    return res;
  }

  async function loadHistory() {
    const list = $('txList');
    list.innerHTML = '<div class="card-desc" style="text-align:center;padding:16px">Загрузка...</div>';
    // Серверные строки — источник истины, идут первыми в дедупликации
    let remote = [];
    if (sb && tgId != null) {
      try {
        const { data, error } = await sb.from('transactions')
          .select('*').eq('user_id', tgId)
          .order('created_at', { ascending: false }).limit(50);
        if (error) console.error('[supabase] history:', error);
        else if (data) remote = data;
      } catch (e) { console.error('[supabase] history failed', e); }
    }
    histRows = dedupeTxRows(remote.concat(localHistory()));
    histRows.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    renderHistory();
  }

  function renderHistory() {
    const list = $('txList');
    const rows = histRows.filter(histPass).slice(0, 50);
    list.innerHTML = '';
    if (!rows.length) {
      list.innerHTML = '<div class="card-desc" style="text-align:center;padding:16px">Операций пока нет</div>';
      return;
    }
    for (const t of rows) {
      const amt = Number(t.amount) || 0;
      const row = document.createElement('div');
      row.className = 'tx-row';
      row.innerHTML =
        '<span class="tx-icon">' + txIcon(t.type) + '</span>' +
        '<div class="tx-info">' +
          '<div class="tx-title">' + escapeHtml(txTitle(t)) + '</div>' +
          '<div class="tx-date">' + fmtTxDate(t.created_at) + '</div>' +
        '</div>' +
        '<span class="tx-amount ' + (amt >= 0 ? 'pos' : 'neg') + '">' + (amt >= 0 ? '+' : '') + fmt(amt) + '</span>';
      list.appendChild(row);
    }
  }

  function openHistory() {
    $('historyModal').classList.remove('hidden');
    loadHistory();
  }
  function closeHistory() { $('historyModal').classList.add('hidden'); }

  // ---------- Перевод по @username ----------
  const TRANSFER_FEE = 0.03; // комиссия шахты/биржи 3% — сжигается для стабильности экономики
  let transferBusy = false;
  async function sendTransfer() {
    if (transferBusy) return;
    // Очищаем ник: trim, убираем лишние @, добавляем @ если нет
    let username = ($('transferUser').value || '').trim();
    username = username.replace(/^@+/, '');
    if (username) username = '@' + username;
    const amount = Math.floor(Number($('transferAmount').value) || 0);
    const fee = Math.ceil(amount * TRANSFER_FEE);
    const total = amount + fee;
    if (!username || username === '@') { showToast('Введи @username получателя'); return; }
    if (amount <= 0) { showToast('Сумма должна быть больше 0'); return; }
    if (total > state.balance) { showToast('Недостаточно ресурсов (с учётом комиссии 3%)'); return; }
    if (!sb || tgId == null) { showToast('Облако недоступно'); return; }

    transferBusy = true;
    const btn = $('btnTransfer');
    btn.disabled = true;
    try {
      try { await flushOreDelta(); } catch (e) {}
      const { data, error } = await sb.rpc('transfer_by_username', {
        p_from_id: Number(tgId),
        p_to_username: username.replace(/^@+/, '').trim(),
        p_amount: amount,
      });
      if (error) throw error;
      // Успех = RPC закоммитил без error. data может быть null/{}/ok:true —
      // ошибкой считаем только явный отказ: ok:false / success:false / error.
      const failed = !!(data && (data.ok === false || data.success === false ||
        (typeof data.error === 'string' && data.error)));
      if (!failed) {
        // Мгновенно обновляем баланс отправителя: new_balance из RPC,
        // иначе локальное списание с комиссией (дельта уйдёт через dbUpsert)
        try {
          const nb = data && (typeof data.new_balance === 'number' ? data.new_balance
            : (typeof data.balance === 'number' ? data.balance : null));
          if (nb !== null) adoptServerBalance(nb);
          else state.balance -= total;
        } catch (e) { console.error('[transfer] balance update', e); }
        // Вторичные действия — каждое в своём try/catch: сбой логирования
        // или перерисовки НЕ должен показывать ложную «Ошибку перевода»
        try { state.quests && ensureQuestsDay(); if (state.quests) state.quests.transfers++; } catch (e) {}
        try { logLocalTx('transfer_out', 'Перевод ' + username + ' (комиссия 3%)', -total); } catch (e) {}
        // Уведомление получателю через бота — фоном, не блокируем UI
        try {
          fetch(SUPABASE_URL + '/functions/v1/telegram-bot', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'apikey': SUPABASE_ANON_KEY,
              'Authorization': 'Bearer ' + SUPABASE_ANON_KEY,
            },
            body: JSON.stringify({
              action: 'notify_transfer',
              recipient_id: (data && (data.recipient_id || data.to_id)) || null,
              amount: amount,
              sender_name: (data && data.sender_name) || playerName,
            }),
          }).catch(() => {});
        } catch (e) {}
        try { save(); } catch (e) {}
        try { renderAll(); } catch (e) { console.error('[transfer] renderAll', e); }
        showToast('✅ Перевод выполнен! Уведомление отправлено игроку');
        try { $('transferAmount').value = ''; } catch (e) {}
        try {
          const hm = $('historyModal');
          if (hm && !hm.classList.contains('hidden')) loadHistory();
        } catch (e) {}
      } else {
        showToast((data && (data.error || data.message)) || 'Перевод не удался');
      }
    } catch (e) {
      console.error('[transfer] failed', e);
      showToast('Ошибка перевода: ' + ((e && e.message) || 'нет связи — попробуй позже'));
    } finally {
      transferBusy = false;
      btn.disabled = false;
    }
  }

  // ---------- Чеки (заморозка руды по ссылке) ----------
  function checkShareUrl(code, amount) {
    const link = 'https://t.me/' + BOT_USERNAME + '?start=' + code;
    return 'https://t.me/share/url?url=' + encodeURIComponent(link) +
      '&text=' + encodeURIComponent('🎁 Лови чек на ' + fmt(amount) + ' руды в MineTap!');
  }
  // RLS на public.checks запрещает SELECT создателю — список читаем
  // из локального кэша (код сохраняется при создании), отмена/шеринг
  // идут через RPC и работают. Серверные строки мёржим, если RLS откроют.
  const MY_CHECKS_KEY = 'mineTapMyChecks';
  function myChecksLocal() {
    try { return JSON.parse(localStorage.getItem(MY_CHECKS_KEY)) || []; } catch (e) { return []; }
  }
  function saveMyChecksLocal(list) {
    try { localStorage.setItem(MY_CHECKS_KEY, JSON.stringify((list || []).slice(0, 20))); } catch (e) {}
  }
  function addMyCheckLocal(code, perUse, uses) {
    if (!code) return;
    const list = myChecksLocal().filter((c) => c.code !== code);
    list.unshift({ code: code, per: perUse || 0, uses: uses || 1, created_at: Date.now() });
    saveMyChecksLocal(list);
  }
  function removeMyCheckLocal(code) {
    saveMyChecksLocal(myChecksLocal().filter((c) => c.code !== code));
  }
  async function loadChecks() {
    const box = $('checksList');
    if (!box) return;
    if (!sb || tgId == null) { box.innerHTML = ''; return; }
    let rows = [];
    try {
      const { data, error } = await sb.from('checks')
        .select('code,status,creator_id,amount_per_use,max_uses,used_count,created_at')
        .eq('creator_id', tgId).eq('status', 'active')
        .order('created_at', { ascending: false }).limit(10);
      if (error) throw error;
      rows = data || [];
    } catch (e) {
      console.warn('[checks] load failed', e);
    }
    // Локальный кэш своих чеков — источник истины при закрытом RLS
    const serverCodes = {};
    rows.forEach((c) => { serverCodes[c.code] = true; });
    const localRows = myChecksLocal()
      .filter((c) => !serverCodes[c.code])
      .map((c) => ({
        code: c.code, status: 'active', creator_id: tgId,
        amount_per_use: c.per || c.amount || 0, max_uses: c.uses || 1, used_count: 0,
        created_at: c.created_at || Date.now(), _local: true,
      }));
    rows = rows.concat(localRows);
    if (!rows.length) { box.innerHTML = '<p class="ref-desc" style="margin-top:6px">Активных чеков нет</p>'; return; }
    {
      box.innerHTML = rows.map((c) => {
        const per = c.amount_per_use || 0;
        const left = Math.max(0, (c.max_uses || 1) - (c.used_count || 0));
        const total = per * Math.max(1, left);
        return '<div class="check-row">' +
          '<div class="check-info"><b>🎟️ ' + fmt(total) + '</b>' +
          ' <span class="check-sub">' + left + ' исп. · код ' + escapeHtml(String(c.code).slice(-6)) + '</span></div>' +
          '<div class="check-actions">' +
          '<button class="btn btn-mini" data-check-share="' + escapeHtml(c.code) + '" data-amount="' + total + '">📤 Отправить</button>' +
          '<button class="btn btn-mini btn-danger" data-check-cancel="' + escapeHtml(c.code) + '">✖ Отменить</button>' +
          '</div></div>';
      }).join('');
      box.querySelectorAll('[data-check-share]').forEach((b) => {
        b.addEventListener('click', () => {
          const url = checkShareUrl(b.dataset.checkShare, Number(b.dataset.amount) || 0);
          if (tg && tg.openTelegramLink) tg.openTelegramLink(url); else window.open(url, '_blank');
        });
      });
      box.querySelectorAll('[data-check-cancel]').forEach((b) => {
        b.addEventListener('click', () => cancelCheck(b.dataset.checkCancel, b));
      });
    }
  }
  let checkBusy = false;
  async function createCheck() {
    if (checkBusy || !sb || tgId == null) return;
    const amount = Math.floor(Number($('checkAmount').value) || 0); // сумма за 1 активацию
    const uses = Math.min(10, Math.max(1, Math.floor(Number($('checkUses') && $('checkUses').value) || 1)));
    const total = amount * uses;
    if (amount <= 0) { showToast('Введи сумму за активацию'); return; }
    if (total > state.balance) { showToast('Недостаточно руды: нужно ' + fmt(total) + ' (' + fmt(amount) + ' × ' + uses + ')'); return; }
    checkBusy = true;
    const btn = $('btnCreateCheck');
    btn.disabled = true;
    try {
      try { await flushOreDelta(); } catch (e) {}
      const { data, error } = await sb.rpc('create_check', {
        p_amount: amount,
        p_creator_id: Number(tgId),
        p_uses: uses,
      });
      if (error) throw error;
      // Успех = нет error и нет явного отказа (ok:false/success:false/error).
      // null/{} — RPC без return всё равно коммитит чек.
      const failed = !!(data && (data.ok === false || data.success === false ||
        (typeof data.error === 'string' && data.error)));
      if (!failed) {
        try {
          const nb = data && (typeof data.new_balance === 'number' ? data.new_balance
            : (typeof data.balance === 'number' ? data.balance : null));
          if (nb !== null) adoptServerBalance(nb);
          else state.balance -= total; // локальное списание amount×uses
        } catch (e) { console.error('[check] balance', e); }
        try { logLocalTx('check_create', 'Создан чек на ' + fmt(total) + ' (' + fmt(amount) + ' × ' + uses + ')', -total); } catch (e) {}
        try { addMyCheckLocal(data && data.code, data && (data.amount || amount), data && (data.uses || uses)); } catch (e) {}
        try { save(); } catch (e) {}
        try { const inp = $('checkAmount'); if (inp) inp.value = ''; } catch (e) {}
        try { renderHeader(); } catch (e) {}
        showToast('🎟️ Чек создан! Отправь его другу');
        try { loadChecks(); } catch (e) {}
      } else {
        showToast((data && (data.error || data.message)) || 'Не удалось создать чек');
      }
    } catch (e) {
      console.error('[check] create failed', e);
      showToast('Ошибка создания чека: ' + ((e && e.message) || 'нет связи'));
    } finally {
      checkBusy = false;
      btn.disabled = false;
    }
  }
  async function cancelCheck(code, btn) {
    if (!sb || tgId == null || !code) return;
    if (btn) btn.disabled = true;
    try {
      const { data, error } = await sb.rpc('cancel_check', {
        p_code: code,
        p_user_id: Number(tgId),
      });
      if (error) throw error;
      const failed = !!(data && (data.ok === false || data.success === false ||
        (typeof data.error === 'string' && data.error)));
      if (!failed) {
        try {
          if (data && typeof data.new_balance === 'number') adoptServerBalance(data.new_balance);
          removeMyCheckLocal(code);
          logLocalTx('check_cancel', 'Чек отменён, руда возвращена', (data && data.amount) || 0);
          save();
          renderHeader();
        } catch (e) {}
        showToast('🎟️ Чек отменён — руда возвращена');
        try { loadChecks(); } catch (e) {}
      } else {
        showToast((data && (data.error || data.message)) || 'Не удалось отменить чек');
      }
    } catch (e) {
      console.error('[check] cancel failed', e);
      showToast('Ошибка отмены чека: ' + ((e && e.message) || 'нет связи'));
      if (btn) btn.disabled = false;
    }
  }
  // Активация чека по deep-link: start_param вида chk_xxxx
  async function claimCheckFromStart() {
    const sp = tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param;
    if (!sp || sp.indexOf('chk_') !== 0 || !sb || tgId == null) return;
    const u = (tg && tg.initDataUnsafe && tg.initDataUnsafe.user) || {};
    try {
      const { data, error } = await sb.rpc('claim_check', {
        p_code: sp,
        p_user_id: Number(tgId),
        p_first_name: u.first_name || 'Шахтёр',
        p_username: u.username || '',
      });
      if (error) throw error;
      const failed = !!(data && (data.ok === false || data.success === false ||
        (typeof data.error === 'string' && data.error)));
      if (!failed) {
        try {
          if (data && typeof data.new_balance === 'number') adoptServerBalance(data.new_balance);
          logLocalTx('check_claim', 'Активирован чек на ' + fmt(data.amount || 0), data.amount || 0);
          save();
          renderAll();
        } catch (e) {}
        showToast('🎁 Чек активирован: +' + fmt((data && data.amount) || 0) + ' руды!');
      } else {
        showToast((data && (data.error || data.message)) || 'Чек недействителен');
      }
    } catch (e) {
      console.warn('[check] claim failed', e);
    }
  }
  function setupChecks() {
    const btn = $('btnCreateCheck');
    if (btn) btn.addEventListener('click', createCheck);
    const inp = $('checkAmount');
    if (inp) inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') createCheck(); });
    loadChecks();
  }

  function setupHistory() {
    $('navHistory').addEventListener('click', () => {
      openHistory();
      if (tg && tg.HapticFeedback) tg.HapticFeedback.impactOccurred('light');
    });
    $('btnHistClose').addEventListener('click', closeHistory);
    $('historyModal').addEventListener('click', (e) => {
      if (e.target === $('historyModal')) closeHistory();
    });
    document.querySelectorAll('.hist-filter').forEach((b) => {
      b.addEventListener('click', () => {
        document.querySelectorAll('.hist-filter').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        histFilter = b.dataset.f;
        renderHistory();
        if (tg && tg.HapticFeedback) tg.HapticFeedback.impactOccurred('light');
      });
    });
    $('btnTransfer').addEventListener('click', sendTransfer);
  }

  // ---------- Subscription gate ----------
  function showSubGate() { $('subGate').classList.remove('hidden'); }

  async function checkSubscription() {
    if (!REQUIRED_CHANNEL.enabled || !sb || tgId == null) return true;
    try {
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch(SUPABASE_URL + '/functions/v1/telegram-bot', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': SUPABASE_ANON_KEY,
          'Authorization': 'Bearer ' + SUPABASE_ANON_KEY,
        },
        body: JSON.stringify({ action: 'check_sub', user_id: tgId }),
        signal: ctrl.signal,
      });
      clearTimeout(to);
      if (!res.ok) return true; // функция не развёрнута — не блокируем
      const j = await res.json();
      if (j && j.subscribed === false) { showSubGate(); return false; }
      return true;
    } catch (e) {
      return true; // сеть/ошибка — не блокируем
    }
  }

  function setupGate() {
    $('btnSubOpen').addEventListener('click', () => {
      if (tg && tg.openTelegramLink) tg.openTelegramLink(REQUIRED_CHANNEL.url);
      else window.open(REQUIRED_CHANNEL.url, '_blank');
    });
    $('btnSubCheck').addEventListener('click', async () => {
      const btn = $('btnSubCheck');
      btn.disabled = true;
      const ok = await checkSubscription();
      btn.disabled = false;
      if (ok) {
        $('subGate').classList.add('hidden');
        initCloud(); // обновить баланс — реферальный бонус мог начислиться
        renderAll();
      }
    });
  }

  // ---------- Офлайн-доход (до 4 часов, удвоение за 1 🟣) ----------
  let offlineGain = 0;
  function applyOfflineEarnings() {
    const elapsed = Math.min((Date.now() - state.lastSeen) / 1000, OFFLINE_CAP_SEC);
    const rate = passivePerSec();
    offlineGain = 0;
    if (elapsed < 60 || rate <= 0) { state.lastSeen = Date.now(); return; }

    // Офлайн-доход: max 2 часа, коэффициент 50% от пассивного дохода
    const gain = Math.floor(rate * elapsed * 0.5);
    if (gain < 1) { state.lastSeen = Date.now(); return; }

    offlineGain = gain;
    const mins = Math.floor(elapsed / 60);
    $('offlineAmount').innerHTML = '+' + fmt(gain) + ' ' + curItem();
    $('offlineTime').textContent = 'За ' + (mins >= 60 ? Math.floor(mins / 60) + ' ч ' + (mins % 60) + ' мин' : mins + ' мин');
    const dbl = $('btnOfflineDouble');
    if (dbl) {
      dbl.classList.toggle('hidden', (state.pearls || 0) < 1);
      dbl.onclick = () => {
        if ((state.pearls || 0) < 1) return;
        state.pearls -= 1;
        offlineGain *= 2;
        $('offlineAmount').innerHTML = '+' + fmt(offlineGain) + ' ' + curItem() + ' (x2!)';
        dbl.classList.add('hidden');
        if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred('success');
      };
    }
    $('offlineModal').classList.remove('hidden');

    $('btnOfflineOk').onclick = () => {
      $('offlineModal').classList.add('hidden');
      earnOre(offlineGain);
      logLocalTx('daily', 'Офлайн-добыча авто-шахт', offlineGain);
      offlineGain = 0;
      save();
      renderAll();
    };
  }

  // ---------- Навигация ----------
  function setupNav() {
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!btn.dataset.screen) return; // кнопки без экрана (напр. история)
        document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
        btn.classList.add('active');
        $('screen-' + btn.dataset.screen).classList.add('active');
        // Скрываем летящие цифры/частицы мгновенно — даже если они ещё
        // не успели самоудалиться (до 950мс)
        document.querySelectorAll('.float-num, .pxp').forEach((el) => el.remove());
        if (btn.dataset.screen === 'upgrades') renderUpgrades();
        if (btn.dataset.screen === 'tasks') renderTasks();
        if (btn.dataset.screen === 'friends') renderFriends();
        if (btn.dataset.screen === 'market' && window.MineTapEconomy) MineTapEconomy.renderMarket();
        if (btn.dataset.screen === 'boss' && window.MineTapSocial && MineTapSocial.renderBossTab) MineTapSocial.renderBossTab();
        if (tg && tg.HapticFeedback) tg.HapticFeedback.impactOccurred('light');
      });
    });
  }

  // ---------- Звук ----------
  function setupSound() {
    $('btnSound').addEventListener('click', () => {
      soundOn = !soundOn;
      if (soundOn) { ensureAudio(); playPick(); }
      renderHeader();
      save();
    });
  }

  // ---------- Игровой цикл ----------
  let lastTick = Date.now();
  let lastSave = Date.now();

  function gameLoop() {
    const now = Date.now();
    const dt = (now - lastTick) / 1000;
    lastTick = now;

    const rate = passivePerSec();
    if (rate > 0) {
      const gain = rate * dt;
      state.balance += gain;
      if (!syncOreMissing) pendingOreDelta += gain; // пассив — тоже в delta-очередь
    }

    renderHeader();

    // try/catch: исключение в mechanics не должно убивать rAF-цикл навсегда
    // (иначе таймеры/рендер замерзают до перезагрузки)
    if (window.MineTapMechanics) {
      try { MineTapMechanics.tick(dt, now); }
      catch (e) { console.warn('[mechanics] tick:', e); }
    }

    if (now - lastSave > 5000) {
      lastSave = now;
      save();
    }
    requestAnimationFrame(gameLoop);
  }

  // При возврате во вкладку подтягиваем актуальный баланс из Supabase —
  // серверные начисления (переводы, чеки, рефералка) важнее локального кэша.
  // adoptServerBalance сохраняет несинхронизированную дельту поверх.
  let lastBalRefresh = 0;
  async function refreshBalanceFromServer() {
    if (!sb || tgId == null) return;
    const now = Date.now();
    if (now - lastBalRefresh < 10000) return;
    lastBalRefresh = now;
    try {
      if (pendingSpends.size) await Promise.allSettled([...pendingSpends]);
      const { data } = await sb.from('players').select('balance').eq('tg_id', tgId).maybeSingle();
      if (data && typeof data.balance === 'number') {
        adoptServerBalance(data.balance);
        renderHeader();
      }
    } catch (e) { /* офлайн — остаёмся на локальном балансе */ }
  }

  window.addEventListener('beforeunload', dbUpsertKeepalive);
  window.addEventListener('pagehide', dbUpsertKeepalive);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) dbUpsertKeepalive();
    else { state.lastSeen = Date.now(); refreshBalanceFromServer(); }
  });

  // ---------- Старт ----------
  function renderAll() {
    renderHeader();
    renderEnergy();
    renderUpgrades();
    renderTasks();
    renderFriends();
    if (window.MineTapMechanics) window.MineTapMechanics.refresh();
    if (window.MineTapEconomy && window.MineTapEconomy.renderMarket) window.MineTapEconomy.renderMarket();
  }

  // ---------- Ежедневные квесты (v16) ----------
  function ensureQuestsDay() {
    const today = todayKey();
    if (!state.quests || state.quests.day !== today) {
      state.quests = { day: today, blocks: 0, rainbow: 0, transfers: 0, claimed: {} };
    }
    if (!state.quests.claimed || typeof state.quests.claimed !== 'object') state.quests.claimed = {};
    return state.quests;
  }

  // Вызывается из mechanics.js при каждом сломе блока
  function onBlockBroken(info) {
    const q = ensureQuestsDay();
    q.blocks++;
    if (info && info.rainbow) q.rainbow++;
  }

  // Пиксельная SVG-иконка Эндер-пёрла (замена эмодзи 🟣)
  function pearlIcon(size) {
    const s = size || 14;
    // Настоящая текстура предмета Ender Pearl из Minecraft 1.20.4
    return '<img class="pearl-icon" src="assets/items/ender_pearl.png" width="' + s + '" height="' + s + '" alt="" draggable="false">';
  }

  // ---------- Общий контекст для модулей (mechanics/economy/social) ----------
  window.MineTap = {
    state, $, fmt, LEAGUES, UPGRADES, PICKAXE_COSTS, PICKAXE_DMG, PICKAXE_NAMES,
    leagueIndex, leagueFromBalance, curLeague, curItem,
    league: curLeague, // алиас для mechanics.js
    getBoosts, applyBoost, earnOre, spendBalance, adoptServerBalance, flushOreDelta,
    showToast, save, dbUpsert, renderAll, renderHeader, renderEnergy, renderLeague,
    renderUpgrades, renderTasks, renderFriends,
    logLocalTx, logRemoteTx, escapeHtml, todayKey, dailyInfo,
    upgradeLevel, upgradeCost, passivePerSec, passivePerHour, manualReward, starMult,
    tapPower,
    onBlockBroken, ensureQuestsDay, refreshReferrals,
    sb, get tgId() { return tgId; }, playerName,
    SUPABASE_URL, SUPABASE_ANON_KEY, BOT_USERNAME,
    haptic: (type) => { if (tg && tg.HapticFeedback) tg.HapticFeedback.impactOccurred(type || 'light'); },
    itemIcon: () => curItem(),
    pearlIcon: pearlIcon,
  };

  load();
  setupNav();
  setupFriends();
  setupSound();
  setupGate();
  setupHistory();
  setupChecks();

  // Инициализация модулей v16 (подключены в index.html перед app.js)
  try {
    if (window.MineTapMechanics) MineTapMechanics.init(window.MineTap);
    if (window.MineTapEconomy) MineTapEconomy.init(window.MineTap);
    if (window.MineTapSocial) MineTapSocial.init(window.MineTap);
  } catch (e) { console.warn('[modules] init failed', e); }

  // ---------- Автообновление ----------
  // Telegram WebView агрессивно кэширует index.html: раз в минуту
  // запрашиваем свежую страницу (cache:'reload' обходит HTTP-кэш) и,
  // если на сервере новее ?v= — перезагружаемся. Защита от цикла
  // перезагрузок при частичном деплое — не чаще раза в 60с.
  function appAssetVersion() {
    // точное совпадение '/app.js' — 'telegram-web-app.js' тоже содержит 'app.js'
    const scripts = document.querySelectorAll('script[src]');
    for (let i = 0; i < scripts.length; i++) {
      const src = scripts[i].src || '';
      if (src.indexOf('/app.js') < 0) continue;
      const m = src.match(/[?&]v=(\d+)/);
      if (m) return parseInt(m[1], 10);
    }
    return 0;
  }
  function checkForUpdate() {
    try {
      const last = parseInt(sessionStorage.getItem('mt_update_reload') || '0', 10);
      if (Date.now() - last < 60000) return;
      fetch('index.html', { cache: 'reload' }).then(function (r) { return r.text(); }).then(function (html) {
        const m = html.match(/app\.js\?v=(\d+)/);
        if (m && parseInt(m[1], 10) > appAssetVersion()) {
          sessionStorage.setItem('mt_update_reload', String(Date.now()));
          location.reload();
        }
      }).catch(function () { /* офлайн — игнорируем */ });
    } catch (e) { /* sessionStorage может быть недоступен */ }
  }
  setTimeout(checkForUpdate, 8000);
  setInterval(checkForUpdate, 60000);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) checkForUpdate();
  });

  // Ждём профиль из облака (макс. 8 сек), затем офлайн-доход и старт
  Promise.race([initCloud(), new Promise((r) => setTimeout(r, 8000))]).then(() => {
    checkSubscription(); // гейт: подписка на канал
    claimCheckFromStart(); // deep-link: chk_xxxx
    applyOfflineEarnings();
    renderAll();
    requestAnimationFrame(gameLoop);
    // Delta-синк руды: каждые 300мс сливаем накопленную дельту в Supabase
    setInterval(() => {
      if (pendingOreDelta >= 1) flushOreDelta();
    }, 300);
  });
})();
