import { setToolbarControl, setToolbarControlLabel } from './toolbar-control';
import { toolbarControls } from './toolbar-catalog';
import { bindScrollRoots, deepActiveElement, uniqueUIId } from '../dom-context';

export type ToolbarMenuGroup = { readonly id: string; readonly label: string; readonly icon: string; readonly items: readonly string[] };
export type ToolbarRows = readonly (readonly (readonly (string | ToolbarMenuGroup)[])[])[];
type LayoutRows = readonly (readonly (readonly string[])[])[];
type MenuGroup = { config: ToolbarMenuGroup; node: HTMLDetailsElement; summary: HTMLElement; menu: HTMLElement };
type Host = { readonly toolbar: HTMLElement; readonly surface: HTMLElement };
type Control = { id: string | undefined; node: HTMLElement; moreOnly: boolean; command: boolean };

export function fitToolbarRows(rows: LayoutRows, widths: ReadonlyMap<string, number>, available: number, summary: number, gap: number, unlisted: boolean, separator = gap): { visible: string[][][]; overflow: string[]; more: boolean } {
  const fit = (reserve: boolean) => {
    const overflow: string[] = [];
    const visible = rows.map((row, index) => {
      let used = 0, stopped = false;
      const groups: string[][] = [];
      const limit = Math.max(0, available - (reserve && index === rows.length - 1 ? summary + gap : 0));
      for (const group of row) {
        const kept: string[] = [];
        for (const id of group) {
          const width = widths.get(id); if (width === undefined) continue;
          const spacing = used ? gap + (!kept.length && groups.length ? separator : 0) : 0;
          if (stopped || used + spacing + width > limit) { stopped = true; overflow.push(id); }
          else { used += spacing + width; kept.push(id); }
        }
        if (kept.length) groups.push(kept);
      }
      return groups;
    });
    return { visible, overflow, more: reserve };
  };
  const first = fit(unlisted);
  return !unlisted && first.overflow.length ? fit(true) : first;
}

const toolbars = new WeakMap<HTMLElement, ToolbarLayout>();

export function registerToolbarControl(editor: Pick<Host, 'toolbar'>, id: string, node: HTMLElement, moreOnly = false): () => void {
  const layout = toolbars.get(editor.toolbar);
  if (!layout) { editor.toolbar.append(node); return () => node.remove(); }
  return layout.register(id, node, moreOnly);
}

export function isToolbarControlVisible(node: HTMLElement): boolean {
  if (!node.isConnected || !node.getClientRects().length) return false;
  for (let ancestor: HTMLElement | null = node; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor.hidden) return false;
    if (ancestor instanceof HTMLDetailsElement && !ancestor.open && !ancestor.querySelector(':scope > summary')?.contains(node)) return false;
  }
  return true;
}

export function focusToolbarOpener(editor: Host, opener: HTMLElement): void {
  if (!editor.toolbar.hidden) {
    if (isToolbarControlVisible(opener)) { opener.focus(); return; }
    const group = opener.closest('.wasme-menu-group')?.querySelector<HTMLElement>(':scope > summary');
    if (group && isToolbarControlVisible(group)) { group.focus(); return; }
    const summary = toolbars.get(editor.toolbar)?.summary;
    if (summary && isToolbarControlVisible(summary)) { summary.focus(); return; }
  }
  editor.surface.focus();
}

export function applyToolbarLayout(editor: Host, rows: ToolbarRows): () => void {
  const layout = toolbars.get(editor.toolbar);
  if (!layout) throw new Error('TOOLBAR_NOT_INITIALIZED');
  return layout.configure(rows);
}

export class ToolbarLayout {
  readonly more: HTMLDetailsElement;
  readonly summary: HTMLElement;
  private readonly menu: HTMLElement;
  private readonly controls: Control[] = [];
  private readonly abort = new AbortController();
  private readonly document: Document;
  private readonly win: Window;
  private rows: LayoutRows | undefined;
  private readonly configured = new Set<string>();
  private readonly groups: MenuGroup[] = [];
  private containers: HTMLElement[] = [];
  private observer: ResizeObserver | undefined;
  private mutations: MutationObserver | undefined;
  private frame = 0;
  private disposed = false;
  private widths = new Map<HTMLElement, number>();

  constructor(private readonly editor: Host, label: string, private readonly updateState: () => void) {
    this.document = editor.toolbar.ownerDocument; this.win = this.document.defaultView!;
    this.more = this.document.createElement('details'); this.more.className = 'wasme-more-tools';
    this.summary = this.document.createElement('summary'); setToolbarControl(this.summary, 'moreTools', label);
    this.menu = this.document.createElement('div'); this.menu.className = 'wasme-secondary-tools'; this.menu.setAttribute('role', 'group'); this.menu.setAttribute('aria-label', label);
    this.more.append(this.summary, this.menu); this.more.hidden = true; editor.toolbar.append(this.more);
    toolbars.set(editor.toolbar, this);
    this.more.addEventListener('toggle', () => {
      if (!this.more.open) for (const group of this.groups) if (this.menu.contains(group.node)) group.node.open = false;
      this.positionMenus();
    }, { signal: this.abort.signal });
    editor.toolbar.addEventListener('click', event => {
      const control = this.controls.find(item => item.node === event.target || item.node.contains(event.target as Node));
      if (control && !control.moreOnly && control.node.matches('button')) {
        for (const group of this.groups) if (group.menu.contains(control.node)) group.node.open = false;
        if (this.menu.contains(control.node)) this.more.open = false;
      }
    }, { signal: this.abort.signal });
    let root: Node = editor.toolbar.getRootNode();
    let childHost: Element | undefined;
    for (;;) {
      const boundary = childHost;
      root.addEventListener('pointerdown', event => {
        const path = event.composedPath();
        // 閉じた ShadowRoot の外では内部が見えないため、内側の所有者に判定を任せる。
        // Bên ngoài ShadowRoot đóng không thấy nội bộ nên để chủ sở hữu bên trong phân loại nhấp.
        if (boundary && path.includes(boundary)) return;
        for (const group of this.groups) if (group.node.open && !path.includes(group.node)) group.node.open = false;
        if (this.more.open && !path.includes(this.more)) this.more.open = false;
      }, { capture: true, signal: this.abort.signal });
      if (!(root instanceof ShadowRoot)) break;
      childHost = root.host; root = childHost.getRootNode();
    }
    this.win.addEventListener('resize', () => this.positionMenus(), { signal: this.abort.signal });
    bindScrollRoots(editor.toolbar, () => this.positionMenus(), this.abort.signal);
    this.win.visualViewport?.addEventListener('resize', () => this.positionMenus(), { signal: this.abort.signal });
    this.win.visualViewport?.addEventListener('scroll', () => this.positionMenus(), { signal: this.abort.signal });
  }

  register(id: string | undefined, node: HTMLElement, moreOnly = false, command = false): () => void {
    const known = this.controls.find(item => item.node === node);
    if (known) return () => this.remove(known);
    const control: Control = { id, node, moreOnly, command }; this.controls.push(control);
    if (moreOnly || command && this.controls.filter(item => item.command).length > 12) {
      this.menu.append(node); setToolbarControlLabel(node, false); this.more.hidden = false;
      node.classList.toggle('wasme-toolbar-panel', moreOnly);
    } else this.editor.toolbar.insertBefore(node, this.more.parentNode === this.editor.toolbar ? this.more : null);
    this.observer?.observe(node); this.schedule();
    return () => this.remove(control);
  }

  private remove(control: Control): void {
    const index = this.controls.indexOf(control); if (index < 0) return;
    this.controls.splice(index, 1); this.observer?.unobserve(control.node); this.widths.delete(control.node); control.node.remove(); this.schedule();
    if (!this.rows) this.more.hidden = !this.menu.children.length;
  }

  closeDisclosure(target: HTMLElement): boolean {
    const group = this.groups.find(item => item.node.open && item.node.contains(target)) ?? this.groups.find(item => item.node.open);
    if (group) { group.node.open = false; group.summary.focus(); return true; }
    if (this.more.open) { this.more.open = false; this.summary.focus(); return true; }
    return false;
  }

  configure(rows: ToolbarRows): () => void {
    try {
      this.rows = rows.map(row => row.map(section => section.map(item => {
        if (typeof item === 'string') { this.configured.add(item); return item; }
        for (const id of item.items) this.configured.add(id);
        const node = this.document.createElement('details'); node.className = 'wasme-menu-group'; node.dataset.toolbarGroup = item.id;
        const summary = this.document.createElement('summary'); setToolbarControl(summary, item.icon, item.label);
        const menu = this.document.createElement('div'); menu.className = 'wasme-group-tools'; menu.setAttribute('role', 'group'); menu.setAttribute('aria-label', item.label);
        menu.id = uniqueUIId(this.editor.toolbar.getRootNode() as Document | ShadowRoot, 'toolbar-group');
        summary.setAttribute('aria-controls', menu.id); node.append(summary, menu); this.editor.toolbar.append(node);
        const group = { config: item, node, summary, menu }; this.groups.push(group);
        node.addEventListener('toggle', () => {
          if (node.open) for (const other of this.groups) if (other !== group) other.node.open = false;
          this.positionMenus();
        }, { signal: this.abort.signal });
        return item.id;
      })));
      this.editor.toolbar.classList.add('wasme-toolbar-layout');
      this.containers = rows.map(() => { const row = this.document.createElement('div'); row.className = 'wasme-toolbar-row'; this.editor.toolbar.append(row); return row; });
      this.observer = new ResizeObserver(entries => {
        if (entries.some(entry => entry.target === this.editor.toolbar || entry.target === this.summary && Math.abs(entry.target.getBoundingClientRect().width - (this.widths.get(this.summary) ?? 0)) > .5 || this.containers.some(row => entry.target.parentElement === row || entry.target.parentElement?.parentElement === row && entry.target.matches('.wasme-menu-group > summary')) && entry.target !== this.more && Math.abs(entry.target.getBoundingClientRect().width - (this.widths.get(entry.target as HTMLElement) ?? 0)) > .5)) this.schedule();
      });
      this.observer.observe(this.editor.toolbar); this.observer.observe(this.summary);
      for (const control of this.controls) this.observer.observe(control.node);
      for (const group of this.groups) this.observer.observe(group.summary);
      this.mutations = new MutationObserver(records => {
        // menu の座標更新を再配置へ戻すと、WebKit のスクロールが巻き戻る。
        // Nếu cập nhật tọa độ menu lại kích hoạt bố trí, vị trí cuộn trong WebKit sẽ bị đặt lại.
        if (records.every(record => (record.target === this.menu || this.groups.some(group => record.target === group.menu)) && record.type === 'attributes' || record.target instanceof Element && record.target.closest('.wasme-tooltip'))) return;
        this.adoptHostControls(); this.schedule();
      });
      this.observeMutations();
      for (const query of ['(max-width: 480px)', '(any-pointer: coarse)']) {
        const media = this.win.matchMedia(query); media.addEventListener('change', this.schedule, { signal: this.abort.signal });
      }
      this.document.fonts?.addEventListener('loadingdone', this.schedule, { signal: this.abort.signal });
      void this.document.fonts?.ready.then(() => this.schedule());
      this.adoptHostControls(); this.place();
      return () => this.destroy();
    } catch (error) { this.destroy(); throw error; }
  }

  private observeMutations(): void {
    this.mutations?.observe(this.editor.toolbar, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'aria-label'] });
  }

  private adoptHostControls(): void {
    for (const control of [...this.controls]) if (!this.editor.toolbar.contains(control.node)) this.remove(control);
    for (const node of Array.from(this.editor.toolbar.children)) {
      if (!(node instanceof HTMLElement) || node === this.more || this.groups.some(group => group.node === node) || this.containers.includes(node) || this.controls.some(item => item.node === node) || node.classList.contains('wasme-tooltip')) continue;
      this.register(undefined, node, true);
    }
  }

  private readonly schedule = (): void => {
    if (this.disposed || !this.rows || this.frame) return;
    this.frame = this.win.requestAnimationFrame(() => { this.frame = 0; this.place(); });
  };

  private place(): void {
    if (this.disposed || !this.rows || !this.editor.toolbar.getClientRects().length) return;
    this.mutations?.disconnect();
    const scrollPositions = [this.menu, ...this.groups.map(group => group.menu)].map(menu => ({ menu, top: menu.scrollTop }));
    const focused = deepActiveElement(this.editor.toolbar.getRootNode() as Document | ShadowRoot) as HTMLElement | null;
    const focusedInMenu = focused === this.summary || !!focused && this.menu.contains(focused);
    const previouslyInMenu = new Set(Array.from(this.menu.children));
    const openGroups = new Map(this.groups.filter(group => group.node.open).map(group => [group, group.node.parentElement]));
    for (const group of this.groups) group.node.open = false;
    const selected = new Map<string, Control>();
    for (const control of this.controls) if (control.id && !control.moreOnly) selected.set(control.id, control);
    const configured = this.configured;
    const items = new Map<string, HTMLElement>();
    const childIds = new Set(this.groups.flatMap(group => [...group.config.items]));
    for (const [id, control] of selected) if (configured.has(id) && !childIds.has(id)) items.set(id, control.node);
    for (const group of this.groups) {
      const children = group.config.items.flatMap(id => selected.has(id) ? [selected.get(id)!.node] : []);
      for (const node of children) { node.classList.remove('wasme-toolbar-group-start'); setToolbarControlLabel(node, false); group.menu.append(node); }
      group.node.hidden = children.length === 0;
      if (children.length) items.set(group.config.id, group.node);
    }
    const rank = Object.values(toolbarControls).flat() as readonly string[];
    const unlisted = this.controls.filter(control => !control.id || !configured.has(control.id) || control.moreOnly || selected.get(control.id) !== control).sort((a, b) => {
      const score = (item: Control) => !item.id ? Number.MAX_SAFE_INTEGER : item.command ? this.controls.indexOf(item) : this.controls.length + (rank.indexOf(item.id) < 0 ? rank.length : rank.indexOf(item.id));
      return score(a) - score(b);
    });
    const tray = this.document.createElement('div'); tray.className = 'wasme-toolbar-measure'; this.editor.toolbar.append(tray);
    const widths = new Map<string, number>();
    for (const [id, node] of items) {
      node.classList.remove('wasme-toolbar-group-start');
      setToolbarControlLabel(node instanceof HTMLDetailsElement ? node.querySelector<HTMLElement>(':scope > summary')! : node, false);
      tray.append(node); const width = node.getBoundingClientRect().width; widths.set(id, width); this.widths.set(node, width);
      if (node instanceof HTMLDetailsElement) this.widths.set(node.querySelector<HTMLElement>(':scope > summary')!, width);
    }
    tray.append(this.more); this.more.hidden = false;
    const summaryWidth = this.summary.getBoundingClientRect().width; this.widths.set(this.summary, summaryWidth);
    const style = this.win.getComputedStyle(this.editor.toolbar);
    const gap = parseFloat(style.columnGap) || 0;
    const available = this.editor.toolbar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const placement = fitToolbarRows(this.rows, widths, available, summaryWidth, gap, unlisted.length > 0, parseFloat(style.paddingLeft) || 0);
    const restored: HTMLElement[] = [];
    placement.visible.forEach((groups, index) => {
      const row = this.containers[index]!;
      for (const [groupIndex, group] of groups.entries()) for (const [buttonIndex, id] of group.entries()) {
        const node = items.get(id)!; node.classList.toggle('wasme-toolbar-group-start', groupIndex > 0 && buttonIndex === 0);
        if (focusedInMenu && previouslyInMenu.has(node)) restored.push(node instanceof HTMLDetailsElement ? node.querySelector<HTMLElement>(':scope > summary')! : node);
        row.append(node);
      }
    });
    const overflow = placement.overflow.map(id => ({ node: items.get(id)!, moreOnly: false }));
    for (const control of [...overflow, ...unlisted]) {
      control.node.classList.remove('wasme-toolbar-group-start');
      if (!control.moreOnly) setToolbarControlLabel(control.node instanceof HTMLDetailsElement ? control.node.querySelector<HTMLElement>(':scope > summary')! : control.node, false);
      this.menu.append(control.node);
    }
    this.containers.at(-1)!.append(this.more); this.more.hidden = !placement.more;
    if (!placement.more) this.more.open = false;
    tray.remove();
    for (const [group, parent] of openGroups) if (group.node.parentElement === parent && isToolbarControlVisible(group.summary)) group.node.open = true;
    for (const { menu, top } of scrollPositions) menu.scrollTop = top;
    this.updateState();
    if (focused && this.editor.toolbar.contains(focused)) {
      if (focused === this.summary && !placement.more) {
        const enabled = (nodes: HTMLElement[]) => nodes.find(node => node.matches('button:not(:disabled), summary') && isToolbarControlVisible(node));
        (enabled(restored) ?? enabled(this.containers.flatMap(row => Array.from(row.querySelectorAll<HTMLElement>('button, summary')))) ?? this.editor.surface).focus();
      } else focusToolbarOpener(this.editor, focused);
    }
    this.positionMenus();
    this.observeMutations();
  }

  private positionMenus(): void {
    if (this.more.open && !this.more.hidden) this.positionMenu(this.more, this.summary, this.menu);
    for (const group of this.groups) if (group.node.open) this.positionMenu(group.node, group.summary, group.menu);
  }

  private positionMenu(details: HTMLDetailsElement, summary: HTMLElement, menu: HTMLElement): void {
    if (!isToolbarControlVisible(summary)) { details.open = false; return; }
    const anchor = summary.getBoundingClientRect();
    const viewport = this.win.visualViewport;
    const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0;
    const width = viewport?.width ?? this.win.innerWidth, height = viewport?.height ?? this.win.innerHeight;
    let clipLeft = left, clipTop = top, clipRight = left + width, clipBottom = top + height;
    for (let node: HTMLElement | null = summary.parentElement; node;) {
      const style = this.win.getComputedStyle(node), box = node.getBoundingClientRect();
      if (/auto|scroll|hidden|clip/.test(style.overflowX)) { clipLeft = Math.max(clipLeft, box.left); clipRight = Math.min(clipRight, box.right); }
      if (/auto|scroll|hidden|clip/.test(style.overflowY)) { clipTop = Math.max(clipTop, box.top); clipBottom = Math.min(clipBottom, box.bottom); }
      if (style.position === 'fixed') break;
      const root = node.getRootNode();
      node = node.parentElement ?? (root instanceof ShadowRoot ? root.host as HTMLElement : null);
    }
    if (anchor.bottom <= clipTop || anchor.top >= clipBottom || anchor.right <= clipLeft || anchor.left >= clipRight) { details.open = false; return; }
    const belowAnchor = Math.max(top + 4, anchor.bottom + 4), aboveAnchor = Math.min(top + height - 4, anchor.top - 4);
    const below = Math.max(0, top + height - 4 - belowAnchor), above = Math.max(0, aboveAnchor - top - 4);
    const scrollTop = menu.scrollTop;
    menu.style.setProperty('--wasme-default-menu-columns', String(Math.max(1, Math.min(details === this.more ? 6 : 4, menu.childElementCount))));
    menu.style.width = '';
    const style = this.win.getComputedStyle(menu);
    const gutter = Math.max(0, menu.offsetWidth - menu.clientWidth - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth));
    const menuWidth = Math.max(0, Math.min(menu.getBoundingClientRect().width + gutter, width - 8));
    menu.style.position = 'fixed'; menu.style.insetInline = 'auto'; menu.style.width = `${menuWidth}px`;
    const upward = below < Math.min(240, menu.scrollHeight) && above > below;
    const start = this.editor.toolbar.matches(':dir(rtl)') ? anchor.right - menuWidth : anchor.left;
    menu.style.left = `${Math.max(left + 4, Math.min(start, left + width - menuWidth - 4))}px`;
    menu.style.maxHeight = `${upward ? above : below}px`;
    menu.style.top = upward ? 'auto' : `${belowAnchor}px`;
    menu.style.bottom = upward ? `${this.win.innerHeight - aboveAnchor}px` : 'auto';
    menu.scrollTop = scrollTop;
  }

  destroy(): void {
    if (this.disposed) return;
    this.disposed = true; this.abort.abort(); this.observer?.disconnect(); this.mutations?.disconnect();
    if (this.frame) this.win.cancelAnimationFrame(this.frame);
    this.frame = 0; toolbars.delete(this.editor.toolbar);
    for (const group of this.groups) { group.node.open = false; group.node.remove(); }
    this.groups.length = 0; this.configured.clear();
  }
}
