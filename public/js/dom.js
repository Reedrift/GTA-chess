export const $ = (id) => document.getElementById(id);
export const side = (color) => color === 'red' ? '红方' : '黑方';
export const other = (color) => color === 'red' ? 'black' : 'red';
export const svgNS = 'http://www.w3.org/2000/svg';

const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'grapheme' }) : null;
export const glyphCount = (value) => segmenter ? Array.from(segmenter.segment(value)).length : Array.from(value).length;

let toastTimer;

export function setText(id, text) {
  const el = $(id);
  if (el && el.textContent !== text) el.textContent = text;
  if (el && /-(error|message)$/.test(id)) el.hidden = !text;
}

export function notify(message) {
  const el = $('toast');
  if (!el) return;
  clearTimeout(toastTimer);
  el.textContent = message;
  el.hidden = false;
  el.classList.add('visible');
  toastTimer = setTimeout(() => {
    el.hidden = true;
    el.classList.remove('visible');
  }, 4300);
}

export function dialog(id) {
  const target = $(id);
  for (const el of document.querySelectorAll('dialog[open]')) {
    if (el !== target) el.close();
  }
  if (!target.open) target.showModal();
}

export function audioElement(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  if (tag === 'button') node.type = 'button';
  return node;
}

export function focusHeading(section) {
  $(`${section}-heading`)?.focus({ preventScroll: true });
}
