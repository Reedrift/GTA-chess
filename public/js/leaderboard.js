import { initialBoard, playMove } from '../rules.js';
import { api, friendly } from './api.js';
import { $, audioElement, dialog, focusHeading, notify, setText, side, svgNS } from './dom.js';
import { makePiece, TRAD } from './pieces.js';

function formatParamCount(count) {
  if (!Number.isFinite(count) || count <= 0) return '-';
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(2)}M`;
  if (count >= 100_000) return `${Math.round(count / 1_000)}K`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(count);
}

export function createLeaderboardController({ showView, goLobby, openModels, onOpenProfile, onEconomyUpdate, onEconomyRefresh, onSessionError }) {
  let boardData = null;
  let selectedModelId = '';
  let boardRequest = 0;
  let submitting = false;
  let pendingChallenge = null;
  let detailRequest = 0;
  let section = 'board';
  let boardPage = 1;
  let boardScope = 'all';
  let showAnchors = (() => {
    try { return localStorage.getItem('chess_lb_show_anchors') !== '0'; } catch { return true; }
  })();
  let queuePage = 1;
  let queueData = null;
  let queueRequest = 0;
  let pageRefresh = null;
  let refreshing = false;
  let pageLoadToken = 0;
  let arenaFrom = 'board';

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

  function renderPagination(prefix, { page, pages, total }) {
    $(`${prefix}-pages`).hidden = !total;
    setText(`${prefix}-page-info`, `共 ${total} 条`);
    setText(`${prefix}-page`, `${page} / ${pages}`);
    $(`${prefix}-prev`).disabled = page <= 1;
    $(`${prefix}-next`).disabled = page >= pages;
  }

  function renderQueue() {
    if (!queueData) return;
    const { usage, pagination, items } = queueData;
    setText('lb-queue-usage', `名额 ${usage.used} / ${usage.capacity}`);
    $('lb-queue-usage').dataset.full = String(usage.full);
    setText('lb-queue-running', `对弈中 ${usage.running}`);
    setText('lb-queue-waiting', `排队中 ${usage.queued}`);
    $('lb-queue-empty').hidden = Boolean(items.length);
    $('lb-queue-head').hidden = !items.length;
    $('lb-queue-list').replaceChildren(...items.map(item => {
      const row = audioElement('li', 'lb-queue-row');
      const match = audioElement('div', 'lb-queue-match');
      const challenger = audioElement('strong', '', item.challengerName);
      const defender = audioElement('strong', '', item.defenderName);
      challenger.title = item.challengerName;
      defender.title = item.defenderName;
      match.append(challenger, audioElement('span', 'lb-versus', '对阵'), defender);
      const score = audioElement('span', 'lb-queue-score', item.status === 'queued'
        ? '—' : `${item.challengerPoints} : ${item.defenderPoints}`);
      const status = item.status === 'queued' ? '排队中' : item.status === 'running' ? '对弈中' : item.status === 'failed' ? '评测中止'
        : item.challengerPoints === item.defenderPoints ? '平局' : item.challengerPoints > item.defenderPoints ? '挑战方胜' : '守擂方胜';
      const state = audioElement('div', 'lb-queue-state');
      const chip = audioElement('span', 'lb-queue-chip', status);
      chip.dataset.status = item.status;
      state.append(chip);
      if (item.status === 'queued' && item.queuePosition) state.append(audioElement('span', 'lb-queue-detail', `前 ${item.queuePosition} 场`));
      else if (item.status === 'running') state.append(audioElement('span', 'lb-queue-detail', `${item.playedGames} / ${item.totalGames} 局`));
      const isDone = item.status === 'completed' || item.status === 'failed';
      const displayTs = isDone ? (item.finishedAt || item.createdAt) : item.createdAt;
      const timeEl = audioElement('time', 'lb-queue-time', Number.isFinite(displayTs) ? formatShortDate(displayTs) : '—');
      if (Number.isFinite(displayTs)) {
        timeEl.dateTime = new Date(displayTs).toISOString();
        const tips = [];
        if (Number.isFinite(item.createdAt)) tips.push(`提交：${formatFullDate(item.createdAt)}`);
        if (isDone && Number.isFinite(item.finishedAt)) tips.push(`结束：${formatFullDate(item.finishedAt)}`);
        timeEl.title = tips.join('\n');
      }
      const action = audioElement('button', 'button button-secondary lb-queue-action', item.status === 'completed' ? '回放' : item.status === 'failed' ? '查看' : '观战');
      action.type = 'button';
      action.setAttribute('aria-label', `${action.textContent} ${item.challengerName} 对阵 ${item.defenderName}`);
      action.addEventListener('click', () => void openArena(item.id));
      row.append(match, score, state, timeEl, action);
      return row;
    }));
    renderPagination('lb-queue', pagination);
  }

  function showSection(next, { focus = false } = {}) {
    section = next;
    const queue = next === 'queue';
    $('lb-board-content').hidden = queue;
    $('lb-queue-panel').hidden = !queue;
    $('lb-queue-open').textContent = queue ? '返回排行榜' : '评测队列';
    $('lb-queue-open').setAttribute('aria-pressed', String(queue));
    const url = new URL(location.href);
    if (queue) url.searchParams.set('queue', '1');
    else url.searchParams.delete('queue');
    if (url.href !== location.href) history.replaceState(null, '', url);
    renderLeaderboard();
    if (queue) renderQueue();
    if (focus) (queue ? $('lb-queue-heading') : $('lb-table-heading')).focus({ preventScroll: true });
  }

  function formatRatingChange(n) {
    return (n > 0 ? '+' : '') + n.toFixed(2);
  }

  function formatShortDate(ms) {
    if (!Number.isFinite(ms)) return '';
    const d = new Date(ms);
    const pad = v => String(v).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function formatFullDate(ms) {
    if (!Number.isFinite(ms)) return '';
    const d = new Date(ms);
    const pad = v => String(v).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function renderRatingCurve(curve) {
    const wrap = $('model-detail-chart');
    const tip = $('model-detail-chart-tip');
    if (!wrap) return;
    if (!curve || !curve.length) {
      wrap.replaceChildren(audioElement('p', 'lb-empty', '暂无曲线数据'));
      if (tip) tip.textContent = '';
      return;
    }

    const W = 460;
    const H = 172;
    const padL = 44;
    const padR = 16;
    const padT = 16;
    const padB = 26;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const vals = curve.map(p => p.ratingAfter);
    const rawMin = Math.min(...vals);
    const rawMax = Math.max(...vals);
    const span = Math.max(40, rawMax - rawMin);
    const yMin = Math.floor((rawMin - span * 0.18) / 10) * 10;
    const yMax = Math.ceil((rawMax + span * 0.18) / 10) * 10;
    const yRange = Math.max(20, yMax - yMin);

    const xAt = (i) => curve.length === 1 ? padL + plotW / 2 : padL + (i / (curve.length - 1)) * plotW;
    const yAt = (v) => padT + ((yMax - v) / yRange) * plotH;

    const svgEl = (tag, attrs = {}) => {
      const el = document.createElementNS(svgNS, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
      return el;
    };

    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'model-curve-svg', role: 'img', 'aria-label': 'Rating 变化曲线' });

    const ticks = 3;
    for (let t = 0; t <= ticks; t++) {
      const v = yMin + (yRange * t) / ticks;
      const y = yAt(v);
      svg.append(svgEl('line', { x1: padL, y1: y.toFixed(1), x2: W - padR, y2: y.toFixed(1), class: 'model-curve-grid' }));
      const label = svgEl('text', { x: padL - 7, y: (y + 3.5).toFixed(1), class: 'model-curve-axis', 'text-anchor': 'end' });
      label.textContent = String(Math.round(v));
      svg.append(label);
    }

    const coords = curve.map((p, i) => [xAt(i), yAt(p.ratingAfter)]);
    if (coords.length > 1) {
      const areaD = `M ${coords[0][0].toFixed(1)} ${(padT + plotH).toFixed(1)} `
        + coords.map(([x, y]) => `L ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')
        + ` L ${coords.at(-1)[0].toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
      svg.append(svgEl('path', { d: areaD, class: 'model-curve-area' }));
      const lineD = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
      svg.append(svgEl('path', { d: lineD, class: 'model-curve-line' }));
    }

    const xFirst = svgEl('text', { x: coords[0][0].toFixed(1), y: H - 7, class: 'model-curve-axis', 'text-anchor': coords.length === 1 ? 'middle' : 'start' });
    xFirst.textContent = curve[0].label;
    svg.append(xFirst);
    if (curve.length > 1) {
      const xLast = svgEl('text', { x: coords.at(-1)[0].toFixed(1), y: H - 7, class: 'model-curve-axis', 'text-anchor': 'end' });
      xLast.textContent = curve.at(-1).label;
      svg.append(xLast);
    }

    const formatTip = (p) => `${p.label} · 对阵 ${p.opponentName} · ${p.myPoints}:${p.oppPoints} · ${p.ratingAfter.toFixed(1)} (${formatRatingChange(p.delta)})`;
    const dots = [];
    const setActive = (idx) => {
      dots.forEach((dot, j) => dot.classList.toggle('is-active', j === idx));
      if (tip) tip.textContent = formatTip(curve[idx]);
    };

    coords.forEach(([x, y], i) => {
      const p = curve[i];
      const dot = svgEl('circle', {
        cx: x.toFixed(1),
        cy: y.toFixed(1),
        r: p.placement ? 4 : 4.5,
        class: `model-curve-dot${p.placement ? ' is-placement' : ''}`,
        tabindex: '0'
      });
      dot.addEventListener('mouseenter', () => setActive(i));
      dot.addEventListener('focus', () => setActive(i));
      dot.addEventListener('click', () => setActive(i));
      svg.append(dot);
      dots.push(dot);
    });

    wrap.replaceChildren(svg);
    setActive(curve.length - 1);
  }

  async function openModelDetail(modelId) {
    const dlg = $('model-detail-dialog');
    if (!dlg || !modelId) return;
    const seq = ++detailRequest;
    setText('model-detail-heading', '加载中…');
    setText('model-detail-sub', '');
    setText('model-detail-error', '');
    $('model-detail-body').hidden = true;
    dialog('model-detail-dialog');
    try {
      const { model } = await api(`/leaderboard/models/${modelId}/rating`);
      if (seq !== detailRequest || !dlg.open) return;
      setText('model-detail-heading', model.modelNo != null ? `${model.modelName} #${model.modelNo}` : model.modelName);
      const subEl = $('model-detail-sub');
      subEl.textContent = '';
      if (model.ownerId && onOpenProfile) {
        const ownerBtn = audioElement('button', 'lb-owner-name lb-owner-link', model.ownerName);
        ownerBtn.type = 'button';
        ownerBtn.title = `查看 ${model.ownerName} 的名片`;
        ownerBtn.addEventListener('click', () => {
          dlg.close();
          onOpenProfile(model.ownerId);
        });
        subEl.append('作者：', ownerBtn);
      } else {
        subEl.textContent = `作者：${model.ownerName}`;
      }
      if (model.allRank != null) {
        subEl.append(document.createTextNode(` · 第 ${model.rank ?? model.allRank} 名`));
      }
      setText('model-detail-rating', `${model.rating}（${model.exactRating.toFixed(2)}）`);
      setText('model-detail-wdl', `${model.wins}胜 ${model.draws}和 ${model.losses}负`);
      setText('model-detail-params', formatParamCount(model.parameters));
      renderRatingCurve(model.curve);

      const history = model.history || [];
      setText('model-detail-history-count', `共 ${history.length} 轮`);
      $('model-detail-empty').hidden = history.length > 0;
      $('model-detail-history').replaceChildren(...history.map((item) => {
        const li = document.createElement('li');
        const btn = audioElement('button', 'model-history-row');
        btn.type = 'button';
        const phase = audioElement('span', `model-history-phase${item.placement ? ' is-placement' : ''}`, item.label);
        const opp = audioElement('span', 'model-history-opp', `对阵 ${item.opponentName}`);
        opp.title = item.opponentName;
        const score = audioElement('span', 'model-history-score', `${item.myPoints} : ${item.oppPoints}`);
        const delta = audioElement('span', 'model-history-delta', formatRatingChange(item.delta));
        delta.dataset.sign = item.delta > 0 ? 'pos' : item.delta < 0 ? 'neg' : 'zero';
        const date = audioElement('span', 'model-history-date', formatShortDate(item.settledAt));
        btn.append(phase, opp, score, delta, date);
        btn.addEventListener('click', () => {
          dlg.close();
          void openArena(item.challengeId);
        });
        li.append(btn);
        return li;
      }));
      $('model-detail-body').hidden = false;
    } catch (error) {
      if (seq !== detailRequest || !dlg.open) return;
      if (!onSessionError(error)) {
        setText('model-detail-heading', '模型详情');
        setText('model-detail-error', friendly(error));
      }
    }
  }

  function renderLeaderboard() {
    const data = boardData;
    const mySelect = $('lb-my-model');
    const statusPill = $('lb-my-status');
    const enrollBtn = $('lb-enroll');
    const list = $('lb-list');
    const empty = $('lb-empty');
    const activeBanner = $('lb-active-banner');
    if (!data || !mySelect) return;

    const ratingMode = Boolean(data.ratingRule);
    const myModels = data.myModels || [];
    $('lb-table-panel')?.classList.toggle('is-rating-mode', ratingMode);
    setText('lb-table-heading', ratingMode ? 'Rating 排行榜' : '排行榜');
    setText('lb-rating-column', ratingMode ? 'Rating' : '');
    setText('lb-empty', ratingMode ? '暂无完成定级的参赛模型' : '榜单暂无模型');
    $('lb-rules-link').hash = ratingMode ? 'model-rating' : 'leaderboard';
    $('lb-anchors').hidden = !ratingMode;
    const scopeSwitch = $('lb-scope-switch');
    if (scopeSwitch) {
      scopeSwitch.hidden = !ratingMode;
      if (ratingMode) {
        const activeScope = data.ratingScope === 'best' ? 'best' : 'all';
        boardScope = activeScope;
        for (const btn of scopeSwitch.querySelectorAll('[data-scope]')) {
          btn.setAttribute('aria-pressed', String(btn.dataset.scope === activeScope));
        }
      }
    }
    const showAnchorsToggle = $('lb-show-anchors');
    if (showAnchorsToggle && ratingMode) {
      if (typeof data.showAi === 'boolean') showAnchors = data.showAi;
      showAnchorsToggle.checked = showAnchors;
      showAnchorsToggle.disabled = submitting;
    }
    if (!myModels.some((m) => m.id === selectedModelId)) {
      selectedModelId = myModels[0]?.id || '';
    }
    if (myModels.length) {
      mySelect.disabled = submitting;
      mySelect.replaceChildren(...myModels.map((m) => new Option(
        ratingMode ? m.name : m.rank ? `${m.name}（第 ${m.rank} 名）` : `${m.name}（未上榜）`,
        m.id
      )));
      mySelect.value = selectedModelId;
    } else {
      mySelect.disabled = true;
      mySelect.replaceChildren(new Option('暂无可用模型', ''));
    }

    const currentModel = myModels.find((m) => m.id === selectedModelId) || null;
    mySelect.title = currentModel?.name ?? '';
    const full = Boolean(data.queue?.full);
    const active = Boolean(data.activeChallengeId);
    const currentPlaced = Boolean(currentModel?.rating?.enrolled && currentModel.rating.placements >= currentModel.rating.total);
    $('lb-anchor-list').replaceChildren(...(data.anchors || []).map((row) => {
      const li = audioElement('li', 'lb-rating-row');
      const name = audioElement('span', 'lb-model-name', row.name);
      name.title = row.name;
      const right = audioElement('div', 'lb-anchor-meta');
      right.append(audioElement('strong', 'lb-rating-value', String(row.rating)));
      if (ratingMode && !showAnchors && currentPlaced) {
        const btn = audioElement('button', 'button button-secondary lb-pick-btn lb-anchor-pick-btn', '挑战');
        btn.type = 'button';
        btn.disabled = submitting || active || full;
        btn.title = (active || full)
          ? (active ? '请等待当前评测结束' : '评测队列已满')
          : `指定挑战 ${row.name}（计入 Rating）`;
        btn.addEventListener('click', () => promptChallenge(currentModel, {
          modelId: row.id,
          modelName: row.name,
          rating: row.rating,
          isAi: true
        }));
        right.append(btn);
      }
      li.append(name, right);
      return li;
    }));
    $('lb-my-models').disabled = submitting;
    enrollBtn.textContent = ratingMode ? (currentModel?.rating?.enrolled ? '开始评测' : '报名参赛') : '加入榜尾';
    enrollBtn.title = '';
    if (ratingMode && currentModel) {
      const r = currentModel.rating;
      statusPill.textContent = currentModel.rank != null ? `Rating ${r.points}`
        : !r.eligible ? '旧模型' : r.enrolled
          ? (r.placements < r.total ? `定级 ${r.placements}/${r.total} · ${r.points}` : `Rating ${r.points}`)
          : r.points != null ? `已下架 · ${r.points}` : '未报名';
      statusPill.dataset.ranked = String(currentModel.rank != null);
      statusPill.disabled = currentModel.rank == null;
      statusPill.title = currentModel.rank != null
        ? '点击定位到榜单中的位置'
        : r.enrolled && r.placements >= r.total ? '当前按作者展示最高分版本，可切换「全部版本」查看' : '';
      enrollBtn.hidden = !r.eligible;
      enrollBtn.disabled = submitting || Boolean(data.activeChallengeId) || (r.enrolled && Boolean(data.queue?.full));
      if (!r.eligible) statusPill.title = '重新上传架构与权重后可报名';
    } else if (!currentModel) {
      statusPill.textContent = '暂无模型';
      statusPill.dataset.ranked = 'false';
      statusPill.disabled = true;
      statusPill.title = '';
      enrollBtn.hidden = true;
    } else if (currentModel.rank == null) {
      statusPill.textContent = '未上榜';
      statusPill.dataset.ranked = 'false';
      statusPill.disabled = true;
      statusPill.title = '';
      enrollBtn.hidden = false;
      enrollBtn.disabled = submitting;
    } else {
      statusPill.textContent = `当前第 ${currentModel.rank} 名`;
      statusPill.dataset.ranked = 'true';
      statusPill.disabled = false;
      statusPill.title = '点击定位到榜单中的位置';
      enrollBtn.hidden = true;
    }

    activeBanner.hidden = section !== 'board' || (!active && !full);
    setText('lb-active-label', active
      ? (data.activeChallengeStatus === 'queued' ? '你的评测正在排队' : '你的评测正在对弈')
      : full ? `评测队列已满（${data.queue.used} / ${data.queue.capacity}）` : '');
    setText('lb-resume-challenge', active ? '进入观战' : '查看队列');
    renderPagination('lb-board', data.pagination);

    const entries = data.entries || [];
    $('lb-head').hidden = !entries.length;
    empty.hidden = entries.length > 0;
    list.replaceChildren(...entries.map((entry) => {
      const row = audioElement('li', 'lb-row');
      const isSelected = currentModel && entry.modelId === currentModel.id;
      if (isSelected) row.classList.add('is-selected');
      if (entry.isAi) row.classList.add('is-ai');

      const rankEl = audioElement('span', 'lb-rank-num', String(entry.rank));

      let nameEl;
      if (ratingMode && !entry.isAi) {
        nameEl = audioElement('button', 'lb-model-name lb-model-link', entry.modelName);
        nameEl.type = 'button';
        nameEl.title = `查看 ${entry.modelName} 的 Rating 曲线与历史战绩`;
        nameEl.addEventListener('click', () => void openModelDetail(entry.modelId));
      } else {
        nameEl = audioElement('span', 'lb-model-name', entry.modelName);
        nameEl.title = entry.modelName;
      }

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
      if (ratingMode) {
        actionCell.classList.add('lb-row-action-rating');
        actionCell.append(audioElement('strong', 'lb-rating-value', String(entry.rating)));
        const placed = Boolean(currentModel?.rating?.enrolled && currentModel.rating.placements >= currentModel.rating.total);
        if (placed) {
          const canPick = !entry.isMine;
          const btn = audioElement(
            'button',
            canPick ? 'button button-secondary lb-pick-btn' : 'button button-secondary lb-pick-btn lb-challenge-disabled',
            '挑战'
          );
          btn.type = 'button';
          btn.disabled = !canPick || submitting || active || full;
          if (canPick && (active || full)) {
            btn.title = active ? '请等待当前评测结束' : '评测队列已满';
          } else if (!canPick) {
            btn.title = '不能挑战自己账号下的模型';
          } else {
            btn.title = `指定挑战 ${entry.modelName}（计入 Rating）`;
            btn.addEventListener('click', () => promptChallenge(currentModel, entry));
          }
          actionCell.append(btn);
        }
        row.append(rankEl, nameEl, ownerEl, paramEl, winsEl, drawsEl, lossesEl, actionCell);
        return row;
      }
      const canChallenge = Boolean(currentModel?.rank != null && entry.rank < currentModel.rank);
      const btn = audioElement(
        'button',
        canChallenge ? 'button button-primary' : 'button button-secondary lb-challenge-disabled',
        '挑战'
      );
      btn.disabled = !canChallenge || submitting || active || full;
      if (canChallenge && (active || full)) btn.title = active ? '请等待当前评测结束' : '评测队列已满';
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
  }

  async function loadLeaderboard({ silent = false, page = boardPage, scope = boardScope, ai = showAnchors } = {}) {
    const request = ++boardRequest;
    if (!silent) setText('lb-error', '');
    try {
      const data = await api(`/leaderboard?page=${page}&scope=${scope}&ai=${ai ? 1 : 0}`);
      if (request !== boardRequest) return;
      boardPage = data.pagination.page;
      if (data.ratingScope) boardScope = data.ratingScope;
      if (typeof data.showAi === 'boolean') showAnchors = data.showAi;
      if (silent && JSON.stringify(data) === JSON.stringify(boardData)) return;
      boardData = data;
      renderLeaderboard();
    } catch (error) {
      if (request === boardRequest && !onSessionError(error) && !silent && section === 'board') setText('lb-error', friendly(error));
    }
  }

  async function loadQueue({ silent = false, page = queuePage } = {}) {
    const request = ++queueRequest;
    if (!silent) setText('lb-error', '');
    try {
      const data = await api(`/leaderboard/queue?page=${page}`);
      if (request !== queueRequest) return;
      queuePage = data.pagination.page;
      if (silent && JSON.stringify(data) === JSON.stringify(queueData)) return;
      queueData = data;
      renderQueue();
    } catch (error) {
      if (request === queueRequest && !onSessionError(error) && !silent && section === 'queue') setText('lb-error', friendly(error));
    }
  }

  function stopLobbyRefresh() {
    clearTimeout(pageRefresh);
    pageRefresh = null;
    pageLoadToken++;
    refreshing = false;
  }

  function scheduleRefresh() {
    clearTimeout(pageRefresh);
    if ($('leaderboard-view').hidden) return;
    pageRefresh = setTimeout(() => void refreshPage({ silent: true }), 5000);
  }

  async function refreshPage({ silent = false, page } = {}) {
    if (silent && (refreshing || submitting || document.hidden)) { scheduleRefresh(); return; }
    const token = ++pageLoadToken;
    refreshing = true;
    if (!silent) $('lb-refresh').disabled = true;
    try {
      await (section === 'queue' ? loadQueue({ silent, page }) : loadLeaderboard({ silent, page }));
    } finally {
      if (token === pageLoadToken) {
        refreshing = false;
        $('lb-refresh').disabled = false;
        scheduleRefresh();
      }
    }
  }

  async function switchSection(next) {
    showSection(next, { focus: true });
    await refreshPage();
  }

  async function openLeaderboard({ queue = false } = {}) {
    stopArenaTimers();
    showView('leaderboard');
    showSection(queue ? 'queue' : 'board');
    focusHeading('leaderboard');
    await refreshPage();
  }

  async function enrollSelectedModel() {
    if (!selectedModelId || submitting) return;
    const model = boardData?.myModels.find(item => item.id === selectedModelId);
    if (model?.rating?.enrolled) return promptChallenge(model);
    submitting = true;
    setText('lb-error', '');
    renderLeaderboard();
    try {
      boardRequest++;
      boardData = await api(`/leaderboard/enroll?page=${boardPage}&scope=${boardScope}&ai=${showAnchors ? 1 : 0}`, 'POST', { modelId: selectedModelId });
      boardPage = boardData.pagination.page;
      renderLeaderboard();
      notify(boardData.ratingRule ? '模型已报名' : '模型已加入排行榜');
    } catch (error) {
      if (!onSessionError(error)) setText('lb-error', friendly(error));
    } finally {
      submitting = false;
      renderLeaderboard();
    }
  }

  function promptChallenge(challenger, defender) {
    if (submitting || boardData?.activeChallengeId || boardData?.queue?.full) return;
    const isRatingMode = Boolean(boardData?.ratingRule);
    const isPlacement = !defender && Boolean(challenger.rating && challenger.rating.placements < challenger.rating.total);
    const total = isRatingMode
      ? (isPlacement ? (boardData?.placementGames || 16) : (boardData?.rankedGames || 20))
      : (boardData?.totalGames || 20);
    const half = Math.floor(total / 2);
    const fee = boardData?.challengeFee ?? 2;
    const winBonus = boardData?.challengeWinBonus ?? 10;
    const defenderBonus = boardData?.challengeDefenderBonus ?? 5;
    setText('lb-confirm-heading', defender
      ? (isRatingMode ? '确认排位挑战' : '确认挑战')
      : isPlacement ? `定级评测（第 ${(challenger.rating?.placements || 0) + 1} / ${challenger.rating?.total || 3} 轮）` : '开始排位评测');
    if (!defender) {
      pendingChallenge = { challenger };
      setText('lb-confirm-challenger', challenger.name);
      setText('lb-confirm-defender', isPlacement ? '人机标尺（系统选定）' : '系统自动配对');
      const phaseNote = isPlacement
        ? '3 轮定级结束后一次性联合计算初始 Rating 并进入榜单。'
        : '优先匹配分差相近的其他账号模型，无合适人选时由最近人机标尺兜底。';
      setText('lb-confirm-desc', `共 ${total} 局（${half} 红 ${half} 黑），${phaseNote} 门票 ${fee} 偷偷币，奖励按系列赛果发放。`);
      return dialog('lb-challenge-dialog');
    }
    const targetName = defender.modelName ?? defender.name;
    const targetId = defender.modelId ?? defender.id;
    const isAi = Boolean(defender.isAi);
    const isMine = Boolean(defender.isMine);
    pendingChallenge = { challenger, targetId, targetName, defenderRank: defender.rank };
    setText('lb-confirm-challenger', challenger.name);
    setText('lb-confirm-defender', isRatingMode && defender.rating != null ? `${targetName}（${defender.rating}）` : targetName);
    if (isRatingMode) {
      setText(
        'lb-confirm-desc',
        `共 ${total} 局（${half} 红 ${half} 黑），按双方 Rating 差值结算分数${isAi ? '（人机标尺分数不变）' : ''}。门票 ${fee} 偷偷币，奖励按系列赛果发放。`
      );
      return dialog('lb-challenge-dialog');
    }
    const coinRule = isMine
      ? '挑战自己名下的模型，不扣偷偷币，也不发奖励。'
      : `门票 ${fee} 偷偷币。胜出退回门票，另奖励 ${winBonus} 币（受每日奖励限制）；平分或落败损失全部门票${isAi ? '' : `，守擂方最多获 ${defenderBonus} 币赏金`}。`;
    setText(
      'lb-confirm-desc',
      `共 ${total} 局（${half} 局执红 + ${half} 局执黑），胜 2 分、和 1 分、负 0 分；总分高于对方即升至第 ${defender.rank} 名。${coinRule}`
    );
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
      const res = await api('/leaderboard/challenges', 'POST', {
        challengerModelId: challenger.id,
        ...(targetId ? { defenderModelId: targetId } : {})
      });
      if (res.economy) onEconomyUpdate?.(res.economy);
      await openArena(res.challenge.id, res.challenge);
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

    setText('arena-heading', `${challenge.challengerName} ${challenge.rating ? '对阵' : '挑战'} ${challenge.defenderName}`);
    setText('arena-challenger-name', challenge.challengerName);
    setText('arena-defender-name', challenge.defenderName);
    setText('arena-challenger-wdl', `${cWins}胜 ${cDraws}和 ${cLosses}负`);
    setText('arena-defender-wdl', `${cLosses}胜 ${cDraws}和 ${cWins}负`);
    setText('arena-challenger-score', String(challenge.challengerPoints));
    setText('arena-defender-score', String(challenge.defenderPoints));
    setText('arena-red-label', '执红');
    setText('arena-black-label', '执黑');

    const statusPill = $('arena-status');
    const isDefender = challenge.myRole === 'defender';
    const rated = challenge.rating;
    const mainPoints = isDefender ? challenge.defenderPoints : challenge.challengerPoints;
    const otherPoints = isDefender ? challenge.challengerPoints : challenge.defenderPoints;
    const resultText = mainPoints === otherPoints ? '系列平局' : mainPoints > otherPoints ? '系列胜出' : '系列落败';
    const detail = $('arena-rating-detail');
    detail.hidden = !rated;
    if (rated) {
      const { challengerBefore, defenderBefore, challengerChange, defenderChange, actual, expected } = rated;
      const first = isDefender ? defenderBefore : challengerBefore;
      const second = isDefender ? challengerBefore : defenderBefore;
      const actualScore = isDefender ? 1 - actual : actual;
      const expectedScore = isDefender ? 1 - expected : expected;
      const change = isDefender ? defenderChange : challengerChange;
      const label = rated.placement ? '定级评测' : '正式评测';
      detail.textContent = `${label} · 赛前 ${first.toFixed(2)} : ${second.toFixed(2)} · 预期 ${(100 * expectedScore).toFixed(1)}%`
        + (actual == null ? '' : ` · 实际 ${(100 * actualScore).toFixed(1)}%${Number.isFinite(change) ? ` · Rating ${formatRatingChange(change)}` : ''}`);
    }
    const statusText = challenge.status === 'queued'
      ? `排队中${challenge.queuePosition ? ` · 前 ${challenge.queuePosition} 场` : ''}`
      : challenge.status === 'running'
        ? `推演中 ${done}/${total}`
        : challenge.status === 'completed'
          ? (rated ? resultText : isDefender
            ? (challenge.succeeded ? '守擂失败' : '守擂成功 · 排名不变')
            : (challenge.succeeded ? `挑战成功 · 升至第 ${challenge.challengerRankAfter} 名` : '挑战失败 · 排名不变'))
          : '挑战异常';
    setText('arena-status', statusText);
    if (statusPill) {
      const positive = rated ? mainPoints > otherPoints : isDefender ? !challenge.succeeded : challenge.succeeded;
      statusPill.dataset.outcome = challenge.status === 'completed'
        ? (positive ? 'succeeded' : 'defended')
        : '';
    }
    if (challenge.status === 'failed') {
      setText('arena-error', challenge.error || '本次打榜异常中止。');
    }

    // Dynamic red/black matrix cells (adapts to 16-game placement, 20-game ranked, or test sizes)
    const matrixPanel = $('arena-matrix-panel');
    if (matrixPanel) {
      matrixPanel.style.setProperty('--arena-half', String(Math.max(1, half)));
      matrixPanel.setAttribute('aria-label', `${total} 局战况`);
    }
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
            clearTimeout(playTimer);
            skipToEnd = false;
            currentGameIndex = i;
            currentPly = decodeGame(g).frames.length - 1;
            playing = false;
            renderArena();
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
    const lastPly = activeGame ? decodeGame(activeGame).frames.length - 1 : 0;
    const atEndOfGame = Boolean(activeGame) && currentPly >= lastPly;
    setText('arena-toggle-play', playing ? '暂停' : (currentPly > 0 && !atEndOfGame) ? '继续' : '播放');
    $('arena-toggle-play').disabled = !activeGame;
    $('arena-jump-start').disabled = !activeGame || currentPly <= 0;
    $('arena-jump-end').disabled = !activeGame || atEndOfGame;
  }

  function schedulePlaybackStep() {
    clearTimeout(playTimer);
    if (!challenge || !playing) return;
    const game = challenge.games[currentGameIndex];
    if (!game) return;
    const decoded = decodeGame(game);

    if (currentPly < decoded.frames.length - 1) {
      playTimer = setTimeout(() => {
        currentPly += 1;
        renderArena();
        schedulePlaybackStep();
      }, speedMs);
    } else {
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
      if (!hadGames && latest.games.length && !playing) {
        currentGameIndex = 0;
        currentPly = decodeGame(latest.games[0]).frames.length - 1;
      }
      renderArena();
      if (playing && (latest.games.length > hadGames || !playTimer)) {
        schedulePlaybackStep();
      }
      if (latest.status === 'queued' || latest.status === 'running') {
        challengePollTimer = setTimeout(() => void pollChallenge(id), 1000);
      } else {
        onEconomyRefresh?.();
      }
    } catch (error) {
      if (!onSessionError(error)) {
        setText('arena-error', friendly(error));
        challengePollTimer = setTimeout(() => void pollChallenge(id), 2500);
      }
    }
  }

  async function openArena(challengeId, initialData = null) {
    if (!$('leaderboard-view').hidden) arenaFrom = section;
    setupArenaBoard();
    stopArenaTimers();
    decodedGames.clear();
    renderedMoveListKey = '';
    currentGameIndex = 0;
    currentPly = 0;
    playing = false;
    skipToEnd = false;
    setText('arena-error', '');
    challenge = initialData;
    showView('arena');
    focusHeading('arena');
    if (challenge) {
      if (challenge.games.length) currentPly = decodeGame(challenge.games[0]).frames.length - 1;
      renderArena();
    }
    try {
      const { challenge: latest } = await api(`/leaderboard/challenges/${challengeId}`);
      challenge = latest;
      if (latest.games.length && currentGameIndex === 0 && !playing) {
        currentPly = decodeGame(latest.games[0]).frames.length - 1;
      }
      renderArena();
      if (latest.status === 'queued' || latest.status === 'running') {
        challengePollTimer = setTimeout(() => void pollChallenge(challengeId), 1000);
      }
    } catch (error) {
      if (!onSessionError(error)) setText('arena-error', friendly(error));
    }
  }

  function bind() {
    $('open-leaderboard')?.addEventListener('click', () => void openLeaderboard());
    $('lb-back')?.addEventListener('click', () => { showSection('board'); stopArenaTimers(); goLobby(); });
    $('lb-refresh')?.addEventListener('click', () => void refreshPage());
    $('lb-queue-open')?.addEventListener('click', () => void switchSection(section === 'queue' ? 'board' : 'queue'));
    $('lb-scope-switch')?.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-scope]');
      if (!btn || refreshing) return;
      const nextScope = btn.dataset.scope === 'all' ? 'all' : 'best';
      if (nextScope === boardScope) return;
      boardScope = nextScope;
      boardPage = 1;
      void refreshPage({ page: 1 });
    });
    for (const [name, prefix] of [['board', 'lb-board'], ['queue', 'lb-queue']]) {
      const changePage = async (delta) => {
        if (section !== name || refreshing) return;
        const data = name === 'board' ? boardData : queueData;
        const page = data?.pagination.page + delta;
        if (!page || page < 1 || page > data.pagination.pages) return;
        await refreshPage({ page });
        const heading = $(name === 'board' ? 'lb-table-heading' : 'lb-queue-heading');
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ block: 'start' });
      };
      $(prefix + '-prev')?.addEventListener('click', () => void changePage(-1));
      $(prefix + '-next')?.addEventListener('click', () => void changePage(1));
    }
    $('lb-show-anchors')?.addEventListener('change', () => {
      showAnchors = Boolean($('lb-show-anchors')?.checked);
      try { localStorage.setItem('chess_lb_show_anchors', showAnchors ? '1' : '0'); } catch {}
      boardPage = 1;
      void refreshPage({ page: 1 });
    });
    $('lb-my-model')?.addEventListener('change', () => {
      selectedModelId = $('lb-my-model').value || '';
      renderLeaderboard();
    });
    $('lb-enroll')?.addEventListener('click', () => void enrollSelectedModel());
    $('lb-my-status')?.addEventListener('click', async () => {
      const page = boardData?.myModels.find(model => model.id === selectedModelId)?.page;
      if (page && page !== boardPage) await refreshPage({ page });
      const row = $('lb-list')?.querySelector('.lb-row.is-selected');
      row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    $('lb-confirm-submit')?.addEventListener('click', () => void confirmChallenge());
    $('lb-challenge-dialog')?.addEventListener('close', () => { pendingChallenge = null; });
    $('lb-my-models').addEventListener('click', openModels);
    $('lb-resume-challenge')?.addEventListener('click', () => {
      if (boardData?.activeChallengeId) void openArena(boardData.activeChallengeId);
      else if (boardData?.queue?.full) void switchSection('queue');
    });

    $('arena-back')?.addEventListener('click', () => void openLeaderboard({ queue: arenaFrom === 'queue' }));
    $('arena-toggle-play')?.addEventListener('click', () => {
      const activeGame = challenge?.games[currentGameIndex];
      if (!activeGame) return;
      skipToEnd = false;
      playing = !playing;
      const decoded = decodeGame(activeGame);
      if (playing && currentPly >= decoded.frames.length - 1) {
        currentPly = 0;
      }
      renderArena();
      if (playing) schedulePlaybackStep();
      else clearTimeout(playTimer);
    });
    $('arena-jump-start')?.addEventListener('click', () => {
      const activeGame = challenge?.games[currentGameIndex];
      if (!activeGame) return;
      clearTimeout(playTimer);
      skipToEnd = false;
      playing = false;
      currentPly = 0;
      renderArena();
    });
    $('arena-jump-end')?.addEventListener('click', () => {
      const activeGame = challenge?.games[currentGameIndex];
      if (!activeGame) return;
      clearTimeout(playTimer);
      skipToEnd = false;
      playing = false;
      currentPly = decodeGame(activeGame).frames.length - 1;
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
    loadLeaderboard,
    openArena,
    stop: stopArenaTimers,
    stopLobbyRefresh,
    resetSession: () => {
      stopArenaTimers();
      stopLobbyRefresh();
      boardRequest++;
      queueRequest++;
      boardData = null;
      queueData = null;
      boardPage = queuePage = 1;
      boardScope = 'all';
      section = arenaFrom = 'board';
      $('lb-list').replaceChildren();
      $('lb-queue-list').replaceChildren();
      challenge = null;
      selectedModelId = '';
      decodedGames.clear();
    }
  };
}
