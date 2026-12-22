import { api, friendly } from './api.js';
import { $, audioElement, dialog, setText } from './dom.js';
import { makePiece, ROLES } from './pieces.js';

function formatParams(count) {
  if (!Number.isFinite(count) || count <= 0) return '-';
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(2)}M`;
  if (count >= 100_000) return `${Math.round(count / 1_000)}K`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(count);
}

export function createProfileCardController({ onSessionError }) {
  let requestSeq = 0;

  async function open(userId) {
    if (!userId || !/^[a-z0-9-]{6,48}$/.test(userId)) return;
    const seq = ++requestSeq;
    const dlg = $('profile-card-dialog');
    if (!dlg) return;

    setText('pcard-error', '');
    setText('pcard-name', '读取中…');
    setText('pcard-river', '');
    $('pcard-river').hidden = true;
    const sealElInit = $('pcard-seal');
    if (sealElInit) { sealElInit.textContent = ''; sealElInit.hidden = true; }
    $('pcard-avatar').replaceChildren();
    $('pcard-body').hidden = true;
    dialog('profile-card-dialog');

    try {
      const { card } = await api(`/users/${encodeURIComponent(userId)}/card`);
      if (seq !== requestSeq || !dlg.open) return;

      const skin = { pieces: card.pieces || {}, pieceFont: card.pieceFont || '' };
      $('pcard-avatar').replaceChildren(makePiece({ color: 'red', type: 'k' }, skin));
      setText('pcard-name', card.displayName || '棋手');

      const sealEl = $('pcard-seal');
      if (sealEl) {
        if (card.customSeal) {
          sealEl.textContent = card.customSeal;
          sealEl.title = '全满贯宗师专属印章（永久不可更改）';
          sealEl.hidden = false;
        } else {
          sealEl.textContent = '';
          sealEl.hidden = true;
        }
      }

      const riverEl = $('pcard-river');
      if (card.riverName) {
        riverEl.textContent = `河界署名 · ${card.riverName}`;
        riverEl.hidden = false;
      } else {
        riverEl.textContent = '';
        riverEl.hidden = true;
      }

      const { wins, draws, losses } = card.stats || { wins: 0, draws: 0, losses: 0 };
      setText('pcard-wdl', `${wins}胜 ${draws}和 ${losses}负`);
      setText('pcard-rank', card.bestRank ? `第 ${card.bestRank} 名` : '未上榜');
      setText('pcard-models-count', `${card.rankedCount || 0} 个`);

      const achList = $('pcard-ach-list');
      const pinnedAch = card.pinnedAchievements || [];
      const unlockedCount = Number.isFinite(card.achievementUnlocked) ? card.achievementUnlocked : 0;
      const totalCount = Number.isFinite(card.achievementTotal) ? card.achievementTotal : 0;
      setText('pcard-ach-ratio', totalCount ? `${unlockedCount} / ${totalCount}` : '0 / 0');
      if (achList) {
        achList.hidden = !pinnedAch.length;
        achList.replaceChildren(...pinnedAch.map((item) => {
          const badge = audioElement('span', 'pcard-ach-badge', item.name);
          badge.title = item.description || item.name;
          return badge;
        }));
      }

      $('pcard-pieces').replaceChildren(...ROLES.map((type) => makePiece({ color: 'red', type }, skin)));

      const modelsWrap = $('pcard-models-section');
      const modelsList = $('pcard-models-list');
      const ranked = card.rankedModels || [];
      modelsWrap.hidden = !ranked.length;
      modelsList.replaceChildren(...ranked.map((m) => {
        const li = audioElement('li', 'pcard-model-row');
        const rank = audioElement('span', 'pcard-model-rank', String(m.rank));
        const name = audioElement('strong', 'pcard-model-name', m.name);
        name.title = m.name;
        const params = audioElement('span', 'pcard-model-param', formatParams(m.parameters));
        const rec = audioElement(
          'span',
          'pcard-model-rec',
          Number.isFinite(m.rating) ? `Rating ${m.rating}` : `${m.wins}胜 ${m.draws}和 ${m.losses}负`
        );
        li.append(rank, name, params, rec);
        return li;
      }));

      $('pcard-body').hidden = false;
    } catch (error) {
      if (seq !== requestSeq || !dlg.open) return;
      if (!onSessionError(error)) {
        setText('pcard-name', '棋手名片');
        setText('pcard-error', friendly(error));
      }
    }
  }

  return { open };
}
