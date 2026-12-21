import { aiProfile, getAiLevel } from '../engine.mjs';
import { allLegalMoves, fromUci, initialBoard, playMove, positionFen, RULES_VERSION, toUci } from '../public/rules.js';
import { isSupportedArchitecture, modelMoveRoll } from '../xiaozu-model.mjs';
import { hash, rand } from './auth.mjs';
import { ROOM_DIRECTORY_PAGE } from './db.mjs';
import { VALID_WAGERS } from './economy.mjs';
import { fail, readJsonBody, validIndex } from './http.mjs';
import {
  applyGetoPromotion,
  applyJujutsuCard,
  createInitialJujutsuState,
  encodeBoardSnap,
  grantJujutsuReinforcements,
  MAX_CARDS_PER_MATCH,
  MAX_DECK_SIZE,
  MAX_SSR_PER_MATCH,
  CARD_UNLOCK_ROUNDS,
  playJujutsuMove,
  restorePersistentJujutsuEffects,
  snapshotJujutsuEffects,
  validateDeck,
  visibleJujutsuReinforcements
} from './jujutsu.mjs';

export const opposite = color => color === 'red' ? 'black' : 'red';
export const playerColor = (room, user) => !user ? null : room.red_id === user.id ? 'red' : room.black_id === user.id ? 'black' : null;

export function createRoomService({ config, store, sounds, auth, engine, modelRuntime, economy }) {
  const { db, stmts } = store;
  const { roomTimeoutMs, waitingTimeoutMs, modelDelayMs } = config;
  const pendingAi = new Set();
  const pendingModels = new Map();
  const roomPresence = new Map();
  const roomEmotes = new Map();
  const roomProps = new Map();
  const emoteCooldowns = new Map();
  const EMOTE_TTL_MS = 10_000;
  const EMOTE_COOLDOWN_MS = 3500;
  let emoteSeq = 0;
  let propSeq = 0;

  function activeEmote(code, now = Date.now()) {
    const entry = roomEmotes.get(code);
    if (!entry) return null;
    if (now - entry.at > EMOTE_TTL_MS) {
      roomEmotes.delete(code);
      return null;
    }
    return entry;
  }

  function activeProp(code, now = Date.now()) {
    const entry = roomProps.get(code);
    if (!entry) return null;
    if (now - entry.at > EMOTE_TTL_MS) {
      roomProps.delete(code);
      return null;
    }
    return entry;
  }

  function initialState(ai = null, model = null, hostColor = 'red', { soloModel = null, hostController = null, wager = 0, mode = 'classic' } = {}) {
    let controllers;
    let ready;
    const isJujutsu = !ai && !soloModel && mode === 'jujutsu';
    if (soloModel) {
      controllers = {
        [hostColor]: model ? { kind: 'model', modelId: model.id, name: model.name } : { kind: 'human' },
        [soloModel.color]: { kind: 'model', modelId: soloModel.modelId, name: soloModel.name, ownerId: soloModel.ownerId }
      };
      ready = { [hostColor]: false, [soloModel.color]: true };
    } else if (!ai && (wager > 0 || isJujutsu)) {
      controllers = { red: { kind: 'human' }, black: { kind: 'human' } };
      ready = { red: false, black: false };
    } else if (!ai) {
      controllers = { red: null, black: null };
      if (hostController) controllers[hostColor] = hostController;
      ready = { red: false, black: false };
    } else {
      controllers = {
        [ai.color]: { kind: 'ai', name: getAiLevel(ai.level)?.name || 'AI' },
        [opposite(ai.color)]: model ? { kind: 'model', modelId: model.id, name: model.name } : { kind: 'human' }
      };
      ready = { [ai.color]: true, [opposite(ai.color)]: false };
    }
    const solo = Boolean(ai || soloModel);
    return {
      board: initialBoard(),
      turn: 'red',
      check: false,
      winner: null,
      reason: null,
      history: [],
      undo: null,
      drawOffer: null,
      modelSeed: rand(32),
      ready,
      ...(isJujutsu ? { mode: 'jujutsu', jujutsu: createInitialJujutsuState() } : {}),
      ...(!solo ? { hostColor, settings: { allowSpectators: false, publicRecruiting: false } } : {}),
      ...(wager > 0 ? { wager, wagerLocked: false, wagerSettled: false } : {}),
      ...(ai ? { ai } : {}),
      ...(soloModel ? { soloModel } : {}),
      ...(controllers ? { controllers } : {})
    };
  }

  function parseRoomState(room) {
    return restorePersistentJujutsuEffects(JSON.parse(room.state));
  }

  const seatsReady = state => !state.controllers || (
    Boolean(state.controllers.red && state.controllers.black)
    && (!state.ready || Boolean(state.ready.red && state.ready.black))
  );
  const hasStarted = (room, state) => Boolean((state.ai || state.soloModel || (room.red_id && room.black_id)) && seatsReady(state));

  function hostId(room, state) {
    if (state.ai) return room[`${opposite(state.ai.color)}_id`];
    if (state.soloModel) return room[`${opposite(state.soloModel.color)}_id`];
    if (state.hostColor === 'black') return room.black_id;
    return room.red_id ?? room.black_id;
  }

  function roomSettings(state) {
    return {
      allowSpectators: state.settings?.allowSpectators === true,
      publicRecruiting: state.settings?.publicRecruiting === true
    };
  }

  const spectatorsAllowed = state => Boolean(state.ai || state.soloModel) || roomSettings(state).allowSpectators;

  function roomSummary(room, state) {
    const host = hostId(room, state);
    return {
      code: room.code,
      hostId: host ?? null,
      hostName: host ? stmts.userById.get(host)?.display_name ?? '房主' : '房主',
      status: hasStarted(room, state) ? 'playing' : 'waiting',
      ...(state.mode === 'jujutsu' ? { mode: 'jujutsu' } : {}),
      ...(state.wager > 0 ? { wager: state.wager } : {}),
      canJoin: !state.ai && !state.soloModel && !(room.red_id && room.black_id),
      canWatch: spectatorsAllowed(state)
    };
  }

  function trackRoom(room, state, color, now = Date.now()) {
    if (state.winner || state.ai || state.soloModel) {
      roomPresence.delete(room.code);
      return;
    }
    const started = hasStarted(room, state);
    const timeout = started ? roomTimeoutMs : waitingTimeoutMs;
    let entry = roomPresence.get(room.code);
    if (!entry || entry.started !== started) {
      entry = { started, red: null, black: null };
      roomPresence.set(room.code, entry);
    }
    for (const side of ['red', 'black']) {
      if (!room[`${side}_id`]) entry[side] = null;
      else if (entry[side] === null || side === color) entry[side] = now + timeout;
    }
  }

  function updateRoom(room, state, red = room.red_id, black = room.black_id, soundIds = null, { escrowOnStart = false, actorSide = null, cardDebit = null } = {}) {
    const finishedAt = state.winner && state.reason !== 'model_error' ? Date.now() : null;
    const record = finishedAt !== null && Object.values(state.controllers ?? {}).some(seat => seat?.kind === 'model');
    const shouldSettleWager = Boolean(economy && state.winner && state.wager > 0 && state.wagerLocked && !state.wagerSettled);
    const shouldEscrowWager = Boolean(economy && escrowOnStart && state.wager > 0 && !state.wagerLocked && red && black);
    const shouldDebitCard = Boolean(economy && cardDebit && (cardDebit.cost > 0 || cardDebit.useTrial));
    const transactional = Boolean(soundIds || record || shouldSettleWager || shouldEscrowWager || shouldDebitCard);
    if (shouldEscrowWager) {
      economy.syncForUser(red);
      economy.syncForUser(black);
    }
    if (shouldDebitCard) {
      economy.syncForUser(cardDebit.userId);
    }
    if (transactional) db.exec('BEGIN IMMEDIATE');
    try {
      const now = Date.now();
      if (shouldEscrowWager) {
        const escrow = economy.escrowWagerInTx(red, black, room.code, state.wager, now);
        if (!escrow.ok) {
          if (escrow.insufficient === actorSide) {
            fail(409, `偷偷币不足，开启本场彩头局需要 ${state.wager} 偷偷币。`, 'insufficient_coins');
          }
          fail(409, '对方当前偷偷币不足，暂时无法开启本场彩头局。', 'opponent_insufficient_coins');
        }
        state.wagerLocked = true;
      }
      if (shouldDebitCard) {
        if (cardDebit.useTrial) {
          const okTrial = economy.consumeTrialCardInTx(cardDebit.userId, cardDebit.card.id);
          if (!okTrial) {
            fail(409, `「${cardDebit.card.character}·${cardDebit.card.skill}」体验卡已用完，可前往小卖部抽卡获取。`, 'insufficient_trial_card');
          }
        } else if (cardDebit.cost > 0) {
          const okDebit = economy.debitCardActivationInTx(cardDebit.userId, cardDebit.cost, room.code, cardDebit.card, cardDebit.seq, now);
          if (!okDebit) {
            fail(409, `偷偷币不足，发动「${cardDebit.card.character}·${cardDebit.card.skill}」需要 ${cardDebit.cost} 偷偷币。`, 'insufficient_coins');
          }
        }
      }
      if (shouldSettleWager) {
        state.wagerSettled = true;
      }
      const result = stmts.saveRoom.run(JSON.stringify(state), red, black, finishedAt, finishedAt, room.code, room.version);
      if (!result.changes) fail(409, '棋局已经更新，请重试。', 'stale');
      if (shouldSettleWager) {
        economy.settleWagerInTx(red, black, room.code, state.wager, state.winner, state.reason, finishedAt || now);
      }
      if (soundIds) sounds.retain(room.code, Object.values(soundIds));
      if (record) {
        for (const [color, seat] of Object.entries(state.controllers)) {
          if (seat?.kind === 'model') {
            stmts.insertModelResult.run(
              room.code,
              color,
              seat.modelId,
              state.winner === 'draw' ? 'draws' : state.winner === color ? 'wins' : 'losses'
            );
          }
        }
      }
      if (transactional) db.exec('COMMIT');
    } catch (error) {
      if (transactional) db.exec('ROLLBACK');
      throw error;
    }
    const updated = stmts.roomByCode.get(room.code);
    trackRoom(updated, state, null);
    return updated;
  }

  function leaveRoom(room, state, color, reason) {
    if (state.winner) return room;
    if (!hasStarted(room, state)) {
      stmts.deleteRoom.run(room.code, room.version);
      roomPresence.delete(room.code);
      return null;
    }
    return updateRoom(room, Object.assign(state, {
      winner: opposite(color),
      reason,
      undo: null,
      drawOffer: null
    }));
  }

  function expireRoom(room, now = Date.now()) {
    const entry = roomPresence.get(room.code);
    if (!entry) return room;
    const due = ['red', 'black']
      .filter(color => entry[color] !== null && entry[color] <= now)
      .sort((a, b) => entry[a] - entry[b]);
    if (!due.length) return room;
    return leaveRoom(room, parseRoomState(room), due[0], 'disconnected');
  }

  function roomDirectory(url, user) {
    const lookup = url.searchParams.get('lookup');
    if (lookup !== null) {
      if (!/^[a-f0-9]{12}$/i.test(lookup)) fail(400, '请填写有效的房间号。');
      const found = stmts.roomByCode.get(lookup.toLowerCase());
      const room = found && expireRoom(found);
      const state = room && parseRoomState(room);
      if (room && url.searchParams.get('resume') === '1' && playerColor(room, user)) return { seated: true };
      if (!state || state.winner) fail(404, '找不到这个房间，或对局已结束。', 'room_not_found');
      return { room: roomSummary(room, state) };
    }
    const before = url.searchParams.get('before');
    const id = before === null ? Number.MAX_SAFE_INTEGER : Number(before);
    if ((before !== null && !/^[1-9][0-9]{0,15}$/.test(before)) || !Number.isSafeInteger(id)) {
      fail(400, '房间列表的分页位置无效。');
    }
    const page = stmts.publishedRooms.all(id);
    const next = page.length > ROOM_DIRECTORY_PAGE ? String(page[ROOM_DIRECTORY_PAGE - 1].directory_id) : null;
    const rooms = page.slice(0, ROOM_DIRECTORY_PAGE).flatMap(found => {
      const room = expireRoom(found);
      const state = room && parseRoomState(room);
      return state && !state.winner ? [roomSummary(room, state)] : [];
    });
    return { rooms, next };
  }

  function present(room, user) {
    const state = parseRoomState(room);
    const isHost = !state.ai && !state.soloModel && Boolean(user && hostId(room, state) === user.id);
    delete state.modelRoll;
    delete state.modelSeed;
    delete state.hostColor;
    const ai = state.ai ? { color: state.ai.color, level: state.ai.level, name: getAiLevel(state.ai.level)?.name || 'AI' } : null;
    const soloModel = state.soloModel ? { color: state.soloModel.color, modelId: state.soloModel.modelId, name: state.soloModel.name } : null;
    delete state.filterLegal;
    for (const color of ['red', 'black']) {
      const controller = state.controllers?.[color];
      if (!controller) continue;
      const owner = controller.ownerId ?? (color === 'red' ? room.red_id : room.black_id);
      delete controller.ownerId;
      if (owner && controller.kind === 'model' && !isSupportedArchitecture(stmts.modelByOwner.get(controller.modelId, owner)?.architecture)) {
        controller.archived = true;
      }
    }
    const soloModelProfile = (info) => ({
      id: `model:${info.modelId}`,
      displayName: info.name,
      riverName: '模型对弈',
      pieces: {},
      pieceFont: '',
      isModel: true
    });
    const red = ai?.color === 'red' ? aiProfile(ai.level)
      : soloModel?.color === 'red' ? soloModelProfile(soloModel)
      : auth.publicUser(room.red_id ? stmts.userById.get(room.red_id) : null);
    const black = ai?.color === 'black' ? aiProfile(ai.level)
      : soloModel?.color === 'black' ? soloModelProfile(soloModel)
      : auth.publicUser(room.black_id ? stmts.userById.get(room.black_id) : null);
    const myColor = playerColor(room, user);
    let jujutsuView = null;
    if (state.mode === 'jujutsu' && state.jujutsu) {
      const jj = state.jujutsu;
      const revealDecks = hasStarted(room, state) || Boolean(state.winner);
      jujutsuView = {
        decks: revealDecks
          ? { red: jj.decks?.red || [], black: jj.decks?.black || [] }
          : {
              red: myColor === 'red' ? (jj.decks?.red || []) : [],
              black: myColor === 'black' ? (jj.decks?.black || []) : []
            },
        deckConfirmed: jj.deckConfirmed || { red: false, black: false },
        used: jj.used,
        sealed: jj.sealed,
        starterSlots: revealDecks ? jj.starterSlots : undefined,
        unlockedRound: jj.unlockedRound || 0,
        reinforcements: visibleJujutsuReinforcements(jj, myColor),
        unlockRounds: CARD_UNLOCK_ROUNDS,
        maxDeckSize: MAX_DECK_SIZE,
        maxCardsPerMatch: MAX_CARDS_PER_MATCH,
        maxSsrPerMatch: MAX_SSR_PER_MATCH,
        cardUsedThisTurn: Boolean(jj.cardUsedThisTurn),
        extraMovesRemaining: jj.extraMovesRemaining || 0,
        effects: jj.effects,
        getoActive: jj.getoActive,
        getoUses: jj.getoUses,
        pendingPromotion: jj.pendingPromotion,
        lastEvent: jj.lastEvent
      };
    }
    return {
      ...state,
      ...(jujutsuView ? { mode: 'jujutsu', jujutsu: jujutsuView } : {}),
      wager: state.wager || 0,
      wagerLocked: Boolean(state.wagerLocked),
      wagerSettled: Boolean(state.wagerSettled),
      ready: state.ready ?? null,
      controllers: state.controllers ?? null,
      drawOffer: state.drawOffer ?? null,
      ai,
      soloModel,
      code: room.code,
      red,
      black,
      isHost,
      settings: ai || soloModel ? null : roomSettings(state),
      rulesVersion: RULES_VERSION,
      status: state.winner ? 'finished' : !red || !black ? 'waiting' : seatsReady(state) ? 'playing' : 'setup',
      myColor,
      version: room.version,
      emote: activeEmote(room.code),
      prop: activeProp(room.code)
    };
  }

  function adjudicatedMove(state, from, to) {
    return playMove(state.board, state.turn, from, to, state.history);
  }

  function finishJujutsuStep(state, color) {
    if (state.mode !== 'jujutsu') return;
    grantJujutsuReinforcements(state, color);
    // A promotion can complete an unlock round without adding another move.
    const last = state.history.at(-1);
    if (last) last.jjSnap = snapshotJujutsuEffects(state.jujutsu);
  }

  function commitPlay(room, state, move, next) {
    const color = state.turn;
    const { board, turn, check, winner, reason, captured, notation, position } = next;
    Object.assign(state, { board, turn, check, winner, reason });
    if (winner) state.drawOffer = null;
    const owner = color === 'red' ? room.red_id : room.black_id;
    const opponent = opposite(color) === 'red' ? room.red_id : room.black_id;
    const soundIds = captured ? {
      capture: owner ? sounds.assignedId(owner, board[move.to]?.type, 'capture') : null,
      captured: opponent ? sounds.assignedId(opponent, captured.type, 'captured') : null
    } : null;
    state.history.push({
      from: move.from,
      to: move.to,
      color,
      captured,
      ...(next.counterCaptured ? { counterCaptured: next.counterCaptured } : {}),
      notation,
      position,
      check,
      ...(soundIds ? { sounds: soundIds } : {}),
      ...(state.mode === 'jujutsu' ? { snap: encodeBoardSnap(board) } : {})
    });
    finishJujutsuStep(state, color);
    return updateRoom(room, state, room.red_id, room.black_id, soundIds);
  }

  const canMoveModel = (room, state) => (state.ai || state.soloModel || (room.red_id && room.black_id)) && seatsReady(state)
    && !state.winner && !state.undo && !state.drawOffer && state.controllers?.[state.turn]?.kind === 'model'
    && Boolean(state.controllers[state.turn].ownerId || (state.turn === 'red' ? room.red_id : room.black_id));

  function scheduleTurn(code) {
    scheduleModelTurn(code);
    scheduleAiTurn(code);
  }

  function scheduleModelTurn(code) {
    const room = stmts.roomByCode.get(code);
    if (!room) return;
    const state = parseRoomState(room);
    const pending = pendingModels.get(code);
    const enabled = canMoveModel(room, state);
    if (pending && enabled && pending.version === room.version) return;
    if (pending) {
      clearTimeout(pending.timer);
      pendingModels.delete(code);
    }
    if (!enabled) return;
    const version = room.version;
    const entry = { version };
    const timer = setTimeout(async () => {
      let moved = false;
      try {
        moved = await playScheduledModel(code, version);
      } catch (error) {
        console.error('模型棋局更新失败：', error);
      } finally {
        if (pendingModels.get(code) === entry) pendingModels.delete(code);
        if (moved) scheduleTurn(code);
      }
    }, modelDelayMs);
    timer.unref();
    entry.timer = timer;
    pendingModels.set(code, entry);
  }

  async function playScheduledModel(code, version) {
    const found = stmts.roomByCode.get(code);
    const latest = found && expireRoom(found);
    if (!latest || version !== latest.version) return false;
    const active = parseRoomState(latest);
    if (!canMoveModel(latest, active)) return false;
    const color = active.turn;
    const { modelId, ownerId } = active.controllers[color];
    const owner = ownerId ?? latest[`${color}_id`];
    const legal = allLegalMoves(active.board, color).map(({ from, to }) => toUci(from, to));
    const seed = active.modelSeed ?? hash(`legacy-xiaozu-room:${code}`);
    const roll = modelMoveRoll(seed, active.history.length);
    const currentRoom = () => {
      const room = stmts.roomByCode.get(code);
      const current = room && expireRoom(room);
      return current?.version === version ? current : null;
    };
    let uci;
    try {
      uci = await modelRuntime.predict(modelId, () => {
        const record = stmts.modelWeights.get(modelId, owner);
        if (!record || !isSupportedArchitecture(record.architecture)) throw new Error('Missing model weights');
        return { weights: record.weights, spec: record.spec ?? null };
      }, positionFen(active.board, color, active.history), legal, roll);
    } catch (error) {
      const current = currentRoom();
      if (current) {
        console.error('模型推理失败：', error);
        Object.assign(active, { winner: 'draw', reason: 'model_error' });
        updateRoom(current, active);
      }
      return false;
    }
    const current = currentRoom();
    if (!current) return false;
    const move = fromUci(uci);
    const next = move && legal.includes(uci) && adjudicatedMove(active, move.from, move.to);
    if (!next) {
      Object.assign(active, { winner: opposite(color), reason: 'model_illegal_move' });
      updateRoom(current, active);
      return false;
    }
    commitPlay(current, active, move, next);
    return true;
  }

  function scheduleAiTurn(code) {
    if (pendingAi.has(code)) return;
    const room = stmts.roomByCode.get(code);
    if (!room) return;
    const state = parseRoomState(room);
    if (!state.ai || state.winner || state.undo || !hasStarted(room, state) || state.turn !== state.ai.color) return;
    const expectedVersion = room.version;
    const tier = getAiLevel(state.ai.level);
    if (!tier) return;
    pendingAi.add(code);
    (async () => {
      const startedAt = Date.now();
      const move = await engine.chooseMove(state.board, state.turn, state.history, state.ai.level);
      if (!move) return;
      const hasModelSeat = Object.values(state.controllers ?? {}).some(s => s?.kind === 'model');
      const minDelay = process.env.NODE_ENV === 'test' ? 0 : hasModelSeat ? modelDelayMs : (tier.minDelayMs || 360);
      const waitMs = minDelay - (Date.now() - startedAt);
      if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs));
      const found = stmts.roomByCode.get(code);
      const latest = found && expireRoom(found);
      if (!latest || latest.version !== expectedVersion) return;
      const latestState = parseRoomState(latest);
      if (!latestState.ai || latestState.winner || latestState.undo || !hasStarted(latest, latestState) || latestState.turn !== latestState.ai.color) return;
      const next = adjudicatedMove(latestState, move.from, move.to);
      if (!next) return;
      commitPlay(latest, latestState, move, next);
      scheduleModelTurn(code);
    })().catch(error => console.error('AI 走棋失败：', error)).finally(() => { pendingAi.delete(code); });
  }

  function undoAction(state, action, color) {
    if (action === 'request') {
      if (state.undo) fail(409, '已有待处理的悔棋申请。');
      const last = state.history.findLastIndex(move => move.color === color);
      if (last < 0) fail(409, '你还没有走过棋。');
      state.undo = { requestedBy: color, plies: state.history.length - last };
      return;
    }
    if (!['accept', 'reject', 'cancel'].includes(action)) fail(400, '悔棋操作有误。');
    if (!state.undo) fail(409, '没有待处理的悔棋申请。');
    const own = state.undo.requestedBy === color;
    if (action === 'cancel' ? !own : own) fail(403, action === 'cancel' ? '只有申请者可以取消。' : '只有对手可以处理申请。');
    if (action === 'accept') {
      for (let i = 0; i < state.undo.plies; i++) {
        const step = state.history.pop();
        state.board[step.from] = state.board[step.to];
        state.board[step.to] = step.captured;
        state.turn = step.color;
      }
      state.check = state.history.at(-1)?.check ?? false;
    }
    state.undo = null;
  }

  function drawAction(state, action, color) {
    if (state.ai || state.soloModel) fail(409, '只有双人对弈可以提议和棋。');
    if (action === 'request') {
      if (state.undo) fail(409, '请先处理悔棋申请。');
      if (state.drawOffer) fail(409, '已有待处理的和棋提议。');
      state.drawOffer = { requestedBy: color };
      return;
    }
    if (!['accept', 'reject', 'cancel'].includes(action)) fail(400, '和棋操作有误。');
    if (!state.drawOffer) fail(409, '没有待处理的和棋提议。');
    const own = state.drawOffer.requestedBy === color;
    if (action === 'cancel' ? !own : own) {
      fail(403, action === 'cancel' ? '只有提议方可以撤回。' : '只有对手可以处理和棋提议。');
    }
    state.drawOffer = null;
    if (action === 'accept') {
      state.winner = 'draw';
      state.reason = 'agreed_draw';
    }
  }

  function restorePresence() {
    for (const room of db.prepare("SELECT * FROM rooms WHERE json_extract(state, '$.winner') IS NULL").iterate()) {
      trackRoom(room, parseRoomState(room), null);
    }
  }

  function startExpirySweep() {
    const timer = setInterval(() => {
      const now = Date.now();
      for (const [code, entry] of roomPresence) {
        if (!['red', 'black'].some(color => entry[color] !== null && entry[color] <= now)) continue;
        try {
          const room = stmts.roomByCode.get(code);
          if (room) expireRoom(room, now);
          else roomPresence.delete(code);
        } catch (error) {
          console.error('棋局离线结算失败：', error);
        }
      }
    }, Math.min(2000, roomTimeoutMs / 4));
    timer.unref();
    return timer;
  }

  async function handleRoomRoute(req, url, user) {
    const path = url.pathname;
    const { method } = req;
    if (method === 'GET' && path === '/api/rooms') {
      auth.requireUser(user);
      return roomDirectory(url, user);
    }
    if (method === 'POST' && path === '/api/rooms') {
      auth.requireUser(user);
      const { color = 'red', aiLevel, modelId, opponentModelId, hostKind, hostModelId, wager: rawWager = 0, mode = 'classic' } = await readJsonBody(req);
      if (color !== 'red' && color !== 'black') fail(400, '请选择红方或黑方。');
      if (mode !== 'classic' && mode !== 'jujutsu') fail(400, '请选择有效的对局模式。');
      const wager = Number(rawWager ?? 0);
      if (!Number.isInteger(wager) || !VALID_WAGERS.includes(wager)) fail(400, '请选择有效的对局彩头（0 / 5 / 10 / 20 偷偷币）。');
      const loadOwnedModel = (rawId) => {
        const found = typeof rawId === 'string' && /^[a-f0-9]{32}$/.test(rawId) && stmts.modelByOwner.get(rawId, user.id);
        if (!found) fail(404, '请选择自己上传的模型。');
        if (!isSupportedArchitecture(found.architecture)) fail(400, '不支持该模型架构。');
        return found;
      };
      let ai = null;
      if (aiLevel !== undefined && aiLevel !== null && aiLevel !== '') {
        const tier = getAiLevel(aiLevel);
        if (!tier) fail(400, '请选择有效的 AI 难度。');
        ai = { color: opposite(color), level: tier.id };
      }
      let soloModel = null;
      if (opponentModelId != null && opponentModelId !== '') {
        if (ai) fail(400, '不能同时指定默认人机和对手模型。');
        const opp = loadOwnedModel(opponentModelId);
        soloModel = { color: opposite(color), modelId: opp.id, name: opp.name, ownerId: user.id };
      }
      let model = null;
      if (modelId != null && modelId !== '') {
        if (!ai && !soloModel) fail(400, '请先选择标准 AI 难度。');
        model = loadOwnedModel(modelId);
      }
      let hostController = null;
      if (!ai && !soloModel && hostKind != null && hostKind !== '') {
        if (hostKind === 'human') hostController = { kind: 'human' };
        else if (hostKind === 'model') {
          const picked = loadOwnedModel(hostModelId);
          hostController = { kind: 'model', modelId: picked.id, name: picked.name };
        } else fail(400, '请选择亲自上阵或自己的模型。');
      }
      if (mode === 'jujutsu' && (ai || soloModel || hostController?.kind === 'model')) {
        fail(400, '咒术娱乐模式仅限双方真人亲自对弈。');
      }
      if (wager > 0) {
        if (ai || soloModel || hostController?.kind === 'model') {
          fail(400, '彩头局仅限双方真人亲自对弈。');
        }
        if (economy && !economy.hasCoins(user.id, wager)) {
          fail(409, `偷偷币不足，创建本场彩头局需要 ${wager} 偷偷币。`, 'insufficient_coins');
        }
      }
      auth.limit('room:' + user.id, 30, 60 * 60_000);
      const code = rand(6);
      db.prepare('INSERT INTO rooms (code,red_id,black_id,state) VALUES (?,?,?,?)')
        .run(
          code,
          color === 'red' ? user.id : null,
          color === 'black' ? user.id : null,
          JSON.stringify(initialState(ai, model, color, { soloModel, hostController, wager, mode }))
        );
      const room = stmts.roomByCode.get(code);
      trackRoom(room, parseRoomState(room), color);
      return { room: present(room, user) };
    }

    const match = path.match(/^\/api\/rooms\/([a-z0-9]{12})(?:\/(join|controller|move|undo|resign|draw|leave|settings|emote|prop|card|promote))?$/i);
    if (!match || (method !== 'GET' && method !== 'POST')) return undefined;
    auth.requireUser(user);
    const [, rawCode, action] = match;
    const code = rawCode.toLowerCase();
    const input = method === 'POST' ? await readJsonBody(req) : null;
    const found = stmts.roomByCode.get(code);
    const room = found && expireRoom(found);
    if (!room) fail(404, '房间不存在，请检查房间号。', 'room_not_found');
    const color = playerColor(room, user);
    const state = parseRoomState(room);

    if (method === 'GET' && !action) {
      if (!color && !spectatorsAllowed(state)) fail(403, '房主未开启观战。', 'spectators_disabled');
      if (color) trackRoom(room, state, color);
      scheduleTurn(code);
      return { room: present(room, user) };
    }
    if (method !== 'POST' || !action) return undefined;

    if (action === 'emote') {
      if (!color) fail(403, '观战者不能发表情。');
      const emoteId = typeof input?.emoteId === 'string' ? input.emoteId.trim() : '';
      let customMeta = null;
      const customMatch = emoteId.match(/^custom:([1-9]|1[0-9]|20)$/);
      if (customMatch) {
        const slotIndex = Number(customMatch[1]);
        customMeta = economy?.getCustomEmoteBySlot(user.id, slotIndex);
        if (!customMeta) fail(403, '这个自定义表情槽位还未解锁或未上传图片。');
      } else {
        if (!emoteId || !economy?.getEmote(emoteId)) fail(400, '没有这个表情包。');
        if (!economy.ownsEmote(user.id, emoteId)) fail(403, '你还没有解锁这个表情包，可以先去小卖部看看。');
      }
      const now = Date.now();
      const cooldownKey = `${code}:${user.id}`;
      const lastSent = emoteCooldowns.get(cooldownKey) || 0;
      if (now - lastSent < EMOTE_COOLDOWN_MS) fail(429, '表情发得太快啦，稍等片刻再发。');
      emoteCooldowns.set(cooldownKey, now);
      if (emoteCooldowns.size > 400) {
        for (const [key, ts] of emoteCooldowns) {
          if (now - ts > EMOTE_COOLDOWN_MS * 4) emoteCooldowns.delete(key);
        }
      }
      const overrideUrl = !customMeta ? economy?.privateOverrideUrl?.(emoteId) : null;
      const entry = {
        id: emoteId,
        color,
        seq: ++emoteSeq,
        at: now,
        ...(customMeta ? { customUrl: customMeta.url, label: customMeta.label } : {}),
        ...(overrideUrl ? { overrideUrl } : {})
      };
      roomEmotes.set(code, entry);
      if (roomEmotes.size > 400) {
        for (const [roomCode, item] of roomEmotes) {
          if (now - item.at > EMOTE_TTL_MS) roomEmotes.delete(roomCode);
        }
      }
      trackRoom(room, state, color);
      return { emote: entry, room: present(room, user) };
    }
    if (action === 'prop') {
      if (!color) fail(403, '观战者不能使用互动道具。');
      const propId = typeof input?.propId === 'string' ? input.propId.trim() : '';
      const now = Date.now();
      const cooldownKey = `${code}:${user.id}`;
      const lastSent = emoteCooldowns.get(cooldownKey) || 0;
      if (now - lastSent < EMOTE_COOLDOWN_MS) fail(429, '互动发得太快啦，稍等片刻再发。');
      const consumed = economy?.consumeProp(user.id, propId);
      if (!consumed || consumed.error) fail(consumed?.status || 400, consumed?.error || '无法使用该互动道具。');
      emoteCooldowns.set(cooldownKey, now);
      const entry = {
        id: consumed.prop.id,
        tier: consumed.prop.tier,
        category: consumed.prop.category,
        name: consumed.prop.name,
        color,
        seq: ++propSeq,
        at: now
      };
      roomProps.set(code, entry);
      if (roomProps.size > 400) {
        for (const [roomCode, item] of roomProps) {
          if (now - item.at > EMOTE_TTL_MS) roomProps.delete(roomCode);
        }
      }
      trackRoom(room, state, color);
      return { prop: entry, room: present(room, user), economy: consumed.economy };
    }
    if (action === 'settings') {
      if (hostId(room, state) !== user.id) fail(403, '只有房主可以修改房间设置。');
      if (state.ai || state.soloModel || state.winner) fail(409, '这间房不能修改观战或召集设置。');
      const { allowSpectators, publicRecruiting } = input;
      if (typeof allowSpectators !== 'boolean' || typeof publicRecruiting !== 'boolean') fail(400, '房间设置有误。');
      trackRoom(room, state, color);
      const settings = roomSettings(state);
      if (settings.allowSpectators === allowSpectators && settings.publicRecruiting === publicRecruiting) {
        return { room: present(room, user) };
      }
      state.settings = { allowSpectators, publicRecruiting };
      const updated = updateRoom(room, state);
      scheduleTurn(code);
      return { room: present(updated, user) };
    }
    if (action === 'leave') {
      if (!color) fail(403, '观战者不能操作棋局。');
      const ended = leaveRoom(room, state, color, 'left');
      return { room: ended ? present(ended, user) : null };
    }
    if (action === 'join') {
      if (color) {
        trackRoom(room, state, color);
        return { room: present(room, user) };
      }
      if (state.winner) fail(409, '这盘棋已结束。');
      if (state.ai || state.soloModel) fail(409, '这是人机对局，可以继续观战。');
      if (room.red_id && room.black_id) fail(409, spectatorsAllowed(state) ? '两边已有棋手，可以继续观战。' : '两边已有棋手。');
      const updated = updateRoom(room, state, room.red_id ?? user.id, room.black_id ?? user.id);
      return { room: present(updated, user) };
    }
    if (!color) fail(403, '观战者不能操作棋局。');
    trackRoom(room, state, color);

    if (action === 'controller') {
      if (!state.controllers || state.winner || seatsReady(state)) fail(409, '当前不能更换出战方式。');
      if (input.version !== room.version) fail(409, '棋局已经更新，请重试。', 'stale');
      if ((state.wager > 0 || state.mode === 'jujutsu') && input.kind !== 'human') {
        fail(400, state.mode === 'jujutsu' ? '咒术娱乐模式仅限双方亲自下棋。' : '彩头局仅限双方亲自下棋。');
      }
      let nextController;
      if (input.kind === 'human') nextController = { kind: 'human' };
      else if (input.kind === 'model') {
        const model = typeof input.modelId === 'string' && /^[a-f0-9]{32}$/.test(input.modelId) && stmts.modelByOwner.get(input.modelId, user.id);
        if (!model) fail(404, '请选择自己上传的模型。');
        if (!isSupportedArchitecture(model.architecture)) fail(400, '不支持该模型架构。');
        nextController = { kind: 'model', modelId: model.id, name: model.name };
      } else fail(400, '请选择亲自上阵或自己的模型。');

      if (state.mode === 'jujutsu' && state.jujutsu) {
        const ownedCards = economy ? economy.ownedCardSetForUser(user.id) : new Set();
        const trialCards = economy ? economy.trialCardsForUser(user.id) : {};
        const checked = validateDeck(ownedCards, input.deck, trialCards);
        if (checked.error) fail(400, checked.error);
        state.jujutsu.decks[color] = checked.deck;
        state.jujutsu.starterSlots[color] = checked.deck.map(() => 'locked');
        state.jujutsu.unlockedRound = 0;
        if (!state.jujutsu.deckConfirmed) state.jujutsu.deckConfirmed = { red: false, black: false };
        state.jujutsu.deckConfirmed[color] = true;
      }

      const prev = state.controllers[color];
      const changed = !prev || prev.kind !== nextController.kind || (prev.modelId || '') !== (nextController.modelId || '');
      state.controllers[color] = nextController;
      if (!state.ready) state.ready = { red: false, black: false };
      if (!state.ai && !state.soloModel && prev && changed) {
        state.ready[opposite(color)] = false;
      }
      const bothSeated = Boolean(state.ai || state.soloModel || (room.red_id && room.black_id));
      const wantConfirm = input.confirm !== false && bothSeated;
      if (wantConfirm && state.wager > 0 && economy && !economy.hasCoins(user.id, state.wager)) {
        fail(409, `偷偷币不足，确认开启本场彩头局需要 ${state.wager} 偷偷币。`, 'insufficient_coins');
      }
      state.ready[color] = wantConfirm;

      const startingNow = Boolean(bothSeated && seatsReady(state));
      const updated = updateRoom(
        room,
        state,
        room.red_id,
        room.black_id,
        null,
        { escrowOnStart: Boolean(startingNow && state.wager > 0), actorSide: color }
      );
      if (startingNow) scheduleTurn(code);
      return {
        room: present(updated, user),
        ...(startingNow && state.wager > 0 && economy ? { economy: economy.summaryForUser(user.id) } : {})
      };
    }

    if (!state.ai && !state.soloModel && (!room.red_id || !room.black_id)) fail(409, '正在等待另一位棋手。');
    if (state.winner) fail(409, '这盘棋已结束。');
    if (!seatsReady(state)) fail(409, '请等双方选好出战方式。');
    if ((action !== 'resign' || input.version != null) && input.version !== room.version) fail(409, '棋局已经更新，请重试。', 'stale');

    if (action === 'card') {
      if (state.mode !== 'jujutsu') fail(400, '当前房间不是咒术娱乐模式。');
      const ownedCardSet = economy ? economy.ownedCardSetForUser(user.id) : new Set();
      const trialCards = economy ? economy.trialCardsForUser(user.id) : {};
      const res = applyJujutsuCard(state, color, { ...(input || {}), ownedCardSet, trialCards });
      if (!res.ok) fail(res.status || 400, res.error);
      finishJujutsuStep(state, color);
      const updated = updateRoom(room, state, room.red_id, room.black_id, null, {
        cardDebit: {
          userId: user.id,
          cost: res.usesTrial ? 0 : res.card.cost,
          useTrial: Boolean(res.usesTrial),
          card: res.card,
          seq: state.jujutsu.eventSeq
        }
      });
      return {
        room: present(updated, user),
        economy: economy ? economy.summaryForUser(user.id) : undefined
      };
    }
    if (action === 'promote') {
      if (state.mode !== 'jujutsu') fail(400, '当前房间不是咒术娱乐模式。');
      const res = applyGetoPromotion(state, color, input?.pieceType);
      if (!res.ok) fail(res.status || 400, res.error);
      finishJujutsuStep(state, color);
      const updated = updateRoom(room, state);
      return { room: present(updated, user) };
    }
    if (action === 'resign') {
      state.winner = opposite(color);
      state.reason = 'resigned';
      state.undo = null;
      state.drawOffer = null;
    } else if (action === 'draw') {
      drawAction(state, input.action, color);
    } else if (action === 'undo') {
      if (state.mode === 'jujutsu') fail(409, '咒术娱乐模式不支持悔棋。');
      if (state.drawOffer) fail(409, '请先处理和棋提议。');
      if (state.ai || state.soloModel) {
        if (state.controllers?.[color]?.kind === 'model') fail(409, '模型对局不能悔棋。');
        if (input.action !== 'request') fail(400, '悔棋操作有误。');
        const last = state.history.findLastIndex(move => move.color === color);
        if (last < 0) fail(409, '你还没有走过棋。');
        const plies = state.history.length - last;
        for (let i = 0; i < plies; i++) {
          const step = state.history.pop();
          state.board[step.from] = state.board[step.to];
          state.board[step.to] = step.captured;
          state.turn = step.color;
        }
        state.check = state.history.at(-1)?.check ?? false;
        state.undo = null;
      } else {
        undoAction(state, input.action, color);
      }
    } else {
      if (state.undo) fail(409, '请先处理悔棋申请。');
      if (state.turn !== color) fail(409, '还没轮到你。');
      if (state.controllers?.[color]?.kind === 'model') fail(409, '这一步由模型落子。');
      if (!validIndex(input.from) || !validIndex(input.to)) fail(400, '棋盘坐标有误。');
      let next;
      if (state.mode === 'jujutsu') {
        const res = playJujutsuMove(state, input.from, input.to);
        if (!res.ok) fail(res.status || 422, res.error, res.code);
        next = res.next;
      } else {
        next = adjudicatedMove(state, input.from, input.to);
        if (!next) fail(422, '这一步不符合象棋规则。', 'illegal_move');
      }
      const updated = commitPlay(room, state, { from: input.from, to: input.to }, next);
      scheduleTurn(room.code);
      return { room: present(updated, user) };
    }

    const updated = updateRoom(room, state);
    if (state.controllers) scheduleModelTurn(room.code);
    return { room: present(updated, user) };
  }

  return { restorePresence, startExpirySweep, handleRoomRoute };
}
