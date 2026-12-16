import { initialBoard, playMove } from '../rules.js';
import { api, friendly } from './api.js';
import { $, audioElement, dialog, focusHeading, notify, setText, side } from './dom.js';
import { makePiece, TRAD } from './pieces.js';

const RECENT_PAGE_SIZE = 5;

function formatParamCount(count) {
  if (!Number.isFinite(count) || count <= 0) return '-';
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(2)}M`;
  if (count >= 100_000) return `${Math.round(count / 1_000)}K`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(count);
}

export function createLeaderboardController({ showView, goLobby, openModelsSettings, onOpenProfile, onSessionError }) {
  let boardData = null;
  let selectedModelId = '';
  let loadingBoard = false;
  let submitting = false;
  let pendingChallenge = null;
  let recentPage = 0;

  // Arena playback state
  let challenge = null;
  let challengePollTimer = null;
  let playTimer = null;
  let currentGameIndex = 0;
  let currentPly = 0;
  let playing = true;
  let speedMs = 500;
  let skipToEnd = false;
  const decodedGames = new Map();
  const arenaPoints = [];
  let arenaBoardBuilt = false;
  let renderedMoveListKey = '';

  function setupArenaBoard() {
    if (arenaBoardBuilt) return;
    arenaBoardBuilt = true;
    const container = $('arena-board-targets');
    if (!container) return;
    const frag = document.createDocumentFragment();
    for (let index = 0; index < 90; index += 1) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'board-point';
      cell.disabled = true;
      cell.tabIndex = -1;
      cell.dataset.index = index;
      frag.append(cell);
      arenaPoints.push(cell);
    }
    container.append(frag);
  }

  function stopArenaTimers() {
    clearTimeout(challengePollTimer);
    challengePollTimer = null;
    clearTimeout(playTimer);
    playTimer = null;
  }

  function decodeGame(game) {
    const key = `${challenge?.id}:${game.index}:${game.moves.length}`;
    if (decodedGames.has(key)) return decodedGames.get(key);
    let board = initialBoard();
    let turn = 'red';
    const history = [];
    const frames = [{ board: board.slice(), turn, check: false, lastTo: null, notation: '开局', captured: { red: [], black: [] } }];
    const captured = { red: [], black: [] };
    for (const [from, to] of game.moves) {
      const next = playMove(board, turn, from, to, history);
      if (!next) break;
      history.push({ from, to, color: turn, captured: next.captured, notation: next.notation, position: next.position, check: next.check });
      if (next.captured) captured[turn].push(next.captured);
      board = next.board;
      turn = next.turn;
      frames.push({
        board: board.slice(),
        turn,
        check: Boolean(next.check),
        lastTo: to,
        notation: next.notation || '',
        color: history.at(-1).color,
        captured: { red: captured.red.slice(), black: captured.black.slice() }
      });
    }
    const decoded = { frames, history };
    decodedGames.set(key, decoded);
    return decoded;
  }

  function renderLeaderboard() {
    const data = boardData;
    const mySelect = $('lb-my-model');
    const statusPill = $('lb-my-status');
    const enrollBtn = $('lb-enroll');
    const uploadBtn = $('lb-upload-link');
    const list = $('lb-list');
    const empty = $('lb-empty');
    const activeBanner = $('lb-active-banner');
    const recentSection = $('lb-recent-section');
    const recentList = $('lb-recent-list');
    if (!data || !mySelect) return;

    const myModels = data.myModels || [];
    if (!myModels.some((m) => m.id === selectedModelId)) {
      selectedModelId = myModels[0]?.id || '';
    }
    if (myModels.length) {
      mySelect.disabled = submitting;
      mySelect.replaceChildren(...myModels.map((m) => new Option(
        m.rank ? `${m.name}（第 ${m.rank} 名）` : `${m.name}（未上榜）`,
        m.id
      )));
      mySelect.value = selectedModelId;
    } else {
      mySelect.disabled = true;
      mySelect.replaceChildren(new Option('暂无可用模型', ''));
    }

    const currentModel = myModels.find((m) => m.id === selectedModelId) || null;
    if (!currentModel) {
      statusPill.textContent = '暂无模型';
      statusPill.dataset.ranked = 'false';
      statusPill.disabled = true;
      statusPill.title = '';
      enrollBtn.hidden = true;
      uploadBtn.hidden = false;
    } else if (currentModel.rank == null) {
      statusPill.textContent = '未上榜';
      statusPill.dataset.ranked = 'false';
      statusPill.disabled = true;
      statusPill.title = '';
      enrollBtn.hidden = false;
      enrollBtn.disabled = submitting;
      uploadBtn.hidden = true;
    } else {
      statusPill.textContent = `当前第 ${currentModel.rank} 名`;
      statusPill.dataset.ranked = 'true';
      statusPill.disabled = false;
      statusPill.title = '点击定位到榜单中的位置';
      enrollBtn.hidden = true;
      uploadBtn.hidden = true;
    }

    activeBanner.hidden = !data.activeChallengeId;

    const entries = data.entries || [];
    $('lb-head').hidden = !entries.length;
    empty.hidden = entries.length > 0;
    list.replaceChildren(...entries.map((entry) => {
      const row = audioElement('li', 'lb-row');
      const isSelected = currentModel && entry.modelId === currentModel.id;
      if (isSelected) row.classList.add('is-selected');

      const rankEl = audioElement('span', 'lb-rank-num', String(entry.rank));

      const nameEl = audioElement('span', 'lb-model-name', entry.modelName);
      nameEl.title = entry.modelName;

      let ownerEl;
      if (entry.ownerId && onOpenProfile) {
        ownerEl = audioElement('button', 'lb-owner-name lb-owner-link', entry.ownerName);
        ownerEl.type = 'button';
        ownerEl.title = `查看 ${entry.ownerName} 的名片`;
        ownerEl.addEventListener('click', () => onOpenProfile(entry.ownerId));
      } else {
        ownerEl = audioElement('span', 'lb-owner-name', entry.ownerName);
        ownerEl.title = entry.ownerName;
      }

      const paramEl = audioElement('span', 'lb-param', formatParamCount(entry.parameters));
      if (Number.isFinite(entry.parameters) && entry.parameters > 0) {
        paramEl.title = `${entry.parameters.toLocaleString('en-US')} 参数`;
      }

      const winsEl = audioElement('span', 'lb-stat', String(entry.wins));
      const drawsEl = audioElement('span', 'lb-stat', String(entry.draws));
      const lossesEl = audioElement('span', 'lb-stat', String(entry.losses));

      const actionCell = audioElement('div', 'lb-row-action');
      const canChallenge = Boolean(currentModel?.rank != null && entry.rank < currentModel.rank);
      const btn = audioElement(
        'button',
        canChallenge ? 'button button-primary' : 'button button-secondary lb-challenge-disabled',
        '挑战'
      );
      btn.disabled = !canChallenge || submitting || Boolean(data.activeChallengeId);
      if (canChallenge) {
        btn.addEventListener('click', () => promptChallenge(currentModel, entry));
      } else {
        btn.title = isSelected
          ? '当前出战模型'
          : currentModel?.rank == null
            ? '请先将出战模型加入榜尾'
            : '只能挑战排名更高的对手';
      }
      actionCell.append(btn);

      row.append(rankEl, nameEl, ownerEl, paramEl, winsEl, drawsEl, lossesEl, actionCell);
      return row;
    }));

    const recent = data.recent || [];
    const totalRecentPages = Math.max(1, Math.ceil(recent.length / RECENT_PAGE_SIZE));
    if (recentPage >= totalRecentPages) recentPage = totalRecentPages - 1;
    if (recentPage < 0) recentPage = 0;
    const recentSlice = recent.slice(recentPage * RECENT_PAGE_SIZE, (recentPage + 1) * RECENT_PAGE_SIZE);
    const recentEmpty = $('lb-recent-empty');
    if (recentEmpty) recentEmpty.hidden = recent.length > 0;
    const recentPages = $('lb-recent-pages');
    if (recentPages) {
      recentPages.hidden = totalRecentPages <= 1;
      setText('lb-recent-page', `${recentPage + 1} / ${totalRecentPages}`);
      $('lb-recent-prev').disabled = recentPage <= 0;
      $('lb-recent-next').disabled = recentPage >= totalRecentPages - 1;
    }
    recentList.replaceChildren(...recentSlice.map((item) => {
      const li = document.createElement('li');
      const btn = audioElement('button', 'lb-recent-btn');
      const summary = audioElement(
        'span',
        'lb-recent-match',
        `${item.challengerName} 挑战 ${item.defenderName}`
      );
      const meta = audioElement('div', 'lb-recent-meta');
      const score = audioElement('span', 'lb-recent-score', `${item.challengerPoints} : ${item.defenderPoints}`);
      const tagText = item.status === 'queued' ? '排队中'
        : item.status === 'running' ? '进行中'
        : item.succeeded ? `升至第 ${item.challengerRankAfter} 名` : '守擂成功';
      const tag = audioElement('span', 'lb-recent-tag', tagText);
      tag.dataset.state = item.status !== 'completed' ? 'running' : item.succeeded ? 'win' : 'hold';
      meta.append(score, tag);
      btn.append(summary, meta);
      btn.addEventListener('click', () => void openArena(item.id));
      li.append(btn);
      return li;
    }));
  }

  async function loadLeaderboard({ silent = false } = {}) {
    if (loadingBoard) return;
    loadingBoard = true;
    if (!silent) setText('lb-error', '');
    $('lb-refresh').disabled = true;
    try {
      boardData = await api('/leaderboard');
      renderLeaderboard();
    } catch (error) {
      if (!onSessionError(error)) setText('lb-error', friendly(error));
    } finally {
      loadingBoard = false;
      $('lb-refresh').disabled = false;
    }
  }

  async function openLeaderboard() {
    stopArenaTimers();
    showView('leaderboard');
    focusHeading('leaderboard');
    await loadLeaderboard();
  }

  async function enrollSelectedModel() {
    if (!selectedModelId || submitting) return;
    submitting = true;
    setText('lb-error', '');
    renderLeaderboard();
    try {
      boardData = await api('/leaderboard/enroll', 'POST', { modelId: selectedModelId });
      renderLeaderboard();
      notify('模型已加入排行榜');
    } catch (error) {
      if (!onSessionError(error)) setText('lb-error', friendly(error));
    } finally {
      submitting = false;
      renderLeaderboard();
    }
  }

  function promptChallenge(challenger, defender) {
    if (submitting) return;
    const total = boardData?.totalGames || 20;
    const half = Math.floor(total / 2);
    const targetName = defender.modelName ?? defender.name;
    const targetId = defender.modelId ?? defender.id;
    pendingChallenge = { challenger, targetId, targetName, defenderRank: defender.rank };
    setText('lb-confirm-challenger', challenger.name);
    setText('lb-confirm-defender', targetName);
    setText(
      'lb-confirm-desc',
      `共 ${total} 局（${half} 局执红 + ${half} 局执黑），胜 2 分、和 1 分、负 0 分；总分高于对方即升至第 ${defender.rank} 名。`
    );
    const slowAi = targetId === 'ai:provincial' || targetId === 'ai:master';
    const noteEl = $('lb-confirm-note');
    if (noteEl) {
      noteEl.textContent = slowAi ? '高阶人机推演耗时较长，挑战会在后台持续进行，可随时切回或稍后从近期打榜进入观战。' : '';
      noteEl.hidden = !slowAi;
    }
    dialog('lb-challenge-dialog');
  }

  async function confirmChallenge() {
    if (!pendingChallenge || submitting) return;
    const { challenger, targetId } = pendingChallenge;
    pendingChallenge = null;
    $('lb-challenge-dialog')?.close();
    submitting = true;
    setText('lb-error', '');
    renderLeaderboard();
    try {
      const { challenge: created } = await api('/leaderboard/challenges', 'POST', {
        challengerModelId: challenger.id,
        defenderModelId: targetId
      });
      await openArena(created.id, created);
    } catch (error) {
      if (!onSessionError(error)) {
        setText('lb-error', friendly(error));
        void loadLeaderboard({ silent: true });
      }
    } finally {
      submitting = false;
      renderLeaderboard();
    }
  }

  function renderArenaBoard(frame, game) {
    if (!arenaPoints.length) return;
    const redName = game ? (game.challengerColor === 'red' ? challenge.challengerName : challenge.defenderName) : '红方';
    const blackName = game ? (game.challengerColor === 'black' ? challenge.challengerName : challenge.defenderName) : '黑方';

    setText('arena-red-name', redName);
    setText('arena-black-name', blackName);

    const redAvatar = $('arena-red-avatar');
    const blackAvatar = $('arena-black-avatar');
    if (redAvatar && !redAvatar.childElementCount) redAvatar.replaceChildren(makePiece({ color: 'red', type: 'k' }, null));
    if (blackAvatar && !blackAvatar.childElementCount) blackAvatar.replaceChildren(makePiece({ color: 'black', type: 'k' }, null));

    const board = frame ? frame.board : initialBoard();
    const activeTurn = frame ? frame.turn : 'red';
    const lastTo = frame ? frame.lastTo : null;
    const isCheck = Boolean(frame?.check);

    $('arena-red-player')?.classList.toggle('is-active', Boolean(game) && activeTurn === 'red');
    $('arena-black-player')?.classList.toggle('is-active', Boolean(game) && activeTurn === 'black');

    for (let index = 0; index < 90; index += 1) {
      const piece = board[index];
      const cell = arenaPoints[index];
      const key = piece ? `${piece.color}/${piece.type}` : '';
      cell.classList.toggle('last', lastTo === index);
      cell.classList.toggle('checked', isCheck && piece?.type === 'k' && piece.color === activeTurn);
      if (cell.dataset.piece !== key) {
        cell.replaceChildren(...(piece ? [makePiece(piece, null)] : []));
        cell.dataset.piece = key;
      }
      cell.setAttribute('aria-label', piece ? `${side(piece.color)}${TRAD[piece.color][piece.type]}` : '空位');
    }

    for (const color of ['red', 'black']) {
      const well = $(`arena-captured-${color}`);
      if (!well) continue;
      const list = frame?.captured?.[color] || [];
      well.replaceChildren(...list.map((captured) => makePiece(captured, null)));
    }
  }

  function renderArenaMoveList(decoded, game) {
    const list = $('arena-move-list');
    if (!list) return;
    if (!decoded || !game) {
      renderedMoveListKey = '';
      setText('arena-move-count', '0 步');
      list.replaceChildren();
      return;
    }
    const key = `${challenge?.id}:${game.index}:${decoded.history.length}`;
    if (renderedMoveListKey !== key) {
      renderedMoveListKey = key;
      setText('arena-move-count', `${decoded.history.length} 步`);
      const frag = document.createDocumentFragment();
      decoded.history.forEach((move, idx) => {
        const ply = idx + 1;
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `move-row ${move.color}`;
        row.dataset.ply = ply;
        const num = audioElement('span', 'move-number', String(ply).padStart(2, '0'));
        const label = audioElement('span', 'move-notation', move.notation || `${move.from + 1} → ${move.to + 1}`);
        row.append(num, label);
        row.addEventListener('click', () => {
          playing = false;
          clearTimeout(playTimer);
          currentPly = ply;
          renderArena();
        });
        frag.append(row);
      });
      list.replaceChildren(frag);
    }
    for (const row of list.children) {
      if (Number(row.dataset.ply) === currentPly) {
        row.setAttribute('aria-current', 'step');
        const targetTop = row.offsetTop - list.offsetTop - list.clientHeight / 2 + row.offsetHeight / 2;
        list.scrollTop = Math.max(0, targetTop);
      } else {
        row.removeAttribute('aria-current');
      }
    }
  }

  function renderArena() {
    if (!challenge) return;
    const total = challenge.totalGames || 20;
    const half = Math.floor(total / 2);
    const done = challenge.games.length;

    let cWins = 0, cDraws = 0, cLosses = 0;
    for (const g of challenge.games) {
      if (g.challengerPoints === 2) cWins++;
      else if (g.challengerPoints === 1) cDraws++;
      else cLosses++;
    }

    setText('arena-heading', `${challenge.challengerName} 挑战 ${challenge.defenderName}`);
    setText('arena-challenger-name', challenge.challengerName);
    setText('arena-defender-name', challenge.defenderName);
    setText('arena-challenger-wdl', `${cWins}胜 ${cDraws}和 ${cLosses}负`);
    setText('arena-defender-wdl', `${cLosses}胜 ${cDraws}和 ${cWins}负`);
    setText('arena-challenger-score', String(challenge.challengerPoints));
    setText('arena-defender-score', String(challenge.defenderPoints));
    setText('arena-red-label', '执红');
    setText('arena-black-label', '执黑');

    const statusPill = $('arena-status');
    const statusText = challenge.status === 'queued'
      ? `排队中${challenge.queuePosition ? ` · 前 ${challenge.queuePosition} 场` : ''}`
      : challenge.status === 'running'
        ? `推演中 ${done}/${total}`
        : challenge.status === 'completed'
          ? (challenge.succeeded ? `打榜成功 · 升至第 ${challenge.challengerRankAfter} 名` : '守擂成功 · 排名不变')
          : '挑战异常';
    setText('arena-status', statusText);
    if (statusPill) {
      statusPill.dataset.outcome = challenge.status === 'completed'
        ? (challenge.succeeded ? 'succeeded' : 'defended')
        : '';
    }
    if (challenge.status === 'failed') {
      setText('arena-error', challenge.error || '本次打榜异常中止。');
    }

    // 20-game matrix cells
    const renderRow = (containerId, start, end) => {
      const container = $(containerId);
      if (!container) return;
      const frag = document.createDocumentFragment();
      for (let i = start; i < end; i++) {
        const g = challenge.games[i];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'arena-cell';
        btn.textContent = String(i + 1);
        if (g) {
          btn.dataset.result = g.challengerPoints === 2 ? 'win' : g.challengerPoints === 1 ? 'draw' : 'loss';
          const outcomeLabel = g.challengerPoints === 2 ? '胜 (+2)' : g.challengerPoints === 1 ? '和 (+1)' : '负 (+0)';
          btn.title = `第 ${i + 1} 局（${g.challengerColor === 'red' ? '执红' : '执黑'}）：${outcomeLabel}`;
          btn.addEventListener('click', () => {
            skipToEnd = false;
            currentGameIndex = i;
            currentPly = 0;
            playing = true;
            renderArena();
            schedulePlaybackStep();
          });
        } else if (challenge.status === 'running' && i === done) {
          btn.dataset.result = 'running';
          btn.disabled = true;
          btn.title = `第 ${i + 1} 局推演中…`;
        } else {
          btn.disabled = true;
          btn.title = `第 ${i + 1} 局待开始`;
        }
        if (i === currentGameIndex) btn.setAttribute('aria-current', 'true');
        frag.append(btn);
      }
      container.replaceChildren(frag);
    };
    renderRow('arena-games-red', 0, half);
    renderRow('arena-games-black', half, total);

    const activeGame = challenge.games[currentGameIndex] || null;
    if (activeGame) {
      const decoded = decodeGame(activeGame);
      if (currentPly >= decoded.frames.length) currentPly = decoded.frames.length - 1;
      const frame = decoded.frames[currentPly];
      renderArenaBoard(frame, activeGame);
      renderArenaMoveList(decoded, activeGame);
      const endText = currentPly === decoded.frames.length - 1
        ? ` · ${activeGame.winner === 'draw' ? '和' : `${side(activeGame.winner)}胜`}`
        : '';
      setText('arena-game-info', `第 ${activeGame.index + 1} / ${total} 局 · 第 ${currentPly} / ${decoded.history.length} 步${endText}`);
    } else {
      renderArenaBoard(null, null);
      renderArenaMoveList(null, null);
      setText('arena-game-info', challenge.status === 'queued' ? '排队中…' : `推演第 ${done + 1} / ${total} 局…`);
    }

    for (const btn of document.querySelectorAll('#arena-speeds button')) {
      btn.setAttribute('aria-pressed', String(Number(btn.dataset.speed) === speedMs));
    }
    setText('arena-toggle-play', playing ? '暂停' : '继续');
    $('arena-toggle-play').disabled = !activeGame;
    $('arena-prev-game').disabled = currentGameIndex <= 0 || !done;
    $('arena-next-game').disabled = currentGameIndex >= done - 1;
    $('arena-skip').disabled = !done && challenge.status !== 'completed';
  }

  function schedulePlaybackStep() {
    clearTimeout(playTimer);
    if (!challenge || !playing) return;
    const game = challenge.games[currentGameIndex];
    if (!game) return;
    const decoded = decodeGame(game);

    if (skipToEnd) {
      const lastIndex = Math.max(0, challenge.games.length - 1);
      const lastGame = challenge.games[lastIndex];
      if (lastGame) {
        currentGameIndex = lastIndex;
        currentPly = decodeGame(lastGame).frames.length - 1;
      }
      if (challenge.status === 'completed' || challenge.status === 'failed') {
        playing = false;
      }
      renderArena();
      return;
    }

    if (currentPly < decoded.frames.length - 1) {
      playTimer = setTimeout(() => {
        currentPly += 1;
        renderArena();
        schedulePlaybackStep();
      }, speedMs);
    } else if (currentGameIndex + 1 < challenge.games.length) {
      const pauseMs = speedMs <= 100 ? 260 : 900;
      playTimer = setTimeout(() => {
        currentGameIndex += 1;
        currentPly = 0;
        renderArena();
        schedulePlaybackStep();
      }, pauseMs);
    } else if (challenge.status === 'completed' || challenge.status === 'failed') {
      playing = false;
      renderArena();
    }
  }

  async function pollChallenge(id) {
    clearTimeout(challengePollTimer);
    if (!challenge || challenge.id !== id) return;
    try {
      const { challenge: latest } = await api(`/leaderboard/challenges/${id}`);
      if (!challenge || challenge.id !== id) return;
      const hadGames = challenge.games.length;
      challenge = latest;
      if (skipToEnd && latest.games.length) {
        currentGameIndex = latest.games.length - 1;
        currentPly = decodeGame(latest.games[currentGameIndex]).frames.length - 1;
      }
      renderArena();
      if (playing && (latest.games.length > hadGames || !playTimer)) {
        schedulePlaybackStep();
      }
      if (latest.status === 'queued' || latest.status === 'running') {
        challengePollTimer = setTimeout(() => void pollChallenge(id), 1000);
      } else if (latest.status === 'completed') {
        if (skipToEnd) { playing = false; renderArena(); }
      }
    } catch (error) {
      if (!onSessionError(error)) {
        setText('arena-error', friendly(error));
        challengePollTimer = setTimeout(() => void pollChallenge(id), 2500);
      }
    }
  }

  async function openArena(challengeId, initialData = null) {
    setupArenaBoard();
    stopArenaTimers();
    decodedGames.clear();
    renderedMoveListKey = '';
    currentGameIndex = 0;
    currentPly = 0;
    playing = true;
    skipToEnd = false;
    setText('arena-error', '');
    challenge = initialData;
    showView('arena');
    focusHeading('arena');
    if (challenge) {
      renderArena();
      if (challenge.games.length) schedulePlaybackStep();
    }
    try {
      const { challenge: latest } = await api(`/leaderboard/challenges/${challengeId}`);
      challenge = latest;
      renderArena();
      if (latest.games.length) schedulePlaybackStep();
      if (latest.status === 'queued' || latest.status === 'running') {
        challengePollTimer = setTimeout(() => void pollChallenge(challengeId), 1000);
      }
    } catch (error) {
      if (!onSessionError(error)) setText('arena-error', friendly(error));
    }
  }

  function bind() {
    $('open-leaderboard')?.addEventListener('click', () => void openLeaderboard());
    $('lb-back')?.addEventListener('click', () => { stopArenaTimers(); goLobby(); });
    $('lb-refresh')?.addEventListener('click', () => void loadLeaderboard());
    $('lb-my-model')?.addEventListener('change', () => {
      selectedModelId = $('lb-my-model').value || '';
      renderLeaderboard();
    });
    $('lb-enroll')?.addEventListener('click', () => void enrollSelectedModel());
    $('lb-my-status')?.addEventListener('click', () => {
      const row = $('lb-list')?.querySelector('.lb-row.is-selected');
      row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    $('lb-confirm-submit')?.addEventListener('click', () => void confirmChallenge());
    $('lb-challenge-dialog')?.addEventListener('close', () => { pendingChallenge = null; });
    $('lb-recent-prev')?.addEventListener('click', () => {
      if (recentPage <= 0) return;
      recentPage -= 1;
      renderLeaderboard();
    });
    $('lb-recent-next')?.addEventListener('click', () => {
      const total = Math.max(1, Math.ceil((boardData?.recent?.length || 0) / RECENT_PAGE_SIZE));
      if (recentPage >= total - 1) return;
      recentPage += 1;
      renderLeaderboard();
    });
    $('lb-upload-link')?.addEventListener('click', () => {
      goLobby();
      openModelsSettings();
    });
    $('lb-resume-challenge')?.addEventListener('click', () => {
      if (boardData?.activeChallengeId) void openArena(boardData.activeChallengeId);
    });

    $('arena-back')?.addEventListener('click', () => void openLeaderboard());
    $('arena-toggle-play')?.addEventListener('click', () => {
      if (!challenge?.games[currentGameIndex]) return;
      skipToEnd = false;
      playing = !playing;
      const decoded = decodeGame(challenge.games[currentGameIndex]);
      if (playing && currentPly >= decoded.frames.length - 1) {
        if (currentGameIndex + 1 < challenge.games.length) {
          currentGameIndex += 1;
          currentPly = 0;
        } else {
          currentPly = 0;
        }
      }
      renderArena();
      if (playing) schedulePlaybackStep();
      else clearTimeout(playTimer);
    });
    $('arena-prev-game')?.addEventListener('click', () => {
      if (!challenge || currentGameIndex <= 0) return;
      skipToEnd = false;
      currentGameIndex -= 1;
      currentPly = 0;
      playing = true;
      renderArena();
      schedulePlaybackStep();
    });
    $('arena-next-game')?.addEventListener('click', () => {
      if (!challenge || currentGameIndex + 1 >= challenge.games.length) return;
      skipToEnd = false;
      currentGameIndex += 1;
      currentPly = 0;
      playing = true;
      renderArena();
      schedulePlaybackStep();
    });
    $('arena-skip')?.addEventListener('click', () => {
      if (!challenge) return;
      skipToEnd = true;
      clearTimeout(playTimer);
      if (challenge.games.length) {
        currentGameIndex = challenge.games.length - 1;
        currentPly = decodeGame(challenge.games[currentGameIndex]).frames.length - 1;
      }
      if (challenge.status === 'completed' || challenge.status === 'failed') {
        playing = false;
      }
      renderArena();
    });
    $('arena-speeds')?.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-speed]');
      if (!btn) return;
      const nextSpeed = Number(btn.dataset.speed);
      if (!Number.isFinite(nextSpeed) || nextSpeed <= 0) return;
      speedMs = nextSpeed;
      renderArena();
      if (playing) schedulePlaybackStep();
    });
  }

  return {
    bind,
    openLeaderboard,
    openArena,
    stop: stopArenaTimers,
    resetSession: () => {
      stopArenaTimers();
      boardData = null;
      challenge = null;
      selectedModelId = '';
      recentPage = 0;
      decodedGames.clear();
    }
  };
}
