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
  // 1. 三轮霞 · 简易领域（二级 · 不占走棋权）—— 以马诱车，反斩血赚
  {
    cardId: 'miwa',
    subtitle: '给低价值诱饵挂上反斩，逼退敌方大子或以小换大。',
    setup: [
      [0, 4, 'black', 'k'],
      [3, 1, 'black', 'r'],
      [3, 6, 'black', 'c'],
      [9, 3, 'red', 'k'],
      [3, 4, 'red', 'n'],
      [6, 6, 'red', 'r']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'miwa',
        title: '发动卡牌',
        prompt: '深入前线的红马正被黑车瞄准。先点击「发动简易领域」（不占走棋权），设下反斩陷阱。',
        wrongHint: '请先点击右侧的「发动简易领域」按钮或卡面。'
      },
      {
        type: 'target',
        cardId: 'miwa',
        index: sq(3, 4),
        title: '给诱饵红马挂上「斩」',
        prompt: '点击棋盘上标亮的红「马」，为其挂上反斩标记——黑车若敢吃马，必将同归于尽！',
        wrongHint: '请点击标亮位置的红「马」。'
      },
      {
        type: 'move',
        color: 'red',
        from: sq(6, 6),
        to: sq(3, 6),
        title: '瞬发牌不占回合，红车顺势夺炮',
        promptFrom: '简易领域不占走棋权！丢下带「斩」红马当诱饵，点击标亮的红「车」。',
        promptTo: '长驱直入吃掉前方标亮的黑「炮」，让黑方进退两难！',
        wrongHintFrom: '请先点击标亮的红「车」。',
        wrongHintTo: '请点击前方标亮的黑「炮」。'
      },
      {
        type: 'opponent_demo',
        from: sq(3, 1),
        to: sq(3, 4),
        title: '黑车中计，以马换车！',
        prompt: '点击下方按钮观察：黑车若强吃带「斩」红马，将立刻触发简易领域反斩！',
        buttonLabel: '观察对手回应 →',
        effectNote: '黑车吃掉带「斩」红马，触发反斩同归于尽——红方白赚黑炮又以马换掉黑车！'
      }
    ],
    takeaway: '「简易领域」不占走棋权，最妙的用法是给己方低价值诱饵挂「斩」，逼退敌方主力车，或让对手吃子后以小换大。'
  },

  // 2. 狗卷棘 · 咒言·别动（二级 · 不占走棋权）—— 定身守卫黑车，当面白吃黑马
  {
    cardId: 'inumaki',
    subtitle: '定身护子之车，当着敌方主力的面直接白吃受保护的大子。',
    setup: [
      [0, 4, 'black', 'k'],
      [2, 5, 'black', 'r'],
      [2, 2, 'black', 'n'],
      [3, 6, 'black', 'p'],
      [9, 3, 'red', 'k'],
      [6, 2, 'red', 'r'],
      [5, 5, 'red', 'c']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'inumaki',
        title: '发动卡牌',
        prompt: '黑车正横线保护着黑马，同时压制我方红炮。先点击「发动咒言·别动」（不占走棋权）。',
        wrongHint: '请先点击右侧的「发动咒言·别动」按钮或卡面。'
      },
      {
        type: 'target',
        cardId: 'inumaki',
        index: sq(2, 5),
        title: '定身敌方护马之车',
        prompt: '点击标亮的黑「车」，让它下回合彻底动弹不得。',
        wrongHint: '请点击标亮的黑「车」。'
      },
      {
        type: 'move',
        color: 'red',
        from: sq(6, 2),
        to: sq(2, 2),
        title: '当面斩马，黑车无力反击',
        promptFrom: '黑车已被定身，红方照常走棋：先点击标亮的红「车」。',
        promptTo: '直接北上吃掉标亮的黑「马」——被定身的黑车根本无法回吃！',
        wrongHintFrom: '请先点击标亮的红「车」。',
        wrongHintTo: '请点击上方标亮的黑「马」完成吃子。'
      },
      {
        type: 'opponent_demo',
        from: sq(3, 6),
        to: sq(4, 6),
        title: '黑车被定，白丢一马',
        prompt: '点击下方按钮观察：黑车既吃不到红车也吃不到红炮，只能无奈走卒！',
        buttonLabel: '观察对手回应 →',
        effectNote: '黑车被定身无法反吃红车，黑方被迫改走黑卒；红方兵不血刃白得一马！'
      }
    ],
    takeaway: '「咒言·别动」不占走棋权，专门用来定住敌方关键防守大子，从而白吃受其保护的棋子或强行破防。'
  },

  // 3. 钉崎野蔷薇 · 刍灵咒法（二级 · 不占走棋权）—— 击退蹩腿敌马，挂角马绝杀
  {
    cardId: 'nobara',
    subtitle: '击退蹩住己方马腿的敌子，瞬间打开杀路完成挂角马绝杀。',
    setup: [
      [0, 4, 'black', 'k'],
      [0, 3, 'black', 'a'],
      [0, 5, 'black', 'c'],
      [3, 4, 'black', 'n'],
      [9, 3, 'red', 'k'],
      [1, 8, 'red', 'r'],
      [3, 5, 'red', 'n']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'nobara',
        title: '发动卡牌',
        prompt: '红车已封锁二线，红马只差跳到挂角就能绝杀，却被身旁的黑马死死蹩腿！点击「发动刍灵咒法」（不占走棋权）。',
        wrongHint: '请先点击右侧的「发动刍灵咒法」按钮或卡面。'
      },
      {
        type: 'target',
        cardId: 'nobara',
        index: sq(3, 4),
        title: '击退蹩腿黑马',
        prompt: '点击标亮的黑「马」，将其向黑方底线方向击退一格，瞬间腾开红马的马腿！',
        wrongHint: '请点击标亮的黑「马」。'
      },
      {
        type: 'move',
        color: 'red',
        from: sq(3, 5),
        to: sq(2, 3),
        title: '马腿已通，挂角绝杀！',
        promptFrom: '蹩腿解除且仍由红方走棋！点击标亮的红「马」。',
        promptTo: '跳至标亮的挂角位，配合封线红车一击绝杀黑将！',
        wrongHintFrom: '请先点击标亮的红「马」。',
        wrongHintTo: '请点击左上方标亮的挂角空位完成绝杀。'
      }
    ],
    takeaway: '「刍灵咒法」不占走棋权，除了破坏横线护子外，更能用来击退蹩马腿、挡车路或填炮架的敌子，紧接着一步定胜负。'
  },

  // 4. 熊猫 · 铁躯护体（二级 · 不占走棋权）—— 铁躯护车，强闯敌车火力线叫杀
  {
    cardId: 'panda',
    subtitle: '先为己方主力挂护体，再直接冲进敌方火力网强行叫杀。',
    setup: [
      [0, 4, 'black', 'k'],
      [1, 7, 'black', 'r'],
      [3, 1, 'black', 'p'],
      [9, 3, 'red', 'k'],
      [4, 3, 'red', 'r'],
      [6, 4, 'red', 'c']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'panda',
        title: '发动卡牌',
        prompt: '黑车横守二线，红车若直接冲进二线会被立刻吃掉。先点击「发动铁躯护体」（不占走棋权）。',
        wrongHint: '请先点击右侧的「发动铁躯护体」按钮或卡面。'
      },
      {
        type: 'target',
        cardId: 'panda',
        index: sq(4, 3),
        title: '为突击红车套上护体',
        prompt: '点击标亮的红「车」，为其挂上「护」铁躯护体。',
        wrongHint: '请点击标亮的红「车」。'
      },
      {
        type: 'move',
        color: 'red',
        from: sq(4, 3),
        to: sq(1, 3),
        title: '无视黑车火力，直插肋道叫杀！',
        promptFrom: '带「护」的红车下回合免疫常规吃子！点击标亮的红「车」。',
        promptTo: '直接顶进二线标亮空位，直逼九宫威胁下步绝杀！',
        wrongHintFrom: '请先点击标亮的红「车」。',
        wrongHintTo: '请将红「车」推至上方二线标亮空位。'
      },
      {
        type: 'opponent_demo',
        from: sq(3, 1),
        to: sq(4, 1),
        title: '黑车望车兴叹',
        prompt: '点击下方按钮观察：守在二线的黑车根本无法吃掉带「护」的红车！',
        buttonLabel: '观察对手回应 →',
        effectNote: '黑车对带「护」红车无可奈何，被迫改走黑卒；红车成功强占咽喉要道！'
      }
    ],
    takeaway: '「铁躯护体」不只用来被动保子，更强的用法是先套护体再让主力硬闯敌方火力点抢占杀位（注意不防伏魔御厨子）。'
  },

  // 5. 禅院真依 · 构筑术式（二级 · 占用走棋权）—— 凭空造架，中炮一击绝杀
  {
    cardId: 'mai',
    subtitle: '中炮无架时凭空构筑一枚红兵当炮架，当场一击绝杀。',
    setup: [
      [0, 4, 'black', 'k'],
      [0, 3, 'black', 'c'],
      [0, 5, 'black', 'c'],
      [9, 3, 'red', 'k'],
      [1, 8, 'red', 'r'],
      [6, 0, 'red', 'p'],
      [7, 4, 'red', 'c']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'mai',
        title: '发动卡牌',
        prompt: '黑将左右被双炮塞满、下方被红车封死，红中炮只差一座炮架就能绝杀！点击「发动构筑术式」（占用走棋权）。',
        wrongHint: '请先点击右侧的「发动构筑术式」按钮或卡面。'
      },
      {
        type: 'target',
        cardId: 'mai',
        index: sq(5, 4),
        title: '凭空造炮架，中炮绝杀！',
        prompt: '点击标亮的中路兵线空位，构筑 1 枚红「兵」瞬间充当炮架，直接照杀黑将！',
        wrongHint: '请点击中路标亮的兵线空位。'
      }
    ],
    takeaway: '「构筑术式」虽占用走棋权，但能在兵线空位凭空造出炮架、挡住敌将或补子；当对方无力遮挡时甚至可直接一击绝杀。'
  },

  // 6. 西宫桃 · 扫帚操术（二级 · 占用走棋权）—— 飞兵越马过河，同时闪开红车夺车通道
  {
    cardId: 'nishimiya',
    subtitle: '未过河兵越过前方阻挡直飞过河，同时闪开己方大子攻击通道。',
    setup: [
      [0, 4, 'black', 'k'],
      [4, 4, 'black', 'n'],
      [5, 7, 'black', 'r'],
      [9, 3, 'red', 'k'],
      [5, 1, 'red', 'r'],
      [5, 4, 'red', 'p']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'nishimiya',
        title: '发动卡牌',
        prompt: '红兵挡住了己方红车横扫黑车的路线，前方又被黑马死死顶住。点击「发动扫帚操术」（占用走棋权）。',
        wrongHint: '请先点击右侧的「发动扫帚操术」按钮或卡面。'
      },
      {
        type: 'target',
        cardId: 'nishimiya',
        index: sq(5, 4),
        title: '飞兵越马过河，一举闪开红车杀路',
        prompt: '点击标亮的红「兵」，让它越过前方黑马直飞过河，瞬间腾空五路线让红车直指黑车！',
        wrongHint: '请点击标亮的红「兵」。'
      }
    ],
    takeaway: '「扫帚操术」不仅能让被顶死的兵飞跃过河，还常用来瞬间腾空己方车炮通道；配合夏油杰更能跨河直接升变大子。'
  },

  // 7. 机械丸 · 傀儡屏障（二级 · 占用走棋权）—— 借傀作不可拆除的炮架，逼走黑将
  {
    cardId: 'mechamaru',
    subtitle: '在己方半场放下不可被吃的傀儡屏障，既可挡路也能充当拆不掉的炮架。',
    setup: [
      [0, 4, 'black', 'k'],
      [0, 3, 'black', 'a'],
      [5, 1, 'black', 'r'],
      [9, 3, 'red', 'k'],
      [8, 4, 'red', 'c']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'mechamaru',
        title: '发动卡牌',
        prompt: '黑车横盯五路线，放普通棋子当炮架会被黑车直接吃掉。点击「发动傀儡屏障」（占用走棋权）。',
        wrongHint: '请先点击右侧的「发动傀儡屏障」按钮或卡面。'
      },
      {
        type: 'target',
        cardId: 'mechamaru',
        index: sq(5, 4),
        title: '放下不可摧毁的傀儡炮架',
        prompt: '点击中路标亮空位，放下「傀」字屏障充当中炮炮架将军——黑车根本吃不掉它！',
        wrongHint: '请点击中路标亮的红方半场空位。'
      },
      {
        type: 'opponent_demo',
        from: sq(0, 4),
        to: sq(0, 5),
        title: '黑车拆不掉炮架，黑将被迫侧移',
        prompt: '点击下方按钮观察：黑车无法吃掉傀儡炮架，黑将只能侧移避将；轮回红方时屏障自动消散。',
        buttonLabel: '观察对手回应 →',
        effectNote: '黑车无法拆除傀儡炮架，黑将被迫侧移避将；随后红方回合开始，傀儡屏障自动消散。'
      }
    ],
    takeaway: '「傀儡屏障」不可被吃且可充当炮架，除了关键时刻挡车别腿外，更能造出敌方无法拆除的绝妙炮架！'
  },

  // 8. 禅院真希 · 天与咒缚（一级 · 不占走棋权）—— 穿腿卧槽马，一击绝杀
  {
    cardId: 'maki',
    subtitle: '本局己方马无视蹩腿、相无视塞眼，直接穿腿跳出卧槽马绝杀。',
    setup: [
      [0, 4, 'black', 'k'],
      [0, 3, 'black', 'a'],
      [0, 5, 'black', 'a'],
      [2, 5, 'black', 'p'],
      [9, 3, 'red', 'k'],
      [1, 0, 'red', 'r'],
      [3, 5, 'red', 'n']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'maki',
        title: '发动天与咒缚',
        prompt: '黑卒死死蹩住红马马腿，看似稳守卧槽点。点击「发动天与咒缚」解除全局限位（不占走棋权）。',
        wrongHint: '请先点击右侧的「发动天与咒缚」按钮或卡面。'
      },
      {
        type: 'move',
        color: 'red',
        from: sq(3, 5),
        to: sq(1, 6),
        title: '无视马腿，卧槽绝杀！',
        promptFrom: '天与咒缚已生效！先点击标亮的红「马」。',
        promptTo: '直接穿透黑卒马腿跳入标亮的卧槽位，配合红车一击绝杀！',
        wrongHintFrom: '请先点击标亮的红「马」。',
        wrongHintTo: '请点击右上方标亮的卧槽空位完成绝杀。'
      }
    ],
    takeaway: '「天与咒缚」不占走棋权且持续整局，发动后己方马无视蹩腿、相/象无视塞眼，能撕碎所有依赖蹩腿的防守阵型。'
  },

  // 9. 东堂葵 · 不义游戏（一级 · 不占走棋权）—— 后车换前兵，空降贴将绝杀
  {
    cardId: 'todo',
    subtitle: '把后方红车与贴近九宫的过河兵瞬间换位，同回合一步贴将绝杀。',
    setup: [
      [0, 4, 'black', 'k'],
      [0, 3, 'black', 'a'],
      [3, 1, 'black', 'p'],
      [9, 3, 'red', 'k'],
      [1, 0, 'red', 'r'],
      [6, 2, 'red', 'r'],
      [2, 6, 'red', 'n'],
      [1, 5, 'red', 'p']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'todo',
        title: '发动卡牌',
        prompt: '一枚看似不起眼的过河红兵正潜伏在黑将斜前方，而红车还在后方。点击「发动不义游戏」（不占走棋权）。',
        wrongHint: '请先点击右侧的「发动不义游戏」按钮或卡面。'
      },
      {
        type: 'target_pair',
        cardId: 'todo',
        from: sq(6, 2),
        to: sq(1, 5),
        title: '车兵瞬移换位',
        promptFrom: '第 1 步：点击后方标亮的红「车」。',
        promptTo: '第 2 步：点击黑将斜前方标亮的过河红「兵」，将红车空降敌阵核心！',
        wrongHintFrom: '请先点击后方标亮的红「车」。',
        wrongHintTo: '请再点击九宫旁标亮的红「兵」完成换位。'
      },
      {
        type: 'move',
        color: 'red',
        from: sq(1, 5),
        to: sq(0, 5),
        title: '不占回合，贴将绝杀！',
        promptFrom: '换位后仍由红方走棋！点击刚刚空降九宫旁的红「车」。',
        promptTo: '前进一步至底线标亮空位，双车联动瞬间绝杀黑将！',
        wrongHintFrom: '请点击刚刚空降前线的红「车」。',
        wrongHintTo: '请点击上方底线标亮空位完成绝杀。'
      }
    ],
    takeaway: '「不义游戏」不占走棋权，潜伏在前线的过河兵随时可变成空降主力车的信标，换位后当回合立刻发动致命一击！'
  },

  // 10. 伏黑惠 · 影遁（一级 · 占用走棋权）—— 千里回防垫车，化解绝杀危机
  {
    cardId: 'megumi',
    subtitle: '陷入绝杀将军时，把远在敌阵的己方主力瞬间影遁回防垫将解危。',
    setup: [
      [0, 4, 'black', 'k'],
      [3, 4, 'black', 'r'],
      [8, 1, 'black', 'r'],
      [9, 4, 'red', 'k'],
      [9, 3, 'red', 'a'],
      [9, 5, 'red', 'a'],
      [1, 1, 'red', 'r']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'megumi',
        title: '发动卡牌',
        prompt: '黑方双车夹击，红帅退路全封、正遭致命将军，而红车远在敌阵鞭长莫及！点击「发动影遁」（占用走棋权）。',
        wrongHint: '请先点击右侧的「发动影遁」按钮或卡面。'
      },
      {
        type: 'target_pair',
        cardId: 'megumi',
        from: sq(1, 1),
        to: sq(6, 4),
        title: '千里影遁，垫车解杀！',
        promptFrom: '第 1 步：点击远在左上角敌阵的红「车」。',
        promptTo: '第 2 步：点击中路红方半场标亮空位，瞬间影遁垫将化解必死之局！',
        wrongHintFrom: '请先点击左上角标亮的红「车」。',
        wrongHintTo: '请再点击中路标亮空位完成影遁解杀。'
      }
    ],
    takeaway: '「影遁」不仅能救孤军深入的子，在惨遭将军绝杀时更能把远端主力跨越全场瞬移回防垫将，起死回生！'
  },

  // 11. 日车宽见 · 没收（一级 · 占用走棋权）—— 无损拔除重兵护卫的黑车
  {
    cardId: 'higuruma',
    subtitle: '隔空直接移除被己方两子同时瞄准的敌方大子，无视敌方重兵保护。',
    setup: [
      [0, 4, 'black', 'k'],
      [1, 3, 'black', 'a'],
      [2, 1, 'black', 'r'],
      [2, 4, 'black', 'r'],
      [9, 3, 'red', 'k'],
      [6, 4, 'red', 'r'],
      [4, 5, 'red', 'n']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'higuruma',
        title: '发动卡牌',
        prompt: '中路黑车有黑车与黑士双重保护，硬吃只会两败俱伤；但它同时被我方红车、红马瞄准。点击「发动没收」（占用走棋权）。',
        wrongHint: '请先点击右侧的「发动没收」按钮或卡面。'
      },
      {
        type: 'target',
        cardId: 'higuruma',
        index: sq(2, 4),
        title: '隔空宣判，无损白拿黑车！',
        prompt: '点击标亮的黑「车」，直接将其没收移除，我方车马分毫未损！',
        wrongHint: '请点击被双子瞄准、标亮的黑「车」。'
      }
    ],
    takeaway: '「没收」最克制重兵保护的敌方核心大子：只要己方两子同时合法瞄准它，无需上前兑子即可隔空无损清除！'
  },

  // 12. 胀相 · 穿血（一级 · 占用走棋权）—— 无架穿血狙车，顺带借黑士照将
  {
    cardId: 'choso',
    subtitle: '己方炮无需炮架直线狙杀 3 格内敌方大子，借位反照将军。',
    setup: [
      [0, 4, 'black', 'k'],
      [1, 4, 'black', 'a'],
      [2, 4, 'black', 'r'],
      [9, 3, 'red', 'k'],
      [5, 4, 'red', 'c']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'choso',
        title: '发动卡牌',
        prompt: '黑车挡在九宫正中，距红炮正好 3 格且中间无子可当炮架。点击「发动穿血」（占用走棋权）。',
        wrongHint: '请先点击右侧的「发动穿血」按钮或卡面。'
      },
      {
        type: 'target_pair',
        cardId: 'choso',
        from: sq(5, 4),
        to: sq(2, 4),
        title: '无架穿血斩车，顺势照将！',
        promptFrom: '第 1 步：点击标亮的红「炮」。',
        promptTo: '第 2 步：点击前方 3 格处的黑「车」，无视炮架直接狙杀并借黑士反将黑将！',
        wrongHintFrom: '请先点击标亮的红「炮」。',
        wrongHintTo: '请点击正前方标亮的黑「车」。'
      }
    ],
    takeaway: '「穿血」让炮无需炮架即可沿直线狙杀 3 格内中间无阻挡的敌方大子，落点若正好借对方子力形成炮架，还能顺势反将！'
  },

  // 13. 夏油杰 · 咒灵操术（特级 · 不占走棋权）—— 一兵过河变车，原地一击绝杀
  {
    cardId: 'geto',
    subtitle: '河沿小兵一步跨河瞬间升变为红车，当场直杀黑将。',
    setup: [
      [0, 3, 'black', 'k'],
      [0, 4, 'black', 'c'],
      [9, 5, 'red', 'k'],
      [1, 8, 'red', 'r'],
      [5, 3, 'red', 'p']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'geto',
        title: '发动咒灵操术',
        prompt: '黑将已被红车封死二线、右侧被黑炮堵住，四路线红兵正守在河沿。点击「发动咒灵操术」（不占走棋权）。',
        wrongHint: '请先点击右侧的「发动咒灵操术」按钮或卡面。'
      },
      {
        type: 'move',
        color: 'red',
        from: sq(5, 3),
        to: sq(4, 3),
        title: '小兵过河，触发升变',
        promptFrom: '先点击河沿标亮的红「兵」。',
        promptTo: '跨过楚河汉界走到标亮空位，唤醒咒灵升变！',
        wrongHintFrom: '请先点击标亮的红「兵」。',
        wrongHintTo: '请点击河对岸标亮空位让红兵过河。'
      },
      {
        type: 'promote',
        pieceType: 'r',
        title: '原地变车，直接绝杀！',
        prompt: '弹窗已出现——点击「变身为 车」，过河兵原地化作红车直贯四路线绝杀黑将！',
        wrongHint: '本教学请点击弹窗中的「变身为 车」。'
      }
    ],
    takeaway: '「咒灵操术」让任何一枚过河兵都能瞬间化作车、马、炮（全局最多 2 次），在敌将暴露的纵线上过河变车往往就是一击绝杀！'
  },

  // 14. 五条悟 · 无量空处（特级 · 不占走棋权）—— 一回合连跳两步马，天降卧槽绝杀
  {
    cardId: 'gojo',
    subtitle: '一回合连走两步：第一步悄然潜伏占位，第二步天降卧槽马直接绝杀。',
    setup: [
      [0, 4, 'black', 'k'],
      [0, 3, 'black', 'a'],
      [0, 5, 'black', 'a'],
      [1, 6, 'black', 'c'],
      [9, 3, 'red', 'k'],
      [1, 0, 'red', 'r'],
      [5, 6, 'red', 'n']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'gojo',
        title: '发动无量空处',
        prompt: '红马距卧槽杀点还差整整两步，对手以为尚远。点击「发动无量空处」开启两连步（不占走棋权）。',
        wrongHint: '请先点击右侧的「发动无量空处」按钮或卡面。'
      },
      {
        type: 'move',
        color: 'red',
        from: sq(5, 6),
        to: sq(3, 5),
        title: '第 1 步：跃马占位（可吃子，但不可将军）',
        promptFrom: '第 1 步可吃子但不可将军：先点击标亮的红「马」。',
        promptTo: '跃至前方标亮空位（触发「蒼」），瞬间抵近敌方九宫外缘！',
        wrongHintFrom: '请先点击标亮的红「马」。',
        wrongHintTo: '请将红「马」跳至前方标亮空位。'
      },
      {
        type: 'move',
        color: 'red',
        from: sq(3, 5),
        to: sq(1, 6),
        title: '第 2 步：无缝二连跳，吃炮绝杀！',
        promptFrom: '对手毫无反应机会，仍是红方行动！再次点击红「马」。',
        promptTo: '直接吃掉卧槽位标亮的黑「炮」（触发虚式「茈」），配合封线红车一回合二连跳绝杀！',
        wrongHintFrom: '请点击标亮的红「马」走第二步。',
        wrongHintTo: '请点击右上方标亮的黑「炮」完成绝杀。'
      }
    ],
    takeaway: '「无量空处」让你一回合连动两步（两步均可吃子，仅第 1 步不可将军），既可先清障碍再将军，也能一步闪入攻击距离、第二步直接吃子绝杀！'
  },

  // 15. 两面宿傩 · 伏魔御厨子（特级 · 占用走棋权）—— 一刀斩除中路双护卫，红车直指黑将
  {
    cardId: 'sukuna',
    subtitle: '先点中心预览 3×3 范围，最多斩除 2 枚敌子（超出 2 枚则随机斩杀 2 枚，将帅与车免疫）。',
    setup: [
      [0, 4, 'black', 'k'],
      [1, 4, 'black', 'a'],
      [1, 5, 'black', 'r'],
      [2, 4, 'black', 'n'],
      [9, 3, 'red', 'k'],
      [6, 4, 'red', 'r']
    ],
    steps: [
      {
        type: 'cast',
        cardId: 'sukuna',
        title: '发动卡牌',
        prompt: '黑方士、马叠在中路护驾，挡住了我方红车。先点击「发动伏魔御厨子」（占用走棋权）。',
        wrongHint: '请先点击右侧的「发动伏魔御厨子」按钮或卡面。'
      },
      {
        type: 'shrine_preview',
        cardId: 'sukuna',
        center: sq(1, 4),
        title: '点选宫心预览 3×3 领域',
        prompt: '点击标亮的黑「士」作为 3×3 区域中心，预览即将斩除的目标（最多 2 枚，黑车免疫）。',
        wrongHint: '请点击标亮的中心点位（黑「士」处）预览范围。'
      },
      {
        type: 'shrine_confirm',
        cardId: 'sukuna',
        center: sq(1, 4),
        title: '确认斩除，打穿中路门户！',
        prompt: '范围内恰好有黑士、黑马 2 名可斩目标（黑车免疫；若超过 2 枚则会随机斩杀 2 枚），中路红车将直指黑将！点击「确认斩除」落刀。',
        wrongHint: '请点击「确认斩除」按钮发动领域斩击。'
      }
    ],
    takeaway: '「伏魔御厨子」占用走棋权，可斩除 3×3 范围内除将帅与车外的至多 2 枚敌子（若超过 2 枚则随机斩杀 2 枚），无视护体与反斩，专门用来撕开关键防线。'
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
    const shrine = resolveSukunaShrine(board, 'red', step.center, jj, { preview: true });
    if (!shrine) throw new Error(`Illegal sukuna shrine center ${step.center}`);
    state.shrinePreview = { center: step.center, area: shrine.area, captures: shrine.captures, random: shrine.random };
    state.statusNote = shrine.random
      ? `已框选 3×3 领域：范围内共 ${shrine.captures.length} 枚可斩敌子，将随机斩除 2 枚（黑车免疫）`
      : `已框选 3×3 领域：将斩除 ${shrine.captures.length} 枚敌子（黑车免疫）`;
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
    for (const key of ['miwa', 'panda']) {
      const mark = jj.effects[key];
      if (mark?.owner === color && mark.index === step.from) {
        jj.effects[key] = miwaTriggered ? null : { ...mark, index: step.to };
      } else if (mark?.index === step.to) {
        jj.effects[key] = null;
      }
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
