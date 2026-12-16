import { getEmoteMeta, makeEmoteBubble, renderEmoteGraphic } from './emotes.js';

function formatLedgerDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}

export function createShopController({
  request,
  getUser,
  setUserEconomy,
  getRoom,
  getFlipped,
  showToast,
  setMessage,
  openDialog,
  closeDialog
}) {
  const $ = id => document.getElementById(id);

  let snapshot = null;
  let activeTab = 'emotes';
  let busy = false;
  let emoteCooldownUntil = 0;
  let emoteCooldownTimer = null;
  let lastSeenRoomCode = null;
  let lastSeenEmoteSeq = 0;
  const bubbleTimers = { red: null, black: null };

  function renderSummary(econ) {
    const coins = Number(econ?.coins ?? 0);
    const checkedIn = Boolean(econ?.checkedInToday);
    const streak = Number(econ?.checkinStreak ?? 0);

    const accountCount = $('account-coin-count');
    if (accountCount) accountCount.textContent = String(coins);
    const shopCount = $('shop-coin-count');
    if (shopCount) shopCount.textContent = String(coins);

    const accountCheckinBtn = $('account-checkin-btn');
    if (accountCheckinBtn) {
      accountCheckinBtn.textContent = checkedIn ? '已签' : '签到';
      accountCheckinBtn.disabled = checkedIn || busy;
      accountCheckinBtn.classList.toggle('is-done', checkedIn);
      accountCheckinBtn.title = checkedIn ? `今日已签到（连签 ${streak}/7 天）` : '每日签到领取 +5 偷偷币（连签 7 天额外 +15）';
    }

    const shopBtn = $('shop-checkin-btn');
    if (shopBtn) {
      shopBtn.textContent = checkedIn ? '今日已签' : '立即签到';
      shopBtn.disabled = checkedIn || busy;
      shopBtn.classList.toggle('is-done', checkedIn);
    }

    const streakPill = $('shop-streak-pill');
    if (streakPill) streakPill.textContent = `连签 ${streak} / 7`;
  }

  function currentOverrides() {
    return snapshot?.emoteOverrides || getUser()?.economy?.emoteOverrides || null;
  }

  function hiddenEmoteSet() {
    const list = snapshot?.hiddenEmotes || getUser()?.economy?.hiddenEmotes || [];
    return new Set(list);
  }

  function makeEmoteCheckbox(emoteId, enabled) {
    const wrap = document.createElement('label');
    wrap.className = 'shop-emote-toggle';
    wrap.title = enabled ? '对局时显示该表情（取消勾选以隐藏）' : '已隐藏（勾选后在对局时显示）';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = enabled;
    cb.disabled = busy;
    cb.setAttribute('aria-label', '在对局中显示此表情');
    cb.addEventListener('change', () => { void handleToggleEmote(emoteId, cb.checked); });
    wrap.append(cb);
    return wrap;
  }

  async function handleToggleEmote(emoteId, enabled) {
    if (busy) return;
    busy = true;
    try {
      const data = await request('/api/economy/emotes', {
        method: 'PATCH',
        body: { emoteId, enabled }
      });
      syncSnapshotIntoUser(data.economy);
      renderEmotes();
      renderEmotePicker();
    } catch (error) {
      setMessage($('custom-emote-error'), error.message);
    } finally {
      busy = false;
      renderEmotes();
    }
  }

  async function handleSaveCustomLabel(slotIndex, label, prevLabel) {
    if (busy || label === prevLabel) return;
    try {
      const data = await request(`/api/custom-emotes/${slotIndex}`, {
        method: 'PATCH',
        body: { label }
      });
      syncSnapshotIntoUser(data.economy);
      renderEmotePicker();
    } catch (error) {
      setMessage($('custom-emote-error'), error.message);
    }
  }

  function renderEmotes() {
    const grid = $('shop-emote-grid');
    if (!grid || !snapshot) return;
    grid.textContent = '';
    const coins = Number(snapshot.coins ?? 0);
    const overrides = currentOverrides();
    const hiddenSet = hiddenEmoteSet();

    // 1. Built-in 11 emotes
    for (const em of snapshot.emotes || []) {
      const enabled = !hiddenSet.has(em.id);
      const card = document.createElement('div');
      card.className = 'shop-emote-card';
      if (em.owned) {
        card.classList.add('is-owned');
        if (!enabled) card.classList.add('is-hidden-emote');
        card.append(makeEmoteCheckbox(em.id, enabled));
      }

      const art = document.createElement('div');
      art.className = 'shop-emote-art';
      art.append(renderEmoteGraphic(em.overrideUrl ? { id: em.id, overrideUrl: em.overrideUrl } : em.id, 56, overrides));

      const name = document.createElement('div');
      name.className = 'shop-emote-name';
      name.textContent = em.name;

      const text = document.createElement('div');
      text.className = 'shop-emote-text';
      text.textContent = em.text;

      const btn = document.createElement('button');
      btn.type = 'button';
      if (em.owned) {
        btn.className = 'button button-secondary';
        btn.textContent = em.price === 0 ? '默认免费' : '已拥有';
        btn.disabled = true;
      } else {
        const affordable = coins >= em.price;
        btn.className = affordable ? 'button button-primary' : 'button button-secondary';
        btn.textContent = `购买 · ${em.price} 币`;
        btn.disabled = busy || !affordable;
        btn.addEventListener('click', () => { void handleBuy('emote', em.id); });
      }
      card.append(art, name, text, btn);
      grid.append(card);
    }

    // 2. Unlocked custom emote slot cards (clean, no "自定义 #1" clutter, 50/50 actions, visibility checkbox)
    const slotCount = Number(snapshot.customSlotCount || 0);
    const maxSlots = Number(snapshot.maxCustomSlots || 20);
    const nextPrice = snapshot.nextSlotPrice;
    const bySlot = new Map((snapshot.customEmotes || []).map(c => [c.slot, c]));

    for (let s = 1; s <= slotCount; s++) {
      const uploaded = bySlot.get(s);
      const customId = `custom:${s}`;
      const enabled = !hiddenSet.has(customId);
      const card = document.createElement('div');
      card.className = 'shop-emote-card shop-custom-card is-owned';
      if (uploaded) {
        if (!enabled) card.classList.add('is-hidden-emote');
        card.append(makeEmoteCheckbox(customId, enabled));
      }

      const art = document.createElement('div');
      art.className = uploaded ? 'shop-emote-art' : 'shop-emote-art shop-emote-placeholder';
      if (uploaded) {
        art.append(renderEmoteGraphic({ id: customId, customUrl: uploaded.url, label: uploaded.label }, 56));
      } else {
        art.textContent = '+';
      }

      const labelInput = document.createElement('input');
      labelInput.type = 'text';
      labelInput.className = 'shop-custom-caption-input';
      labelInput.maxLength = 12;
      labelInput.placeholder = '气泡配文（可选）';
      labelInput.value = uploaded?.label || '';
      if (uploaded) {
        labelInput.addEventListener('blur', () => {
          void handleSaveCustomLabel(s, labelInput.value.trim(), uploaded.label || '');
        });
        labelInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            labelInput.blur();
          }
        });
      }

      const actions = document.createElement('div');
      actions.className = 'shop-custom-card-actions';

      const uploadLabel = document.createElement('label');
      uploadLabel.className = 'button button-secondary custom-slot-upload';
      uploadLabel.textContent = uploaded ? '更换' : '上传图片';
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/gif,image/webp,image/png,image/jpeg,.gif,.webp,.png,.jpg,.jpeg';
      input.disabled = busy;
      input.addEventListener('change', () => {
        const file = input.files?.[0];
        input.value = '';
        if (file) void handleUploadCustomEmote(s, labelInput.value.trim(), file);
      });
      uploadLabel.append(input);
      actions.append(uploadLabel);

      if (uploaded) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'button button-secondary';
        delBtn.textContent = '清除';
        delBtn.disabled = busy;
        delBtn.addEventListener('click', () => { void handleDeleteCustomEmote(s); });
        actions.append(delBtn);
      }

      card.append(art, labelInput, actions);
      grid.append(card);
    }

    // 3. Final empty placeholder card to buy & add a new custom emote slot
    if (nextPrice !== null && nextPrice !== undefined && slotCount < maxSlots) {
      const card = document.createElement('div');
      card.className = 'shop-emote-card shop-custom-add-card';

      const art = document.createElement('div');
      art.className = 'shop-emote-art shop-emote-placeholder';
      art.textContent = '+';

      const name = document.createElement('div');
      name.className = 'shop-emote-name';
      name.textContent = '自定义槽位';

      const text = document.createElement('div');
      text.className = 'shop-emote-text';
      text.textContent = '上传 GIF / 贴纸';

      const affordable = coins >= nextPrice;
      const buyBtn = document.createElement('button');
      buyBtn.type = 'button';
      buyBtn.className = affordable ? 'button button-primary' : 'button button-secondary';
      buyBtn.disabled = busy || !affordable;
      buyBtn.textContent = `添加 · ${nextPrice} 币`;
      buyBtn.addEventListener('click', () => { void handleBuy('slot', 'next'); });

      card.append(art, name, text, buyBtn);
      grid.append(card);
    }
  }

  async function handleUploadCustomEmote(slotIndex, label, file) {
    if (busy) return;
    setMessage($('custom-emote-error'), '');
    if (file.size > 512 * 1024) {
      setMessage($('custom-emote-error'), '图片不能超过 512 KB，请压缩后再试。');
      return;
    }
    busy = true;
    renderEmotes();
    try {
      const qs = label ? `?label=${encodeURIComponent(label)}` : '';
      const data = await request(`/api/custom-emotes/${slotIndex}${qs}`, {
        method: 'POST',
        body: file,
        binaryType: file.type || 'application/octet-stream'
      });
      syncSnapshotIntoUser(data.economy);
      renderShop();
      showToast(`自定义表情 #${slotIndex} 已上传`);
    } catch (error) {
      setMessage($('custom-emote-error'), error.message);
    } finally {
      busy = false;
      renderEmotes();
    }
  }

  async function handleDeleteCustomEmote(slotIndex) {
    if (busy) return;
    setMessage($('custom-emote-error'), '');
    busy = true;
    renderEmotes();
    try {
      const data = await request(`/api/custom-emotes/${slotIndex}`, { method: 'DELETE' });
      syncSnapshotIntoUser(data.economy);
      renderShop();
      showToast(`已清除自定义表情 #${slotIndex}`);
    } catch (error) {
      setMessage($('custom-emote-error'), error.message);
    } finally {
      busy = false;
      renderEmotes();
    }
  }

  function renderLedger() {
    const list = $('shop-ledger-list');
    const head = $('shop-ledger-head');
    const empty = $('shop-ledger-empty');
    if (!list || !snapshot) return;
    list.textContent = '';
    const entries = snapshot.ledger || [];
    if (empty) empty.hidden = entries.length > 0;
    if (head) head.hidden = entries.length === 0;
    for (const item of entries) {
      const li = document.createElement('li');
      li.className = 'shop-ledger-row';
      const date = document.createElement('span');
      date.className = 'shop-ledger-date';
      date.textContent = formatLedgerDate(item.createdAt);
      const note = document.createElement('span');
      note.className = 'shop-ledger-note';
      note.textContent = item.note;
      const delta = document.createElement('span');
      delta.className = `shop-ledger-delta ${item.delta >= 0 ? 'is-plus' : 'is-minus'}`;
      delta.textContent = item.delta >= 0 ? `+${item.delta}` : String(item.delta);
      li.append(date, note, delta);
      list.append(li);
    }
  }

  function renderShop() {
    if (!snapshot) return;
    renderSummary(snapshot);
    renderEmotes();
    renderLedger();
    renderEmotePicker();
  }

  function switchTab(tab) {
    activeTab = tab === 'ledger' ? 'ledger' : 'emotes';
    for (const key of ['emotes', 'ledger']) {
      const btn = $(`shop-tab-${key}`);
      const panel = $(`shop-panel-${key}`);
      if (btn) btn.setAttribute('aria-selected', String(key === activeTab));
      if (panel) panel.hidden = key !== activeTab;
    }
  }

  function syncSnapshotIntoUser(econ) {
    if (!econ) return;
    snapshot = econ;
    setUserEconomy({
      coins: econ.coins,
      checkedInToday: econ.checkedInToday,
      checkinStreak: econ.checkinStreak,
      ownedEmotes: (econ.emotes || []).filter(e => e.owned).map(e => e.id),
      hiddenEmotes: econ.hiddenEmotes || [],
      customSlotCount: econ.customSlotCount || 0,
      maxCustomSlots: econ.maxCustomSlots || 20,
      nextSlotPrice: econ.nextSlotPrice,
      customEmotes: econ.customEmotes || [],
      emoteOverrides: econ.emoteOverrides || {}
    });
    renderSummary(econ);
  }

  async function refreshEconomy({ silent = true } = {}) {
    if (!getUser()) return null;
    try {
      const data = await request('/api/economy');
      syncSnapshotIntoUser(data.economy);
      if ($('shop-dialog')?.open) renderShop();
      else renderEmotePicker();
      return data.economy;
    } catch (error) {
      if (!silent) setMessage($('shop-error'), error.message);
      return null;
    }
  }

  async function openShop(initialTab = 'emotes') {
    if (!getUser()) return;
    setMessage($('shop-error'), '');
    switchTab(initialTab);
    openDialog($('shop-dialog'));
    const econ = await refreshEconomy({ silent: false });
    if (econ) renderShop();
  }

  async function handleCheckin() {
    if (busy || !getUser()) return;
    busy = true;
    setMessage($('shop-error'), '');
    renderSummary(snapshot || getUser()?.economy);
    try {
      const data = await request('/api/economy/checkin', { method: 'POST', body: {} });
      syncSnapshotIntoUser(data.economy);
      if ($('shop-dialog')?.open) renderShop();
      const extra = data.bonus > 0 ? `（含 7 天连签奖励 +${data.bonus}）` : '';
      showToast(`签到成功！获得 +${data.reward} 偷偷币${extra}`);
    } catch (error) {
      if ($('shop-dialog')?.open) setMessage($('shop-error'), error.message);
      else showToast(error.message);
      await refreshEconomy();
    } finally {
      busy = false;
      renderSummary(snapshot || getUser()?.economy);
      if ($('shop-dialog')?.open) renderShop();
    }
  }

  async function handleBuy(itemType, itemId) {
    if (busy) return;
    busy = true;
    setMessage($('shop-error'), '');
    renderShop();
    try {
      const data = await request('/api/economy/buy', {
        method: 'POST',
        body: { itemType, itemId }
      });
      syncSnapshotIntoUser(data.economy);
      renderShop();
      const verb = itemType === 'slot' ? '已解锁' : '已解锁表情包';
      showToast(`${verb}「${data.purchased.name}」`);
    } catch (error) {
      setMessage($('shop-error'), error.message);
    } finally {
      busy = false;
      renderShop();
    }
  }

  // ========================================================================
  // In-Game Emotes
  // ========================================================================
  function ownedEmoteList() {
    const hiddenSet = hiddenEmoteSet();
    const customList = (snapshot?.customEmotes || getUser()?.economy?.customEmotes || [])
      .map(c => ({
        id: `custom:${c.slot}`,
        customUrl: c.url,
        label: c.label || '',
        name: c.label || '',
        text: ''
      }))
      .filter(item => !hiddenSet.has(item.id));
    const builtinList = (snapshot?.emotes
      ? snapshot.emotes.filter(e => e.owned)
      : (getUser()?.economy?.ownedEmotes || ['salute', 'think', 'nice']).map(id => ({ id })))
      .filter(item => !hiddenSet.has(item.id));
    return [...customList, ...builtinList];
  }

  function renderEmotePicker() {
    const grid = $('emote-picker-grid');
    if (!grid) return;
    grid.textContent = '';
    const cooling = Date.now() < emoteCooldownUntil;
    const hint = $('emote-cooldown-hint');
    if (hint) hint.hidden = !cooling;
    const overrides = currentOverrides();
    const items = ownedEmoteList();
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'shop-empty';
      empty.style.gridColumn = '1 / -1';
      empty.textContent = '未勾选任何对局表情，可前往小卖部勾选启用。';
      grid.append(empty);
      return;
    }
    for (const item of items) {
      const isCustom = Boolean(item.customUrl);
      const meta = isCustom ? item : getEmoteMeta(item.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'emote-pick-btn';
      btn.disabled = cooling;
      btn.append(renderEmoteGraphic(isCustom ? item : item.id, 56, overrides));
      const titleText = isCustom ? item.label : (item.name || meta.name);
      if (titleText) {
        const label = document.createElement('span');
        label.className = 'emote-pick-name';
        label.textContent = titleText;
        btn.append(label);
      }
      if (!isCustom && (item.text || meta.text)) {
        const sub = document.createElement('span');
        sub.className = 'emote-pick-sub';
        sub.textContent = item.text || meta.text;
        btn.append(sub);
      }
      btn.addEventListener('click', () => { void sendEmote(item.id); });
      grid.append(btn);
    }
  }

  function closeEmotePicker() {
    closeDialog($('emote-dialog'));
  }

  async function toggleEmotePicker() {
    const modal = $('emote-dialog');
    if (!modal) return;
    if (modal.open) {
      closeDialog(modal);
      return;
    }
    if (!snapshot) {
      await refreshEconomy();
    }
    renderEmotePicker();
    openDialog(modal);
  }

  function findGeneralIndex(board, color) {
    if (Array.isArray(board)) {
      const idx = board.findIndex(p => p && p.color === color && p.type === 'k');
      if (idx >= 0) return idx;
    }
    return color === 'red' ? 85 : 4;
  }

  function clearBoardEmotes() {
    const layer = $('board-emote-layer');
    if (layer) layer.textContent = '';
    for (const side of ['red', 'black']) {
      if (bubbleTimers[side]) {
        clearTimeout(bubbleTimers[side]);
        bubbleTimers[side] = null;
      }
    }
  }

  function showEmoteBubble(color, emoteInput) {
    if (color !== 'red' && color !== 'black') return;
    const layer = $('board-emote-layer');
    if (!layer) return;
    if (bubbleTimers[color]) {
      clearTimeout(bubbleTimers[color]);
      bubbleTimers[color] = null;
    }
    const existing = layer.querySelector(`.board-emote-anchor[data-side="${color}"]`);
    if (existing) existing.remove();

    const idx = findGeneralIndex(getRoom()?.board, color);
    const row = Math.floor(idx / 9);
    const col = idx % 9;
    const isFlipped = Boolean(getFlipped?.());
    const dispRow = isFlipped ? 9 - row : row;
    const dispCol = isFlipped ? 8 - col : col;
    const dir = dispRow >= 5 ? 'up' : 'down';

    const anchor = document.createElement('div');
    anchor.className = 'board-emote-anchor';
    anchor.dataset.side = color;
    anchor.dataset.dir = dir;
    anchor.style.left = `${((dispCol + 0.5) / 9) * 100}%`;
    anchor.style.top = `${((dispRow + 0.5) / 10) * 100}%`;
    anchor.append(makeEmoteBubble(emoteInput, color, currentOverrides()));
    layer.append(anchor);

    bubbleTimers[color] = setTimeout(() => {
      anchor.remove();
      bubbleTimers[color] = null;
    }, 3900);
  }

  async function sendEmote(emoteId) {
    const room = getRoom();
    if (!room?.code || !room.myColor) return;
    if (Date.now() < emoteCooldownUntil) return;
    closeEmotePicker();
    try {
      const data = await request(`/api/rooms/${room.code}/emote`, {
        method: 'POST',
        body: { emoteId }
      });
      emoteCooldownUntil = Date.now() + 3500;
      clearTimeout(emoteCooldownTimer);
      emoteCooldownTimer = setTimeout(() => renderEmotePicker(), 3550);
      renderEmotePicker();
      if (data?.emote) {
        lastSeenRoomCode = room.code;
        lastSeenEmoteSeq = Math.max(lastSeenEmoteSeq, data.emote.seq || 0);
        showEmoteBubble(data.emote.color, data.emote.customUrl || data.emote.overrideUrl ? data.emote : data.emote.id);
      }
    } catch (error) {
      showToast(error.message);
    }
  }

  function onRoomUpdate(room) {
    const toggle = $('emote-toggle');
    const canEmote = Boolean(room && room.myColor);
    if (toggle) toggle.hidden = !canEmote;
    if (!canEmote) closeEmotePicker();

    if (!room) {
      lastSeenRoomCode = null;
      lastSeenEmoteSeq = 0;
      return;
    }
    if (room.code !== lastSeenRoomCode) {
      lastSeenRoomCode = room.code;
      lastSeenEmoteSeq = room.emote?.seq || 0;
      clearBoardEmotes();
      return;
    }
    if (room.emote && room.emote.seq > lastSeenEmoteSeq) {
      lastSeenEmoteSeq = room.emote.seq;
      showEmoteBubble(room.emote.color, room.emote.customUrl || room.emote.overrideUrl ? room.emote : room.emote.id);
    }
  }

  function bindEvents() {
    $('account-coins-btn')?.addEventListener('click', () => {
      closeDialog($('customize-dialog'));
      void openShop('emotes');
    });
    $('open-shop')?.addEventListener('click', () => { void openShop('emotes'); });
    $('account-checkin-btn')?.addEventListener('click', () => { void handleCheckin(); });
    $('shop-checkin-btn')?.addEventListener('click', () => { void handleCheckin(); });

    for (const tab of ['emotes', 'ledger']) {
      $(`shop-tab-${tab}`)?.addEventListener('click', () => switchTab(tab));
    }

    $('emote-toggle')?.addEventListener('click', () => { void toggleEmotePicker(); });
    $('emote-picker-shop')?.addEventListener('click', () => {
      closeEmotePicker();
      void openShop('emotes');
    });
  }

  bindEvents();

  return {
    openShop,
    refreshEconomy,
    renderSummary,
    onRoomUpdate,
    closeEmotePicker
  };
}
