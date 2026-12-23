import { $, other, setText, side } from './dom.js';
import { animateBoardPieceMotion } from './jujutsu-vfx.js';
import { makePiece, TRAD } from './pieces.js';

export function capturesForSide(history, color) {
  const pieces = [];
  for (const move of history) {
    if (move.color === color && move.captured) {
      pieces.push(typeof move.captured === 'string' ? { color: other(color), type: move.captured } : move.captured);
      for (const { piece } of move.additionalCaptures || []) pieces.push(piece);
    }
    if (move.counterCaptured && other(move.color) === color) {
      pieces.push(typeof move.counterCaptured === 'string'
        ? { color: move.color, type: move.counterCaptured } : move.counterCaptured);
    }
  }
  return pieces;
}

export function createBoardController({ getFlipped, onClickPoint, onClearSelection }) {
  const points = [];
  let focusPoint = 85;
  let renderedHistory;
  let renderedCaptures;

  const indexAt = (visual) => getFlipped() ? 89 - visual : visual;

  function setFocusPoint(point) {
    points[focusPoint].tabIndex = -1;
    focusPoint = point;
    points[point].tabIndex = 0;
  }

  function setup() {
    const cells = document.createDocumentFragment();
    for (let visual = 0; visual < 90; visual += 1) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'board-point';
      button.dataset.visual = visual;
      button.tabIndex = visual === focusPoint ? 0 : -1;
      button.addEventListener('click', () => {
        setFocusPoint(visual);
        void onClickPoint(indexAt(visual));
      });
      button.addEventListener('focus', () => setFocusPoint(visual));
      button.addEventListener('keydown', (event) => {
        const x = visual % 9, y = Math.floor(visual / 9);
        const delta = { ArrowUp: y > 0 ? -9 : 0, ArrowDown: y < 9 ? 9 : 0, ArrowLeft: x > 0 ? -1 : 0, ArrowRight: x < 8 ? 1 : 0 };
        if (event.key === 'Escape') onClearSelection();
        if (!Object.hasOwn(delta, event.key)) return;
        event.preventDefault();
        points[visual + delta[event.key]].focus();
      });
      cells.append(button);
      points.push(button);
    }
    $('board-targets').append(cells);
  }

  function renderBoard({ game, room, selected, destinations, reviewPly, modelAt, jujutsuOverlay = null }) {
    const flipped = getFlipped();
    const skins = { red: room?.red, black: room?.black };
    const last = game.history.at(-1);
    const readOnly = reviewPly !== null || room.status !== 'playing' || !room.myColor || !!modelAt(room, room.myColor);
    const legal = new Set(destinations);
    const jjValid = jujutsuOverlay?.validTargets;
    const effects = jujutsuOverlay?.effects || [];
    const board = $('board');
    board.classList.toggle('flipped', flipped);
    board.classList.toggle('is-jj-targeting', Boolean(jujutsuOverlay?.targeting));
    board.dataset.readOnly = String(readOnly);
    board.closest('.table-column')?.classList.toggle('flipped', flipped);
    for (let visual = 0; visual < 90; visual += 1) {
      const index = indexAt(visual), piece = game.board[index], btn = points[visual];
      const puppet = piece?.type === 'x';
      const name = puppet ? '傀儡屏障' : piece ? `${side(piece.color)}${TRAD[piece.color][piece.type]}` : '空位';
      const player = piece && skins[piece.color];
      const isFrozen = piece && effects.some(({ freeze, nobara }) => {
        const mark = freeze || nobara;
        return mark?.index === index && mark.targetColor === piece.color;
      });
      const isMiwa = piece && effects.some(({ miwa }) => miwa?.index === index && miwa.owner === piece.color);
      const isPanda = piece && effects.some(({ panda }) => panda?.index === index && panda.owner === piece.color);
      const isGojo = piece && !puppet && effects.some(({ gojo }) => gojo?.owner === piece.color);
      const badgeKey = isFrozen ? 'F' : isMiwa ? 'M' : isPanda ? 'P' : '';
      const styleKey = piece ? `${piece.color}/${piece.type}/${player?.pieces?.[piece.type] || ''}/${player?.pieceFont || ''}/${badgeKey}` : '';
      const isLegal = legal.has(index);
      const isJjTarget = Boolean(jjValid && jjValid.has(index));
      const isJjPicked = Boolean(jujutsuOverlay && jujutsuOverlay.pickedTarget === index);
      const shrineHit = jujutsuOverlay?.shrineHits?.has(index);
      btn.dataset.index = index;
      btn.disabled = readOnly;
      btn.classList.toggle('selected', selected === index);
      btn.classList.toggle('legal', isLegal);
      btn.classList.toggle('capture', isLegal && !!piece);
      btn.classList.toggle('last', last?.to === index && !last?.cardId && !shrineHit);
      btn.classList.toggle('checked', !!game.check && piece?.type === 'k' && piece.color === game.turn);
      btn.classList.toggle('is-jj-frozen', isFrozen);
      btn.classList.toggle('is-jj-miwa', isMiwa);
      btn.classList.toggle('is-jj-panda', isPanda);
      btn.classList.toggle('is-jj-gojo', isGojo);
      btn.classList.toggle('is-jj-target', isJjTarget && !jujutsuOverlay?.shrineSelecting);
      btn.classList.toggle('is-shrine-center', isJjTarget && jujutsuOverlay?.shrineSelecting);
      btn.classList.toggle('is-shrine-area', Boolean(jujutsuOverlay?.shrineArea?.has(index)));
      btn.classList.toggle('is-shrine-hit', Boolean(shrineHit));
      btn.classList.toggle('is-jj-picked', isJjPicked);
      btn.setAttribute('aria-label', `${name}，第${Math.floor(index / 9) + 1}行第${index % 9 + 1}列${isLegal ? '，可落子' : ''}${isFrozen ? '，已定身' : ''}${shrineHit ? '，将被斩除' : ''}${isJjTarget && jujutsuOverlay?.shrineSelecting ? '，可选区域中心' : ''}`);
      if (piece) btn.setAttribute('aria-pressed', String(selected === index));
      else btn.removeAttribute('aria-pressed');
      if (btn.dataset.piece !== styleKey) {
        const nodes = [];
        if (piece) {
          if (puppet) {
            const marker = document.createElement('span');
            marker.className = 'jj-puppet';
            marker.textContent = '傀';
            marker.setAttribute('aria-hidden', 'true');
            nodes.push(marker);
          } else {
            nodes.push(makePiece(piece, player));
          }
          if (badgeKey) {
            const tag = document.createElement('span');
            tag.className = `jj-piece-tag ${isFrozen ? 'is-frozen' : isMiwa ? 'is-miwa' : 'is-panda'}`;
            tag.textContent = isFrozen ? '定' : isMiwa ? '斩' : '护';
            nodes.push(tag);
          }
        }
        btn.replaceChildren(...nodes);
        btn.dataset.piece = styleKey;
      }
    }
    for (const color of ['red', 'black']) {
      const riverName = skins[color]?.riverName || skins[color]?.displayName || (color === 'red' ? '楚河' : '漢界');
      setText(`river-${color}`, riverName);
      $(`river-${color}`).title = riverName;
    }
  }

  function renderPlayers({ position, room, reviewPly, modelAt }) {
    const skins = { red: room?.red, black: room?.black };
    for (const color of ['red', 'black']) {
      const profile = skins[color];
      const name = profile?.displayName || '等待入座';
      setText(`${color}-name`, name);
      const roleCaption = !profile ? `${side(color)} · 空席`
        : profile.isAi ? `AI · ${side(color)}`
        : profile.isModel ? `模型 · ${side(color)}`
        : modelAt(room, color) ? `模型：${modelAt(room, color).name}`
        : room.controllers ? (room.controllers[color] ? '亲自下棋' : '未选出战方式')
        : room.myColor === color ? `你 · ${side(color)}` : `${side(color)} · 已入座`;
      setText(`${color}-caption`, roleCaption);
      $(`${color}-caption`).title = roleCaption;
      const avatar = $(`${color}-avatar`), avatarKey = `${profile?.pieces?.k || ''}/${profile?.pieceFont || ''}`;
      if (avatar.dataset.skin !== avatarKey) {
        avatar.replaceChildren(makePiece({ color, type: 'k' }, profile));
        avatar.dataset.skin = avatarKey;
      }
      $(`${color}-player`).classList.toggle('is-active', position.turn === color && (reviewPly !== null || (room.status === 'playing' && !room.winner)));
      $(`${color}-player`).classList.toggle('is-waiting', !profile);
    }
  }

  function renderHistory({ position, room, reviewPly }) {
    const history = room.history;
    const skins = { red: room?.red, black: room?.black };
    const list = $('move-list');
    const signature = JSON.stringify([room.code, history.map(({ from, to, color, notation }) => [from, to, color, notation])]);
    if (renderedHistory !== signature) {
      renderedHistory = signature;
      const items = document.createDocumentFragment();
      const previousScroll = list.scrollTop;
      const focusedPly = list.contains(document.activeElement) ? Number(document.activeElement.dataset.ply) : 0;
      setText('move-count', `${history.length} 步`);
      for (const [index, move] of history.entries()) {
        const ply = index + 1;
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `move-row ${move.color || (index % 2 ? 'black' : 'red')}${move.cardId ? ' is-card-move' : ''}`;
        row.dataset.ply = ply;
        const number = document.createElement('span');
        number.className = 'move-number';
        number.textContent = String(ply).padStart(2, '0');
        const label = document.createElement('span');
        label.className = 'move-notation';
        label.textContent = move.notation || `${move.from + 1} → ${move.to + 1}`;
        row.title = label.textContent;
        row.append(number, label);
        items.append(row);
      }
      list.replaceChildren(items);
      if (focusedPly) {
        const nextFocus = list.children[Math.min(focusedPly, history.length) - 1] ?? list.closest('details')?.querySelector('summary');
        nextFocus?.focus({ preventScroll: true });
      }
      list.scrollTop = reviewPly === null ? list.scrollHeight : previousScroll;
    }
    const current = reviewPly ?? history.length;
    for (const row of list.children) {
      if (Number(row.dataset.ply) === current) row.setAttribute('aria-current', 'step');
      else row.removeAttribute('aria-current');
    }
    const capturedMoves = position.history.filter(move => move.captured || move.counterCaptured);
    const captureSignature = JSON.stringify([capturedMoves, skins.red?.pieces, skins.black?.pieces, skins.red?.pieceFont, skins.black?.pieceFont]);
    if (renderedCaptures === captureSignature) return;
    renderedCaptures = captureSignature;
    for (const color of ['red', 'black']) {
      const well = $(`captured-${color}`);
      if (!well) continue;
      const pieces = capturesForSide(capturedMoves, color).map(piece => makePiece(piece, skins[piece.color]));
      well.replaceChildren(...pieces);
    }
  }

  function animatePieceMotion(event) {
    animateBoardPieceMotion(points, event, { flipped: getFlipped() });
  }

  return { setup, renderBoard, renderPlayers, renderHistory, animatePieceMotion };
}
