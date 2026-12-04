import { colorPalette, normalizeColorValue } from './color-palette';
import { uniqueUIId } from '../dom-context';

const colorNames = new Map(colorPalette.map(color => [color.value, color.name]));

// 色の選択を dialog の確定から分離し、検索や初期 focus で文書を変更しない。
// Tách chọn màu khỏi xác nhận dialog để tìm kiếm và focus ban đầu không thay đổi tài liệu.
export function createColorPicker(
  document: Document,
  options: readonly string[],
  initialValue: string,
  label: string,
  signal: AbortSignal,
  root: Document | ShadowRoot,
): { element: HTMLElement; readonly value: string; focus(): void; refreshIds(): void } {
  let id = uniqueUIId(root, 'color-picker', ['-status', '-list', '-hint', ...options.map((_, index) => `-option-${index}`)]);
  const element = document.createElement('div'); element.className = 'wasme-color-picker';
  const searchLabel = document.createElement('label'); searchLabel.textContent = 'Search colors by name or hex';
  const search = document.createElement('input'); search.type = 'search'; search.autocomplete = 'off';
  search.className = 'wasme-color-search'; search.setAttribute('aria-label', `Search ${label} by name or hex`);
  searchLabel.append(search);
  const status = document.createElement('p'); status.id = `${id}-status`; status.className = 'wasme-color-status';
  status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); status.setAttribute('aria-atomic', 'true');
  const list = document.createElement('div'); list.id = `${id}-list`; list.className = 'wasme-color-list';
  list.tabIndex = 0; list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', label);
  list.setAttribute('aria-describedby', status.id);
  search.setAttribute('aria-controls', list.id);
  const hint = document.createElement('p'); hint.id = `${id}-hint`; hint.className = 'wasme-color-hint';
  hint.textContent = 'Use arrow keys to choose a color. Apply confirms; Cancel keeps the current color.';
  list.setAttribute('aria-describedby', `${status.id} ${hint.id}`);
  let value = normalizeColorValue(initialValue);
  const rows = options.map((option, index) => {
    const normalized = normalizeColorValue(option);
    const transparent = normalized === 'transparent';
    const name = transparent ? 'Transparent' : colorNames.get(normalized) ?? option;
    const hex = transparent ? '#00000000' : normalized.toUpperCase();
    const row = document.createElement('div'); row.id = `${id}-option-${index}`;
    row.className = 'wasme-color-option'; row.setAttribute('role', 'option');
    row.setAttribute('aria-label', `${name} (${hex})`); row.setAttribute('aria-selected', String(normalized === value));
    row.dataset.colorIndex = String(index);
    const swatch = document.createElement('span'); swatch.className = 'wasme-color-swatch';
    swatch.setAttribute('aria-hidden', 'true');
    if (transparent) swatch.classList.add('wasme-color-swatch-transparent');
    else swatch.style.backgroundColor = normalized;
    const text = document.createElement('span'); text.className = 'wasme-color-text';
    const title = document.createElement('span'); title.textContent = name;
    const code = document.createElement('span'); code.className = 'wasme-color-hex'; code.textContent = ` (${hex})`;
    text.append(title, code);
    const selected = document.createElement('span'); selected.className = 'wasme-color-check';
    selected.setAttribute('aria-hidden', 'true'); selected.textContent = '✓';
    row.append(swatch, text, selected); list.append(row);
    return { row, value: normalized, query: `${name} ${hex} ${option}`.toLowerCase() };
  });
  let visible = rows;
  let active = rows.find(row => row.value === value) ?? rows[0];

  function revealActive(): void {
    if (!active) return;
    const top = active.row.offsetTop;
    const bottom = top + active.row.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }

  function updateActive(): void {
    for (const entry of rows) entry.row.classList.toggle('wasme-color-active', entry === active);
    if (active) list.setAttribute('aria-activedescendant', active.row.id);
    else list.removeAttribute('aria-activedescendant');
  }

  function select(entry: (typeof rows)[number]): void {
    const previous = rows.find(row => row.value === value);
    previous?.row.setAttribute('aria-selected', 'false');
    value = entry.value; active = entry;
    entry.row.setAttribute('aria-selected', 'true');
    updateActive(); revealActive();
  }

  function move(key: string): void {
    if (!visible.length) return;
    const current = active ? visible.indexOf(active) : -1;
    const index = key === 'Home' ? 0 : key === 'End' ? visible.length - 1
      : key === 'ArrowDown' ? Math.min(current + 1, visible.length - 1) : Math.max(current - 1, 0);
    const entry = visible[index];
    if (entry) select(entry);
  }

  search.addEventListener('input', () => {
    const query = search.value.trim().toLowerCase();
    visible = rows.filter(entry => {
      const matches = entry.query.includes(query); entry.row.hidden = !matches; return matches;
    });
    active = visible.find(entry => entry.value === value) ?? visible[0];
    updateActive(); list.scrollTop = 0;
    status.textContent = visible.length ? `${visible.length} of ${rows.length} colors` : 'No colors match your search.';
  }, { signal });
  search.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Enter') event.preventDefault();
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault(); event.stopPropagation();
    list.focus({ preventScroll: true });
    if (active) select(active);
  }, { signal });
  list.addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault(); event.stopPropagation(); move(event.key);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault(); event.stopPropagation();
      if (active) select(active);
    }
  }, { signal });
  list.addEventListener('click', event => {
    const row = (event.target as Element).closest<HTMLElement>('[data-color-index]');
    if (!row || !list.contains(row)) return;
    const entry = rows[Number(row.dataset.colorIndex)];
    if (!entry || entry.row.hidden) return;
    list.focus({ preventScroll: true }); select(entry);
  }, { signal });
  list.addEventListener('focus', revealActive, { signal });
  updateActive(); status.textContent = `${rows.length} colors`;
  element.append(searchLabel, status, list, hint);
  const parts = new Set<HTMLElement>([status, list, hint, ...rows.map(entry => entry.row)]);
  let ids = new Set(Array.from(parts, part => part.id));
  const refreshIds = () => {
    let collision = false;
    for (const node of root.querySelectorAll<HTMLElement>('[id]')) if (!parts.has(node) && ids.has(node.id)) { collision = true; break; }
    if (!collision) return;
    id = uniqueUIId(root, 'color-picker', ['-status', '-list', '-hint', ...rows.map((_, index) => `-option-${index}`)]);
    status.id = `${id}-status`; list.id = `${id}-list`; hint.id = `${id}-hint`;
    rows.forEach((entry, index) => { entry.row.id = `${id}-option-${index}`; });
    search.setAttribute('aria-controls', list.id);
    list.setAttribute('aria-describedby', `${status.id} ${hint.id}`);
    ids = new Set(Array.from(parts, part => part.id));
    updateActive();
  };
  return {
    element,
    refreshIds,
    get value() { return value; },
    focus() { list.focus({ preventScroll: true }); revealActive(); },
  };
}
