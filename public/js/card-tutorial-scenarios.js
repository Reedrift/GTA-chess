import { CARD_MAP, CARDS } from './jujutsu-catalog.js';
import { isExpansionCard } from './jujutsu-expansion.js';
import {
  boardAfterPuppetExpiry,
  enemy,
  expansionPlays,
  gojoFirstMoves,
  inJujutsuCheck,
  isCrossedRiver,
  isLegalSquareForPiece,
  isMaiSpawnSquare,
  isOwnHalf,
  legalMovesWithJujutsu,
  makiEffectOwners,
  moveWithCounter,
  nobaraKnockbackDest,
  resolveSukunaShrine,
  safeAtTurnEnd,
  validSwapBoard
} from './jujutsu-rules.js';

export const sq = (row, col) => row * 9 + col;

export function buildTutorialBoard(pieces) {
  const board = new Array(90).fill(null);
  for (const [row, col, color, type] of pieces) {
    board[sq(row, col)] = { color, type };
  }
  return board;
}

export const CARD_TUTORIALS = Object.freeze([
  // 1. 三轮霞 · 简易领域（二级 · 不占走棋权）
  {
    cardId: 'miwa',
    subtitle: '给己方一子挂上反斩保护，对手下回合吃它即同归于尽。',
    setup: [
      [0, 4, 'black', 'k'],
      [3, 2, 'black', 'r'],
      [3, 6, 'black', 'p'],
      [9, 3, 'red', 'k'],
      [6, 2, 'red', 'r'],
      [7, 6, 'red', 'c']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'miwa',
        title: '发动卡牌',
        prompt: '黑车正瞄准我方红车。先点击「发动简易领域」启用卡牌（不占走棋权）。',
        wrongHint: '请先点击右侧的「发动简易领域」按钮或卡面。'
      },
      {
        type: 'target',
        cardId: 'miwa',
        index: sq(6, 2),
        title: '指定反斩保护对象',
        prompt: '点击棋盘上标亮的红「车」，为其挂上「斩」反斩标记。',
        wrongHint: '请点击标亮位置的红「车」。'
      },
      {
        type: 'move',
        color: 'red',
        from: sq(7, 6),
        to: sq(5, 6),
        title: '瞬发牌不占回合，继续走棋',
        promptFrom: '简易领域不占走棋权，现在仍由红方走棋：请先点击标亮的红「炮」。',
        promptTo: '再点击前方标亮空位，将红「炮」进二，留着红车考验黑方。',
        wrongHintFrom: '请先点击标亮的红「炮」。',
        wrongHintTo: '请将红「炮」走到前方标亮的空位。'
      },
      {
        type: 'opponent_demo',
        from: sq(3, 2),
        to: sq(6, 2),
        title: '观察反斩触发',
        prompt: '轮到黑方行动，点击下方按钮看黑车强吃带「斩」红车的后果。',
        buttonLabel: '观察对手回应 →',
        effectNote: '黑车吃掉带「斩」红车，触发简易领域反斩，双方车同归于尽！'
      }
    ],
    takeaway: '「简易领域」不占走棋权，保护己方一枚非将帅子 1 回合；下回合对手吃它时双方棋子同归于尽。'
  },

  // 2. 狗卷棘 · 咒言·别动（二级 · 不占走棋权）
  {
    cardId: 'inumaki',
    subtitle: '定身一枚敌方非将帅子 1 回合，对手下回合无法动它。',
    setup: [
      [0, 4, 'black', 'k'],
      [4, 2, 'black', 'r'],
      [3, 6, 'black', 'p'],
      [9, 3, 'red', 'k'],
      [6, 2, 'red', 'n'],
      [7, 7, 'red', 'c']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'inumaki',
        title: '发动卡牌',
        prompt: '黑车压境威胁红马。先点击「发动咒言·别动」（不占走棋权）。',
        wrongHint: '请先点击右侧的「发动咒言·别动」按钮或卡面。'
      },
      {
        type: 'target',
        cardId: 'inumaki',
        index: sq(4, 2),
        title: '定身威胁敌子',
        prompt: '点击标亮的黑「车」，为其挂上「定」定身状态。',
        wrongHint: '请点击标亮的黑「车」。'
      },
      {
        type: 'move',
        color: 'red',
        from: sq(7, 7),
        to: sq(4, 7),
        title: '不占回合，照常落子',
        promptFrom: '黑车已被定身，红方照常走棋：先点击标亮的红「炮」。',
        promptTo: '再点击前方标亮空位，让红「炮」前压。',
        wrongHintFrom: '请先点击标亮的红「炮」。',
        wrongHintTo: '请将红「炮」走到前方标亮的空位。'
      },
      {
        type: 'opponent_demo',
        from: sq(3, 6),
        to: sq(4, 6),
        title: '观察定身效果',
        prompt: '点击下方按钮观察黑方回合——被定身的黑车无法吃马，只能改走别子。',
        buttonLabel: '观察对手回应 →',
        effectNote: '黑车被定身无法移动，黑方被迫改走黑卒；黑方回合结束后定身解除。'
      }
    ],
    takeaway: '「咒言·别动」不占走棋权，可冻结一枚敌方非将帅子至对手回合结束（若对手除该子外无路可走则豁免）。'
  },

  // 3. 钉崎野蔷薇 · 刍灵咒法（二级 · 不占走棋权）
  {
    cardId: 'nobara',
    subtitle: '将一枚敌方非将帅子朝其底线击退一格，打断保护或阵型。',
    setup: [
      [0, 4, 'black', 'k'],
      [5, 2, 'black', 'r'],
      [5, 5, 'black', 'n'],
      [9, 3, 'red', 'k'],
      [5, 7, 'red', 'r']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'nobara',
        title: '发动卡牌',
        prompt: '黑车正横线保护着黑马。点击「发动刍灵咒法」把黑车击退（不占走棋权）。',
        wrongHint: '请先点击右侧的「发动刍灵咒法」按钮或卡面。'
      },
      {
        type: 'target',
        cardId: 'nobara',
        index: sq(5, 2),
        title: '击退敌方护马之车',
        prompt: '点击标亮的黑「车」，将其朝黑方底线方向击退一格。',
        wrongHint: '请点击标亮的黑「车」。'
      },
      {
        type: 'move',
        color: 'red',
        from: sq(5, 7),
        to: sq(5, 5),
        title: '顺势吃掉失根敌马',
        promptFrom: '黑车被击退后，黑马失去保护且仍由红方走棋：先点击标亮的红「车」。',
        promptTo: '再点击标亮的黑「马」，顺势将其吃掉！',
        wrongHintFrom: '请先点击标亮的红「车」。',
        wrongHintTo: '请点击标亮的黑「马」完成吃子。'
      }
    ],
    takeaway: '「刍灵咒法」不占走棋权，可把一枚敌方非将帅子向其底线击退 1 格（后方须为空位且符合该子站位），随后还能立刻走棋。'
  },

  // 4. 熊猫 · 铁躯护体（二级 · 不占走棋权）
  {
    cardId: 'panda',
    subtitle: '保护己方一子下回合不被常规吃掉，稳住阵脚。',
    setup: [
      [0, 4, 'black', 'k'],
      [4, 6, 'black', 'r'],
      [3, 2, 'black', 'p'],
      [9, 3, 'red', 'k'],
      [6, 6, 'red', 'c'],
      [6, 2, 'red', 'p']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'panda',
        title: '发动卡牌',
        prompt: '红炮正被前方黑车盯着。先点击「发动铁躯护体」（不占走棋权）。',
        wrongHint: '请先点击右侧的「发动铁躯护体」按钮或卡面。'
      },
      {
        type: 'target',
        cardId: 'panda',
        index: sq(6, 6),
        title: '为红炮套上护体',
        prompt: '点击标亮的红「炮」，为其挂上「护」铁躯护体。',
        wrongHint: '请点击标亮的红「炮」。'
      },
      {
        type: 'move',
        color: 'red',
        from: sq(6, 2),
        to: sq(5, 2),
        title: '不占回合，正常推进',
        promptFrom: '套上护体后红方照常走棋：先点击标亮的红「兵」。',
        promptTo: '再点击前方标亮空位，推进红「兵」。',
        wrongHintFrom: '请先点击标亮的红「兵」。',
        wrongHintTo: '请点击前方标亮空位推进红「兵」。'
      },
      {
        type: 'opponent_demo',
        from: sq(3, 2),
        to: sq(4, 2),
        title: '观察护体效果',
        prompt: '点击下方按钮观察黑方回合——黑车无法吃掉带「护」的红炮，被迫另谋它路。',
        buttonLabel: '观察对手回应 →',
        effectNote: '受铁躯护体保护，黑车本回合无法吃掉红炮，黑方只能改走黑卒；随后护体到期。'
      }
    ],
    takeaway: '「铁躯护体」不占走棋权，让指定的己方非将帅子下回合免疫常规吃子（无路可走时豁免；不防「伏魔御厨子」等范围斩除）。'
  },

  // 5. 禅院真依 · 构筑术式（二级 · 占用走棋权）
  {
    cardId: 'mai',
    subtitle: '己方兵卒不足 5 枚时，在己方兵线空位补构筑 1 枚兵。',
    setup: [
      [0, 4, 'black', 'k'],
      [2, 2, 'black', 'r'],
      [2, 6, 'black', 'c'],
      [9, 3, 'red', 'k'],
      [6, 0, 'red', 'p'],
      [7, 4, 'red', 'c']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'mai',
        title: '发动卡牌',
        prompt: '当前红方盘面仅有 1 枚兵（少于 5 枚）。点击「发动构筑术式」（占用走棋权）。',
        wrongHint: '请先点击右侧的「发动构筑术式」按钮或卡面。'
      },
      {
        type: 'target',
        cardId: 'mai',
        index: sq(5, 4),
        title: '凭空构筑炮架红兵',
        prompt: '点击标亮的中路兵线空位，构筑 1 枚红「兵」，瞬间充当中炮炮架照将黑将！',
        wrongHint: '请点击中路标亮的兵线空位。'
      },
      {
        type: 'opponent_demo',
        from: sq(0, 4),
        to: sq(0, 5),
        title: '构筑占回合，对手应将',
        prompt: '构筑术式占用本回合走棋权，现在轮到黑方应将，点击下方按钮观看。',
        buttonLabel: '观察对手回应 →',
        effectNote: '新构筑的红兵正好充当炮架，迫使黑将侧移避将。'
      }
    ],
    takeaway: '「构筑术式」占用走棋权，当己方兵/卒少于 5 枚时，可在己方兵线合法空位补 1 枚兵，既能补子也能凭空造炮架或挡路。'
  },

  // 6. 西宫桃 · 扫帚操术（二级 · 占用走棋权）
  {
    cardId: 'nishimiya',
    subtitle: '让己方未过河的兵卒直接向前飞跃两格，无视中间阻挡。',
    setup: [
      [0, 4, 'black', 'k'],
      [5, 4, 'black', 'r'],
      [3, 2, 'black', 'p'],
      [9, 3, 'red', 'k'],
      [6, 4, 'red', 'p']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'nishimiya',
        title: '发动卡牌',
        prompt: '中路红兵尚未过河，且前方被黑车顶住。点击「发动扫帚操术」（占用走棋权）。',
        wrongHint: '请先点击右侧的「发动扫帚操术」按钮或卡面。'
      },
      {
        type: 'target',
        cardId: 'nishimiya',
        index: sq(6, 4),
        title: '选择未过河红兵起飞',
        prompt: '点击标亮的红「兵」，它将直接越过前方的黑车，向前跳两格空降过河！',
        wrongHint: '请点击标亮的红「兵」。'
      }
    ],
    takeaway: '「扫帚操术」占用走棋权，只能指定己方未过河的兵/卒，可越过中间棋子直跳两格（落点必须为空）；若开启夏油杰还能借此过河升变。'
  },

  // 7. 机械丸 · 傀儡屏障（二级 · 占用走棋权）
  {
    cardId: 'mechamaru',
    subtitle: '在己方半场放一座不可移动、不可被吃的屏障，持续至己方下回合开始。',
    setup: [
      [0, 3, 'black', 'k'],
      [2, 3, 'black', 'r'],
      [3, 6, 'black', 'p'],
      [9, 4, 'red', 'k'],
      [7, 3, 'red', 'n']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'mechamaru',
        title: '发动卡牌',
        prompt: '黑车直指我方红马。点击「发动傀儡屏障」竖起临时障碍（占用走棋权）。',
        wrongHint: '请先点击右侧的「发动傀儡屏障」按钮或卡面。'
      },
      {
        type: 'target',
        cardId: 'mechamaru',
        index: sq(5, 3),
        title: '在己方半场放下屏障',
        prompt: '点击标亮的红方半场空位，放下「傀」字傀儡屏障挡住黑车路线。',
        wrongHint: '请点击标亮的红方半场空位。'
      },
      {
        type: 'opponent_demo',
        from: sq(3, 6),
        to: sq(4, 6),
        title: '观察阻挡与自动消散',
        prompt: '点击下方按钮观察：黑车既不能吃屏障也不能穿透；轮回红方时屏障会自动消失。',
        buttonLabel: '观察对手回应 →',
        effectNote: '黑车被屏障挡住被迫改走黑卒；随后轮到红方回合开始，傀儡屏障自动消散。'
      }
    ],
    takeaway: '「傀儡屏障」占用走棋权，只能放在己方半场空位；它不可移动、不可吃，可挡路/别马腿/作炮架，并在己方下回合开始时自动消失。'
  },

  // 8. 禅院真希 · 天与咒缚（一级 · 不占走棋权）
  {
    cardId: 'maki',
    subtitle: '本局持续生效：己方马不再蹩腿、相/象不再塞眼。',
    setup: [
      [0, 4, 'black', 'k'],
      [4, 4, 'black', 'r'],
      [5, 3, 'black', 'p'],
      [9, 3, 'red', 'k'],
      [6, 3, 'red', 'n']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'maki',
        title: '发动天与咒缚',
        prompt: '红马正前方被黑卒死死蹩住马腿。点击「发动天与咒缚」解除全局限位（不占走棋权）。',
        wrongHint: '请先点击右侧的「发动天与咒缚」按钮或卡面。'
      },
      {
        type: 'move',
        color: 'red',
        from: sq(6, 3),
        to: sq(4, 4),
        title: '无视马腿，飞马斩车',
        promptFrom: '天与咒缚已生效！先点击标亮的红「马」。',
        promptTo: '即使前方仍有黑卒，红马也能直接跳到标亮处吃掉黑「车」！',
        wrongHintFrom: '请先点击标亮的红「马」。',
        wrongHintTo: '请点击标亮的黑「车」完成飞马吃子。'
      }
    ],
    takeaway: '「天与咒缚」不占走棋权且持续整局，发动后己方马无视蹩腿、相/象无视塞眼，能走出对手意想不到的奇袭线路。'
  },

  // 9. 东堂葵 · 不义游戏（一级 · 不占走棋权）
  {
    cardId: 'todo',
    subtitle: '瞬间互换两枚己方棋子的位置，且不占本回合走棋权。',
    setup: [
      [0, 4, 'black', 'k'],
      [3, 6, 'black', 'c'],
      [9, 3, 'red', 'k'],
      [6, 2, 'red', 'r'],
      [4, 6, 'red', 'p']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'todo',
        title: '发动卡牌',
        prompt: '前线过河红兵就在黑炮脚下，后方红车蓄势待发。点击「发动不义游戏」（不占走棋权）。',
        wrongHint: '请先点击右侧的「发动不义游戏」按钮或卡面。'
      },
      {
        type: 'target_pair',
        cardId: 'todo',
        from: sq(6, 2),
        to: sq(4, 6),
        title: '选择两枚己方棋子换位',
        promptFrom: '第 1 步：点击后方标亮的红「车」。',
        promptTo: '第 2 步：点击前线标亮的过河红「兵」，将两者瞬间换位！',
        wrongHintFrom: '请先点击后方标亮的红「车」。',
        wrongHintTo: '请再点击前线标亮的红「兵」完成换位。'
      },
      {
        type: 'move',
        color: 'red',
        from: sq(4, 6),
        to: sq(3, 6),
        title: '换位后立刻出击',
        promptFrom: '不义游戏不占走棋权！点击刚刚空降前线的红「车」。',
        promptTo: '立刻点击前方标亮的黑「炮」将其吃掉！',
        wrongHintFrom: '请点击空降到前线的红「车」。',
        wrongHintTo: '请点击前方标亮的黑「炮」。'
      }
    ],
    takeaway: '「不义游戏」不占走棋权，可互换两枚己方棋子（须各自符合目标格合法站位，例如兵不能换到兵线后方，士/相不能离开合法点位），换完还能马上走棋。'
  },

  // 10. 伏黑惠 · 影遁（一级 · 占用走棋权）
  {
    cardId: 'megumi',
    subtitle: '将己方一枚非将帅棋子瞬间撤回至己方半场的合法空位。',
    setup: [
      [0, 4, 'black', 'k'],
      [3, 1, 'black', 'r'],
      [1, 2, 'black', 'c'],
      [9, 3, 'red', 'k'],
      [3, 2, 'red', 'r']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'megumi',
        title: '发动卡牌',
        prompt: '红车孤军深入敌阵，陷入黑车与黑炮夹击。点击「发动影遁」（占用走棋权）。',
        wrongHint: '请先点击右侧的「发动影遁」按钮或卡面。'
      },
      {
        type: 'target_pair',
        cardId: 'megumi',
        from: sq(3, 2),
        to: sq(7, 4),
        title: '选子并瞬移回己方半场',
        promptFrom: '第 1 步：点击身陷险境的红「车」。',
        promptTo: '第 2 步：点击己方半场标亮的安全空位，将其瞬间影遁回防！',
        wrongHintFrom: '请先点击上方标亮的红「车」。',
        wrongHintTo: '请再点击红方半场标亮的空位。'
      }
    ],
    takeaway: '「影遁」占用走棋权，可以把己方任意非将帅子跨越阻挡瞬移回己方半场的合法空位，专治深陷绝境或紧急回防。'
  },

  // 11. 日车宽见 · 没收（一级 · 占用走棋权）
  {
    cardId: 'higuruma',
    subtitle: '直接隔空移除己方至少两枚棋子都能合法吃到的敌方非将帅子。',
    setup: [
      [0, 4, 'black', 'k'],
      [4, 4, 'black', 'r'],
      [3, 2, 'black', 'p'],
      [9, 3, 'red', 'k'],
      [7, 4, 'red', 'r'],
      [6, 3, 'red', 'n']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'higuruma',
        title: '发动卡牌',
        prompt: '中路的黑车同时处于红车与红马的合法吃子范围内。点击「发动没收」（占用走棋权）。',
        wrongHint: '请先点击右侧的「发动没收」按钮或卡面。'
      },
      {
        type: 'target',
        cardId: 'higuruma',
        index: sq(4, 4),
        title: '宣判没收敌方大子',
        prompt: '点击标亮的黑「车」，直接将其原地移除，我方车马原地不动！',
        wrongHint: '请点击被双子瞄准、标亮的黑「车」。'
      }
    ],
    takeaway: '「没收」占用走棋权，只要敌方非将帅子同时被我方至少两枚棋子合法攻击，就能直接将其移除出局，己方无需上前换子。'
  },

  // 12. 胀相 · 穿血（一级 · 占用走棋权）
  {
    cardId: 'choso',
    subtitle: '己方炮无需炮架，沿直线直接吃掉 3 格内中间无阻挡的敌方非将帅子。',
    setup: [
      [0, 4, 'black', 'k'],
      [4, 4, 'black', 'n'],
      [9, 3, 'red', 'k'],
      [7, 4, 'red', 'c']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'choso',
        title: '发动卡牌',
        prompt: '黑马正处在红炮正前方 3 格处，中间空无一子（没有炮架）。点击「发动穿血」（占用走棋权）。',
        wrongHint: '请先点击右侧的「发动穿血」按钮或卡面。'
      },
      {
        type: 'target_pair',
        cardId: 'choso',
        from: sq(7, 4),
        to: sq(4, 4),
        title: '选炮并直线穿血狙杀',
        promptFrom: '第 1 步：点击标亮的红「炮」。',
        promptTo: '第 2 步：点击正前方 3 格内标亮的黑「马」，无视炮架直线吃子！',
        wrongHintFrom: '请先点击标亮的红「炮」。',
        wrongHintTo: '请点击正前方标亮的黑「马」。'
      }
    ],
    takeaway: '「穿血」占用走棋权，让己方炮无需炮架，沿上下左右直线吃掉 3 格内的敌方非将帅子（路径中间不得有子阻挡）。'
  },

  // 13. 夏油杰 · 咒灵操术（特级 · 不占走棋权）
  {
    cardId: 'geto',
    subtitle: '本局己方兵卒过河时可升变为车、马或炮，最多 2 次。',
    setup: [
      [0, 4, 'black', 'k'],
      [1, 4, 'black', 'a'],
      [9, 3, 'red', 'k'],
      [5, 2, 'red', 'p']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'geto',
        title: '发动咒灵操术',
        prompt: '红兵正站在河沿准备过河。先点击「发动咒灵操术」开启本局升变资格（不占走棋权）。',
        wrongHint: '请先点击右侧的「发动咒灵操术」按钮或卡面。'
      },
      {
        type: 'move',
        color: 'red',
        from: sq(5, 2),
        to: sq(4, 2),
        title: '红兵过河触发升变',
        promptFrom: '现在推动河口处的红「兵」过河：先点击标亮的红「兵」。',
        promptTo: '再点击河对岸标亮空位，让红兵跨过楚河汉界！',
        wrongHintFrom: '请先点击标亮的红「兵」。',
        wrongHintTo: '请点击河对岸标亮空位让红兵过河。'
      },
      {
        type: 'promote',
        pieceType: 'r',
        title: '选择升变棋子',
        prompt: '红兵过河自动弹出升变窗口——请点击「变身为 车」完成蜕变！',
        wrongHint: '本教学请点击弹窗中的「变身为 车」。'
      }
    ],
    takeaway: '「咒灵操术」不占走棋权，发动后本局己方兵/卒每次跨过楚河汉界都会弹窗询问是否升变为车、马或炮（全局最多升变 2 次，也可选择暂不变身）。'
  },

  // 14. 五条悟 · 无量空处（特级 · 不占走棋权）
  {
    cardId: 'gojo',
    subtitle: '本回合连续走两步：第一步不得吃子也不得将军，第二步正常走棋。',
    setup: [
      [0, 4, 'black', 'k'],
      [2, 2, 'black', 'r'],
      [9, 3, 'red', 'k'],
      [6, 6, 'red', 'r']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'gojo',
        title: '发动无量空处',
        prompt: '红车距黑车还差一次转线。点击「发动无量空处」获得本回合两连步（不占走棋权）。',
        wrongHint: '请先点击右侧的「发动无量空处」按钮或卡面。'
      },
      {
        type: 'move',
        color: 'red',
        from: sq(6, 6),
        to: sq(6, 2),
        title: '第 1 步（不可吃子/将军）',
        promptFrom: '第 1 步只能走不吃子、不将军的占位棋：先点击标亮的红「车」。',
        promptTo: '将红「车」平移到左侧标亮空位，瞄准黑车。',
        wrongHintFrom: '请先点击标亮的红「车」。',
        wrongHintTo: '请将红「车」平移到左侧标亮空位。'
      },
      {
        type: 'move',
        color: 'red',
        from: sq(6, 2),
        to: sq(2, 2),
        title: '第 2 步（可正常吃子/将军）',
        promptFrom: '紧接着仍是红方行动！再次点击红「车」。',
        promptTo: '长驱直入点击标亮的黑「车」，一回合两步直接斩杀！',
        wrongHintFrom: '请点击标亮的红「车」走第二步。',
        wrongHintTo: '请点击上方标亮的黑「车」完成吃子。'
      }
    ],
    takeaway: '「无量空处」让你一回合连走两步：第 1 步必须既不吃子也不将军（用来调子占位），第 2 步可自由吃子或将军。'
  },

  // 15. 两面宿傩 · 伏魔御厨子（特级 · 占用走棋权）
  {
    cardId: 'sukuna',
    subtitle: '先点中心预览 3×3 范围，再确认斩除范围内所有敌方非将帅、非车棋子。',
    setup: [
      [0, 4, 'black', 'k'],
      [2, 4, 'black', 'n'],
      [3, 4, 'black', 'r'],
      [3, 5, 'black', 'c'],
      [4, 6, 'black', 'p'],
      [9, 3, 'red', 'k'],
      [7, 1, 'red', 'r']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'sukuna',
        title: '发动卡牌',
        prompt: '黑方马、炮、卒与车挤成一团。先点击「发动伏魔御厨子」（占用走棋权）。',
        wrongHint: '请先点击右侧的「发动伏魔御厨子」按钮或卡面。'
      },
      {
        type: 'shrine_preview',
        cardId: 'sukuna',
        center: sq(3, 5),
        title: '点选中心预览 3×3 领域',
        prompt: '点击标亮的黑「炮」作为 3×3 区域中心，预览即将斩除的范围与目标（注意黑车免疫）。',
        wrongHint: '请点击标亮的中心点位（黑「炮」处）预览范围。'
      },
      {
        type: 'shrine_confirm',
        cardId: 'sukuna',
        center: sq(3, 5),
        title: '确认斩除范围内目标',
        prompt: '红框范围内共有黑马、黑炮、黑卒 3 子会被斩除，黑车免疫。点击「确认斩除」落刀！',
        wrongHint: '请点击「确认斩除」按钮发动领域斩击。'
      }
    ],
    takeaway: '「伏魔御厨子」占用走棋权，须先点中心格预览 3×3 领域再确认发动；可同时斩除范围内所有敌方非将帅、非车棋子（无视铁躯护体与简易领域）。'
  }
]);

export const CARD_TUTORIAL_MAP = new Map(CARD_TUTORIALS.map(item => [item.cardId, item]));

export function createTutorialState(cardId) {
  const scenario = CARD_TUTORIAL_MAP.get(cardId) || CARD_TUTORIALS[0];
  const card = CARD_MAP.get(scenario.cardId);
  return {
    cardId: scenario.cardId,
    card,
    scenario,
    board: buildTutorialBoard(scenario.setup),
    turn: 'red',
    stepIndex: 0,
    subPhase: 'first', // 'first' | 'second' for move & target_pair
    selected: null,
    targetingCardId: null,
    shrinePreview: null,
    cardUsed: false,
    completed: false,
    jujutsu: {
      effects: { miwa: null, panda: null, freeze: null, maki: null },
      getoActive: { red: false, black: false },
      getoUses: { red: 0, black: 0 },
      extraMovesRemaining: 0,
      pendingPromotion: null
    },
    lastMove: null,
    captures: { red: [], black: [] },
    statusNote: ''
  };
}

function expireTurnEffects(jujutsu, finishedTurnColor) {
  const nextTurn = enemy(finishedTurnColor);
  const eff = jujutsu.effects;
  if (eff.miwa && eff.miwa.owner === nextTurn) eff.miwa = null;
  if (eff.panda && eff.panda.owner === nextTurn) eff.panda = null;
  if (eff.freeze && eff.freeze.targetColor === finishedTurnColor) eff.freeze = null;
  jujutsu.extraMovesRemaining = 0;
}

function finishTurn(state, finishedColor) {
  const nextTurn = enemy(finishedColor);
  expireTurnEffects(state.jujutsu, finishedColor);
  state.board = boardAfterPuppetExpiry(state.board, nextTurn);
  state.turn = nextTurn;
}

function advanceStep(state) {
  state.stepIndex += 1;
  state.subPhase = 'first';
  state.selected = null;
  if (state.stepIndex >= state.scenario.steps.length) {
    state.completed = true;
    state.targetingCardId = null;
    state.shrinePreview = null;
  }
}

/**
 * Pure, authoritative step executor for all 15 static tutorials.
 * Validates every single scripted action against the real jujutsu-rules engine
 * so both the browser UI and automated Node tests share the exact same logic.
 */
export function executeTutorialStep(state, step) {
  const jj = state.jujutsu;
  const board = state.board;
  let flashCard = null;

  if (step.type === 'cast') {
    const card = CARD_MAP.get(step.cardId);
    if (!card) throw new Error(`Unknown tutorial card: ${step.cardId}`);
    if (card.targetType === 'none') {
      if (card.id === 'maki') {
        jj.effects.maki = { owners: ['red'] };
      } else if (card.id === 'geto') {
        jj.getoActive.red = true;
      } else if (card.id === 'gojo') {
        if (!gojoFirstMoves(board, 'red', jj).length) {
          throw new Error('Gojo tutorial has no valid quiet first moves');
        }
        jj.extraMovesRemaining = 1;
      }
      state.cardUsed = true;
      state.targetingCardId = null;
      flashCard = card;
      state.statusNote = `已发动「${card.character} · ${card.skill}」`;
    } else {
      state.targetingCardId = card.id;
      state.statusNote = `请选择「${card.skill}」的目标`;
    }
    advanceStep(state);
    return { flashCard };
  }

  if (step.type === 'target') {
    const card = CARD_MAP.get(step.cardId);
    const idx = step.index;
    const targetPiece = board[idx];
    if (isExpansionCard(card.id)) {
      const play = expansionPlays(card.id, board, 'red', jj).find(p => p.target === idx);
      if (!play) throw new Error(`Illegal expansion play for ${card.id} at ${idx}`);
      state.board = play.board;
      if (play.captured) state.captures.red.push(play.captured);
      state.lastMove = { from: play.from ?? idx, to: play.to ?? idx, cardId: card.id };
    } else if (card.id === 'miwa') {
      if (!targetPiece || targetPiece.color !== 'red' || targetPiece.type === 'k') {
        throw new Error(`Illegal miwa target at ${idx}`);
      }
      jj.effects.miwa = { owner: 'red', index: idx };
      state.lastMove = { from: idx, to: idx, cardId: 'miwa' };
    } else if (card.id === 'inumaki') {
      if (!targetPiece || targetPiece.color !== 'black' || targetPiece.type === 'k') {
        throw new Error(`Illegal inumaki target at ${idx}`);
      }
      jj.effects.freeze = { targetColor: 'black', index: idx };
      state.lastMove = { from: idx, to: idx, cardId: 'inumaki' };
    } else if (card.id === 'panda') {
      if (!targetPiece || targetPiece.color !== 'red' || targetPiece.type === 'k') {
        throw new Error(`Illegal panda target at ${idx}`);
      }
      jj.effects.panda = { owner: 'red', index: idx };
      state.lastMove = { from: idx, to: idx, cardId: 'panda' };
    } else if (card.id === 'nobara') {
      if (!targetPiece || targetPiece.color !== 'black' || targetPiece.type === 'k') {
        throw new Error(`Illegal nobara target at ${idx}`);
      }
      const dest = nobaraKnockbackDest('black', idx);
      if (dest < 0 || board[dest] || !isLegalSquareForPiece(targetPiece, dest)) {
        throw new Error(`Illegal nobara knockback destination ${dest}`);
      }
      const next = board.slice();
      next[dest] = targetPiece;
      next[idx] = null;
      if (inJujutsuCheck(next, 'red', jj)) throw new Error('Nobara knockback causes self-check');
      state.board = next;
      state.lastMove = { from: idx, to: dest, cardId: 'nobara' };
    } else if (card.id === 'mai') {
      const pawns = board.filter(p => p?.color === 'red' && p.type === 'p').length;
      if (pawns >= 5 || !isMaiSpawnSquare('red', idx) || board[idx]) {
        throw new Error(`Illegal mai spawn at ${idx}`);
      }
      const next = board.slice();
      next[idx] = { color: 'red', type: 'p' };
      if (!safeAtTurnEnd(next, 'red', jj)) throw new Error('Mai spawn unsafe at turn end');
      state.board = next;
      state.lastMove = { from: idx, to: idx, cardId: 'mai' };
    } else {
      throw new Error(`Unhandled target step for ${card.id}`);
    }
    state.cardUsed = true;
    state.targetingCardId = null;
    flashCard = card;
    state.statusNote = `已发动「${card.character} · ${card.skill}」`;
    if (card.consumesTurn) finishTurn(state, 'red');
    advanceStep(state);
    return { flashCard };
  }

  if (step.type === 'target_pair') {
    const card = CARD_MAP.get(step.cardId);
    const { from, to } = step;
    if (card.id === 'todo') {
      const next = validSwapBoard(board, 'red', from, to, jj);
      if (!next) throw new Error(`Illegal todo swap ${from} <-> ${to}`);
      state.board = next;
      state.lastMove = { from, to, cardId: 'todo' };
    } else if (card.id === 'megumi') {
      const piece = board[from];
      if (!piece || piece.color !== 'red' || piece.type === 'k' || board[to]
          || !isOwnHalf('red', to) || !isLegalSquareForPiece(piece, to)) {
        throw new Error(`Illegal megumi teleport ${from} -> ${to}`);
      }
      const next = board.slice();
      next[to] = piece;
      next[from] = null;
      if (!safeAtTurnEnd(next, 'red', jj)) throw new Error('Megumi teleport unsafe');
      state.board = next;
      state.lastMove = { from, to, cardId: 'megumi' };
    } else if (card.id === 'choso') {
      const play = expansionPlays('choso', board, 'red', jj).find(p => p.from === from && p.to === to);
      if (!play) throw new Error(`Illegal choso capture ${from} -> ${to}`);
      state.board = play.board;
      if (play.captured) state.captures.red.push(play.captured);
      state.lastMove = { from, to, cardId: 'choso' };
    } else {
      throw new Error(`Unhandled target_pair step for ${card.id}`);
    }
    state.cardUsed = true;
    state.targetingCardId = null;
    flashCard = card;
    state.statusNote = `已发动「${card.character} · ${card.skill}」`;
    if (card.consumesTurn) finishTurn(state, 'red');
    advanceStep(state);
    return { flashCard };
  }

  if (step.type === 'shrine_preview') {
    const shrine = resolveSukunaShrine(board, 'red', step.center, jj);
    if (!shrine) throw new Error(`Illegal sukuna shrine center ${step.center}`);
    state.shrinePreview = { center: step.center, area: shrine.area, captures: shrine.captures };
    state.statusNote = `已框选 3×3 领域：将斩除 ${shrine.captures.length} 枚敌子（黑车免疫）`;
    advanceStep(state);
    return { flashCard: null };
  }

  if (step.type === 'shrine_confirm') {
    const card = CARD_MAP.get('sukuna');
    const shrine = resolveSukunaShrine(board, 'red', step.center, jj);
    if (!shrine) throw new Error(`Illegal sukuna shrine confirm ${step.center}`);
    state.board = shrine.board;
    for (const item of shrine.captures) state.captures.red.push(item.piece);
    state.shrinePreview = null;
    state.targetingCardId = null;
    state.cardUsed = true;
    state.lastMove = { from: step.center, to: step.center, cardId: 'sukuna', shrineCenter: step.center };
    flashCard = card;
    state.statusNote = `伏魔御厨子斩除了 ${shrine.captures.length} 枚敌子，黑车因免疫留存！`;
    finishTurn(state, 'red');
    advanceStep(state);
    return { flashCard };
  }

  if (step.type === 'move' || step.type === 'opponent_demo') {
    const color = step.type === 'opponent_demo' ? 'black' : (step.color || 'red');
    if (state.turn !== color) throw new Error(`Expected turn ${color}, got ${state.turn}`);
    const legal = jj.extraMovesRemaining > 0
      ? gojoFirstMoves(board, color, jj)
      : legalMovesWithJujutsu(board, color, jj);
    if (!legal.some(m => m.from === step.from && m.to === step.to)) {
      throw new Error(`Illegal tutorial move ${color}: ${step.from} -> ${step.to}`);
    }
    const movingPiece = board[step.from];
    const targetPiece = board[step.to];
    const miwaTriggered = jj.effects.miwa?.index === step.to && targetPiece?.color === jj.effects.miwa.owner;
    state.board = moveWithCounter(board, step.from, step.to, jj);
    if (targetPiece) state.captures[color].push(targetPiece);
    if (miwaTriggered) {
      state.captures[enemy(color)].push(movingPiece);
      jj.effects.miwa = null;
    }
    state.lastMove = { from: step.from, to: step.to, cardId: null };

    if (color === 'red' && jj.getoActive.red && movingPiece?.type === 'p'
        && isOwnHalf('red', step.from) && isCrossedRiver('red', step.to)) {
      jj.pendingPromotion = { color: 'red', index: step.to };
      state.statusNote = '红兵过河！请在弹窗中选择升变棋子。';
    } else if (color === 'red' && jj.extraMovesRemaining > 0) {
      jj.extraMovesRemaining = 0;
      state.statusNote = '第一步完成！现在立刻走第二步。';
    } else {
      finishTurn(state, color);
      state.statusNote = step.effectNote || '';
    }
    advanceStep(state);
    return { flashCard: null };
  }

  if (step.type === 'promote') {
    const pending = jj.pendingPromotion;
    if (!pending) throw new Error('No pending promotion for promote step');
    const next = board.slice();
    next[pending.index] = { color: pending.color, type: step.pieceType };
    state.board = next;
    jj.pendingPromotion = null;
    jj.getoUses[pending.color] = (jj.getoUses[pending.color] || 0) + 1;
    state.statusNote = '红兵成功升变为红「车」！';
    finishTurn(state, pending.color);
    advanceStep(state);
    return { flashCard: null };
  }

  throw new Error(`Unsupported tutorial step type: ${step.type}`);
}

export function isCheckedNow(state) {
  return inJujutsuCheck(state.board, state.turn, state.jujutsu);
}

export function allCardIdsMatchCatalog() {
  return CARDS.length === CARD_TUTORIALS.length
    && CARDS.every(card => CARD_TUTORIAL_MAP.has(card.id));
}
