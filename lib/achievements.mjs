import { AI_LEVELS } from '../engine.mjs';
import { CUSTOM_MODEL_ARCHITECTURE } from '../xiaozu-model.mjs';
import { clean, size } from './http.mjs';
import { CARDS, FREE_CARD_IDS } from './jujutsu.mjs';

export const MAX_PINNED_ACHIEVEMENTS = 3;
export const GRAND_ACHIEVEMENT_ID = 'all_achievements';
const SSR_CARD_IDS = new Set(CARDS.filter((c) => c.tier === 'ssr').map((c) => c.id));

export const ACHIEVEMENT_GROUPS = Object.freeze([
  { id: 'daily', label: '对弈历程' },
  { id: 'ai', label: '人机试炼' },
  { id: 'tactics', label: '妙手终局' },
  { id: 'model', label: '模型打榜' },
  { id: 'jujutsu', label: '娱乐卡牌' },
  { id: 'grand', label: '全满贯' }
]);

const GROUP_LABELS = Object.fromEntries(ACHIEVEMENT_GROUPS.map((g) => [g.id, g.label]));

export const ACHIEVEMENTS = Object.freeze([
  // 一、对弈历程
  { id: 'first_game', group: 'daily', name: '初出茅庐', description: '亲自完成第 1 盘真人对局' },
  { id: 'first_win', group: 'daily', name: '旗开得胜', description: '亲自赢下第 1 盘真人对局' },
  { id: 'first_loss', group: 'daily', name: '胜败乃兵家常事', description: '亲自输掉第 1 盘真人对局' },
  { id: 'first_draw', group: 'daily', name: '握手言和', description: '亲自达成第 1 盘真人和棋' },
  { id: 'win_streak_5', group: 'daily', name: '势如破竹', description: '在真人对局中连续赢下 5 盘' },
  { id: 'loss_streak_8', group: 'daily', name: '黄金马桶候选人', description: '在真人对局中连续输掉 8 盘' },
  { id: 'losses_30', group: 'daily', name: '臭棋篓子认证', description: '在真人对局中累计输掉 30 盘' },
  { id: 'early_resign', group: 'daily', name: '三十六计走为上', description: '真人对局开局 10 回合（20 步）内主动认输' },
  { id: 'friends_5', group: 'daily', name: '以棋会友', description: '与至少 5 位不同好友完成过真人对弈' },
  { id: 'games_50', group: 'daily', name: '久经沙场', description: '累计完成 50 盘真人对局' },
  { id: 'custom_style', group: 'daily', name: '独家棋风', description: '自定义过棋子样式、字体或河界署名' },
  { id: 'custom_audio', group: 'daily', name: '声临其境', description: '上传过自定义音效或背景音乐' },

  // 二、人机试炼（亲自下棋或模型代下均可）
  { id: 'lose_rookie', group: 'ai', name: '真的是有用的三轮', description: '输给内置人机「三轮霞」' },
  { id: 'beat_rookie', group: 'ai', name: '拔刀吧，三轮', description: '击败内置人机「三轮霞」' },
  { id: 'beat_park', group: 'ai', name: '我最好的挚友', description: '击败内置人机「东堂葵」' },
  { id: 'beat_dorm', group: 'ai', name: '猴子也会下棋', description: '击败内置人机「夏油杰」' },
  { id: 'beat_provincial', group: 'ai', name: '会赢的', description: '击败内置人机「五条悟」' },
  { id: 'beat_master', group: 'ai', name: '会适应的', description: '击败内置人机「魔虚罗」' },
  { id: 'beat_all_ai', group: 'ai', name: '天上天下唯我独尊', description: '通关全部 5 档内置人机' },

  // 三、棋局名场面
  { id: 'fast_mate', group: 'tactics', name: '速战速决', description: '20 回合（40 步）内将死对手' },
  { id: 'long_game', group: 'tactics', name: '棋逢对手', description: '单局走满 120 步（60 回合）以上' },
  { id: 'stalemate_win', group: 'tactics', name: '瓮中捉鳖', description: '通过「困毙」赢下对局' },
  { id: 'underdog_mate', group: 'tactics', name: '以少胜多', description: '将死对手时己方剩余子力总分落后于对方' },
  { id: 'cannon_mate', group: 'tactics', name: '一炮定乾坤', description: '最后一着由「炮」将死对手' },
  { id: 'horse_mate', group: 'tactics', name: '铁马冰河', description: '最后一着由「马」将死对手' },
  { id: 'pawn_mate', group: 'tactics', name: '小兵立大功', description: '最后一着由「兵／卒」将死对手' },
  { id: 'no_major_loss', group: 'tactics', name: '大子零阵亡', description: '获胜且己方未损失任何车、马、炮' },

  // 四、炼丹与打榜
  { id: 'first_model', group: 'model', name: '初入丹道', description: '首次上传一个模型' },
  { id: 'custom_arch_model', group: 'model', name: '自成一派', description: '上传一个自定义网络架构（JSON + NPZ）模型' },
  { id: 'first_rank_up', group: 'model', name: '榜上有名', description: '名下模型首次打榜成功并升位' },
  { id: 'giant_slayer', group: 'model', name: '以小博大', description: '用参数量不及守擂方 2/3 的模型打榜成功' },
  { id: 'rank_leap_3', group: 'model', name: '越级飞升', description: '单场打榜一次性上升 3 个及以上名次' },
  { id: 'ai_slayer_model', group: 'model', name: '人机克星', description: '名下模型在排行榜上击败任意一档内置人机' },
  { id: 'rank_1', group: 'model', name: '登峰造极', description: '名下模型登上排行榜第 1 名' },

  // 五、娱乐卡牌
  { id: 'jj_first_win', group: 'jujutsu', name: '咒术师入场', description: '赢得第 1 场娱乐卡牌模式对局' },
  { id: 'jj_ten_wins', group: 'jujutsu', name: '特级术师', description: '累计赢得 10 场娱乐卡牌模式对局' },
  { id: 'jj_domain_win', group: 'jujutsu', name: '领域压制', description: '在娱乐卡牌对局中发动特级卡牌并获胜' },
  { id: 'jj_cards_6', group: 'jujutsu', name: '术式收藏家', description: '累计解锁至少 6 张娱乐卡牌' },
  { id: 'jj_cards_all', group: 'jujutsu', name: '咒具全图鉴', description: `集齐全部 ${CARDS.length} 张娱乐卡牌` },

  // 六、全满贯
  { id: GRAND_ACHIEVEMENT_ID, group: 'grand', name: '全满贯宗师', description: '达成其余全部 39 项成就，解锁专属不可更改名片印章' }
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

function boardMaterial(board, color) {
  let total = 0;
  for (let i = 0; i < 90; i++) {
    const p = board?.[i];
    if (p && p.color === color && p.type !== 'k') {
      total += PIECE_VALUE[p.type] || 0;
    }
  }
  return total;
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

const RATING_ACHIEVEMENT_DESCRIPTIONS = Object.freeze({
  first_rank_up: '名下模型完成 3 轮定级并正式登上 Rating 排行榜',
  giant_slayer: '用参数量不及对手 2/3 的模型在模型评测中胜出',
  rank_leap_3: '在完成定级后的排位评测中击败赛前 Rating 高于己方至少 120 分的对手',
  ai_slayer_model: '名下模型在模型评测中击败任意一档内置人机',
  rank_1: '名下模型登上 Rating 排行榜第 1 名'
});
const RATING_UPSET_TARGET = 120;

export function createAchievementService({ store, ratingEnabled = false }) {
  const { db } = store;

  const q = {
    userProfile: db.prepare('SELECT id, river_name, pieces, piece_font, pinned_achievements, custom_seal FROM users WHERE id=?'),
    userCards: db.prepare('SELECT card_id FROM user_cards WHERE user_id=?'),
    hasCustomSound: db.prepare('SELECT 1 FROM piece_sounds WHERE user_id=? LIMIT 1'),
    hasCustomMusic: db.prepare('SELECT 1 FROM background_music WHERE owner=? LIMIT 1'),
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

    const existing = new Map(
      q.listUnlocked.all(userId).map((row) => [row.achievement_id, row.unlocked_at])
    );
    const earned = new Set();

    // 1. Profile customization & custom audio
    let pieces = {};
    try { pieces = JSON.parse(profile.pieces || '{}'); } catch { pieces = {}; }
    if (profile.river_name || profile.piece_font || Object.keys(pieces).length > 0) {
      earned.add('custom_style');
    }
    try {
      if (q.hasCustomSound.get(userId) || q.hasCustomMusic.get(userId)) {
        earned.add('custom_audio');
      }
    } catch { /* Sound tables optional in minimal tests. */ }

    // 2. Models & leaderboard challenges (supports both Rating mode and legacy ladder)
    const models = q.userModels.all(userId);
    if (models.length > 0) earned.add('first_model');
    if (models.some((m) => m.architecture === CUSTOM_MODEL_ARCHITECTURE)) earned.add('custom_arch_model');
    if (q.userRankOne.get(userId)) earned.add('rank_1');
    let maxPlacements = 0;
    try {
      if (q.userRatingRankOne.get(userId)) earned.add('rank_1');
      maxPlacements = Number(q.userRatingProgress.get(userId)?.max_placements || 0);
      if (maxPlacements >= 3) earned.add('first_rank_up');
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
          earned.add('ai_slayer_model');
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
    if (ownedCardCount >= 6) earned.add('jj_cards_6');
    if (ownedCardCount >= CARDS.length) earned.add('jj_cards_all');

    // 3. Rooms (gameplay, AI trials, tactics, entertainment mode)
    const rooms = q.userRooms.all(userId, userId);
    let totalGames = 0;
    let totalLosses = 0;
    let jjWins = 0;
    let curWinStreak = 0;
    let maxWinStreak = 0;
    let curLossStreak = 0;
    let maxLossStreak = 0;
    let maxPlies = 0;
    const friendOpponents = new Set();

    for (const row of rooms) {
      let state;
      try { state = JSON.parse(row.state); } catch { continue; }
      const myColor = row.red_id === userId ? 'red' : row.black_id === userId ? 'black' : null;
      if (!myColor) continue;
      const oppColor = myColor === 'red' ? 'black' : 'red';
      const outcome = state.winner === 'draw' ? 'draw' : state.winner === myColor ? 'win' : 'loss';
      if (state.mode === 'jujutsu') {
        const isMyHuman = state.controllers?.[myColor]?.kind !== 'model';
        const isOppHuman = state.controllers?.[oppColor]?.kind !== 'model';
        const oppUserId = oppColor === 'red' ? row.red_id : row.black_id;
        if (!state.ai && !state.soloModel && oppUserId && oppUserId !== userId && isMyHuman && isOppHuman && outcome === 'win') {
          jjWins += 1;
          earned.add('jj_first_win');
          const used = state.jujutsu?.used?.[myColor] || [];
          const reinforcement = state.jujutsu?.reinforcements?.[myColor];
          if (used.some((id) => SSR_CARD_IDS.has(id))
              || (reinforcement?.usedAtPly != null && SSR_CARD_IDS.has(reinforcement.cardId))) {
            earned.add('jj_domain_win');
          }
        }
        // Entertainment mode matches strictly isolate from all non-entertainment achievements.
        continue;
      }
      const history = Array.isArray(state.history) ? state.history : [];
      const plies = history.length;
      const isMyHuman = state.controllers?.[myColor]?.kind !== 'model';
      const isOppHuman = state.controllers?.[oppColor]?.kind !== 'model';
      const oppUserId = oppColor === 'red' ? row.red_id : row.black_id;
      const isHumanVsHuman = !state.ai && !state.soloModel
        && Boolean(oppUserId) && oppUserId !== userId
        && isMyHuman && isOppHuman;

      // Built-in AI trials (both human play and user's own model are allowed)
      if (state.ai && state.ai.color === oppColor) {
        const level = state.ai.level;
        if (outcome === 'loss' && level === 'rookie') earned.add('lose_rookie');
        if (outcome === 'win') {
          beatenAi.add(level);
          if (level === 'rookie') earned.add('beat_rookie');
          else if (level === 'park') earned.add('beat_park');
          else if (level === 'dorm') earned.add('beat_dorm');
          else if (level === 'provincial') earned.add('beat_provincial');
          else if (level === 'master') earned.add('beat_master');
        }
      }

      // All gameplay & tactical achievements only count human-vs-human matches.
      if (!isHumanVsHuman) continue;

      totalGames += 1;
      friendOpponents.add(oppUserId);

      if (outcome === 'win') {
        earned.add('first_win');
        curWinStreak += 1;
        curLossStreak = 0;
        if (curWinStreak > maxWinStreak) maxWinStreak = curWinStreak;
      } else if (outcome === 'loss') {
        earned.add('first_loss');
        totalLosses += 1;
        curLossStreak += 1;
        curWinStreak = 0;
        if (curLossStreak > maxLossStreak) maxLossStreak = curLossStreak;
      } else {
        earned.add('first_draw');
        curWinStreak = 0;
        curLossStreak = 0;
      }

      if (plies > maxPlies) maxPlies = plies;
      if (plies >= 120) earned.add('long_game');
      if (outcome === 'loss' && state.reason === 'resigned' && plies <= 20) {
        earned.add('early_resign');
      }

      if (outcome === 'win') {
        if (state.reason === 'stalemate') earned.add('stalemate_win');
        if (state.reason === 'checkmate') {
          if (plies <= 40) earned.add('fast_mate');
          if (Array.isArray(state.board) && state.board.length === 90) {
            if (boardMaterial(state.board, myColor) < boardMaterial(state.board, oppColor)) {
              earned.add('underdog_mate');
            }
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

    if (totalGames >= 1) earned.add('first_game');
    if (totalGames >= 50) earned.add('games_50');
    if (totalLosses >= 30) earned.add('losses_30');
    if (maxWinStreak >= 5) earned.add('win_streak_5');
    if (maxLossStreak >= 8) earned.add('loss_streak_8');
    if (friendOpponents.size >= 5) earned.add('friends_5');
    if (jjWins >= 10) earned.add('jj_ten_wins');
    if (ALL_AI_IDS.every((id) => beatenAi.has(id))) earned.add('beat_all_ai');

    const otherUnlockedCount = OTHER_ACHIEVEMENT_IDS.filter((id) => existing.has(id) || earned.has(id)).length;
    if (otherUnlockedCount >= OTHER_ACHIEVEMENT_IDS.length) {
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
      win_streak_5: [maxWinStreak, 5],
      loss_streak_8: [maxLossStreak, 8],
      losses_30: [totalLosses, 30],
      friends_5: [friendOpponents.size, 5],
      games_50: [totalGames, 50],
      beat_all_ai: [beatenAi.size, ALL_AI_IDS.length],
      long_game: [maxPlies, 120],
      first_rank_up: ratingEnabled ? [maxPlacements, 3] : [0, 1],
      rank_leap_3: ratingEnabled ? [maxRatingUpset, RATING_UPSET_TARGET] : [maxRankLeap, 3],
      jj_ten_wins: [jjWins, 10],
      jj_cards_6: [ownedCardCount, 6],
      jj_cards_all: [ownedCardCount, CARDS.length],
      [GRAND_ACHIEVEMENT_ID]: [otherUnlockedCount, OTHER_ACHIEVEMENT_IDS.length]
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
      return { error: `达成其余全部 ${OTHER_ACHIEVEMENT_IDS.length} 项成就解锁「全满贯宗师」后，才可篆刻专属名片印章。`, status: 403 };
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
