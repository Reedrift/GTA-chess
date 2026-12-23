import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ACHIEVEMENTS } from './achievements.mjs';
import {
  CARDS,
  FREE_CARD_IDS,
  GACHA_PITY_RARE,
  GACHA_PITY_SR,
  GACHA_PITY_SSR,
  GACHA_SINGLE_PRICE,
  GACHA_TEN_PRICE,
  getCard,
  getProp,
  PROPS,
  rollSingleGacha
} from './jujutsu.mjs';

export const INITIAL_COINS = 100;
export const DAILY_CHECKIN_COINS = 10;
export const STREAK_7_BONUS_COINS = 30; // Day 7 total = 40 coins
export const DAILY_PVP_COIN_CAP = 50;
export const DAILY_SAME_OPP_LIMIT = 3;
export const MIN_REWARD_PLIES = 16;
export const MAX_CUSTOM_EMOTE_BYTES = 512 * 1024; // 512 KiB
export const MAX_CUSTOM_EMOTE_SLOTS = 20;
const CUSTOM_EMOTE_SLOT_PRICE = 50;
export const CHALLENGE_ENTRY_FEE = 2;
export const CHALLENGE_WIN_BONUS = 10;
export const CHALLENGE_DEFENDER_HOLD_BONUS = 5;
export const DAILY_CHALLENGE_BONUS_CAP = 30;
export const VALID_WAGERS = Object.freeze([0, 5, 10, 20]);

export function detectEmoteImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12 || buf.length > MAX_CUSTOM_EMOTE_BYTES) return null;
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38
      && (buf[4] === 0x37 || buf[4] === 0x39) && buf[5] === 0x61) {
    return 'image/gif';
  }
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
      && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) {
    return 'image/png';
  }
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  return null;
}

export const ACHIEVEMENT_COIN_REWARDS = Object.freeze({
  // 一、对弈社交
  long_game: 20,
  friends_5: 30,
  revenge_win: 30,
  checkin_streak_7: 40,
  high_wager_win: 50,
  win_streak_5: 60,
  games_50: 80,

  // 二、象棋名场面
  fast_mate: 30,
  stalemate_win: 30,
  cannon_mate: 30,
  horse_mate: 30,
  pawn_mate: 40,
  no_major_loss: 50,
  check_streak_mate: 60,
  face_to_face_mate: 60,
  no_rook_mate: 80,
  underdog_mate: 80,

  // 三、娱乐卡牌
  jj_first_win: 20,
  jj_full_hand_win: 40,
  jj_sukuna_multi: 50,
  jj_geto_promote_win: 50,
  jj_card_turn_mate: 60,
  jj_no_card_win: 80,
  jj_cards_6: 80,

  // 四、人机试炼
  beat_rookie: 20,
  beat_park: 30,
  beat_dorm: 60,
  beat_provincial: 100,
  beat_master: 150,
  beat_all_ai: 150,

  // 五、模型炼丹
  first_rank_up: 30,
  custom_arch_model: 40,
  rating_1800: 60,
  rank_leap_3: 60,
  giant_slayer: 80,
  rating_2100: 100,
  rank_1: 150,

  // 六、全满贯
  all_achievements: 300
});

export const EMOTES = Object.freeze([
  // 免费基础表情（3 个）
  { id: 'salute', name: '承让', text: '承让了', price: 0 },
  { id: 'think', name: '容我三思', text: '容我三思', price: 0 },
  { id: 'nice', name: '妙啊', text: '这步妙啊', price: 0 },

  // 付费表情包（8 个）
  { id: 'sweat', name: '汗流浃背', text: '汗流浃背了', price: 50 },
  { id: 'blunder', name: '臭棋', text: '这什么臭棋', price: 55 },
  { id: 'hurry', name: '快落子', text: '花都谢了', price: 60 },
  { id: 'spare_rook', name: '手下留车', text: '手下留车！', price: 65 },
  { id: 'surrender', name: '已老实', text: '已老实求放过', price: 70 },
  { id: 'nah_win', name: '会赢的', text: '会赢的', price: 80 },
  { id: 'adapted', name: '已适应', text: '已适应你的臭棋', price: 90 },
  { id: 'golden_cup', name: '黄金马桶', text: '请颁臭棋篓子杯', price: 100 }
]);

const EMOTE_MAP = new Map(EMOTES.map((e) => [e.id, e]));
const ACHIEVEMENT_NAME_MAP = new Map(ACHIEVEMENTS.map((a) => [a.id, a.name]));

const shanghaiDateFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

export function shanghaiDay(ms = Date.now()) {
  return shanghaiDateFmt.format(new Date(ms));
}

function previousDay(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function getEmote(id) {
  return typeof id === 'string' && EMOTE_MAP.has(id) ? EMOTE_MAP.get(id) : null;
}

export function createEconomyService({ store, achievements, emotesDir = '' }) {
  const { db } = store;

  function privateOverrideUrl(emoteId) {
    if (!emotesDir) return null;
    for (const ext of ['gif', 'webp', 'png']) {
      if (existsSync(resolve(emotesDir, `${emoteId}.${ext}`))) {
        return `/assets/emotes/${emoteId}`;
      }
    }
    return null;
  }

  function currentOverrides() {
    const map = {};
    for (const e of EMOTES) {
      const url = privateOverrideUrl(e.id);
      if (url) map[e.id] = url;
    }
    return map;
  }

  const q = {
    userEcon: db.prepare('SELECT id, coins, board_theme, checkin_date, checkin_streak, coins_init, custom_emote_slots, hidden_emotes, gacha_pity_rare, gacha_pity_sr, gacha_pity_ssr FROM users WHERE id=?'),
    setGachaPity: db.prepare('UPDATE users SET gacha_pity_rare=?, gacha_pity_sr=?, gacha_pity_ssr=? WHERE id=?'),
    listCards: db.prepare('SELECT card_id FROM user_cards WHERE user_id=?'),
    addCard: db.prepare('INSERT OR IGNORE INTO user_cards (user_id, card_id, acquired_at) VALUES (?, ?, ?)'),
    listTrialCards: db.prepare('SELECT card_id, count FROM user_card_trials WHERE user_id=? AND count > 0'),
    trialCardCount: db.prepare('SELECT count FROM user_card_trials WHERE user_id=? AND card_id=?'),
    addTrialCard: db.prepare(`
      INSERT INTO user_card_trials (user_id, card_id, count) VALUES (?, ?, ?)
      ON CONFLICT(user_id, card_id) DO UPDATE SET count = count + excluded.count
    `),
    consumeTrialCard: db.prepare('UPDATE user_card_trials SET count = count - 1 WHERE user_id=? AND card_id=? AND count >= 1'),
    deleteTrialCard: db.prepare('DELETE FROM user_card_trials WHERE user_id=? AND card_id=?'),
    listProps: db.prepare('SELECT prop_id, count FROM user_props WHERE user_id=? AND count > 0'),
    addProp: db.prepare(`
      INSERT INTO user_props (user_id, prop_id, count) VALUES (?, ?, ?)
      ON CONFLICT(user_id, prop_id) DO UPDATE SET count = count + excluded.count
    `),
    consumeProp: db.prepare('UPDATE user_props SET count = count - 1 WHERE user_id=? AND prop_id=? AND count >= 1'),
    markInit: db.prepare('UPDATE users SET coins_init=1 WHERE id=?'),
    addCoins: db.prepare('UPDATE users SET coins=coins+? WHERE id=?'),
    spendCoins: db.prepare('UPDATE users SET coins=coins-? WHERE id=? AND coins>=?'),
    incCustomSlots: db.prepare('UPDATE users SET custom_emote_slots=custom_emote_slots+1 WHERE id=?'),
    setTheme: db.prepare('UPDATE users SET board_theme=? WHERE id=?'),
    setHiddenEmotes: db.prepare('UPDATE users SET hidden_emotes=? WHERE id=?'),
    setCheckin: db.prepare('UPDATE users SET checkin_date=?, checkin_streak=? WHERE id=?'),
    insertLedger: db.prepare(`
      INSERT OR IGNORE INTO coin_ledger (user_id, delta, kind, ref_id, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
    hasLedgerRef: db.prepare('SELECT 1 FROM coin_ledger WHERE user_id=? AND kind=? AND ref_id=? LIMIT 1'),
    recentLedger: db.prepare(`
      SELECT delta, kind, note, created_at
      FROM coin_ledger
      WHERE user_id=?
      ORDER BY id DESC
      LIMIT 30
    `),
    listInventory: db.prepare('SELECT item_type, item_id FROM user_inventory WHERE user_id=?'),
    hasInventory: db.prepare('SELECT 1 FROM user_inventory WHERE user_id=? AND item_type=? AND item_id=? LIMIT 1'),
    addInventory: db.prepare('INSERT OR IGNORE INTO user_inventory (user_id, item_type, item_id, acquired_at) VALUES (?, ?, ?, ?)'),
    listCustomEmotes: db.prepare('SELECT slot_index, id, label, mime, updated_at FROM user_custom_emotes WHERE user_id=? ORDER BY slot_index ASC'),
    customEmoteBySlot: db.prepare('SELECT slot_index, id, label, mime, updated_at FROM user_custom_emotes WHERE user_id=? AND slot_index=?'),
    upsertCustomEmote: db.prepare(`
      INSERT INTO user_custom_emotes (user_id, slot_index, id, label, mime, data, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, slot_index) DO UPDATE SET
        id=excluded.id, label=excluded.label, mime=excluded.mime, data=excluded.data, updated_at=excluded.updated_at
    `),
    deleteCustomEmote: db.prepare('DELETE FROM user_custom_emotes WHERE user_id=? AND slot_index=?'),
    updateCustomEmoteLabel: db.prepare('UPDATE user_custom_emotes SET label=?, updated_at=? WHERE user_id=? AND slot_index=?'),
    readCustomEmoteImage: db.prepare('SELECT mime, data FROM user_custom_emotes WHERE id=?'),
    userChallengeLedger: db.prepare(`
      SELECT payout.delta, payout.kind, payout.created_at, COALESCE(-fee.delta, 0) AS entry_fee
      FROM coin_ledger AS payout
      LEFT JOIN coin_ledger AS fee
        ON fee.user_id=payout.user_id AND fee.kind='challenge_fee' AND fee.ref_id=payout.ref_id
      WHERE payout.user_id=? AND payout.kind IN ('challenge_win', 'challenge_defend')
    `),
    challengeFeePaid: db.prepare(`
      SELECT -delta AS amount FROM coin_ledger
      WHERE user_id=? AND kind='challenge_fee' AND ref_id=?
    `),
    completedChallengesByDay: db.prepare(`
      SELECT id, challenger_owner, defender_owner, defender_id, finished_at
      FROM leaderboard_challenges
      WHERE status='completed' AND finished_at IS NOT NULL
        AND (challenger_owner=? OR defender_owner=?)
    `),
    userPvpRooms: db.prepare(`
      SELECT code, red_id, black_id, state, finished_at
      FROM rooms
      WHERE (red_id=? OR black_id=?) AND finished_at IS NOT NULL
        AND json_extract(state, '$.winner') IN ('red', 'black', 'draw')
        AND json_extract(state, '$.reason') IS NOT 'model_error'
      ORDER BY finished_at ASC, code ASC
    `)
  };

  function grantOnceInTx(userId, delta, kind, refId, note, now = Date.now()) {
    if (delta <= 0) return 0;
    const res = q.insertLedger.run(userId, delta, kind, refId, note, now);
    if (res.changes > 0) {
      q.addCoins.run(delta, userId);
      return delta;
    }
    return 0;
  }

  function syncForUser(userId) {
    const userRow = q.userEcon.get(userId);
    if (!userRow) return null;

    // Ensure achievements are up-to-date first so newly unlocked achievements pay out immediately.
    const { unlocked } = achievements.syncForUser(userId);

    const rooms = q.userPvpRooms.all(userId, userId);
    const now = Date.now();
    let newlyGranted = 0;

    db.exec('BEGIN IMMEDIATE');
    try {
      const fresh = q.userEcon.get(userId);
      if (!fresh) {
        db.exec('COMMIT');
        return null;
      }

      // 1. One-time starter grant
      if (!fresh.coins_init) {
        newlyGranted += grantOnceInTx(userId, INITIAL_COINS, 'welcome', 'welcome', '新棋手见面礼', now);
        q.markInit.run(userId);
      }

      // 2. Achievement rewards (one-time per achievement ID)
      for (const [achId, unlockedAt] of unlocked) {
        const reward = ACHIEVEMENT_COIN_REWARDS[achId] || 0;
        if (!reward) continue;
        if (q.hasLedgerRef.get(userId, 'achievement', achId)) continue;
        const name = ACHIEVEMENT_NAME_MAP.get(achId) || achId;
        newlyGranted += grantOnceInTx(userId, reward, 'achievement', achId, `成就：${name}`, unlockedAt || now);
      }

      // 3. Valid human-vs-human match rewards (with daily cap + same-opponent daily cap)
      const dailyTotal = new Map();
      const dailyOppCount = new Map();
      for (const row of rooms) {
        let state;
        try { state = JSON.parse(row.state); } catch { continue; }
        const myColor = row.red_id === userId ? 'red' : row.black_id === userId ? 'black' : null;
        if (!myColor) continue;
        const oppColor = myColor === 'red' ? 'black' : 'red';
        const oppUserId = oppColor === 'red' ? row.red_id : row.black_id;
        const isHumanVsHuman = !state.ai && !state.soloModel
          && Boolean(oppUserId) && oppUserId !== userId
          && state.controllers?.[myColor]?.kind !== 'model'
          && state.controllers?.[oppColor]?.kind !== 'model';
        if (!isHumanVsHuman) continue;
        const plies = Array.isArray(state.history) ? state.history.filter((step) => !step.cardId).length : 0;
        if (plies < MIN_REWARD_PLIES) continue;

        const day = shanghaiDay(row.finished_at || now);
        const oppKey = `${day}:${oppUserId}`;
        const oppUsed = dailyOppCount.get(oppKey) || 0;
        const dayUsed = dailyTotal.get(day) || 0;
        if (oppUsed >= DAILY_SAME_OPP_LIMIT || dayUsed >= DAILY_PVP_COIN_CAP) continue;

        const outcome = state.winner === 'draw' ? 'draw' : state.winner === myColor ? 'win' : 'loss';
        const rawReward = outcome === 'win' ? 10 : outcome === 'draw' ? 4 : 2;
        const reward = Math.min(rawReward, DAILY_PVP_COIN_CAP - dayUsed);
        dailyOppCount.set(oppKey, oppUsed + 1);
        dailyTotal.set(day, dayUsed + reward);

        if (reward > 0 && !q.hasLedgerRef.get(userId, 'pvp', row.code)) {
          const label = outcome === 'win' ? '真人对弈获胜' : outcome === 'draw' ? '真人对弈和棋' : '真人对弈完赛';
          newlyGranted += grantOnceInTx(userId, reward, 'pvp', row.code, label, row.finished_at || now);
        }
      }

      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }

    const latest = q.userEcon.get(userId);
    const invRows = q.listInventory.all(userId);
    const ownedEmotes = new Set(EMOTES.filter((e) => e.price === 0).map((e) => e.id));
    let legacySlotCount = 0;
    for (const row of invRows) {
      if (row.item_type === 'emote' && EMOTE_MAP.has(row.item_id)) ownedEmotes.add(row.item_id);
      if (row.item_type === 'slot') legacySlotCount += 1;
    }
    const customSlotCount = Math.min(MAX_CUSTOM_EMOTE_SLOTS, Math.max(latest.custom_emote_slots || 0, legacySlotCount));
    const customEmotes = q.listCustomEmotes.all(userId).map((r) => ({
      slot: r.slot_index,
      id: r.id,
      label: r.label,
      url: `/api/custom-emotes/${r.id}`,
      updatedAt: r.updated_at
    }));
    let hiddenEmotes = [];
    try {
      const parsed = JSON.parse(latest.hidden_emotes || '[]');
      if (Array.isArray(parsed)) hiddenEmotes = parsed.filter(x => typeof x === 'string');
    } catch { hiddenEmotes = []; }
    const today = shanghaiDay(now);
    const checkedInToday = latest.checkin_date === today;
    const effectiveStreak = checkedInToday
      ? latest.checkin_streak
      : (latest.checkin_date === previousDay(today) ? latest.checkin_streak : 0);

    const ownedCardSet = new Set(FREE_CARD_IDS);
    for (const r of q.listCards.all(userId)) {
      if (getCard(r.card_id)) ownedCardSet.add(r.card_id);
    }
    const trialCardsBag = {};
    for (const r of q.listTrialCards.all(userId)) {
      if (getCard(r.card_id) && !ownedCardSet.has(r.card_id) && r.count > 0) trialCardsBag[r.card_id] = r.count;
    }
    const propsBag = {};
    for (const r of q.listProps.all(userId)) {
      if (getProp(r.prop_id) && r.count > 0) propsBag[r.prop_id] = r.count;
    }

    return {
      coins: latest.coins,
      checkedInToday,
      streak: effectiveStreak,
      ownedEmotes: [...ownedEmotes],
      hiddenEmotes,
      customSlotCount,
      maxCustomSlots: MAX_CUSTOM_EMOTE_SLOTS,
      nextSlotPrice: customSlotCount < MAX_CUSTOM_EMOTE_SLOTS ? CUSTOM_EMOTE_SLOT_PRICE : null,
      customEmotes,
      emoteOverrides: currentOverrides(),
      ownedCards: [...ownedCardSet],
      trialCards: trialCardsBag,
      props: propsBag,
      gachaPityRare: latest.gacha_pity_rare || 0,
      gachaPitySr: latest.gacha_pity_sr || 0,
      gachaPitySsr: latest.gacha_pity_ssr || 0,
      newlyGranted
    };
  }

  function summaryForUser(userId) {
    const state = syncForUser(userId);
    if (!state) return null;
    return {
      coins: state.coins,
      checkedInToday: state.checkedInToday,
      checkinStreak: state.streak,
      streak: state.streak,
      ownedEmotes: state.ownedEmotes,
      hiddenEmotes: state.hiddenEmotes,
      customSlotCount: state.customSlotCount,
      maxCustomSlots: state.maxCustomSlots,
      nextSlotPrice: state.nextSlotPrice,
      customEmotes: state.customEmotes,
      emoteOverrides: state.emoteOverrides,
      ownedCards: state.ownedCards,
      trialCards: state.trialCards,
      props: state.props,
      gachaPityRare: state.gachaPityRare,
      gachaPitySr: state.gachaPitySr,
      gachaPitySsr: state.gachaPitySsr
    };
  }

  function shopSnapshot(userId) {
    const state = syncForUser(userId);
    if (!state) return null;
    const ownedEmoteSet = new Set(state.ownedEmotes);
    const ownedCardSet = new Set(state.ownedCards);
    return {
      ...state,
      checkinStreak: state.streak,
      checkinReward: DAILY_CHECKIN_COINS,
      streak7Bonus: STREAK_7_BONUS_COINS,
      gachaSinglePrice: GACHA_SINGLE_PRICE,
      gachaTenPrice: GACHA_TEN_PRICE,
      gachaPityRareMax: GACHA_PITY_RARE,
      gachaPitySrMax: GACHA_PITY_SR,
      gachaPitySsrMax: GACHA_PITY_SSR,
      cards: CARDS.map((c) => ({
        ...c,
        owned: ownedCardSet.has(c.id),
        trialCount: ownedCardSet.has(c.id) ? 0 : (state.trialCards[c.id] || 0)
      })),
      propsCatalog: PROPS.map((p) => ({
        ...p,
        count: state.props[p.id] || 0
      })),
      emotes: EMOTES.map((e) => ({
        ...e,
        owned: ownedEmoteSet.has(e.id),
        overrideUrl: state.emoteOverrides[e.id] || null
      })),
      ledger: q.recentLedger.all(userId).map((r) => ({
        delta: r.delta,
        kind: r.kind,
        note: r.note,
        createdAt: r.created_at
      }))
    };
  }

  function checkin(userId, now = Date.now()) {
    syncForUser(userId);
    const today = shanghaiDay(now);
    const yesterday = previousDay(today);

    db.exec('BEGIN IMMEDIATE');
    try {
      const row = q.userEcon.get(userId);
      if (!row) {
        db.exec('COMMIT');
        return { error: '账号不存在。', status: 404 };
      }
      if (row.checkin_date === today) {
        db.exec('COMMIT');
        return { error: '今天已经签过到了，明天再来吧。', status: 409 };
      }
      const nextStreak = row.checkin_date === yesterday ? ((row.checkin_streak % 7) + 1) : 1;
      const isBonus = nextStreak === 7;
      const reward = DAILY_CHECKIN_COINS + (isBonus ? STREAK_7_BONUS_COINS : 0);
      const note = isBonus ? '每日签到（连签 7 天满贯）' : `每日签到（第 ${nextStreak} 天）`;
      q.setCheckin.run(today, nextStreak, userId);
      grantOnceInTx(userId, reward, 'checkin', today, note, now);
      db.exec('COMMIT');
      return {
        reward,
        bonus: isBonus ? STREAK_7_BONUS_COINS : 0,
        streak: nextStreak,
        isBonus,
        economy: shopSnapshot(userId)
      };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function buyItem(userId, itemType, itemId) {
    if (itemType === 'slot') {
      syncForUser(userId);
      const now = Date.now();
      db.exec('BEGIN IMMEDIATE');
      try {
        const userRow = q.userEcon.get(userId);
        if (!userRow) {
          db.exec('COMMIT');
          return { error: '账号不存在。', status: 404 };
        }
        const legacyCount = q.listInventory.all(userId).filter(r => r.item_type === 'slot').length;
        const current = Math.max(userRow.custom_emote_slots || 0, legacyCount);
        if (current >= MAX_CUSTOM_EMOTE_SLOTS) {
          db.exec('COMMIT');
          return { error: `最多可解锁 ${MAX_CUSTOM_EMOTE_SLOTS} 个自定义表情槽位。`, status: 409 };
        }
        const nextSlot = current + 1;
        const price = CUSTOM_EMOTE_SLOT_PRICE;
        const debit = q.spendCoins.run(price, userId, price);
        if (!debit.changes) {
          db.exec('COMMIT');
          return { error: `偷偷币不足，需要 ${price} 偷偷币。`, status: 409 };
        }
        db.prepare('UPDATE users SET custom_emote_slots=? WHERE id=?').run(nextSlot, userId);
        const name = `自定义表情槽位 #${nextSlot}`;
        q.insertLedger.run(userId, -price, 'purchase', `slot:${nextSlot}`, `解锁${name}`, now);
        db.exec('COMMIT');
        return {
          purchased: { itemType: 'slot', itemId: `slot_${nextSlot}`, slot: nextSlot, name, price },
          economy: shopSnapshot(userId)
        };
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }

    if (itemType !== 'emote') {
      return { error: '商品类型无效。', status: 400 };
    }
    const item = getEmote(itemId);
    if (!item) return { error: '找不到这件商品。', status: 404 };
    if (item.price <= 0) return { error: '这件物品已经默认拥有了。', status: 409 };

    syncForUser(userId);
    const now = Date.now();

    db.exec('BEGIN IMMEDIATE');
    try {
      if (q.hasInventory.get(userId, itemType, itemId)) {
        db.exec('COMMIT');
        return { error: '你已经拥有这件物品了。', status: 409 };
      }
      const debit = q.spendCoins.run(item.price, userId, item.price);
      if (!debit.changes) {
        db.exec('COMMIT');
        return { error: `偷偷币不足，需要 ${item.price} 偷偷币。`, status: 409 };
      }
      q.addInventory.run(userId, itemType, itemId, now);
      q.insertLedger.run(userId, -item.price, 'purchase', `${itemType}:${itemId}`, `购买表情包：${item.name}`, now);
      db.exec('COMMIT');
      return {
        purchased: { itemType, itemId, name: item.name, price: item.price },
        economy: shopSnapshot(userId)
      };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function slotCountForUser(userId) {
    const row = q.userEcon.get(userId);
    if (!row) return 0;
    const legacy = q.listInventory.all(userId).filter(r => r.item_type === 'slot').length;
    return Math.min(MAX_CUSTOM_EMOTE_SLOTS, Math.max(row.custom_emote_slots || 0, legacy));
  }

  function ownsSlot(userId, slotIndex) {
    return Number.isInteger(slotIndex) && slotIndex >= 1 && slotIndex <= slotCountForUser(userId);
  }

  function setCustomEmote(userId, slotIndex, label, data) {
    if (!Number.isInteger(slotIndex) || slotIndex < 1 || slotIndex > MAX_CUSTOM_EMOTE_SLOTS) {
      return { error: '表情槽位编号无效。', status: 400 };
    }
    if (!ownsSlot(userId, slotIndex)) {
      return { error: '请先在小卖部购买这个自定义表情槽位。', status: 403 };
    }
    const mime = detectEmoteImageType(data);
    if (!mime) {
      return { error: '请上传 512 KB 以内的 GIF、WebP、PNG 或 JPG 图片。', status: 422 };
    }
    const imgId = randomBytes(16).toString('hex');
    const now = Date.now();
    q.upsertCustomEmote.run(userId, slotIndex, imgId, label, mime, data, now);
    return {
      customEmote: { slot: slotIndex, id: imgId, label, url: `/api/custom-emotes/${imgId}`, updatedAt: now },
      economy: shopSnapshot(userId)
    };
  }

  function deleteCustomEmote(userId, slotIndex) {
    if (!Number.isInteger(slotIndex) || slotIndex < 1 || slotIndex > MAX_CUSTOM_EMOTE_SLOTS) {
      return { error: '表情槽位编号无效。', status: 400 };
    }
    q.deleteCustomEmote.run(userId, slotIndex);
    return { economy: shopSnapshot(userId) };
  }

  function setCustomEmoteLabel(userId, slotIndex, label) {
    if (!Number.isInteger(slotIndex) || slotIndex < 1 || slotIndex > MAX_CUSTOM_EMOTE_SLOTS) {
      return { error: '表情槽位编号无效。', status: 400 };
    }
    if (!ownsSlot(userId, slotIndex)) {
      return { error: '请先在小卖部购买这个自定义表情槽位。', status: 403 };
    }
    const existing = q.customEmoteBySlot.get(userId, slotIndex);
    if (!existing) return { error: '请先上传表情图片。', status: 404 };
    q.updateCustomEmoteLabel.run(label, Date.now(), userId, slotIndex);
    return { economy: shopSnapshot(userId) };
  }

  function setEmoteVisibility(userId, emoteId, enabled) {
    if (typeof emoteId !== 'string' || typeof enabled !== 'boolean') {
      return { error: '表情设置参数无效。', status: 400 };
    }
    const isCustom = /^custom:([1-9]|1[0-9]|20)$/.test(emoteId);
    if (!isCustom && !getEmote(emoteId)) {
      return { error: '找不到这个表情。', status: 404 };
    }
    const row = q.userEcon.get(userId);
    if (!row) return { error: '账号不存在。', status: 404 };
    let hidden = [];
    try {
      const parsed = JSON.parse(row.hidden_emotes || '[]');
      if (Array.isArray(parsed)) hidden = parsed.filter(x => typeof x === 'string');
    } catch { hidden = []; }
    const set = new Set(hidden);
    if (enabled) set.delete(emoteId);
    else set.add(emoteId);
    q.setHiddenEmotes.run(JSON.stringify([...set]), userId);
    return { hiddenEmotes: [...set], economy: shopSnapshot(userId) };
  }

  function getCustomEmoteBySlot(userId, slotIndex) {
    if (!ownsSlot(userId, slotIndex)) return null;
    const row = q.customEmoteBySlot.get(userId, slotIndex);
    if (!row) return null;
    return { slot: row.slot_index, id: row.id, label: row.label, url: `/api/custom-emotes/${row.id}` };
  }

  function readCustomEmoteImage(id) {
    const row = q.readCustomEmoteImage.get(id);
    if (!row) return null;
    return { data: Buffer.from(row.data), type: row.mime };
  }

  function ownsEmote(userId, emoteId) {
    const emote = getEmote(emoteId);
    if (!emote) return false;
    if (emote.price === 0) return true;
    return Boolean(q.hasInventory.get(userId, 'emote', emoteId));
  }

  function dailyChallengeBonusUsedInTx(userId, day) {
    let used = 0;
    for (const row of q.userChallengeLedger.all(userId)) {
      if (shanghaiDay(row.created_at) !== day) continue;
      if (row.kind === 'challenge_win') {
        used += Math.max(0, row.delta - row.entry_fee);
      } else if (row.kind === 'challenge_defend') {
        used += Math.max(0, row.delta);
      }
    }
    return used;
  }

  function hadPairBonusTodayInTx({ challengeId, challengerOwner, defenderOwner, defenderId, isAiDefender, day }) {
    const rows = q.completedChallengesByDay.all(challengerOwner, challengerOwner);
    for (const row of rows) {
      if (row.id === challengeId) continue;
      if (shanghaiDay(row.finished_at) !== day) continue;
      if (isAiDefender) {
        if (row.challenger_owner === challengerOwner && row.defender_id === defenderId) return true;
      } else {
        const sameForward = row.challenger_owner === challengerOwner && row.defender_owner === defenderOwner;
        const sameReverse = row.challenger_owner === defenderOwner && row.defender_owner === challengerOwner;
        if (sameForward || sameReverse) return true;
      }
    }
    return false;
  }

  function debitChallengeEntryInTx(userId, challengeId, defenderName, now = Date.now()) {
    const debit = q.spendCoins.run(CHALLENGE_ENTRY_FEE, userId, CHALLENGE_ENTRY_FEE);
    if (!debit.changes) return false;
    q.insertLedger.run(userId, -CHALLENGE_ENTRY_FEE, 'challenge_fee', challengeId, `打榜门票：挑战 ${defenderName}`, now);
    return true;
  }

  function refundChallengeEntryInTx(userId, challengeId, defenderName, note, now) {
    const paid = q.challengeFeePaid.get(userId, challengeId)?.amount ?? 0;
    return grantOnceInTx(userId, paid, 'challenge_refund', challengeId, `${note}：挑战 ${defenderName}`, now);
  }

  function refundChallengeEntry(userId, challengeId, defenderName, now = Date.now()) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const refunded = refundChallengeEntryInTx(userId, challengeId, defenderName, '打榜异常退票', now);
      db.exec('COMMIT');
      return refunded;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function settleChallengeInTx({
    challengeId,
    challengerOwner,
    defenderOwner,
    defenderId,
    challengerName,
    defenderName,
    succeeded,
    now = Date.now()
  }) {
    const isAiDefender = defenderOwner === 'system:ai';
    const isSelfMatch = !isAiDefender && challengerOwner === defenderOwner;
    if (isSelfMatch) {
      // A same-owner match queued before the price change may still have a ticket.
      const challengerPayout = refundChallengeEntryInTx(challengerOwner, challengeId, defenderName, '同账号打榜退票', now);
      return { challengerPayout, defenderPayout: 0 };
    }
    const day = shanghaiDay(now);
    const pairAlreadySettled = hadPairBonusTodayInTx({
      challengeId,
      challengerOwner,
      defenderOwner,
      defenderId,
      isAiDefender,
      day
    });

    let challengerPayout = 0;
    let defenderPayout = 0;

    if (succeeded) {
      let bonus = 0;
      if (!pairAlreadySettled) {
        const used = dailyChallengeBonusUsedInTx(challengerOwner, day);
        bonus = Math.max(0, Math.min(CHALLENGE_WIN_BONUS, DAILY_CHALLENGE_BONUS_CAP - used));
      }
      const totalReturn = (q.challengeFeePaid.get(challengerOwner, challengeId)?.amount ?? 0) + bonus;
      const note = bonus > 0
        ? `打榜胜出（含退票）：击败 ${defenderName}`
        : `打榜胜出（返还门票）：击败 ${defenderName}`;
      challengerPayout = grantOnceInTx(challengerOwner, totalReturn, 'challenge_win', challengeId, note, now);
    } else if (!isAiDefender && !pairAlreadySettled && defenderOwner) {
      const defUsed = dailyChallengeBonusUsedInTx(defenderOwner, day);
      const defBonus = Math.max(0, Math.min(CHALLENGE_DEFENDER_HOLD_BONUS, DAILY_CHALLENGE_BONUS_CAP - defUsed));
      if (defBonus > 0) {
        defenderPayout = grantOnceInTx(
          defenderOwner,
          defBonus,
          'challenge_defend',
          challengeId,
          `守擂成功赏金：击退 ${challengerName}`,
          now
        );
      }
    }

    return { challengerPayout, defenderPayout };
  }

  function hasCoins(userId, amount) {
    if (!amount || amount <= 0) return true;
    const state = syncForUser(userId);
    return Boolean(state && state.coins >= amount);
  }

  function escrowWagerInTx(redId, blackId, roomCode, wager, now = Date.now()) {
    if (!wager || wager <= 0) return { ok: true };
    const redDebit = q.spendCoins.run(wager, redId, wager);
    if (!redDebit.changes) return { ok: false, insufficient: 'red' };
    const blackDebit = q.spendCoins.run(wager, blackId, wager);
    if (!blackDebit.changes) {
      q.addCoins.run(wager, redId);
      return { ok: false, insufficient: 'black' };
    }
    q.insertLedger.run(redId, -wager, 'wager_escrow', roomCode, `彩头局押注（房间 ${roomCode}）`, now);
    q.insertLedger.run(blackId, -wager, 'wager_escrow', roomCode, `彩头局押注（房间 ${roomCode}）`, now);
    return { ok: true };
  }

  function settleWagerInTx(redId, blackId, roomCode, wager, winner, reason, now = Date.now()) {
    if (!wager || wager <= 0 || !redId || !blackId) return;
    if ((winner === 'red' || winner === 'black') && reason !== 'model_error') {
      const winnerId = winner === 'red' ? redId : blackId;
      grantOnceInTx(winnerId, wager * 2, 'wager_win', roomCode, `彩头局获胜（房间 ${roomCode}）`, now);
    } else {
      grantOnceInTx(redId, wager, 'wager_refund', roomCode, `彩头局退还彩头（房间 ${roomCode}）`, now);
      grantOnceInTx(blackId, wager, 'wager_refund', roomCode, `彩头局退还彩头（房间 ${roomCode}）`, now);
    }
  }

  function ownedCardSetForUser(userId) {
    const set = new Set(FREE_CARD_IDS);
    for (const r of q.listCards.all(userId)) {
      if (getCard(r.card_id)) set.add(r.card_id);
    }
    return set;
  }

  function trialCardsForUser(userId) {
    const owned = ownedCardSetForUser(userId);
    const bag = {};
    for (const r of q.listTrialCards.all(userId)) {
      if (getCard(r.card_id) && !owned.has(r.card_id) && r.count > 0) bag[r.card_id] = r.count;
    }
    return bag;
  }

  function refundTrialCardsForCardInTx(userId, card, now = Date.now()) {
    const count = Number(q.trialCardCount.get(userId, card.id)?.count || 0);
    if (count <= 0) return { trialRefundCount: 0, trialRefundCoins: 0 };
    q.deleteTrialCard.run(userId, card.id);
    const refund = count * card.cost;
    if (refund > 0) {
      q.addCoins.run(refund, userId);
      q.insertLedger.run(
        userId,
        refund,
        'trial_refund',
        `trial_refund:${card.id}:${randomBytes(6).toString('hex')}`,
        `解锁「${card.character}·${card.skill}」，${count} 张体验卡返还`,
        now
      );
    }
    return { trialRefundCount: count, trialRefundCoins: refund };
  }

  function consumeTrialCardInTx(userId, cardId) {
    const res = q.consumeTrialCard.run(userId, cardId);
    return res.changes > 0;
  }

  function pullGacha(userId, count = 1) {
    if (count !== 1 && count !== 10) {
      return { error: '仅支持单抽（1）或十连抽（10）。', status: 400 };
    }
    const price = count === 10 ? GACHA_TEN_PRICE : GACHA_SINGLE_PRICE;
    syncForUser(userId);
    const now = Date.now();
    const results = [];

    db.exec('BEGIN IMMEDIATE');
    try {
      const userRow = q.userEcon.get(userId);
      if (!userRow) {
        db.exec('COMMIT');
        return { error: '账号不存在。', status: 404 };
      }
      const debit = q.spendCoins.run(price, userId, price);
      if (!debit.changes) {
        db.exec('COMMIT');
        return { error: `偷偷币不足，本次抽卡需要 ${price} 偷偷币。`, status: 409, code: 'insufficient_coins' };
      }
      const owned = ownedCardSetForUser(userId);
      let pityRare = userRow.gacha_pity_rare || 0;
      let pitySr = userRow.gacha_pity_sr || 0;
      let pitySsr = userRow.gacha_pity_ssr || 0;

      for (let i = 0; i < count; i++) {
        const rolled = rollSingleGacha({ ownedCardSet: owned, pityRare, pitySr, pitySsr });
        pityRare = rolled.nextRare;
        pitySr = rolled.nextSr;
        pitySsr = rolled.nextSsr;
        if (rolled.kind === 'card' && rolled.card) {
          owned.add(rolled.card.id);
          q.addCard.run(userId, rolled.card.id, now);
          const { trialRefundCount, trialRefundCoins } = refundTrialCardsForCardInTx(userId, rolled.card, now);
          results.push({
            kind: 'card',
            cardId: rolled.card.id,
            character: rolled.card.character,
            skill: rolled.card.skill,
            card: rolled.card,
            tier: rolled.tier,
            isNew: true,
            ...(trialRefundCoins > 0 ? { trialRefundCount, trialRefundCoins } : {})
          });
        } else if (rolled.kind === 'trial' && rolled.card) {
          const trialCount = rolled.trialCount || 1;
          q.addTrialCard.run(userId, rolled.card.id, trialCount);
          results.push({
            kind: 'trial',
            cardId: rolled.card.id,
            character: rolled.card.character,
            skill: rolled.card.skill,
            card: rolled.card,
            tier: rolled.tier,
            trialCount
          });
        } else if (rolled.prop && rolled.propCount > 0) {
          q.addProp.run(userId, rolled.prop.id, rolled.propCount);
          results.push({
            kind: 'prop',
            propId: rolled.prop.id,
            prop: rolled.prop,
            propCount: rolled.propCount,
            tier: rolled.tier
          });
        }
      }
      q.setGachaPity.run(pityRare, pitySr, pitySsr, userId);
      const refId = `gacha:${randomBytes(8).toString('hex')}`;
      q.insertLedger.run(userId, -price, 'gacha', refId, count === 10 ? '娱乐卡牌十连抽' : '娱乐卡牌单抽', now);
      db.exec('COMMIT');
      return { pulls: results, results, economy: shopSnapshot(userId) };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function debitCardActivationInTx(userId, cost, roomCode, card, seq, now = Date.now()) {
    if (!cost || cost <= 0) return true;
    const debit = q.spendCoins.run(cost, userId, cost);
    if (!debit.changes) return false;
    q.insertLedger.run(
      userId,
      -cost,
      'card_use',
      `${roomCode}:${seq}:${card.id}`,
      `咒术发动：${card.character}·${card.skill}`,
      now
    );
    return true;
  }

  function consumeProp(userId, propId) {
    const prop = getProp(propId);
    if (!prop) return { error: '未知的互动道具。', status: 400 };
    const res = q.consumeProp.run(userId, propId);
    if (!res.changes) return { error: '该互动道具数量不足，可通过娱乐卡牌抽卡获得。', status: 409 };
    return { prop, economy: summaryForUser(userId) };
  }

  return {
    syncForUser,
    summaryForUser,
    shopSnapshot,
    checkin,
    buyItem,
    ownsEmote,
    ownsSlot,
    setCustomEmote,
    setCustomEmoteLabel,
    deleteCustomEmote,
    setEmoteVisibility,
    getCustomEmoteBySlot,
    readCustomEmoteImage,
    privateOverrideUrl,
    debitChallengeEntryInTx,
    refundChallengeEntry,
    settleChallengeInTx,
    hasCoins,
    escrowWagerInTx,
    settleWagerInTx,
    ownedCardSetForUser,
    trialCardsForUser,
    pullGacha,
    debitCardActivationInTx,
    consumeTrialCardInTx,
    consumeProp,
    getEmote
  };
}
