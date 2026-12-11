/* ===== MineTap Social: приглашённые, босс-рейд =====
 * Подключается в index.html ПЕРЕД app.js. app.js вызывает
 * MineTapSocial.init(ctx), renderFriendsExtra(). ctx = window.MineTap.
 */
window.MineTapSocial = (function () {
  'use strict';

  let ctx = null;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => (ctx.escapeHtml ? ctx.escapeHtml(s) : String(s));
  const toast = (m) => ctx.showToast(m);
  const haptic = (t) => { if (ctx.haptic) ctx.haptic(t); };

  const BOSS_MAX_HP = 10000000;
  const BOSS_PRIZE = 25000000;

  let bossInfo = null;    // кэш босс-рейда
  let invitedList = [];

  // ---------- Дневной цикл босса (reset строго в 00:00 серверных суток) ----------
  // Единый стандарт — raid_date в boss_raids = UTC-дата (YYYY-MM-DD),
  // тот же ключ использует loadBoss. Босс «побеждён» до смены этой даты.
  function raidTodayKey() { return new Date().toISOString().slice(0, 10); }
  function msToNextRaidReset() {
    const now = new Date();
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) - now.getTime();
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function fmtCountdown(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return pad2(Math.floor(s / 3600)) + ':' + pad2(Math.floor((s % 3600) / 60)) + ':' + pad2(s % 60);
  }
  function bossSt() {
    const st = ctx.state;
    if (!st.boss) st.boss = { hp: BOSS_MAX_HP, myDamage: 0, defeatedRaidDate: '', rewardRaidDate: '' };
    if (st.boss.defeatedRaidDate === undefined) st.boss.defeatedRaidDate = '';
    if (st.boss.rewardRaidDate === undefined) st.boss.rewardRaidDate = '';
    return st.boss;
  }
  function isBossDefeated() {
    const st = bossSt();
    if (st.defeatedRaidDate && st.defeatedRaidDate === raidTodayKey()) return true;
    // Серверный HP = 0 для сегодняшнего рейда — побеждён даже без локального флага.
    // Но только когда весь накопленный урон уже ушёл на сервер: hp_left
    // оптимистично уменьшается каждым тапом и может достичь 0 раньше
    // реальной смерти (буфер 1.5с) — иначе ложный флаг блокировал бы тапы.
    const info = bossInfo;
    if (info && !bossAwaitingHp && bossDamageBuffer <= 0) {
      const rdate = info.raid_date || raidTodayKey();
      const hpLeft = info.hp_left !== undefined ? info.hp_left : info.hp;
      if (rdate === raidTodayKey() && typeof hpLeft === 'number' && hpLeft <= 0) return true;
    }
    return false;
  }
  // Синхронизация состояния босса — единая точка правды.
  // Вызывается при загрузке (init), открытии вкладки, каждом тике
  // (переход через 00:00) и после загрузки рейда с сервера.
  function syncBossState() {
    const st = bossSt();
    const today = raidTodayKey();
    // 1) Наступил новый день — сбрасываем флаги и HP
    if ((st.defeatedRaidDate && st.defeatedRaidDate !== today) ||
        (st.rewardRaidDate && st.rewardRaidDate !== today)) {
      st.defeatedRaidDate = '';
      st.rewardRaidDate = '';
      st.hp = BOSS_MAX_HP;
      bossInfo = null;
      ctx.save();
      if (ctx.dbUpsert) ctx.dbUpsert();
      loadBoss().then(() => { syncBossState(); updateBossHud(); });
      return;
    }
    // 2) Серковая правда: свежий рейд сегодня с hp>0 — висящий флаг снимаем,
    //    иначе заблокированные тапы при живом боссе (рассинхрон)
    const info = bossInfo;
    if (info && (info.raid_date || today) === today) {
      const hpLeft = info.hp_left !== undefined ? info.hp_left : info.hp;
      if (typeof hpLeft === 'number' && hpLeft > 0 && st.defeatedRaidDate === today) {
        st.defeatedRaidDate = '';
        ctx.save();
      }
    }
    // 3) Консистентность HP: побеждён → 0 (полоска не должна быть полной),
    //    жив → гарантированно положительный запас
    if (isBossDefeated()) st.hp = 0;
    else if (!(st.hp > 0)) st.hp = BOSS_MAX_HP;
  }
  let bossTickInt = null;
  function bossTick() {
    syncBossState();
    updateBossTimer();
  }
  function ensureBossTick() {
    if (!bossTickInt) bossTickInt = setInterval(bossTick, 1000);
  }

  // ---------- Награда за победу ----------
  function bossRewardShare() {
    const info = bossInfo;
    const max = info && info.max_hp ? info.max_hp : BOSS_MAX_HP;
    const mine = (info && info.my_damage) || bossSt().myDamage || 0;
    return max > 0 ? mine / max : 0;
  }
  function bossPearlPrize() {
    // Место в топ-3 по raid-таблице, иначе — по доле урона (как в призовом фонде)
    const top = (bossInfo && bossInfo.top3) || [];
    for (let i = 0; i < top.length; i++) {
      const t = top[i];
      if ((ctx.tgId != null && t.tg_id === ctx.tgId) ||
          (ctx.playerName && t.name === ctx.playerName)) {
        return i === 0 ? 5 : i === 1 ? 3 : 2;
      }
    }
    const share = bossRewardShare();
    return share >= 0.01 ? 1 : 0;
  }
  function grantBossReward() {
    const st = bossSt();
    const key = raidTodayKey();
    if (st.rewardRaidDate === key) return null; // уже выдана — защита от дабла
    st.rewardRaidDate = key;
    // Награда: руда (15–25% прогресса текущей лиги, фолбэк — 15–25 блоков
    // тира) + пёрлы 2–5 + мега-буст x3 (5 мин)
    const bal = ctx.state.balance || 0;
    const li = ctx.leagueIndex ? ctx.leagueIndex() : 0;
    const lMin = (ctx.LEAGUES && ctx.LEAGUES[li] && ctx.LEAGUES[li].min) || 0;
    const progress = Math.max(0, bal - lMin);
    const mr = Math.max(1, Math.floor(ctx.manualReward ? ctx.manualReward() : 1));
    const oreAmt = progress > 0
      ? Math.floor(progress * (0.15 + Math.random() * 0.10))
      : Math.floor(mr * (15 + Math.random() * 10));
    const pearls = Math.min(5, 2 + bossPearlPrize());
    const st2 = ctx.state;
    st2.boosts = st2.boosts || {};
    st2.boosts.allUntil = Date.now() + 5 * 60000; // x3 Всё на 5 минут
    st2.pearls = (st2.pearls || 0) + pearls;
    if (oreAmt > 0) ctx.earnOre(oreAmt);
    const desc = 'Победа над боссом: +' + ctx.fmt(oreAmt) + ' руды + ' + pearls + ' 🟣 + Мега-буст x3 (5 мин)';
    if (ctx.logLocalTx) ctx.logLocalTx('boss', desc, oreAmt);
    if (ctx.logRemoteTx) ctx.logRemoteTx('boss', desc, oreAmt);
    ctx.save();
    if (ctx.dbUpsert) ctx.dbUpsert();
    return { ore: oreAmt, pearls: pearls, boost: 'x3 Всё (5 мин)' };
  }

  // Модалка выпадения награды — в стиле сцены открытия сундука
  function showBossVictory(reward) {
    const old = $('bossLootOverlay');
    if (old) old.remove();
    const overlay = document.createElement('div');
    overlay.className = 'anim-overlay';
    overlay.id = 'bossLootOverlay';
    const pearlIcon = ctx.pearlIcon ? ctx.pearlIcon(20) : '🟣';
    const oreImg = ctx.curLeague && ctx.curLeague().ore
      ? '<img src="' + ctx.curLeague().ore + '" alt="" style="width:52px;height:52px">' : '💰';
    const parts = [];
    if (reward.ore) parts.push('+' + ctx.fmt(reward.ore) + ' руды');
    if (reward.boost) parts.push('💎 ' + reward.boost);
    if (reward.pearls) parts.push('+' + reward.pearls + ' ' + pearlIcon + ' пёрл' + (reward.pearls > 1 ? 'ов' : ''));
    overlay.innerHTML =
      '<div class="rx-result boss-loot">' +
        '<div class="rx-ico-big">' + oreImg + '</div>' +
        '<div class="rx-label">🏆 БОСС ПОВЕРЖЕН!</div>' +
        '<div class="boss-loot-desc">' + parts.join(' • ') + '</div>' +
        '<button class="btn btn-primary" id="bossLootClaim">ЗАБРАТЬ</button>' +
      '</div>';
    document.body.appendChild(overlay);
    if (ctx.haptic) ctx.haptic('success');
    const close = () => overlay.remove();
    overlay.querySelector('#bossLootClaim').addEventListener('click', close);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    setTimeout(close, 6000);
  }

  function onBossDefeated() {
    const st = bossSt();
    const key = raidTodayKey();
    st.defeatedRaidDate = key;
    ctx.save();
    if (ctx.dbUpsert) ctx.dbUpsert();
    bossDamageBuffer = 0;
    updateBossHud();
    const reward = grantBossReward();
    if (reward) showBossVictory(reward);
    else updateBossTimer();
  }

  // ---------- Таймер «до нового босса» ----------
  function updateBossTimer() {
    const el = $('bossTimer');
    if (!el) return;
    if (isBossDefeated()) {
      el.classList.remove('hidden');
      el.textContent = '✅ Босс повержен! До нового босса: ' + fmtCountdown(msToNextRaidReset());
    } else {
      el.classList.add('hidden');
      el.textContent = '';
    }
  }

  // ---------- Приглашённые друзья ----------
  async function loadInvited() {
    if (!ctx.sb || ctx.tgId == null) return;
    try {
      const { data, error } = await ctx.sb.from('players')
        .select('tg_id, first_name, username, balance, last_seen, created_at')
        .eq('referred_by', ctx.tgId)
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) { console.warn('[social] invited:', error.message); return; }
      invitedList = data || [];
    } catch (e) { /* ignore */ }
  }

  function invitedStatus(p) {
    // ✅ если друг активен (есть баланс или заходил недавно), иначе ⏳
    const active = (Number(p.balance) || 0) > 0 ||
      (p.last_seen && Date.now() - new Date(p.last_seen).getTime() < 7 * 86400000);
    return active ? '✅ +' + (ctx.pearlIcon ? ctx.pearlIcon(12) : '🟣') + ' 3' : '⏳ Ожидает подписки на канал';
  }

  function renderInvited(container) {
    container.innerHTML = '';
    if (!invitedList.length) {
      container.innerHTML = '<div class="card-desc" style="text-align:center;padding:10px">Пока никого не пригласил — скопируй ссылку выше!</div>';
      return;
    }
    for (const p of invitedList) {
      const name = p.first_name || (p.username ? '@' + p.username : 'Шахтёр #' + String(p.tg_id).slice(-4));
      const card = document.createElement('div');
      card.className = 'card lb-row';
      card.innerHTML =
        '<div class="lb-avatar">' + esc((name || '?').trim().charAt(0).toUpperCase() || '?') + '</div>' +
        '<div class="lb-name">' + esc(name) + '</div>' +
        '<div class="invited-status">' + invitedStatus(p) + '</div>';
      container.appendChild(card);
    }
  }

  // ---------- Босс-рейд ----------
  async function loadBoss() {
    if (!ctx.sb) return null;
    try {
      const today = new Date().toISOString().slice(0, 10);
      const { data, error } = await ctx.sb.from('boss_raids')
        .select('*').eq('raid_date', today).maybeSingle();
      if (!error && data) { bossInfo = data; return data; }
    } catch (e) { /* таблицы может не быть */ }
    return null;
  }

  async function hitBoss(damage, btn) {
    if (isBossDefeated()) { toast('Босс уже повержен! Возвращайся после 00:00'); return; }
    if (!ctx.sb || ctx.tgId == null) {
      // Локальный фолбэк — босс хранится в state.boss
      const st = ctx.state.boss;
      st.myDamage = (st.myDamage || 0) + damage;
      st.hp = Math.max(0, (st.hp || BOSS_MAX_HP) - damage);
      ctx.save();
      renderBossModal();
      if (st.hp <= 0) onBossDefeated();
      return;
    }
    btn.disabled = true;
    try {
      const { data, error } = await ctx.sb.rpc('deal_boss_damage', {
        p_user_id: ctx.tgId, p_damage: damage,
      });
      // Успех = нет error и нет явного отказа (ok:false/success:false/error).
      // data=null — RPC без return всё равно закоммитил урон.
      const bossRejected = !!(data && (data.ok === false || data.success === false ||
        (typeof data.error === 'string' && data.error)));
      if (!error && !bossRejected) {
        bossInfo = data || bossInfo;
        ctx.state.boss.myDamage = (data && data.my_damage) || ctx.state.boss.myDamage;
        ctx.logLocalTx('boss', 'Урон по Обсидиановому Монолиту', 0);
        renderBossModal();
        haptic('light');
        const hpLeft = data && (data.hp_left !== undefined ? data.hp_left : data.hp);
        if (typeof hpLeft === 'number' && hpLeft <= 0) onBossDefeated();
      } else toast((data && data.error) || 'Удар не прошёл');
    } finally { btn.disabled = false; }
  }

  function renderBossModal() {
    const modal = $('bossModal');
    if (!modal) return;
    const info = bossInfo;
    const hp = info ? (info.hp_left !== undefined ? info.hp_left : info.hp) : (ctx.state.boss.hp || BOSS_MAX_HP);
    const max = info ? (info.max_hp || BOSS_MAX_HP) : BOSS_MAX_HP;
    const pct = Math.max(0, Math.min(100, (hp / max) * 100));
    const myDmg = info ? (info.my_damage || ctx.state.boss.myDamage || 0) : (ctx.state.boss.myDamage || 0);
    const top = info && info.top3 ? info.top3 : [];
    const pickTier = ctx.state.pickaxeTier || 1;
    const baseDmg = (ctx.PICKAXE_DMG && ctx.PICKAXE_DMG[pickTier]) || ctx.curLeague().pickDmg || 1;
    const dmg = Math.max(1, Math.round(baseDmg * (1 + 0.2 * ctx.upgradeLevel('sharpness'))));

    modal.querySelector('#bossHpFill').style.width = pct.toFixed(1) + '%';
    modal.querySelector('#bossHpText').textContent = ctx.fmt(hp) + ' / ' + ctx.fmt(max) + ' HP';
    modal.querySelector('#bossMyDamage').textContent = 'Твой урон: ' + ctx.fmt(myDmg);
    modal.querySelector('#bossHitDmg').textContent = 'Урон кирки: ' + ctx.fmt(dmg);
    const topEl = modal.querySelector('#bossTop');
    if (topEl) {
      topEl.innerHTML = top.length
        ? top.map((t, i) => '<div class="boss-top-row"><span>' + ['🥇', '🥈', '🥉'][i] + ' ' + esc(t.name || 'Шахтёр') + '</span><b>' + ctx.fmt(t.damage) + '</b></div>').join('')
        : '<div class="card-desc">Топ-3 появится после первых ударов</div>';
    }
    const btn = modal.querySelector('#btnBossHit');
    if (btn) btn.onclick = () => hitBoss(dmg, btn);
  }

  function openBoss() {
    const modal = $('bossModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    loadBoss().then(() => renderBossModal());
    haptic('light');
  }

  function closeBoss() { const m = $('bossModal'); if (m) m.classList.add('hidden'); }

  // ---------- Вкладка «Босс» (v37) ----------
  const BOSS_TAB_HP_FALLBACK = 10000000;
  let bossDamageBuffer = 0;
  let bossFlushTimer = null;
  let bossBound = false;
  let bossAwaitingHp = false; // RPC deal_boss_damage в полёте — hp_left ещё не финален

  // 16×16 пиксельная текстура Плачущего обсидиана в стиле Minecraft
  function drawBossTexture() {
    const cv = $('bossCanvas');
    if (!cv || !cv.getContext) return;
    const g = cv.getContext('2d');
    const px = [
      '#0b0714', '#160e29', '#241642', '#382066',
      '#9333ea', '#c084fc', '#e879f9', '#1c1030',
    ];
    // детерминированный «шум» — стабильная текстура
    let seed = 1337;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const border = x === 0 || y === 0 || x === 15 || y === 15;
        const r = rnd();
        let c;
        if (border) c = '#0b0714';
        else if (r < 0.10) c = px[4 + Math.floor(rnd() * 3)];        // аметистовые вкрапления
        else if (r < 0.16) c = px[3];                               // светлые грани
        else if (r < 0.55) c = px[1 + Math.floor(rnd() * 2)];       // основной камень
        else c = px[0 + Math.floor(rnd() * 2)];                     // тёмные пустоты
        g.fillStyle = c;
        g.fillRect(x, y, 1, 1);
      }
    }
    // «слёзы» плачущего обсидиана — вертикальные пурпурные потёки
    const tears = [[3, 2], [7, 1], [11, 4], [13, 8], [5, 9], [9, 12], [2, 12], [14, 13]];
    tears.forEach((t, i) => {
      const len = 2 + (i % 3);
      for (let k = 0; k < len; k++) {
        g.fillStyle = k === 0 ? '#e879f9' : (k === 1 ? '#c084fc' : '#9333ea');
        g.fillRect(t[0], t[1] + k, 1, 1);
      }
    });
  }

  function bossPickaxeDmg() {
    const pickTier = ctx.state.pickaxeTier || 1;
    const baseDmg = (ctx.PICKAXE_DMG && ctx.PICKAXE_DMG[pickTier]) || (ctx.curLeague && ctx.curLeague().pickDmg) || 1;
    return Math.max(1, Math.round(baseDmg * (1 + 0.2 * ctx.upgradeLevel('sharpness'))));
  }

  function bossHpInfo() {
    const info = bossInfo;
    const hp = info ? (info.hp_left !== undefined ? info.hp_left : info.hp) : (ctx.state.boss && ctx.state.boss.hp) || BOSS_TAB_HP_FALLBACK;
    const max = info ? (info.max_hp || BOSS_TAB_HP_FALLBACK) : BOSS_TAB_HP_FALLBACK;
    return { hp: Math.max(0, hp), max: max || BOSS_TAB_HP_FALLBACK };
  }

  function renderBossTab() {
    const block = $('bossBlock');
    if (!block) return;
    drawBossTexture();
    const pick = $('bossPick');
    if (pick) {
      // Кирка игрока в руке
      const tier = ctx.state.pickaxeTier || 1;
      const skin = (ctx.state.ownedSkins && ctx.state.ownedSkins.equippedPick) || null;
      pick.innerHTML = pickaxeImgFor(tier, skin);
    }
    updateBossHud();
    ensureBossTick();
    syncBossState();
    updateBossTimer();
    if (!bossBound) {
      bossBound = true;
      block.addEventListener('pointerdown', onBossTap);
      if (!bossFlushTimer) bossFlushTimer = setInterval(flushBossDamage, 1500);
    }
    loadBoss().then(() => { syncBossState(); updateBossHud(); });
  }

  function pickaxeImgFor(tier, skin) {
    // используем тот же выбор текстуры, что и mechanics.js
    const tex = (skin && skin.slug) ? skin.slug : ['wooden', 'stone', 'iron', 'golden', 'diamond', 'netherite'][Math.min(5, (tier || 1) - 1)];
    return '<img src="assets/pickaxes/' + tex + '.png" alt="" draggable="false">';
  }

  function updateBossHud() {
    const { hp, max } = bossHpInfo();
    const pct = Math.max(0, Math.min(100, (hp / max) * 100));
    const fill = $('bossHpFill');
    const txt = $('bossHpText');
    if (fill) {
      fill.style.width = pct.toFixed(1) + '%';
      fill.className = 'block-hp-fill ' + (pct > 50 ? 'hp-high' : pct >= 20 ? 'hp-mid' : 'hp-low');
    }
    if (txt) {
      if (isBossDefeated()) txt.textContent = '💀 ПОВЕРЖЕН';
      else txt.textContent = '❤️ ' + ctx.fmt(hp) + ' / ' + ctx.fmt(max) + ' HP';
    }
    // Побеждённый босс — без ударов, трещин и свечения
    const defeated = isBossDefeated();
    const bossBlockEl = $('bossBlock');
    if (bossBlockEl) bossBlockEl.classList.toggle('boss-dead', defeated);
    const myDmg = (bossInfo && bossInfo.my_damage) || (ctx.state.boss && ctx.state.boss.myDamage) || 0;
    const dmgEl = $('bossMyDmg');
    if (dmgEl) dmgEl.textContent = 'Твой урон: ' + ctx.fmt(myDmg);
    const pctEl = $('bossMyPct');
    if (pctEl) pctEl.textContent = (max ? ((myDmg / max) * 100).toFixed(2) : '0') + '% от HP босса';
    // трещины по оставшемуся HP
    const crack = $('bossCrack');
    if (crack) {
      const stage = Math.min(9, Math.max(0, Math.floor((1 - pct / 100) * 10)));
      crack.style.backgroundImage = 'url(assets/cracks/stage_' + stage + '.png)';
      crack.style.opacity = (pct < 100 && !defeated) ? '0.85' : '0';
    }
    const topEl = $('bossTop3');
    if (topEl) {
      const top = (bossInfo && bossInfo.top3) || [];
      topEl.innerHTML = top.length
        ? top.map((t, i) => '<div class="boss-top-row"><span>' + ['🥇', '🥈', '🥉'][i] + ' ' + esc(t.name || 'Шахтёр') + '</span><b>' + ctx.fmt(t.damage) + '</b></div>').join('')
        : '<div class="card-desc">Топ-3 появится после первых ударов</div>';
    }
    updateBossTimer();
  }

  const BOSS_PIXELS = ['#9333ea', '#c084fc', '#e879f9', '#7c3aed', '#d8b4fe'];
  function spawnBossPixels(x, y) {
    const wrap = document.querySelector('#screen-boss .ore-wrap') || $('bossBlock');
    if (!wrap) return;
    for (let i = 0; i < 8; i++) {
      const p = document.createElement('div');
      p.className = 'pxp';
      const s = 4 + Math.floor(Math.random() * 5);
      p.style.cssText = 'position:absolute;left:' + x + 'px;top:' + y + 'px;width:' + s + 'px;height:' + s + 'px;' +
        'background:' + BOSS_PIXELS[i % BOSS_PIXELS.length] + ';z-index:30;pointer-events:none;';
      wrap.appendChild(p);
      const dx = (Math.random() - 0.5) * 90;
      const dy = -30 - Math.random() * 60;
      p.animate([
        { transform: 'translate(0,0)', opacity: 1 },
        { transform: 'translate(' + dx + 'px,' + (dy + 60) + 'px)', opacity: 0 },
      ], { duration: 550 + Math.random() * 250, easing: 'cubic-bezier(.2,.7,.3,1)' }).onfinish = () => p.remove();
    }
  }

  function bossFloatNum(x, y, text) {
    const wrap = document.querySelector('#screen-boss .ore-wrap') || $('bossBlock');
    if (!wrap) return;
    const f = document.createElement('div');
    f.className = 'float-num';
    f.textContent = text;
    f.style.cssText = 'position:absolute;left:' + x + 'px;top:' + y + 'px;z-index:31;pointer-events:none;color:#e879f9;';
    wrap.appendChild(f);
    f.animate([{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(-46px)', opacity: 0 }],
      { duration: 800, easing: 'ease-out' }).onfinish = () => f.remove();
  }

  function swingBossPickaxe() {
    const pick = $('bossPick');
    if (!pick) return;
    pick.animate([
      { transform: 'rotate(0deg)' },
      { transform: 'rotate(-38deg)' },
      { transform: 'rotate(14deg)' },
      { transform: 'rotate(0deg)' },
    ], { duration: 220, easing: 'ease-out' });
  }

  function onBossTap(e) {
    if (isBossDefeated()) { e.preventDefault(); return; } // урон остановлен — только статус победы
    const block = $('bossBlock');
    if (!block) return;
    const r = block.getBoundingClientRect();
    const x = (e.clientX || r.left + r.width / 2) - r.left;
    const y = (e.clientY || r.top + r.height / 2) - r.top;
    const dmg = bossPickaxeDmg();
    bossDamageBuffer += dmg;
    swingBossPickaxe();
    spawnBossPixels(x, y);
    bossFloatNum(x, y - 8, '-' + ctx.fmt(dmg));
    // оптимистичное локальное списание HP для мгновенного отклика
    if (bossInfo && typeof bossInfo.hp_left === 'number') bossInfo.hp_left = Math.max(0, bossInfo.hp_left - dmg);
    else if (ctx.state.boss) ctx.state.boss.hp = Math.max(0, (ctx.state.boss.hp || BOSS_TAB_HP_FALLBACK) - dmg);
    if (ctx.state.boss) ctx.state.boss.myDamage = (ctx.state.boss.myDamage || 0) + dmg;
    updateBossHud();
    if (ctx.haptic) ctx.haptic('light');
    e.preventDefault();
    // Победу фиксируем только по серверному HP (flush/loadBoss) — локальное
    // оптимистичное hp_left может достичь 0 раньше реальной смерти босса
    // и поставить ложный defeated-флаг на весь день. Локальный фолбэк
    // (без Supabase) — там state.boss.hp и есть истина.
    if ((!ctx.sb || ctx.tgId == null) && ctx.state.boss && ctx.state.boss.hp <= 0) {
      onBossDefeated();
    }
  }

  async function flushBossDamage() {
    const dmg = bossDamageBuffer;
    if (dmg <= 0) return;
    if (!ctx.sb || ctx.tgId == null) { bossDamageBuffer = 0; return; }
    bossDamageBuffer = 0;
    bossAwaitingHp = true;
    try {
      const { data, error } = await ctx.sb.rpc('deal_boss_damage', {
        p_user_id: Number(ctx.tgId),
        p_damage: dmg,
      });
      const bossRejected = !!(data && (data.ok === false || data.success === false ||
        (typeof data.error === 'string' && data.error)));
      if (!error && !bossRejected) {
        if (data) bossInfo = data;
        if (ctx.state.boss && data && data.my_damage) ctx.state.boss.myDamage = data.my_damage;
        syncBossState();
        updateBossHud();
        const hpLeft = data && (data.hp_left !== undefined ? data.hp_left : data.hp);
        if (typeof hpLeft === 'number' && hpLeft <= 0) onBossDefeated();
      } else {
        bossDamageBuffer += dmg; // вернём в буфер при ошибке
      }
    } catch (e) {
      bossDamageBuffer += dmg;
    } finally {
      bossAwaitingHp = false;
      updateBossHud(); // hp_left=0 локально мог мигнуть «побеждён» — вернуть правду
    }
  }

  // Принудительная перезагрузка списка приглашённых с сервера —
  // вызывается при каждом открытии вкладки «Игроки» (без троттлинга)
  async function refreshInvitedNow() {
    await loadInvited();
    const inv = $('invitedList');
    if (inv) renderInvited(inv);
  }

  // ---------- Рендер блока «Игроки» ----------
  let lastSocialLoad = 0;
  async function renderFriendsExtra() {
    // Не дёргаем сеть на каждый renderAll — троттлинг 15 сек
    const now = Date.now();
    if (now - lastSocialLoad > 15000) {
      lastSocialLoad = now;
      await loadInvited();
    }
    const inv = $('invitedList');
    if (inv) renderInvited(inv);
    const refBtn = $('btnRefreshRefs');
    if (refBtn && !refBtn._bound) {
      refBtn._bound = true;
      refBtn.addEventListener('click', async () => {
        haptic('light');
        await loadInvited();
        if (inv) renderInvited(inv);
        if (ctx.refreshReferrals) ctx.refreshReferrals();
        toast('🔄 Список рефералов обновлён');
      });
    }
    const bossBtn = $('btnBossOpen');
    if (bossBtn && !bossBtn._bound) {
      bossBtn._bound = true;
      bossBtn.addEventListener('click', openBoss);
    }
    const bossClose = $('btnBossClose');
    if (bossClose && !bossClose._bound) {
      bossClose._bound = true;
      bossClose.addEventListener('click', closeBoss);
    }
    const bossModal = $('bossModal');
    if (bossModal && !bossModal._bound) {
      bossModal._bound = true;
      bossModal.addEventListener('click', (e) => { if (e.target === bossModal) closeBoss(); });
    }
  }

  function init(c) {
    ctx = c;
    syncBossState(); // единая синхронизация при загрузке игры
  }

  return {
    init: init,
    renderFriendsExtra: renderFriendsExtra,
    refreshInvitedNow: refreshInvitedNow,
    openBoss: openBoss,
    renderBossTab: renderBossTab,
  };
})();
