import { AI_LEVELS } from '../engine.mjs';
import { CUSTOM_MODEL_ARCHITECTURE } from '../xiaozu-model.mjs';
import { clean, size } from './http.mjs';
import { CARDS, FREE_CARD_IDS } from './jujutsu.mjs';

export const MAX_PINNED_ACHIEVEMENTS = 3;
export const GRAND_ACHIEVEMENT_ID = 'all_achievements';
export const GRAND_UNLOCK_TARGET = 32;

export const ACHIEVEMENT_GROUPS = Object.freeze([
  { id: 'daily', label: '对弈社交' },
  { id: 'tactics', label: '象棋名场面' },
  { id: 'jujutsu', label: '娱乐卡牌' },
  { id: 'ai', label: '人机试炼' },
  { id: 'model', label: '模型炼丹' },
  { id: 'grand', label: '全满贯' }
]);

const GROUP_LABELS = Object.fromEntries(ACHIEVEMENT_GROUPS.map((g) => [g.id, g.label]));

export const ACHIEVEMENTS = Object.freeze([
  // 一、对弈社交（7 项）
  { id: 'long_game', group: 'daily', name: '棋逢对手', description: '真人常规对局走满 100 步（50 回合）以上，或达成真人和棋' },
  { id: 'friends_5', group: 'daily', name: '以棋会友', description: '与至少 4 位不同好友完成过真人对弈' },
  { id: 'revenge_win', group: 'daily', name: '君子报仇', description: '输给某位好友后，下一盘面对同一位好友立刻赢回来' },
  { id: 'checkin_streak_7', group: 'daily', name: '风雨无阻', description: '完成一次连续 7 天每日签到满贯' },
  { id: 'high_wager_win', group: 'daily', name: '一掷千金', description: '在 20 偷偷币（最高档）彩头局中获胜' },
  { id: 'win_streak_5', group: 'daily', name: '势如破竹', description: '在真人常规对局中取得 4 连胜' },
  { id: 'games_50', group: 'daily', name: '久经沙场', description: '累计完成 25 盘真人常规对局' },

  // 二、象棋名场面（10 项｜真人常规局棋谱判定）
  { id: 'fast_mate', group: 'tactics', name: '速战速决', description: '20 回合（40 步）内将死对手' },
  { id: 'stalemate_win', group: 'tactics', name: '瓮中捉鳖', description: '通过「困毙」赢下对局' },
  { id: 'cannon_mate', group: 'tactics', name: '一炮定乾坤', description: '最后一着由「炮」将死对手' },
  { id: 'horse_mate', group: 'tactics', name: '铁马冰河', description: '最后一着由「马」将死对手' },
  { id: 'pawn_mate', group: 'tactics', name: '小兵立大功', description: '最后一着由「兵／卒」将死对手' },
  { id: 'no_major_loss', group: 'tactics', name: '大子零阵亡', description: '获胜且己方未损失任何车、马、炮' },
  { id: 'check_streak_mate', group: 'tactics', name: '连将绝杀', description: '连续至少 3 步己方走棋不间断「将军」并直接将死对手' },
  { id: 'face_to_face_mate', group: 'tactics', name: '白脸借帅', description: '将死对手时，己方帅／将照面封死敌方将／帅的九宫逃路' },
  { id: 'no_rook_mate', group: 'tactics', name: '无车胜局', description: '己方双车全部阵亡的情况下仍然将死对手' },
  { id: 'underdog_mate', group: 'tactics', name: '绝地反杀', description: '对局中曾子力落后至少 900 分（相当于净少一车），最终翻盘获胜' },

  // 三、娱乐卡牌（7 项｜娱乐模式真人对局专属）
  { id: 'jj_first_win', group: 'jujutsu', name: '咒术师入场', description: '赢得第 1 场娱乐卡牌模式真人对局' },
  { id: 'jj_full_hand_win', group: 'jujutsu', name: '底牌尽出', description: '单局娱乐模式打完携带的全部 4 张手牌并赢下对局' },
  { id: 'jj_sukuna_multi', group: 'jujutsu', name: '伏魔屠场', description: '单次发动两面宿傩「伏魔御厨子」同时斩除至少 2 枚敌方棋子' },
  { id: 'jj_geto_promote_win', group: 'jujutsu', name: '一兵封神', description: '发动夏油杰「咒灵操术」将过河兵升变，并赢下该局' },
  { id: 'jj_card_turn_mate', group: 'jujutsu', name: '术式斩杀', description: '发动任意一张卡牌的同一回合内直接将死对手' },
  { id: 'jj_no_card_win', group: 'jujutsu', name: '天与咒缚', description: '单局娱乐模式 1 张牌未用，击败至少打出 2 张牌的对手' },
  { id: 'jj_cards_6', group: 'jujutsu', name: '术式收藏家', description: '累计永久解锁至少 8 张娱乐卡牌' },

  // 四、人机试炼（6 项｜亲自下棋或模型代下均可）
  { id: 'beat_rookie', group: 'ai', name: '拔刀吧，三轮', description: '击败内置人机「三轮霞」' },
  { id: 'beat_park', group: 'ai', name: '我最好的挚友', description: '击败内置人机「东堂葵」' },
  { id: 'beat_dorm', group: 'ai', name: '猴子也会下棋', description: '击败内置人机「夏油杰」' },
  { id: 'beat_provincial', group: 'ai', name: '会赢的', description: '击败内置人机「五条悟」' },
  { id: 'beat_master', group: 'ai', name: '会适应的', description: '击败内置人机「魔虚罗」' },
  { id: 'beat_all_ai', group: 'ai', name: '天上天下唯我独尊', description: '通关全部 5 档内置人机' },

  // 五、模型炼丹（7 项）
  { id: 'first_rank_up', group: 'model', name: '榜上有名', description: '名下模型首次打榜成功并升位' },
  { id: 'custom_arch_model', group: 'model', name: '自成一派', description: '上传一个自定义网络架构（JSON + NPZ）模型' },
  { id: 'rating_1800', group: 'model', name: '渐入佳境', description: '名下已定级模型达到 Rating 1800 及以上' },
  { id: 'rank_leap_3', group: 'model', name: '越级飞升', description: '单场打榜一次性上升 3 个及以上名次' },
  { id: 'giant_slayer', group: 'model', name: '以小博大', description: '用参数量不及守擂方 2/3 的模型打榜成功' },
  { id: 'rating_2100', group: 'model', name: '傲视群雄', description: '名下已定级模型达到 Rating 2100 及以上' },
  { id: 'rank_1', group: 'model', name: '登峰造极', description: '名下模型登上排行榜第 1 名' },

  // 六、全满贯（1 项）
  {
    id: GRAND_ACHIEVEMENT_ID,
    group: 'grand',
    name: '全满贯宗师',
    description: `达成其余任意 ${GRAND_UNLOCK_TARGET} 项成就，解锁专属不可更改名片印章`
  }
]);

const ACHIEVEMENT_MAP = new Map(ACHIEVEMENTS.map((a) => [a.id, a]));
const OTHER_ACHIEVEMENT_IDS = ACHIEVEMENTS.filter((a) => a.id !== GRAND_ACHIEVEMENT_ID).map((a) => a.id);
const PIECE_VALUE = { r: 900, c: 450, n: 420, a: 210, b: 210, p: 100 };
const ALL_AI_IDS = AI_LEVELS.map((l) => l.id);

export function getAchievement(id) {
  return ACHIEVEMENT_MAP.get(id) || null;
}

export function parsePinned(raw, unlockedSet) {
  let list = [];
  try {
    const parsed = JSON.parse(raw || '[]');
    if (Array.isArray(parsed)) list = parsed;
  } catch {
    list = [];
  }
  const seen = new Set();
  const out = [];
  for (const id of list) {
    if (typeof id !== 'string' || !ACHIEVEMENT_MAP.has(id) || seen.has(id)) continue;
    if (unlockedSet && !unlockedSet.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_PINNED_ACHIEVEMENTS) break;
  }
  return out;
}

function majorPieceCount(board, color) {
  let count = 0;
  for (let i = 0; i < 90; i++) {
    const p = board?.[i];
    if (p && p.color === color && (p.type === 'r' || p.type === 'n' || p.type === 'c')) {
      count += 1;
    }
  }
  return count;
}

function rookCount(board, color) {
  let count = 0;
  for (let i = 0; i < 90; i++) {
    const p = board?.[i];
    if (p && p.color === color && p.type === 'r') count += 1;
  }
  return count;
}

function checkStreakAtEnd(history, myColor) {
  let streak = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const step = history[i];
    if (!step) break;
    if (step.color !== myColor) continue;
    if (step.check) streak += 1;
    else break;
  }
  return streak;
}

function isFaceToFaceMate(board, myColor, oppColor) {
  let myKing = -1;
  let oppKing = -1;
  for (let i = 0; i < 90; i++) {
    const p = board?.[i];
    if (!p || p.type !== 'k') continue;
    if (p.color === myColor) myKing = i;
    else if (p.color === oppColor) oppKing = i;
  }
  if (myKing < 0 || oppKing < 0) return false;
  const myR = Math.floor(myKing / 9);
  const myC = myKing % 9;
  const oppR = Math.floor(oppKing / 9);
  const oppC = oppKing % 9;
  const oppMinR = oppColor === 'red' ? 7 : 0;
  const oppMaxR = oppColor === 'red' ? 9 : 2;
  const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  for (const [dr, dc] of dirs) {
    const nr = oppR + dr;
    const nc = oppC + dc;
    if (nr < oppMinR || nr > oppMaxR || nc < 3 || nc > 5) continue;
    if (nc !== myC) continue;
    const occ = board[nr * 9 + nc];
    if (occ && occ.color === oppColor) continue;
    const lo = Math.min(myR, nr) + 1;
    const hi = Math.max(myR, nr);
    let clear = true;
    for (let r = lo; r < hi; r++) {
      if (board[r * 9 + myC]) {
        clear = false;
        break;
      }
    }
    if (clear) return true;
  }
  return false;
}

function peakMaterialDeficit(history, myColor, oppColor) {
  let diff = 0;
  let minDiff = 0;
  for (const step of history) {
    const cap = step?.captured;
    if (!cap || !cap.type) continue;
    const val = PIECE_VALUE[cap.type] || 0;
    if (!val) continue;
    const victimColor = cap.color || (step.color === 'red' ? 'black' : 'red');
    if (victimColor === myColor) diff -= val;
    else if (victimColor === oppColor) diff += val;
    if (diff < minDiff) minDiff = diff;
  }
  return -minDiff;
}

function countJujutsuCardUses(state, color) {
  const history = Array.isArray(state.history) ? state.history : [];
  const fromHistory = history.filter((step) => step && step.color === color && Boolean(step.cardId)).length;
  const jj = state.jujutsu;
  if (!jj) return fromHistory;
  const usedLen = Array.isArray(jj.used?.[color]) ? jj.used[color].length : 0;
  const reinfUsed = jj.reinforcements?.[color]?.usedAtPly != null ? 1 : 0;
  return Math.max(fromHistory, usedLen + reinfUsed);
}

const RATING_ACHIEVEMENT_DESCRIPTIONS = Object.freeze({
  first_rank_up: '名下模型完成 3 轮定级并正式登上 Rating 排行榜',
  custom_arch_model: '上传自定义网络架构（JSON + NPZ）模型并完成 3 轮定级',
  giant_slayer: '用参数量不及对手 2/3 的模型在模型评测中胜出',
  rank_leap_3: '在完成定级后的排位评测中击败赛前 Rating 高于己方至少 120 分的对手',
  rank_1: '名下模型登上 Rating 排行榜第 1 名'
});
const RATING_UPSET_TARGET = 120;
const RATING_TIER_1_TARGET = 1800;
const RATING_TIER_2_TARGET = 2100;

export function createAchievementService({ store, ratingEnabled = false }) {
  const { db } = store;

  const q = {
    userProfile: db.prepare('SELECT id, pinned_achievements, custom_seal, checkin_streak FROM users WHERE id=?'),
    userCards: db.prepare('SELECT card_id FROM user_cards WHERE user_id=?'),
    hasFullCheckin: db.prepare("SELECT 1 FROM coin_ledger WHERE user_id=? AND kind='checkin' AND delta >= 40 LIMIT 1"),
    userModels: db.prepare('SELECT id, architecture, param_count FROM models WHERE owner=?'),
    userRankOne: db.prepare(`
      SELECT 1 FROM leaderboard AS l
      JOIN models AS m ON m.id = l.model_id
      WHERE m.owner = ? AND l.rank = 1 LIMIT 1
    `),
    userRatingRankOne: db.prepare(`
      SELECT 1 FROM rating_board WHERE owner_id = ? AND rank = 1 LIMIT 1
    `),
    userRatingProgress: db.prepare(`
      SELECT max(placements) AS max_placements FROM rating_versions WHERE owner_id = ?
    `),
    userCustomArchPlaced: db.prepare(`
      SELECT 1 FROM rating_versions AS r
      JOIN models AS m ON m.id = r.model_id
      WHERE r.owner_id = ? AND r.placements = 3 AND m.architecture = ? LIMIT 1
    `),
    userRatingPeak: db.prepare(`
      SELECT max(pts) AS peak_rating FROM (
        SELECT points AS pts FROM rating_versions WHERE owner_id = ? AND placements = 3
        UNION ALL
        SELECT challenger_before + COALESCE(delta, 0) AS pts FROM rating_series
        WHERE challenger_owner = ? AND placement = 0 AND settled_at IS NOT NULL
        UNION ALL
        SELECT defender_before + COALESCE(defender_delta, -COALESCE(delta, 0)) AS pts FROM rating_series
        WHERE defender_owner = ? AND placement = 0 AND settled_at IS NOT NULL
      )
    `),
    userChallenges: db.prepare(`
      SELECT c.id, c.defender_id, c.challenger_owner, c.defender_owner,
             c.challenger_rank_before, c.challenger_rank_after,
             c.challenger_params, c.defender_params,
             c.challenger_points, c.defender_points, c.succeeded, c.finished_at,
             s.placement AS rating_placement,
             s.challenger_before AS rating_c_before, s.defender_before AS rating_d_before
      FROM leaderboard_challenges AS c
      LEFT JOIN rating_series AS s ON s.challenge_id = c.id
      WHERE (c.challenger_owner = ? OR c.defender_owner = ?)
        AND c.challenger_owner <> c.defender_owner
        AND c.status = 'completed'
    `),
    userRooms: db.prepare(`
      SELECT code, red_id, black_id, state, finished_at FROM rooms
      WHERE (red_id = ? OR black_id = ?) AND finished_at IS NOT NULL
        AND json_extract(state, '$.winner') IN ('red', 'black', 'draw')
        AND json_extract(state, '$.reason') IS NOT 'model_error'
      ORDER BY finished_at ASC, code ASC
    `),
    listUnlocked: db.prepare('SELECT achievement_id, unlocked_at FROM user_achievements WHERE user_id=?'),
    unlock: db.prepare('INSERT OR IGNORE INTO user_achievements (user_id, achievement_id, unlocked_at) VALUES (?, ?, ?)'),
    savePinned: db.prepare('UPDATE users SET pinned_achievements=? WHERE id=?'),
    saveSealOnce: db.prepare("UPDATE users SET custom_seal=?, custom_seal_set_at=? WHERE id=? AND custom_seal=''")
  };

  function syncForUser(userId) {
    const profile = q.userProfile.get(userId);
    if (!profile) return { unlocked: new Map(), pinned: [] };

    const existing = new Map();
    for (const row of q.listUnlocked.all(userId)) {
      if (ACHIEVEMENT_MAP.has(row.achievement_id)) {
        existing.set(row.achievement_id, row.unlocked_at);
      }
    }
    const earned = new Set();

    // 1. Check-in streak
    const checkinStreak = Math.max(0, Number(profile.checkin_streak || 0));
    if (checkinStreak >= 7) earned.add('checkin_streak_7');
    try {
      if (q.hasFullCheckin.get(userId)) earned.add('checkin_streak_7');
    } catch { /* coin_ledger optional in minimal tests */ }

    // 2. Models & leaderboard challenges (supports both Rating mode and legacy ladder)
    const models = q.userModels.all(userId);
    if (!ratingEnabled && models.some((m) => m.architecture === CUSTOM_MODEL_ARCHITECTURE)) {
      earned.add('custom_arch_model');
    }
    if (q.userRankOne.get(userId)) earned.add('rank_1');
    let maxPlacements = 0;
    let peakPlacedRating = 0;
    try {
      if (q.userRatingRankOne.get(userId)) earned.add('rank_1');
      maxPlacements = Number(q.userRatingProgress.get(userId)?.max_placements || 0);
      if (maxPlacements >= 3) earned.add('first_rank_up');
      if (ratingEnabled && q.userCustomArchPlaced.get(userId, CUSTOM_MODEL_ARCHITECTURE)) {
        earned.add('custom_arch_model');
      }
      peakPlacedRating = Math.max(0, Math.floor(Number(q.userRatingPeak.get(userId, userId, userId)?.peak_rating || 0)));
      if (peakPlacedRating >= RATING_TIER_1_TARGET) earned.add('rating_1800');
      if (peakPlacedRating >= RATING_TIER_2_TARGET) earned.add('rating_2100');
    } catch { /* rating tables optional in minimal tests */ }

    let maxRankLeap = 0;
    let maxRatingUpset = 0;
    const beatenAi = new Set();
    for (const ch of q.userChallenges.all(userId, userId)) {
      const isChallenger = ch.challenger_owner === userId;
      const myWon = isChallenger ? ch.succeeded === 1 : ch.defender_points > ch.challenger_points;
      if (!myWon) continue;
      if (isChallenger) {
        if (ch.challenger_rank_after != null && ch.challenger_rank_after < ch.challenger_rank_before) {
          earned.add('first_rank_up');
          const leap = ch.challenger_rank_before - ch.challenger_rank_after;
          if (leap > maxRankLeap) maxRankLeap = leap;
          if (leap >= 3) earned.add('rank_leap_3');
        }
        if (ch.challenger_rank_after === 1) earned.add('rank_1');
        if (typeof ch.defender_id === 'string' && ch.defender_id.startsWith('ai:')) {
          const level = ch.defender_id.slice(3);
          if (ALL_AI_IDS.includes(level)) {
            beatenAi.add(level);
            earned.add(`beat_${level}`);
          }
        }
      }
      const myParams = isChallenger ? ch.challenger_params : ch.defender_params;
      const oppParams = isChallenger ? ch.defender_params : ch.challenger_params;
      if (Number.isInteger(myParams) && Number.isInteger(oppParams)
          && myParams > 0 && oppParams > 0 && myParams * 3 < oppParams * 2) {
        earned.add('giant_slayer');
      }
      if (ch.rating_placement === 0 && Number.isFinite(ch.rating_c_before) && Number.isFinite(ch.rating_d_before)) {
        const myBefore = isChallenger ? ch.rating_c_before : ch.rating_d_before;
        const oppBefore = isChallenger ? ch.rating_d_before : ch.rating_c_before;
        const upset = Math.floor(oppBefore - myBefore);
        if (upset > maxRatingUpset) maxRatingUpset = upset;
        if (upset >= RATING_UPSET_TARGET) earned.add('rank_leap_3');
      }
    }

    // 2b. Owned entertainment cards
    const ownedCardSet = new Set(FREE_CARD_IDS);
    try {
      for (const r of q.userCards.all(userId)) ownedCardSet.add(r.card_id);
    } catch { /* user_cards optional in minimal tests */ }
    const ownedCardCount = ownedCardSet.size;
    if (ownedCardCount >= 8) earned.add('jj_cards_6');

    // 3. Rooms (gameplay, AI trials, tactics, entertainment mode)
    const rooms = q.userRooms.all(userId, userId);
    let totalGames = 0;
    let curWinStreak = 0;
    let maxWinStreak = 0;
    let maxPlies = 0;
    const friendOpponents = new Set();
    const lastOutcomeByOpp = new Map();

    for (const row of rooms) {
      let state;
      try { state = JSON.parse(row.state); } catch { continue; }
      const myColor = row.red_id === userId ? 'red' : row.black_id === userId ? 'black' : null;
      if (!myColor) continue;
      const oppColor = myColor === 'red' ? 'black' : 'red';
      const outcome = state.winner === 'draw' ? 'draw' : state.winner === myColor ? 'win' : 'loss';
      const history = Array.isArray(state.history) ? state.history : [];
      const isMyHuman = state.controllers?.[myColor]?.kind !== 'model';
      const isOppHuman = state.controllers?.[oppColor]?.kind !== 'model';
      const oppUserId = oppColor === 'red' ? row.red_id : row.black_id;
      const isHumanVsHuman = !state.ai && !state.soloModel
        && Boolean(oppUserId) && oppUserId !== userId
        && isMyHuman && isOppHuman;

      if (state.mode === 'jujutsu') {
        if (isHumanVsHuman) {
          // Sukuna multi-kill triggers on any completed human entertainment match where user cast it
          const hasSukunaMulti = history.some(
            (step) => step && step.color === myColor && step.cardId === 'sukuna'
              && step.captured && Array.isArray(step.additionalCaptures) && step.additionalCaptures.length >= 1
          );
          if (hasSukunaMulti) earned.add('jj_sukuna_multi');

          if (outcome === 'win') {
            earned.add('jj_first_win');
            const myCardsUsed = countJujutsuCardUses(state, myColor);
            const oppCardsUsed = countJujutsuCardUses(state, oppColor);
            if (myCardsUsed >= 4) earned.add('jj_full_hand_win');
            if ((state.jujutsu?.getoUses?.[myColor] || 0) >= 1) earned.add('jj_geto_promote_win');
            if (!['left', 'disconnected'].includes(state.reason) && myCardsUsed === 0 && oppCardsUsed >= 2) {
              earned.add('jj_no_card_win');
            }
            if (state.reason === 'checkmate' && history.length > 0) {
              let usedCardOnMatingTurn = false;
              for (let i = history.length - 1; i >= 0; i--) {
                const step = history[i];
                if (!step || step.color !== myColor) break;
                if (step.cardId) {
                  usedCardOnMatingTurn = true;
                  break;
                }
              }
              if (usedCardOnMatingTurn) earned.add('jj_card_turn_mate');
            }
          }
        }
        // Entertainment mode matches strictly isolate from all non-entertainment achievements.
        continue;
      }

      // Built-in AI trials (both human play and user's own model are allowed)
      if (state.ai && state.ai.color === oppColor) {
        const level = state.ai.level;
        if (outcome === 'win' && ALL_AI_IDS.includes(level)) {
          beatenAi.add(level);
          earned.add(`beat_${level}`);
        }
      }

      // All gameplay & tactical achievements only count human-vs-human conventional matches.
      if (!isHumanVsHuman) continue;

      const plies = history.length;
      totalGames += 1;
      friendOpponents.add(oppUserId);

      const prevVsOpp = lastOutcomeByOpp.get(oppUserId);
      if (prevVsOpp === 'loss' && outcome === 'win') {
        earned.add('revenge_win');
      }
      if (outcome === 'win' || outcome === 'loss') {
        lastOutcomeByOpp.set(oppUserId, outcome);
      }

      if (outcome === 'win') {
        curWinStreak += 1;
        if (curWinStreak > maxWinStreak) maxWinStreak = curWinStreak;
      } else {
        if (outcome === 'draw') earned.add('long_game');
        curWinStreak = 0;
      }

      if (plies > maxPlies) maxPlies = plies;
      if (plies >= 100) earned.add('long_game');

      if (outcome === 'win') {
        if (Number(state.wager) >= 20 && state.wagerLocked) {
          earned.add('high_wager_win');
        }
        if (!['left', 'disconnected'].includes(state.reason) && peakMaterialDeficit(history, myColor, oppColor) >= 900) {
          earned.add('underdog_mate');
        }
        if (state.reason === 'stalemate') earned.add('stalemate_win');
        if (state.reason === 'checkmate') {
          if (plies <= 40) earned.add('fast_mate');
          if (checkStreakAtEnd(history, myColor) >= 3) earned.add('check_streak_mate');
          if (Array.isArray(state.board) && state.board.length === 90) {
            if (isFaceToFaceMate(state.board, myColor, oppColor)) earned.add('face_to_face_mate');
            if (rookCount(state.board, myColor) === 0) earned.add('no_rook_mate');
            const last = history.at(-1);
            const matingPiece = last && last.color === myColor ? state.board[last.to] : null;
            if (matingPiece?.color === myColor) {
              if (matingPiece.type === 'c') earned.add('cannon_mate');
              else if (matingPiece.type === 'n') earned.add('horse_mate');
              else if (matingPiece.type === 'p') earned.add('pawn_mate');
            }
          }
        }
        if (plies >= 2 && !['left', 'disconnected'].includes(state.reason)
            && Array.isArray(state.board) && state.board.length === 90
            && majorPieceCount(state.board, myColor) === 6) {
          earned.add('no_major_loss');
        }
      }
    }

    if (totalGames >= 25) earned.add('games_50');
    if (maxWinStreak >= 4) earned.add('win_streak_5');
    if (friendOpponents.size >= 4) earned.add('friends_5');
    if (ALL_AI_IDS.every((id) => beatenAi.has(id))) earned.add('beat_all_ai');

    const otherUnlockedCount = OTHER_ACHIEVEMENT_IDS.filter((id) => existing.has(id) || earned.has(id)).length;
    if (otherUnlockedCount >= GRAND_UNLOCK_TARGET) {
      earned.add(GRAND_ACHIEVEMENT_ID);
    }

    const now = Date.now();
    const newlyUnlocked = [];
    for (const id of earned) {
      if (!existing.has(id)) {
        q.unlock.run(userId, id, now);
        existing.set(id, now);
        newlyUnlocked.push(id);
      }
    }

    const rawProgress = {
      long_game: [maxPlies, 100],
      friends_5: [friendOpponents.size, 4],
      checkin_streak_7: [checkinStreak, 7],
      win_streak_5: [maxWinStreak, 4],
      games_50: [totalGames, 25],
      jj_cards_6: [ownedCardCount, 8],
      beat_all_ai: [beatenAi.size, ALL_AI_IDS.length],
      first_rank_up: ratingEnabled ? [maxPlacements, 3] : [0, 1],
      rating_1800: [peakPlacedRating, RATING_TIER_1_TARGET],
      rating_2100: [peakPlacedRating, RATING_TIER_2_TARGET],
      rank_leap_3: ratingEnabled ? [maxRatingUpset, RATING_UPSET_TARGET] : [maxRankLeap, 3],
      [GRAND_ACHIEVEMENT_ID]: [otherUnlockedCount, GRAND_UNLOCK_TARGET]
    };
    const progress = {};
    for (const a of ACHIEVEMENTS) {
      const [cur, target] = rawProgress[a.id] || [0, 1];
      progress[a.id] = {
        current: existing.has(a.id) ? target : Math.min(cur, target),
        target
      };
    }

    const pinned = parsePinned(profile.pinned_achievements, existing);
    return { unlocked: existing, pinned, progress, newlyUnlocked, customSeal: profile.custom_seal || '' };
  }

  function describe(a) {
    return (ratingEnabled && RATING_ACHIEVEMENT_DESCRIPTIONS[a.id]) || a.description;
  }

  function snapshot(userId) {
    const { unlocked, pinned, progress, customSeal } = syncForUser(userId);
    return {
      groups: ACHIEVEMENT_GROUPS,
      catalog: ACHIEVEMENTS.map((a) => ({
        id: a.id,
        group: a.group,
        groupLabel: GROUP_LABELS[a.group],
        name: a.name,
        description: describe(a)
      })),
      unlocked: Object.fromEntries(unlocked),
      progress,
      pinned,
      maxPinned: MAX_PINNED_ACHIEVEMENTS,
      customSeal,
      canSetSeal: unlocked.has(GRAND_ACHIEVEMENT_ID) && !customSeal,
      grandAchievementId: GRAND_ACHIEVEMENT_ID
    };
  }

  function cardSummaryForUser(userId) {
    const { unlocked, pinned, customSeal } = syncForUser(userId);
    return {
      achievementUnlocked: unlocked.size,
      achievementTotal: ACHIEVEMENTS.length,
      customSeal,
      pinnedAchievements: pinned
        .map((id) => ACHIEVEMENT_MAP.get(id))
        .filter(Boolean)
        .map((a) => ({ id: a.id, name: a.name, description: describe(a) }))
    };
  }

  function setCustomSeal(userId, rawSeal) {
    const { unlocked, customSeal } = syncForUser(userId);
    if (!unlocked.has(GRAND_ACHIEVEMENT_ID)) {
      return { error: `达成其余任意 ${GRAND_UNLOCK_TARGET} 项成就解锁「全满贯宗师」后，才可篆刻专属名片印章。`, status: 403 };
    }
    if (customSeal) {
      return { error: '专属印章一经刻下便不可更改。', status: 409, code: 'seal_locked' };
    }
    const seal = clean(rawSeal);
    const len = size(seal);
    if (typeof rawSeal !== 'string' || len < 2 || len > 6 || seal.length > 64 ||
        /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\s]/u.test(seal)) {
      return { error: '专属印章请填写 2 至 6 个字（不含空格）。', status: 400 };
    }
    const res = q.saveSealOnce.run(seal, Date.now(), userId);
    if (!res.changes) {
      return { error: '专属印章一经刻下便不可更改。', status: 409, code: 'seal_locked' };
    }
    return { customSeal: seal };
  }

  function setPinned(userId, ids) {
    if (!Array.isArray(ids)) return { error: '请选择有效的成就列表。' };
    const { unlocked } = syncForUser(userId);
    const seen = new Set();
    const cleaned = [];
    for (const id of ids) {
      if (typeof id !== 'string' || !ACHIEVEMENT_MAP.has(id)) {
        return { error: '包含未知的成就编号。' };
      }
      if (!unlocked.has(id)) {
        return { error: '只能勾选已解锁的成就展示在名片上。' };
      }
      if (!seen.has(id)) {
        seen.add(id);
        cleaned.push(id);
      }
    }
    if (cleaned.length > MAX_PINNED_ACHIEVEMENTS) {
      return { error: `名片最多同时展示 ${MAX_PINNED_ACHIEVEMENTS} 个成就。` };
    }
    q.savePinned.run(JSON.stringify(cleaned), userId);
    return { pinned: cleaned };
  }

  return {
    syncForUser,
    snapshot,
    cardSummaryForUser,
    setPinned,
    setCustomSeal
  };
}
