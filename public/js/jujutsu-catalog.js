import { CARD_PLAY_COSTS } from './jujutsu-prices.js';
import { EXPANSION_CARDS } from './jujutsu-expansion.js';

export const CARD_UNLOCK_ROUNDS = Object.freeze([5, 10, 15, 20]);
export const FIRST_SSR_ROUND = CARD_UNLOCK_ROUNDS[2];

export const CARD_TIERS = Object.freeze({
  rare: { id: 'rare', label: '二级', short: '二级', cost: CARD_PLAY_COSTS.rare, dupPropCount: 1 },
  sr: { id: 'sr', label: '一级', short: '一级', cost: CARD_PLAY_COSTS.sr, dupPropCount: 2 },
  ssr: { id: 'ssr', label: '特级', short: '特级', cost: CARD_PLAY_COSTS.ssr, dupPropCount: 3 }
});

export const CARDS = Object.freeze([
  // 二级
  {
    id: 'miwa',
    character: '三轮霞',
    grade: '二级',
    skill: '简易领域',
    tier: 'rare',
    consumesTurn: false,
    targetType: 'own_non_king',
    freeDefault: false,
    description: '不占回合。己方一子受反斩保护，对手下回合吃它时双方同归于尽。'
  },
  {
    id: 'inumaki',
    character: '狗卷棘',
    grade: '二级',
    skill: '咒言·别动',
    tier: 'rare',
    consumesTurn: false,
    targetType: 'enemy_non_king',
    freeDefault: false,
    description: '不占回合。定身一枚敌方非将帅子至对手回合结束，无路可走时豁免。'
  },
  {
    id: 'nobara',
    character: '钉崎野蔷薇',
    grade: '二级',
    skill: '刍灵咒法',
    tier: 'rare',
    consumesTurn: false,
    targetType: 'enemy_knockback',
    freeDefault: false,
    description: '不占回合。将一枚敌方非将帅子朝其底线击退一格。'
  },
  {
    id: 'panda',
    character: '熊猫',
    grade: '二级',
    skill: '铁躯护体',
    tier: 'rare',
    consumesTurn: false,
    targetType: 'own_non_king',
    freeDefault: false,
    description: '不占回合。对手下回合不能正常吃掉指定己子，无路可走时豁免。'
  },
  {
    id: 'mai',
    character: '禅院真依',
    grade: '二级',
    skill: '构筑术式',
    tier: 'rare',
    consumesTurn: true,
    targetType: 'mai_pawn_spawn',
    freeDefault: false,
    description: '占回合。己方兵卒不足 5 枚时，在己方兵线空位补 1 枚。'
  },

  { ...EXPANSION_CARDS.nishimiya, grade: '二级' },
  { ...EXPANSION_CARDS.mechamaru, grade: '二级' },
  // 一级
  {
    id: 'maki',
    character: '禅院真希',
    grade: '一级',
    skill: '天与咒缚',
    tier: 'sr',
    consumesTurn: false,
    targetType: 'none',
    freeDefault: false,
    description: '不占走棋权。打出后本局持续生效，己方马不蹩腿、相／象不塞眼。'
  },
  {
    id: 'todo',
    character: '东堂葵',
    grade: '一级',
    skill: '不义游戏',
    tier: 'sr',
    consumesTurn: false,
    targetType: 'swap_own_two',
    freeDefault: false,
    description: '不占回合。互换两枚己方棋子，须符合站位规则且不能自将。'
  },
  {
    id: 'megumi',
    character: '伏黑惠',
    grade: '一级',
    skill: '影遁',
    tier: 'sr',
    consumesTurn: true,
    targetType: 'own_to_own_half_empty',
    freeDefault: false,
    description: '占回合。将己方一枚非将帅子瞬移至己方半场合法空位。'
  },
  { ...EXPANSION_CARDS.higuruma, grade: '一级' },
  { ...EXPANSION_CARDS.choso, grade: '一级' },
  // 特级
  {
    id: 'geto',
    character: '夏油杰',
    grade: '特级',
    skill: '咒灵操术',
    tier: 'ssr',
    consumesTurn: false,
    targetType: 'none',
    freeDefault: false,
    description: '不占回合。本局己方兵卒过河时可升变为车、马或炮，最多 2 次。'
  },
  {
    id: 'gojo',
    character: '五条悟',
    grade: '特级',
    skill: '无量空处',
    tier: 'ssr',
    consumesTurn: false,
    targetType: 'none',
    freeDefault: false,
    description: '本回合连走两步，两步均可吃子，但第 1 步不能将军。'
  },
  {
    id: 'sukuna',
    character: '两面宿傩',
    grade: '特级',
    skill: '伏魔御厨子',
    tier: 'ssr',
    consumesTurn: true,
    targetType: 'shrine_center',
    freeDefault: false,
    description: '占回合。斩除 3×3 区域内除将帅、车外的敌子，最多 2 枚（超出则随机斩杀 2 枚），无视护体与反斩。'
  }
].map(card => ({ ...card, cost: CARD_PLAY_COSTS[card.tier] })));

export const PROPS = Object.freeze([
  // 二级（蓝）
  { id: 'egg', tier: 'rare', category: 'throw', name: '扔臭鸡蛋', subtitle: '砸向对手将帅' },
  { id: 'tea', tier: 'rare', category: 'cheer', name: '奉清茶', subtitle: '敬对手一杯好茶' },
  { id: 'hourglass', tier: 'rare', category: 'aura', name: '催促沙漏', subtitle: '快点落子啦' },
  // 一级（紫）
  { id: 'basket', tier: 'sr', category: 'throw', name: '扣臭棋篓子', subtitle: '喜提草篓一顶' },
  { id: 'firework', tier: 'sr', category: 'cheer', name: '小烟花', subtitle: '这手棋真漂亮' },
  { id: 'blackflash', tier: 'sr', category: 'aura', name: '黑闪火花', subtitle: '黑红闪电震慑' },
  // 特级（金）
  { id: 'toilet', tier: 'ssr', category: 'throw', name: '颁黄金马桶', subtitle: '至尊臭棋荣誉' },
  { id: 'domain', tier: 'ssr', category: 'aura', name: '领域威压', subtitle: '全盘咒力震荡' }
]);

export const CARD_MAP = new Map(CARDS.map(c => [c.id, c]));
export const PROP_MAP = new Map(PROPS.map(p => [p.id, p]));
