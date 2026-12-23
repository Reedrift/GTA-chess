import { audioEffects } from './audio.js';
import { createAiDialog } from './js/ai-levels.js';
import { api, friendly, validCode } from './js/api.js';
import { loadAudioLabels, resetAudioLabels, resultTrackLabel } from './js/audio-labels.js';
import { createBoardController } from './js/board.js';
import { createCustomizeController } from './js/customize.js';
import { createLeaderboardController } from './js/leaderboard.js';
import { createProfileCardController } from './js/profile-card.js';
import { createShopController } from './js/shop.js';
import { createJujutsuController, decodeBoardSnap, jujutsuLegalDestinations } from './js/jujutsu.js';
import { $, audioElement, dialog, focusHeading, notify, other, setText, side } from './js/dom.js';
import { makePiece } from './js/pieces.js';
import { initialBoard, legalMoves } from './rules.js';

let room = null;
let user = null;
let localPreview = false;
let view = null;
let selected = null;
let destinations = [];
let flipped = false;
let busyMove = false;
let pollTimer;
let refreshInFlight = false;
let changingRoom = false;
let roomDirectory = null;
let hostSettingsPending = null;
let leavingRoom = false;
let routeVersion = 0;
let authMode = 'login';
let nextCodeAt = 0;
let codeTimer;
let connectionLost = false;
let pollFailures = 0;
let reviewPly = null;
let controllerKey = '';
let controllerLoadKey = '';
let controllerPending = null;
let startConfirmDismissedCode = null;

function players() { return { red: room?.red, black: room?.black }; }
const modelAt = (game, color) => game?.controllers?.[color]?.kind === 'model' ? game.controllers[color] : null;
const hasArchivedModel = (game) => Object.values(game?.controllers ?? {}).some((seat) => seat?.kind === 'model' && seat.archived === true);
const chosenController = (controller) => controller?.kind === 'model' ? `model:${controller.modelId}` : controller?.kind === 'human' ? 'human' : '';
const canChooseController = (game) => Boolean(game?.controllers && game.myColor && game.status === 'setup');

function canMove(game = room) {
  return reviewPly === null && view === 'game' && game?.status === 'playing' && !busyMove && !game.winner && !game.undo
    && game.myColor === game.turn && !modelAt(game, game.myColor);
}

function boardView() {
  if (reviewPly === null) {
    const held = jujutsu.getHeldBoard(room);
    return held ? { ...room, board: held.board, history: held.history, check: held.check } : room;
  }
  const history = room.history.slice(0, reviewPly);
  const last = history.at(-1);
  const nextMove = room.history[reviewPly];
  const turn = nextMove?.color || (last ? other(last.color) : 'red');
  if (last?.snap) {
    const snapped = decodeBoardSnap(last.snap);
    if (snapped) {
      return { board: snapped, history, turn, check: !!last.check };
    }
  }
  const board = initialBoard();
  for (const { from, to } of history) {
    board[to] = board[from];
    board[from] = null;
  }
  return { board, history, turn, check: !!last?.check };
}

function clearSelection() {
  selected = null;
  destinations = [];
}

const aiDialog = createAiDialog();
const boardController = createBoardController({
  getFlipped: () => flipped,
  onClickPoint: (index) => clickPoint(index),
  onClearSelection: () => {
    if (jujutsu.isTargeting()) {
      jujutsu.clearTargeting();
      return;
    }
    if (selected !== null) {
      clearSelection();
      renderBoard();
    }
  }
});

const customize = createCustomizeController({
  getState: () => ({ user, view }),
  setUser: (next) => {
    const prevEcon = user?.economy;
    user = next ? { ...next, economy: next.economy ?? prevEcon } : null;
    if (user && !next?.economy) void shop.refreshEconomy();
  },
  onRenderAccount: () => renderAccount(),
  onModelsUpdated: () => {
    if (view === 'game') renderController();
    if ($('create-dialog')?.open) renderCreateModels();
  },
  onModelsChanged: () => {
    if (view === 'leaderboard') void leaderboard.loadLeaderboard();
  },
  onOpenChallenge: (challengeId) => {
    void leaderboard.openArena(challengeId);
  },
  onSessionError: (error, code) => handleSessionError(error, code)
});

const profileCard = createProfileCardController({
  onSessionError: (error) => handleSessionError(error)
});

const shop = createShopController({
  request: (path, { method = 'GET', body, binaryType } = {}) => api(path.replace(/^\/api/, ''), method, body, binaryType),
  getUser: () => user,
  setUserEconomy: (econ) => {
    if (user) user.economy = econ;
    if (room?.mode === 'jujutsu') {
      jujutsu.renderSetupDeck(room);
      if ($('jujutsu-dialog')?.open) jujutsu.renderCardDialog(reviewPly);
    }
  },
  getRoom: () => room,
  getFlipped: () => flipped,
  showToast: (msg) => notify(msg),
  setMessage: (el, msg) => {
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  },
  openDialog: (el) => { if (el?.id) dialog(el.id); },
  closeDialog: (el) => { if (el?.open) el.close(); }
});

const jujutsu = createJujutsuController({
  request: (path, { method = 'GET', body } = {}) => api(path.replace(/^\/api/, ''), method, body),
  getRoom: () => room,
  getUser: () => user,
  onRoomUpdate: (nextRoom) => acceptRoom(nextRoom),
  onEconomyUpdate: (econ) => {
    if (user && econ) {
      user.economy = econ;
      shop.renderSummary(econ);
    }
  },
  onOpenGachaShop: () => void shop.openShop('gacha'),
  onClearSelection: () => clearSelection(),
  showToast: (msg) => notify(msg),
  openDialog: (el) => { if (el?.id) dialog(el.id); },
  closeDialog: (el) => { if (el?.open) el.close(); },
  renderBoard: () => renderBoard(),
  onAnimateMove: (event) => boardController.animatePieceMotion(event),
  onSetupDeckChange: () => renderController()
});

const leaderboard = createLeaderboardController({
  showView: (next) => showView(next),
  goLobby: () => goLobby(),
  openModels: customize.openModels,
  onOpenProfile: (userId) => void profileCard.open(userId),
  onEconomyUpdate: (econ) => {
    if (user && econ) {
      user.economy = econ;
      shop.renderSummary(econ);
    }
  },
  onEconomyRefresh: () => { void shop.refreshEconomy(); },
  onSessionError: (error) => handleSessionError(error)
});

function renderBoard(game = boardView()) {
  const jujutsuOverlay = jujutsu.getBoardOverlay(room, reviewPly);
  boardController.renderBoard({ game, room, selected, destinations, reviewPly, modelAt, jujutsuOverlay });
}

function playerName(color) { return players()[color]?.displayName || side(color); }

function resultReason(game) {
  return ({
    checkmate: '将死', stalemate: '困毙', repetition: '重复局面', perpetual_check: '单方长将判负', agreed_draw: '双方同意和棋',
    insufficient_material: '双方无可攻子力',
    no_progress: '连续 60 回合未吃子', resigned: game.winner === 'draw' ? '对局结束' : `${side(other(game.winner))}认输`,
    left: `${side(other(game.winner))}退出对局`, disconnected: `${side(other(game.winner))}掉线判负`,
    model_error: '模型未能完成落子，本局不计入模型战绩', model_illegal_move: '模型提交了不合法的着法'
  })[game.reason] || '对局结束';
}

function closeResultDialog() {
  const el = $('result-dialog');
  if (el?.open) el.close();
}

function setResultMusicState(playing) {
  const bar = $('result-music');
  if (bar) bar.hidden = !playing;
}

function openResultDialog(game, musicActive) {
  const skins = players();
  const draw = game.winner === 'draw';
  const interrupted = game.reason === 'model_error';
  const modelMatch = (game.ai || game.soloModel) && modelAt(game, game.myColor);
  const heading = interrupted ? '本局中止' : draw ? '本局和棋'
    : modelMatch ? (game.winner === game.myColor ? '你的模型赢了' : '你的模型落败')
    : game.myColor ? (game.winner === game.myColor ? '你赢了' : '惜败') : `${side(game.winner)}获胜`;
  const title = interrupted ? '模型无法继续对局' : draw ? '双方握手言和' : `${side(game.winner)} · ${playerName(game.winner)} 获胜`;
  setText('result-heading', heading);
  setText('result-title', title);
  let detailText = `${resultReason(game)} · 共 ${game.history.length} 步`;
  if (game.wager > 0 && game.wagerLocked) {
    if (draw || interrupted) detailText += ` · 彩头 ${game.wager} 币已原路退还`;
    else if (game.myColor) detailText += game.winner === game.myColor ? ` · 赢得彩头 +${game.wager} 偷偷币` : ` · 失去彩头 -${game.wager} 偷偷币`;
    else detailText += ` · 彩头局 ${game.wager} 币`;
  }
  setText('result-detail', detailText);
  const avatar = $('result-avatar');
  if (avatar) {
    if (draw) {
      avatar.replaceChildren(makePiece({ color: 'red', type: 'k' }, skins.red), makePiece({ color: 'black', type: 'k' }, skins.black));
    } else {
      avatar.replaceChildren(makePiece({ color: game.winner, type: 'k' }, skins[game.winner]));
    }
  }
  const effect = game.winner === game.myColor ? 'win' : 'loss';
  const trackName = resultTrackLabel(effect, !!user?.sounds?.result?.[effect]);
  setText('result-music-label', `正在播放 ${trackName}`);
  setResultMusicState(musicActive);
  dialog('result-dialog');
}

function renderStatus(game = boardView()) {
  let line, detail;
  if (reviewPly !== null) {
    const revStep = room?.history?.[reviewPly - 1];
    line = `回放 · 第 ${reviewPly} 步`;
    detail = revStep?.cardId
      ? `${side(revStep.color)}发动 ${revStep.notation} · 只读`
      : `${side(game.turn)}${game.check ? '被将军' : '走棋'} · 只读`;
  } else if (game.winner) {
    line = game.reason === 'model_error' ? '本局中止' : game.winner === 'draw' ? '本局和棋' : `${side(game.winner)}获胜`;
    detail = resultReason(game);
  } else if (game.status === 'waiting') {
    line = '等一位棋友';
    detail = game.myColor ? '复制邀请，叫同学来下棋' : '对局尚未开始';
  } else if (game.status === 'setup') {
    line = '开局确认';
    const myReady = Boolean(game.myColor && game.ready?.[game.myColor]);
    detail = myReady ? '你已确认，等待对方确认开局'
      : game.myColor ? '请核对双方对战方式后确认开局' : '等待双方确认开局';
  } else if (game.undo) {
    line = '等待悔棋确认';
    detail = `${side(game.undo.requestedBy)}申请悔棋`;
  } else {
    line = `${side(game.turn)}走棋`;
    const model = modelAt(game, game.turn);
    if (model) {
      detail = game.drawOffer ? '模型已暂停，等待和棋回应' : `${model.name} 落子中…${game.check ? ' · 被将军' : ''}`;
    } else if (game.mode === 'jujutsu' && game.jujutsu?.pendingPromotion) {
      detail = game.jujutsu.pendingPromotion.color === game.myColor
        ? '夏油杰 · 请选择过河兵/卒升变'
        : `等待 ${playerName(game.jujutsu.pendingPromotion.color)} 选择兵/卒升变`;
    } else if (game.ai && game.ai.color === game.turn) {
      detail = `${game.myColor ? '' : '观战 · '}${playerName(game.turn)} 思考中…${game.check ? ' · 被将军' : ''}`;
    } else if (game.check) {
      detail = `${side(game.turn)}被将军`;
    } else if (game.mode === 'jujutsu' && (game.jujutsu?.extraMovesRemaining || 0) > 0) {
      detail = game.myColor === game.turn
        ? '无量空处 · 首步不能吃子或将军'
        : `${playerName(game.turn)} 无量空处连走第 1 步…`;
    } else if (game.myColor === game.turn) {
      detail = '轮到你了';
    } else {
      detail = `${game.myColor ? '等待' : '观战 ·'} ${playerName(game.turn)} 落子`;
    }
  }
  setText('status-line', line);
  setText('status-detail', connectionLost ? '连接中断，正在重试…' : detail);
  const card = $('status-line').closest('.turn-card');
  if (card) card.dataset.turn = game.turn;
  $('status-line').classList.toggle('is-check', !!game.check && !game.winner);
}

function selectHistory(ply, event) {
  if (view !== 'game' || !room || busyMove) return;
  const length = room.history.length;
  if (!Number.isInteger(ply) || ply < 1 || ply > length) return;
  reviewPly = ply === length ? null : ply;
  clearSelection();
  render();
  if (reviewPly === null) {
    const list = $('move-list');
    list.scrollTop = list.scrollHeight;
  }
  if (reviewPly !== null && event?.detail > 0 && matchMedia('(max-width: 859px)').matches) {
    const frame = $('board').closest('.board-frame');
    if (frame && frame.getBoundingClientRect().top < -frame.offsetHeight / 3) frame.scrollIntoView({ block: 'start' });
  }
}

function renderHostRoomSettings() {
  const panel = $('host-room-settings');
  const visible = room?.isHost === true && room.settings && !room.ai && !room.soloModel && room.status !== 'finished';
  panel.hidden = !visible;
  if (!visible) return;
  if (panel.dataset.code !== room.code) {
    panel.dataset.code = room.code;
    setText('room-settings-error', '');
  }
  const pending = hostSettingsPending?.code === room.code ? hostSettingsPending : null;
  const values = pending?.values ?? room.settings;
  for (const [id, key] of [['room-allow-spectators', 'allowSpectators'], ['room-public-recruiting', 'publicRecruiting']]) {
    $(id).checked = values[key] === true;
    $(id).disabled = !!pending;
  }
}

async function saveHostRoomSettings() {
  const game = room;
  if (!game?.isHost || !game.settings || game.ai || game.soloModel || game.status === 'finished' || hostSettingsPending?.code === game.code) return;
  const values = { allowSpectators: $('room-allow-spectators').checked, publicRecruiting: $('room-public-recruiting').checked };
  const pending = { code: game.code, values };
  const version = routeVersion;
  const current = () => room?.code === game.code && version === routeVersion;
  hostSettingsPending = pending;
  setText('room-settings-error', '');
  renderHostRoomSettings();
  try {
    const { room: snapshot } = await api(`/rooms/${game.code}/settings`, 'POST', values);
    if (current()) acceptRoom(snapshot);
  } catch (error) {
    if (current() && !handleSessionError(error, game.code)) setText('room-settings-error', friendly(error));
  } finally {
    if (hostSettingsPending === pending) hostSettingsPending = null;
    if (current()) renderHostRoomSettings();
  }
}

function closeStartConfirmDialog() {
  const el = $('start-confirm-dialog');
  if (el?.open) el.close();
}

function describeController(ctrl) {
  if (!ctrl) return '待选择';
  if (ctrl.kind === 'ai') return `人机：${ctrl.name || room?.ai?.name || 'AI'}`;
  if (ctrl.archived) return `${ctrl.name}（已归档）`;
  return ctrl.kind === 'model' ? `模型：${ctrl.name}` : '亲自下棋';
}

function renderController() {
  const active = canChooseController(room);
  const dlg = $('start-confirm-dialog');
  const reopenBtn = $('open-start-confirm');

  if (!active) {
    if (reopenBtn) reopenBtn.hidden = true;
    closeStartConfirmDialog();
    return;
  }

  const color = room.myColor;
  const oppColor = other(color);
  const isWager = room.wager > 0;
  const isJujutsu = room.mode === 'jujutsu';
  const humanOnly = isWager || isJujutsu;
  const controller = room.controllers[color];
  const oppController = room.controllers[oppColor];
  const myReady = Boolean(room.ready?.[color]);
  const selectedChoice = controller?.archived ? '' : chosenController(controller);

  for (const s of ['red', 'black']) {
    const readyFlag = Boolean(room.ready?.[s]);
    const labelName = playerName(s);
    setText(`setup-${s}-name`, `${side(s)} · ${labelName}`);
    setText(`setup-${s}-mode`, describeController(room.controllers[s]));
    const readyEl = $(`setup-${s}-ready`);
    if (readyEl) {
      readyEl.textContent = readyFlag ? '已确认' : '待确认';
      readyEl.dataset.ready = String(readyFlag);
    }
  }
  const wagerNote = $('setup-wager-note');
  if (wagerNote) {
    if (isJujutsu && isWager) {
      wagerNote.textContent = `娱乐模式 · 彩头 ${room.wager} 偷偷币`;
      wagerNote.hidden = false;
    } else if (isJujutsu) {
      wagerNote.textContent = '';
      wagerNote.hidden = true;
    } else if (isWager) {
      wagerNote.textContent = `本局彩头：${room.wager} 偷偷币（仅限双方亲自下棋，均确认后冻结彩头并开局）`;
      wagerNote.hidden = false;
    } else {
      wagerNote.hidden = true;
    }
  }

  const select = $('controller-choice');
  const field = $('controller-choice-field');
  if (field) field.hidden = humanOnly;

  if (!humanOnly) {
    const models = customize.availableModels();
    const options = [['human', '亲自下棋'], ...models.map(({ id, name }) => [`model:${id}`, `模型：${name}`])];
    if (selectedChoice && !options.some(([value]) => value === selectedChoice)) {
      options.push([selectedChoice, `模型：${controller.name}`]);
    }
    const key = `${room.code}/${color}/${selectedChoice}`;
    const signature = JSON.stringify(options);
    if (controllerKey !== key || select.dataset.options !== signature) {
      const next = controllerKey === key && options.some(([value]) => value === select.value)
        ? select.value
        : (selectedChoice || 'human');
      select.replaceChildren(...options.map(([value, name]) => new Option(name, value)));
      select.value = next;
      select.dataset.options = signature;
      controllerKey = key;
    }
  }

  const pending = controllerPending?.route === routeVersion && controllerPending.code === room.code;
  const selectedDeckCount = isJujutsu ? jujutsu.getSelectedDeck().length : 0;
  const deckComplete = !isJujutsu || selectedDeckCount === (room.jujutsu?.maxDeckSize || 4);
  const currentChoice = humanOnly ? 'human' : (select.value || 'human');
  const choiceChanged = currentChoice !== selectedChoice;
  const isSolo = Boolean(room.ai || room.soloModel);
  const oppPicked = humanOnly || isSolo || Boolean(oppController && !oppController.archived);

  select.disabled = pending || humanOnly;
  const confirmBtn = $('controller-confirm');
  if (isSolo) {
    confirmBtn.textContent = '确认开局';
    confirmBtn.disabled = pending;
    setText('controller-help', '核对双方对战方式无误后点击「确认开局」，即可开始对局。');
  } else if (humanOnly) {
    confirmBtn.textContent = myReady ? '等待对方确认…' : '确认开局';
    confirmBtn.disabled = pending || myReady || !deckComplete;
    setText('controller-help', myReady
      ? '你已确认，等待对方点击「确认开局」。'
      : isJujutsu
        ? deckComplete
          ? '已选满 4 个牌位；同名卡可重复选择，特级最多 1 张。双方确认开局后牌组互相公开。'
          : `还需选择 ${Math.max(0, (room.jujutsu?.maxDeckSize || 4) - selectedDeckCount)} 个已解锁牌位；同名可重复，特级最多 1 张。`
        : '彩头局仅限双方亲自下棋，双方均确认后冻结彩头并开局。');
  } else if (!oppPicked) {
    confirmBtn.textContent = myReady ? '等待对方确认…' : '确认开局';
    confirmBtn.disabled = pending || (myReady && !choiceChanged);
    setText('controller-help', '对方尚未选定出战方式；若对方更换方式，双方需重新确认。');
  } else {
    confirmBtn.textContent = choiceChanged && myReady ? '更换并重新确认' : myReady ? '等待对方确认…' : '确认开局';
    confirmBtn.disabled = pending || (myReady && !choiceChanged);
    setText(
      'controller-help',
      myReady && !choiceChanged
        ? '你已确认，等待对方点击「确认开局」（若更改出战方式需重新确认）。'
        : '请核对双方对战方式后点击「确认开局」，双方均确认后正式开局。'
    );
  }

  jujutsu.renderSetupDeck(room);

  if (dlg && !dlg.open && startConfirmDismissedCode !== room.code) {
    dialog('start-confirm-dialog');
  }
  if (reopenBtn) reopenBtn.hidden = Boolean(dlg?.open);
}

async function submitController({ confirm = true } = {}) {
  const game = room;
  if (!game || !canChooseController(game)) return;
  const humanOnly = game.wager > 0 || game.mode === 'jujutsu';
  const choice = humanOnly ? 'human' : ($('controller-choice').value || 'human');
  if (game.mode === 'jujutsu' && jujutsu.getSelectedDeck().length !== (game.jujutsu?.maxDeckSize || 4)) {
    setText('controller-help', '必须选满 4 个已解锁牌位后才能确认开局。');
    renderController();
    return;
  }
  if (controllerPending?.route === routeVersion && controllerPending?.code === game.code) return;
  setText('controller-error', '');
  const request = { route: routeVersion, code: game.code };
  const current = () => request.route === routeVersion && request.code === room?.code && view === 'game';
  const choiceData = choice === 'human'
    ? { kind: 'human', confirm, ...(game.mode === 'jujutsu' ? { deck: jujutsu.getSelectedDeck() } : {}) }
    : { kind: 'model', modelId: choice.slice(6), confirm };
  const send = (snapshot) => api(`/rooms/${request.code}/controller`, 'POST', { ...choiceData, version: snapshot.version });
  controllerPending = request;
  renderController();
  try {
    let response;
    try { response = await send(game); }
    catch (error) {
      if (error.code !== 'stale' || !current()) throw error;
      const latest = (await api(`/rooms/${request.code}`)).room;
      if (!current()) return;
      acceptRoom(latest);
      if (!canChooseController(room)) throw error;
      response = await send(room);
    }
    if (current()) {
      if (response.economy && user) {
        user.economy = response.economy;
        shop.renderSummary(response.economy);
      }
      acceptRoom(response.room);
    }
  } catch (error) {
    if (!current() || handleSessionError(error, request.code)) return;
    setText('controller-error', friendly(error));
    if (error.status === 409) void refreshRoom();
    if (error.status === 404) void customize.loadModelLibrary().catch(() => {});
  } finally {
    if (controllerPending === request) controllerPending = null;
    if (current()) {
      renderController();
      schedulePoll();
    }
  }
}

async function updateController(event) {
  event.preventDefault();
  if ($('controller-confirm').disabled) return;
  await submitController({ confirm: true });
}

function renderUndo() {
  const game = room, undo = $('undo');
  if (!undo) return;
  const solo = Boolean(game.ai || game.soloModel);
  const supported = game.myColor && game.mode !== 'jujutsu' && !(solo && modelAt(game, game.myColor));
  const allowed = supported && game.status === 'playing' && !game.undo && !game.drawOffer && game.history.some((move) => move.color === game.myColor);
  undo.hidden = !supported;
  undo.disabled = reviewPly !== null || !allowed || !!game.winner || busyMove;
  const request = game.undo;
  $('undo-panel').hidden = !request;
  if (!request) return;
  const mine = request.requestedBy === game.myColor;
  setText('undo-text', mine ? '等待对方同意悔棋' : `${side(request.requestedBy)}申请悔棋 ${request.plies} 步`);
  $('undo-accept').hidden = !game.myColor || mine;
  $('undo-reject').hidden = !game.myColor || mine;
  $('undo-cancel').hidden = !mine;
  for (const button of ['undo-accept', 'undo-reject', 'undo-cancel']) $(button).disabled = reviewPly !== null || busyMove;
}

function renderDraw() {
  const game = room, button = $('offer-draw'), panel = $('draw-panel');
  if (!button || !panel) return;
  const supported = Object.hasOwn(game, 'drawOffer') && !game.ai && !game.soloModel && !game.winner;
  const playing = game.status === 'playing';
  const request = supported && playing ? game.drawOffer : null;
  const canReply = reviewPly === null && !busyMove;
  button.hidden = !supported || !game.myColor;
  button.disabled = !playing || !canReply || !!game.undo || !!request;
  button.title = playing ? '提出和棋' : '开局后可求和';
  panel.hidden = !request;
  if (!request) return;
  const mine = request.requestedBy === game.myColor;
  setText('draw-text', mine ? '已求和，等待对方回应' : `${side(request.requestedBy)}提出和棋`);
  for (const action of ['accept', 'reject', 'cancel']) {
    const response = $(`draw-${action}`);
    if (!response) continue;
    response.hidden = !game.myColor || (action === 'cancel' ? !mine : mine);
    response.disabled = !canReply;
  }
}

function renderMute() {
  const button = $('mute-game');
  if (!button) return;
  const muted = audioEffects.muted;
  button.setAttribute('aria-pressed', String(muted));
  const label = button.querySelector('[data-mute-label]');
  if (label) label.textContent = muted ? '取消静音' : '静音';
  button.title = muted ? '取消静音' : '静音';
  button.querySelector('use')?.setAttribute('href', muted ? '#i-volume-off' : '#i-volume');
}

function renderControls() {
  setText('room-code', room.code);
  setText('room-state', room.myColor ? ({ waiting: '待入座', setup: '待开局', playing: '对局中', finished: '已结束' })[room.status] : '观战中');
  const jjBadge = $('room-jujutsu');
  if (jjBadge) jjBadge.hidden = room.mode !== 'jujutsu';
  const wagerBadge = $('room-wager');
  if (wagerBadge) {
    if (room.wager > 0) {
      wagerBadge.textContent = `彩头 ${room.wager} 币`;
      wagerBadge.hidden = false;
    } else {
      wagerBadge.hidden = true;
    }
  }
  $('room-code').hidden = false;
  $('room-filter').hidden = room.filterLegal !== true;
  $('copy-invite').hidden = false;
  $('copy-invite').disabled = false;
  $('resign').disabled = reviewPly !== null || busyMove || !room.myColor || room.status !== 'playing';
  $('resign').hidden = room.status === 'finished';
  const archived = hasArchivedModel(room);
  $('rematch').hidden = room.status !== 'finished' || archived;
  $('result-rematch').hidden = archived;
  $('take-seat').hidden = !(!room.myColor && room.status === 'waiting' && (!room.red || !room.black));
  renderUndo();
  renderDraw();
  renderController();
  renderHostRoomSettings();
  $('flip-board').setAttribute('aria-pressed', String(flipped));
  renderMute();
}

function render() {
  if (view !== 'game' || !room) return;
  const position = boardView();
  $('game-view').dataset.reviewing = String(reviewPly !== null);
  renderBoard(position);
  jujutsu.renderEffectsBar(room, reviewPly);
  if (room.mode === 'jujutsu') jujutsu.onRoomSync(room, reviewPly);
  boardController.renderPlayers({ position, room, reviewPly, modelAt });
  renderStatus(position);
  boardController.renderHistory({ position, room, reviewPly });
  renderControls();
  audioEffects.setBackground(user?.sounds?.music?.background ?? null, room.status === 'playing');
}

function updateRoomURL(code) {
  const url = new URL(location.href);
  if (code) url.searchParams.set('room', code);
  else {
    url.searchParams.delete('room');
    url.searchParams.delete('replay');
  }
  if (url.href !== location.href) history.replaceState(null, '', url);
}

function showView(next) {
  view = next;
  for (const section of ['account', 'lobby', 'game', 'leaderboard', 'arena']) {
    const el = $(`${section}-view`);
    if (el) el.hidden = next !== section;
  }
  if (next !== 'arena') leaderboard.stop();
  if (next !== 'leaderboard') leaderboard.stopLobbyRefresh();
  if (next !== 'game') {
    room = null;
    connectionLost = false;
    pollFailures = 0;
    controllerLoadKey = '';
    controllerKey = '';
    startConfirmDismissedCode = null;
    reviewPly = null;
    clearSelection();
    clearTimeout(pollTimer);
    closeResultDialog();
    closeStartConfirmDialog();
    setResultMusicState(false);
    audioEffects.setBackground(null, false);
    audioEffects.stop();
    shop.onRoomUpdate(null);
    jujutsu.clearTargeting();
    jujutsu.onRoomSync(null);
  }
}

function goLobby({ preserveInvite = false } = {}) {
  routeVersion++;
  if (!preserveInvite) updateRoomURL(null);
  showView('lobby');
  renderAccount();
  if (user) void shop.refreshEconomy();
  focusHeading('lobby');
}

async function leaveForLobby() {
  const game = room;
  if (leavingRoom) return;
  if (!game?.myColor || game.status === 'finished') {
    goLobby();
    return;
  }
  if (game.status === 'playing' && !window.confirm('对局还未结束。确认返回大厅将立即判负，是否退出？')) return;
  leavingRoom = true;
  const button = $('back-to-lobby');
  button.disabled = true;
  const version = routeVersion;
  try {
    const { room: ended } = await api(`/rooms/${game.code}/leave`, 'POST');
    if (routeVersion !== version) return;
    goLobby();
    if (ended?.reason === 'left') notify('已退出，本局判负');
  } catch (error) {
    if (routeVersion !== version || handleSessionError(error, game.code)) return;
    if (error.status === 404) goLobby();
    else notify(friendly(error));
  } finally {
    leavingRoom = false;
    button.disabled = false;
  }
}

function captureDelta(previous, next) {
  if (!previous || previous.history.length >= next.history.length) return;
  if (!previous.history.every((move, index) => {
    const otherMove = next.history[index];
    return move.from === otherMove.from && move.to === otherMove.to && move.color === otherMove.color && move.position === otherMove.position;
  })) return;
  for (const move of next.history.slice(previous.history.length)) {
    if (move.captured) audioEffects.capture(move, next.myColor);
  }
}

function acceptRoom(next, { enter = false } = {}) {
  if (!next || !next.code || (!enter && next.code !== room?.code)) return;
  const different = room?.code !== next.code;
  const changedSeat = room?.myColor !== next.myColor;
  if (!different && room.version > next.version) return;
  const previous = room;
  const drawOnlyChange = !different && previous.drawOffer?.requestedBy !== next.drawOffer?.requestedBy
    && previous.history.length === next.history.length && previous.turn === next.turn && !next.undo && !next.winner;
  if (!drawOnlyChange && (different || next.version !== previous.version)) clearSelection();
  if (different || (reviewPly !== null && reviewPly >= next.history.length)) reviewPly = null;
  if (different || changedSeat) {
    setText('controller-error', '');
    startConfirmDismissedCode = null;
  }
  room = next;
  connectionLost = false;
  pollFailures = 0;
  if (enter) {
    const enteringGame = view !== 'game';
    if (different) {
      closeResultDialog();
      setResultMusicState(false);
      audioEffects.stop();
    }
    showView('game');
    if (different || changedSeat || enteringGame) flipped = next.myColor === 'black';
    updateRoomURL(next.code);
    if (different || enteringGame) focusHeading('game');
  }
  jujutsu.onRoomSync(next, reviewPly, previous);
  render();
  shop.onRoomUpdate(next);
  if (canChooseController(next)) {
    const key = `${next.code}/${next.myColor}`;
    if (key !== controllerLoadKey) {
      controllerLoadKey = key;
      void customize.loadModelLibrary().catch((error) => {
        if (room?.code !== next.code || room.myColor !== next.myColor || !canChooseController(room)) return;
        if (!handleSessionError(error, next.code)) setText('controller-error', '暂时无法读取模型，可以先选择亲自下棋。');
      });
    }
  }
  if (!enter && view === 'game') {
    if (next.myColor && reviewPly === null) captureDelta(previous, next);
    if (next.myColor && previous?.drawOffer && !next.drawOffer && !next.winner) notify('求和申请已结束');
    if (next.wager > 0 && previous && !previous.wagerLocked && next.wagerLocked) {
      void shop.refreshEconomy();
    }
    if (reviewPly === null && previous && !previous.winner && next.winner) {
      if (next.wager > 0) void shop.refreshEconomy();
      jujutsu.afterCardFlashes(() => {
        const musicActive = ['red', 'black'].includes(next.winner) && !!next.myColor
          ? audioEffects.result(next.winner, next.myColor, user?.sounds?.result, () => setResultMusicState(false))
          : false;
        openResultDialog(next, musicActive);
      });
      void shop.refreshEconomy();
    }
  }
}

function schedulePoll() {
  clearTimeout(pollTimer);
  if (!room || view !== 'game' || room.status === 'finished') return;
  const aiThinking = room.status === 'playing' && !room.undo
    && ((room.ai && room.turn === room.ai.color) || (modelAt(room, room.turn) && !room.drawOffer));
  const interval = document.hidden ? 7500 : pollFailures > 0 ? 1000 : aiThinking ? 400 : 1250;
  pollTimer = setTimeout(refreshRoom, interval);
}

async function refreshRoom() {
  if (!room || view !== 'game' || refreshInFlight) return;
  refreshInFlight = true;
  const { code } = room, version = routeVersion;
  try {
    const response = await api(`/rooms/${code}`);
    if (room?.code === code && view === 'game' && version === routeVersion) acceptRoom(response.room);
  } catch (error) {
    if (room?.code !== code || view !== 'game' || version !== routeVersion) return;
    if (handleSessionError(error)) return;
    if (error.status === 404) {
      goLobby();
      notify('这个房间已经关闭');
    } else if (error.code === 'spectators_disabled') {
      goLobby();
      notify('房主已关闭观战');
    } else {
      pollFailures += 1;
      if (pollFailures >= 2 && !connectionLost) {
        connectionLost = true;
        renderStatus();
      }
    }
  } finally {
    refreshInFlight = false;
    schedulePoll();
  }
}

async function clickPoint(index) {
  const game = room;
  if (!canMove(game)) return;
  if (jujutsu.isTargeting()) {
    if (jujutsu.handleBoardClick(index)) {
      clearSelection();
      return;
    }
  }
  if (game.mode === 'jujutsu' && game.jujutsu?.pendingPromotion) {
    if (!jujutsu.openPromotionIfPending()) {
      notify('请先完成兵/卒升变选择');
    }
    return;
  }
  if (selected === index) { clearSelection(); renderBoard(); return; }
  if (selected !== null && destinations.includes(index)) {
    const from = selected, version = routeVersion;
    clearSelection();
    busyMove = true;
    renderBoard();
    renderControls();
    try {
      const data = await api(`/rooms/${game.code}/move`, 'POST', { from, to: index, version: game.version });
      if (version === routeVersion) acceptRoom(data.room);
    } catch (error) {
      if (version === routeVersion && !handleSessionError(error)) {
        notify(friendly(error));
        void refreshRoom();
      }
    } finally {
      busyMove = false;
      if (room && view === 'game') renderControls();
    }
    return;
  }
  if (game.board[index]?.color === game.turn && game.board[index].type !== 'x') {
    selected = index;
    destinations = game.mode === 'jujutsu'
      ? jujutsuLegalDestinations(game, index)
      : legalMoves(game.board, game.turn, index, game.history);
  } else clearSelection();
  renderBoard();
}

async function resign() {
  const game = room, version = routeVersion;
  if (reviewPly !== null || !game || game.winner || busyMove) return;
  const color = game.myColor;
  if (!color || !window.confirm(`${side(color)}确认认输？`)) return;
  busyMove = true;
  renderControls();
  try {
    const body = (game.ai || game.soloModel) && modelAt(game, color) ? {} : { version: game.version };
    const result = await api(`/rooms/${game.code}/resign`, 'POST', body);
    if (version === routeVersion) acceptRoom(result.room);
  } catch (error) {
    if (version === routeVersion && !handleSessionError(error)) { notify(friendly(error)); void refreshRoom(); }
  } finally {
    busyMove = false;
    if (room && view === 'game') renderControls();
  }
}

async function updateUndo(action = 'request') {
  const game = room, version = routeVersion;
  const solo = Boolean(game?.ai || game?.soloModel);
  if (reviewPly !== null || busyMove || !game || game.winner || game.drawOffer || !game.myColor || game.status !== 'playing'
    || (solo && modelAt(game, game.myColor))) return;
  busyMove = true;
  renderControls();
  try {
    const { room: update } = await api(`/rooms/${game.code}/undo`, 'POST', { action, version: game.version });
    if (version !== routeVersion) return;
    acceptRoom(update);
    if (action === 'accept' || (action === 'request' && solo)) notify('已悔棋');
    if (action === 'reject') notify('已拒绝悔棋');
  } catch (error) {
    if (version === routeVersion && !handleSessionError(error)) { notify(friendly(error)); void refreshRoom(); }
  } finally {
    busyMove = false;
    if (room && view === 'game') renderControls();
  }
}

async function updateDraw(action = 'request') {
  const game = room, version = routeVersion;
  if (reviewPly !== null || busyMove || !game?.myColor || game.status !== 'playing' || game.winner || game.ai || game.soloModel || game.undo || !Object.hasOwn(game, 'drawOffer')) return;
  const request = game.drawOffer;
  const mine = request?.requestedBy === game.myColor;
  if (action === 'request' ? request : (!request || (action === 'cancel' ? !mine : mine))) return;
  busyMove = true;
  renderControls();
  try {
    const { room: update } = await api(`/rooms/${game.code}/draw`, 'POST', { action, version: game.version });
    if (version !== routeVersion) return;
    acceptRoom(update);
    if (action === 'request') notify('已发送求和申请');
    if (action === 'reject') notify('已拒绝求和');
    if (action === 'cancel') notify('已撤回求和');
  } catch (error) {
    if (version === routeVersion && !handleSessionError(error)) { notify(friendly(error)); void refreshRoom(); }
  } finally {
    busyMove = false;
    if (room && view === 'game') renderControls();
  }
}

function showAuth(mode = 'login') {
  routeVersion++;
  localPreview = false;
  customize.resetSession();
  leaderboard.resetSession();
  resetAudioLabels();
  document.querySelectorAll('dialog[open]').forEach((el) => el.close());
  setAuthMode(mode);
  showView('account');
  $('auth-email').focus({ preventScroll: true });
}

function handleSessionError(error, code) {
  if (error?.status !== 401) return false;
  user = null;
  if (code) updateRoomURL(code);
  showAuth();
  setText('auth-error', '登录已过期，请重新登录');
  return true;
}

function setAuthMode(next) {
  authMode = next;
  const register = next === 'register';
  const reset = next === 'reset';
  const needsCode = register || reset;
  $('login-tab').setAttribute('aria-selected', String(next === 'login'));
  $('register-tab').setAttribute('aria-selected', String(register));
  $('reset-tab')?.setAttribute('aria-selected', String(reset));
  $('display-name-field').hidden = !register;
  $('auth-display-name').required = register;
  $('email-code-field').hidden = !needsCode;
  $('auth-code').required = needsCode;
  setText('auth-password-label', reset ? '新密码' : '密码');
  $('auth-password').placeholder = reset ? '输入新密码（至少 8 位）' : '输入密码';
  $('auth-password').autocomplete = needsCode ? 'new-password' : 'current-password';
  $('auth-password').minLength = needsCode ? 8 : 1;
  setText('auth-submit', reset ? '重置密码并登录' : register ? '注册并登录' : '登录');
  setText('auth-error', '');
  setText('auth-message', '');
  refreshCodeButton();
}

function renderAccount() {
  setText('account-name', user?.displayName || '');
  setText('lobby-name', user?.displayName || '');
  $('account-session').hidden = !user;
  $('logout').hidden = localPreview;
  for (const id of ['lobby-avatar', 'profile-avatar']) {
    $(id)?.replaceChildren(...(user ? [makePiece({ color: 'red', type: 'k' }, user)] : []));
  }
  shop.renderSummary(user?.economy);
}

async function authSubmit(event) {
  event.preventDefault();
  const submit = $('auth-submit');
  submit.disabled = true;
  setText('auth-error', '');
  try {
    const body = { email: $('auth-email').value.trim(), password: $('auth-password').value };
    if (authMode === 'register') {
      body.displayName = $('auth-display-name').value.trim();
      body.code = $('auth-code').value.trim();
    } else if (authMode === 'reset') {
      body.code = $('auth-code').value.trim();
    }
    const endpoint = authMode === 'reset' ? '/password-reset' : `/${authMode}`;
    user = (await api(endpoint, 'POST', body)).user;
    $('auth-form').reset();
    await enterAuthenticated();
  } catch (error) {
    setText('auth-error', friendly(error));
  } finally {
    submit.disabled = false;
  }
}

function refreshCodeButton() {
  clearTimeout(codeTimer);
  const button = $('send-email-code'), seconds = Math.ceil((nextCodeAt - Date.now()) / 1000);
  if (!button) return;
  button.disabled = seconds > 0;
  setText('send-email-code', seconds > 0 ? `${seconds} 秒后重发` : '发送验证码');
  if (seconds > 0) codeTimer = setTimeout(refreshCodeButton, 1000);
}

async function sendEmailCode() {
  const email = $('auth-email');
  if (!email.reportValidity() || Date.now() < nextCodeAt) return;
  nextCodeAt = Date.now() + 60000;
  refreshCodeButton();
  setText('auth-error', '');
  setText('auth-message', '');
  try {
    const codeRoute = authMode === 'reset' ? '/password-reset/code' : '/email-code';
    const result = await api(codeRoute, 'POST', { email: email.value.trim() });
    setText('auth-message', result.delivery === 'local' ? '验证码已写入本地测试收件箱' : '验证码已发送，请查看邮箱');
    $('auth-code').focus();
  } catch (error) {
    if (error.status !== 429) { nextCodeAt = 0; refreshCodeButton(); }
    setText('auth-error', friendly(error));
  }
}

async function logout() {
  if (localPreview) return;
  try {
    await api('/logout', 'POST');
    user = null;
    updateRoomURL(null);
    showAuth();
    notify('已退出账号');
  } catch (error) {
    notify(friendly(error));
  }
}

function openRoom(code = '', { load = true, resume = false } = {}) {
  if (!user || view !== 'lobby') return;
  setText('room-error', '');
  $('join-code').value = code;
  const fresh = !$('room-dialog').open;
  dialog('room-dialog');
  if (fresh || !roomDirectory) {
    roomDirectory = { rooms: [], next: null, lookup: '', request: null };
    renderRoomDirectory();
    setText('public-rooms-message', '');
  }
  if (load) return loadRoomDirectory(code ? { lookup: code, resume } : {});
}

function renderRoomDirectory() {
  const state = roomDirectory;
  if (!state) return;
  setText('public-rooms-heading', state.lookup ? '搜索结果' : '公开房间');
  const refresh = $('public-rooms-refresh');
  refresh.textContent = state.lookup ? '返回列表' : '刷新';
  refresh.disabled = !!state.request && !state.lookup;
  const more = $('public-rooms-more');
  more.hidden = !state.next;
  more.disabled = !!state.request;
  $('public-rooms-list').replaceChildren(...state.rooms.map((entry) => {
    const row = audioElement('li', 'public-room-row');
    row.dataset.code = entry.code;
    const description = document.createElement('div');
    if (entry.hostId) {
      const hostBtn = audioElement('button', 'public-room-name public-room-host-btn', entry.hostName || '房主');
      hostBtn.type = 'button';
      hostBtn.title = `查看 ${entry.hostName || '房主'} 的名片`;
      hostBtn.addEventListener('click', () => void profileCard.open(entry.hostId));
      description.append(hostBtn);
    } else {
      description.append(audioElement('strong', 'public-room-name', entry.hostName || '房主'));
    }
    const statusWrap = audioElement('span', 'public-room-status', entry.status === 'playing' ? '对弈中' : '等待中');
    description.append(statusWrap);
    if (entry.mode === 'jujutsu') {
      description.append(audioElement('span', 'jujutsu-badge public-room-wager', '娱乐模式'));
    }
    if (entry.wager > 0) {
      description.append(audioElement('span', 'wager-badge public-room-wager', `彩头 ${entry.wager} 币`));
    }
    const actions = audioElement('div', 'public-room-actions');
    for (const [action, label, enabled] of [['join', '对弈', entry.canJoin], ['watch', '观战', entry.canWatch]]) {
      const button = audioElement('button', 'button button-secondary', label);
      button.type = 'button';
      button.dataset.roomAction = action;
      button.disabled = enabled !== true;
      actions.append(button);
    }
    row.append(description, actions);
    return row;
  }));
}

async function loadRoomDirectory({ lookup = '', more = false, resume = false } = {}) {
  const state = roomDirectory;
  if (!user || !state || !$('room-dialog').open || (more && (!state.next || state.request))) return;
  const token = {};
  const query = new URLSearchParams();
  if (lookup) {
    query.set('lookup', lookup);
    if (resume) query.set('resume', '1');
  } else if (more) {
    query.set('before', state.next);
  }
  if (!more) { state.rooms = []; state.next = null; }
  state.lookup = lookup;
  state.request = token;
  const current = () => roomDirectory === state && state.request === token && $('room-dialog').open;
  renderRoomDirectory();
  setText('public-rooms-message', lookup ? '正在查找房间…' : '正在读取房间…');
  try {
    const data = await api(`/rooms${query.size ? `?${query}` : ''}`);
    if (!current()) return;
    if (resume && data.seated) {
      setText('public-rooms-message', '');
      await watchRoom(lookup);
      return;
    }
    const entries = (lookup ? [data.room] : data.rooms).filter((entry) => validCode(entry?.code));
    const codes = new Set(state.rooms.map(({ code }) => code));
    for (const entry of entries) if (!codes.has(entry.code)) { state.rooms.push(entry); codes.add(entry.code); }
    state.next = !lookup && typeof data.next === 'string' ? data.next : null;
    setText('public-rooms-message', state.rooms.length ? '' : lookup ? '没有找到这个房间。' : '暂时没有公开房间。');
  } catch (error) {
    if (!current() || handleSessionError(error)) return;
    setText('public-rooms-message', error.code === 'room_not_found' ? '没有找到这个房间。' : friendly(error));
  } finally {
    if (current()) {
      state.request = null;
      renderRoomDirectory();
    }
  }
}

function renderCreateModels() {
  aiDialog.renderModels({
    models: customize.availableModels(),
    loading: customize.isLoadingModels(),
    hasLibrary: customize.hasModelLibrary()
  });
}

function openCreateDialog() {
  if (!user || view !== 'lobby') return;
  setText('create-error', '');
  if (!aiDialog.isLoaded()) void aiDialog.loadLevels();
  aiDialog.render();
  dialog('create-dialog');
  renderCreateModels();
  void customize.loadModelLibrary().catch((error) => {
    if ($('create-dialog').open && !handleSessionError(error)) setText('create-error', '暂时无法读取模型，可先创建房间或对弈默认人机。');
  });
}

async function connectRoom(code, options = {}) {
  if (!user || changingRoom) return;
  const button = options.button || (code ? $('take-seat') : $('create-start'));
  const version = routeVersion;
  changingRoom = true;
  if (button) button.disabled = true;
  setText('room-error', '');
  setText('create-error', '');
  try {
    const destination = code ? `/rooms/${code}/join` : '/rooms';
    const payload = code ? {} : {
      color: options.color || 'red',
      ...(options.mode === 'jujutsu' ? { mode: 'jujutsu' } : {}),
      ...(options.aiLevel ? { aiLevel: options.aiLevel } : {}),
      ...(options.opponentModelId ? { opponentModelId: options.opponentModelId } : {}),
      ...(options.modelId ? { modelId: options.modelId } : {}),
      ...(options.hostKind ? { hostKind: options.hostKind } : {}),
      ...(options.hostModelId ? { hostModelId: options.hostModelId } : {}),
      ...(options.wager > 0 ? { wager: options.wager } : {})
    };
    const data = await api(destination, 'POST', payload);
    if (version !== routeVersion) return;
    if (data.economy && user) {
      user.economy = data.economy;
      shop.renderSummary(data.economy);
    }
    $('room-dialog').close();
    $('create-dialog')?.close();
    acceptRoom(data.room, { enter: true });
    if (!code) {
      const oppName = data.room.ai?.name || data.room.soloModel?.name;
      notify(oppName ? `请核对双方对战方式后确认开局 · ${oppName}`
        : data.room.mode === 'jujutsu' ? (data.room.wager > 0 ? `娱乐彩头局已创建（${data.room.wager} 偷偷币）` : '娱乐房间已创建')
        : data.room.wager > 0 ? `彩头局已创建（${data.room.wager} 偷偷币）` : '房间已创建');
    }
    schedulePoll();
  } catch (error) {
    if (version !== routeVersion || handleSessionError(error, code)) return;
    if ($('create-dialog')?.open) setText('create-error', friendly(error));
    else if ($('room-dialog').open) setText('room-error', friendly(error));
    else { notify(friendly(error)); void refreshRoom(); }
  } finally {
    changingRoom = false;
    if (button) button.disabled = false;
  }
}

function rematchCurrent() {
  if (hasArchivedModel(room)) return;
  const modelId = modelAt(room, room?.myColor)?.modelId;
  const nextOptions = room?.ai
    ? { color: room.myColor || other(room.ai.color), aiLevel: room.ai.level, modelId }
    : room?.soloModel
      ? { color: room.myColor || other(room.soloModel.color), opponentModelId: room.soloModel.modelId, modelId }
      : (room?.mode === 'jujutsu' || room?.wager > 0)
        ? { color: room.myColor || 'red', hostKind: 'human', ...(room.mode === 'jujutsu' ? { mode: 'jujutsu' } : {}), ...(room.wager > 0 ? { wager: room.wager } : {}) }
        : {};
  closeResultDialog();
  audioEffects.stop();
  setResultMusicState(false);
  void connectRoom(undefined, nextOptions);
}

function readRoomCode() {
  let code = $('join-code').value.trim();
  try { code = new URL(code, location.origin).searchParams.get('room') || code; } catch { /* A short room code is also valid. */ }
  code = code.toUpperCase();
  if (validCode(code)) return code;
  setText('room-error', '请填写有效的房间号或邀请链接');
  return null;
}

function searchRoom(event) {
  event.preventDefault();
  const code = readRoomCode();
  if (code) {
    setText('room-error', '');
    void loadRoomDirectory({ lookup: code });
  }
}

async function watchRoom(code, { button } = {}) {
  if (!user || changingRoom) return;
  const version = routeVersion;
  changingRoom = true;
  if (button) button.disabled = true;
  setText('room-error', '');
  try {
    const { room: next } = await api(`/rooms/${code}`);
    if (version !== routeVersion) return;
    $('room-dialog').close();
    acceptRoom(next, { enter: true });
    schedulePoll();
  } catch (error) {
    if (version !== routeVersion || handleSessionError(error, code)) return;
    updateRoomURL(null);
    if (!$('room-dialog').open) openRoom(code, { load: false });
    setText('room-error', friendly(error));
  } finally {
    changingRoom = false;
    if (button) button.disabled = false;
  }
}

async function copyInvite() {
  if (!room) return;
  const url = new URL('/', location.origin);
  url.searchParams.set('room', room.code);
  try {
    if (!navigator.clipboard) throw new Error();
    await navigator.clipboard.writeText(url.href);
    notify('邀请链接已复制');
  } catch {
    window.prompt('复制邀请链接', url.href);
  }
}

async function enterAuthenticated() {
  const query = new URL(location.href).searchParams;
  const invite = query.get('room');
  goLobby({ preserveInvite: validCode(invite) });
  void Promise.all([audioEffects.loadDefaults(), loadAudioLabels()])
    .then(([defaults]) => { customize.setDefaultSounds(defaults); });
  if (!aiDialog.isLoaded()) void aiDialog.loadLevels();
  const challengeId = query.get('challenge');
  if (validCode(invite)) {
    if (query.get('replay') === '1') await watchRoom(invite);
    else await openRoom(invite, { resume: true });
  } else if (challengeId && /^[a-f0-9]{24}$/.test(challengeId)) {
    await leaderboard.openArena(challengeId);
  } else if (query.get('settings') === 'history') {
    customize.open({ records: true });
  } else if (query.get('settings') === 'models') {
    void leaderboard.openLeaderboard();
    customize.openModels();
  } else if (query.get('queue') === '1') {
    await leaderboard.openLeaderboard({ queue: true });
  }
}

function bind() {
  $('login-tab').addEventListener('click', () => setAuthMode('login'));
  $('register-tab').addEventListener('click', () => setAuthMode('register'));
  $('reset-tab')?.addEventListener('click', () => setAuthMode('reset'));
  $('auth-form').addEventListener('submit', authSubmit);
  $('send-email-code').addEventListener('click', () => void sendEmailCode());
  $('logout').addEventListener('click', logout);
  $('open-customize').addEventListener('click', () => {
    customize.open();
    void shop.refreshEconomy();
  });
  $('lobby-player-card-btn')?.addEventListener('click', () => {
    if (user?.id) void profileCard.open(user.id);
  });
  for (const color of ['red', 'black']) {
    $(`${color}-player`)?.addEventListener('click', () => {
      const target = players()[color];
      if (target && !target.isAi && !target.isModel && target.id) {
        void profileCard.open(target.id);
      }
    });
  }
  customize.bind();
  leaderboard.bind();
  $('controller-form').addEventListener('submit', updateController);
  $('controller-choice').addEventListener('change', () => {
    setText('controller-error', '');
    if (room && canChooseController(room) && !(room.wager > 0)) {
      void submitController({ confirm: false });
    } else {
      renderController();
    }
  });
  $('start-confirm-leave')?.addEventListener('click', () => {
    closeStartConfirmDialog();
    void leaveForLobby();
  });
  $('open-start-confirm')?.addEventListener('click', () => {
    if (room && canChooseController(room)) {
      startConfirmDismissedCode = null;
      renderController();
      dialog('start-confirm-dialog');
    }
  });
  $('start-confirm-dialog')?.addEventListener('close', () => {
    if (room && canChooseController(room)) {
      startConfirmDismissedCode = room.code;
      const reopenBtn = $('open-start-confirm');
      if (reopenBtn) reopenBtn.hidden = false;
    }
  });
  $('open-room').addEventListener('click', () => openRoom());
  $('lobby-create').addEventListener('click', openCreateDialog);
  $('create-side-red')?.addEventListener('click', () => aiDialog.setSide('red'));
  $('create-side-black')?.addEventListener('click', () => aiDialog.setSide('black'));
  $('create-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    void connectRoom(undefined, aiDialog.getSelection());
  });
  $('join-form').addEventListener('submit', searchRoom);
  $('public-rooms-refresh').addEventListener('click', () => {
    if (roomDirectory?.lookup) $('join-code').value = '';
    setText('room-error', '');
    void loadRoomDirectory();
  });
  $('public-rooms-more').addEventListener('click', () => void loadRoomDirectory({ more: true }));
  $('public-rooms-list').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-room-action]');
    const code = button?.closest('[data-code]')?.dataset.code;
    if (!button || button.disabled || !validCode(code)) return;
    if (button.dataset.roomAction === 'join') void connectRoom(code, { button });
    else void watchRoom(code, { button });
  });
  $('room-dialog').addEventListener('close', () => {
    if ($('room-dialog').open) return;
    roomDirectory = null;
    if (view === 'lobby') updateRoomURL(null);
  });
  $('room-allow-spectators').addEventListener('change', () => void saveHostRoomSettings());
  $('room-public-recruiting').addEventListener('change', () => void saveHostRoomSettings());
  $('take-seat')?.addEventListener('click', () => { if (room?.code) void connectRoom(room.code); });
  $('back-to-lobby').addEventListener('click', () => void leaveForLobby());
  $('mute-game').addEventListener('click', () => {
    audioEffects.setMuted(!audioEffects.muted);
    if (audioEffects.muted) setResultMusicState(false);
    renderMute();
  });
  $('result-stop-music')?.addEventListener('click', () => {
    audioEffects.stop();
    setResultMusicState(false);
  });
  $('result-rematch')?.addEventListener('click', rematchCurrent);
  $('rematch')?.addEventListener('click', rematchCurrent);
  $('result-lobby')?.addEventListener('click', () => {
    closeResultDialog();
    goLobby();
  });
  $('result-dialog')?.addEventListener('close', () => {
    audioEffects.stop();
    setResultMusicState(false);
  });
  $('resign').addEventListener('click', resign);
  $('undo')?.addEventListener('click', () => void updateUndo());
  for (const action of ['accept', 'reject', 'cancel']) $(`undo-${action}`)?.addEventListener('click', () => void updateUndo(action));
  $('offer-draw')?.addEventListener('click', () => void updateDraw());
  for (const action of ['accept', 'reject', 'cancel']) $(`draw-${action}`)?.addEventListener('click', () => void updateDraw(action));
  $('flip-board').addEventListener('click', () => { flipped = !flipped; clearSelection(); renderBoard(); renderControls(); });
  $('move-list').addEventListener('click', (event) => {
    const row = event.target.closest('button[data-ply]');
    if (row) selectHistory(Number(row.dataset.ply), event);
  });
  $('copy-invite').addEventListener('click', copyInvite);
  for (const button of document.querySelectorAll('[data-close-dialog]')) {
    button.addEventListener('click', () => {
      const el = button.closest('dialog');
      if (['customize-dialog', 'models-dialog'].includes(el?.id) && customize.isBusy()) return;
      el?.close();
    });
  }
  document.addEventListener('pointerup', () => { void audioEffects.unlock(); }, { capture: true });
  document.addEventListener('keydown', () => { void audioEffects.unlock(); }, { capture: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refreshRoom(); });
  window.addEventListener('online', () => void refreshRoom());
}

async function start() {
  boardController.setup();
  customize.setup();
  aiDialog.setup();
  bind();
  void aiDialog.loadLevels();
  try {
    const session = await api('/me');
    user = session.user;
    localPreview = session.localPreview === true;
    if (user) await enterAuthenticated();
    else showAuth();
  } catch (error) {
    showAuth();
    if (error.status !== 401) setText('auth-error', friendly(error));
  }
}

void start();
