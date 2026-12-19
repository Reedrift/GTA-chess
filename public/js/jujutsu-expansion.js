export const EXPANSION_CARDS = Object.freeze({
  nishimiya: {
    id: 'nishimiya', character: '西宫桃', skill: '扫帚操术', tier: 'rare',
    targetType: 'pawn_jump', freeDefault: false, consumesTurn: true,
    description: '占回合。己方未过河的兵卒向前跳两格，可越子，落点须为空。'
  },
  mechamaru: {
    id: 'mechamaru', character: '机械丸', skill: '傀儡屏障', tier: 'rare',
    targetType: 'puppet_square', freeDefault: false, consumesTurn: true,
    description: '占回合。己方半场放置不可移动、不可吃的屏障，可作炮架，己方下回合消失。'
  },
  choso: {
    id: 'choso', character: '胀相', skill: '穿血', tier: 'sr',
    targetType: 'cannon_capture', freeDefault: false, consumesTurn: true,
    description: '占回合。己方炮沿直线吃掉三格内的敌方非将帅子，中间不得有子。'
  },
  higuruma: {
    id: 'higuruma', character: '日车宽见', skill: '没收', tier: 'sr',
    targetType: 'confiscate_piece', freeDefault: false, consumesTurn: true,
    description: '占回合。直接移除己方两子都能合法吃到的敌方非将帅子。'
  }
});

export const isExpansionCard = id => Object.hasOwn(EXPANSION_CARDS, id);
