import { setToolbarControl, setToolbarControlLabel } from './toolbar-control';
import { toolbarControls } from './toolbar-catalog';

export type ToolbarRows = readonly (readonly (readonly string[])[])[];
type Host = { readonly toolbar: HTMLElement; readonly surface: HTMLElement };
type Control = { id: string | undefined; node: HTMLElement; moreOnly: boolean; command: boolean };

export function fitToolbarRows(rows: ToolbarRows, widths: ReadonlyMap<string, number>, available: number, summary: number, gap: number, unlisted: boolean, separator = gap): { visible: string[][][]; overflow: string[]; more: boolean } {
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

export function focusToolbarOpener(editor: Host, opener: HTMLElement): void {
  if (!editor.toolbar.hidden && opener.isConnected && opener.getClientRects().length) opener.focus();
  else {
    const summary = toolbars.get(editor.toolbar)?.summary;
    if (!editor.toolbar.hidden && summary?.getClientRects().length) summary.focus();
    else editor.surface.focus();
  }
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
  private rows: ToolbarRows | undefined;
  private containers: HTMLElement[] = [];
  private observer: ResizeObserver | undefined;
  private mutations: MutationObserver | undefined;
  private frame = 0;
  private disposed = false;
  private widths = new Map<HTMLElement, number>();

  constructor(private readonly editor: Host, label: string, private readonly updateState: () => void) {
    this.document = editor.toolbar.ownerDocument; this.win = this.document.defaultView!;
    this.more = this.document.createElement('details'); this.more.className = 'we-more-tools';
    this.summary = this.document.createElement('summary'); setToolbarControl(this.summary, 'moreTools', label);
    this.menu = this.document.createElement('div'); this.menu.className = 'we-secondary-tools'; this.menu.setAttribute('role', 'group'); this.menu.setAttribute('aria-label', label);
    this.more.append(this.summary, this.menu); this.more.hidden = true; editor.toolbar.append(this.more);
    toolbars.set(editor.toolbar, this);
    this.more.addEventListener('toggle', () => this.positionMenu(), { signal: this.abort.signal });
    this.menu.addEventListener('click', event => {
      const control = this.controls.find(item => item.node === event.target || item.node.contains(event.target as Node));
      if (control && !control.moreOnly && control.node.matches('button')) this.more.open = false;
    }, { signal: this.abort.signal });
    this.win.addEventListener('resize', () => this.positionMenu(), { signal: this.abort.signal });
    this.document.addEventListener('scroll', () => this.positionMenu(), { capture: true, signal: this.abort.signal });
    this.win.visualViewport?.addEventListener('resize', () => this.positionMenu(), { signal: this.abort.signal });
    this.win.visualViewport?.addEventListener('scroll', () => this.positionMenu(), { signal: this.abort.signal });
  }

  register(id: string | undefined, node: HTMLElement, moreOnly = false, command = false): () => void {
    const known = this.controls.find(item => item.node === node);
    if (known) return () => this.remove(known);
    const control: Control = { id, node, moreOnly, command }; this.controls.push(control);
    if (moreOnly || command && this.controls.filter(item => item.command).length > 12) {
      this.menu.append(node); setToolbarControlLabel(node, true); this.more.hidden = false;
      node.classList.toggle('we-toolbar-panel', moreOnly);
    } else this.editor.toolbar.insertBefore(node, this.more.parentNode === this.editor.toolbar ? this.more : null);
    this.observer?.observe(node); this.schedule();
    return () => this.remove(control);
  }

  private remove(control: Control): void {
    const index = this.controls.indexOf(control); if (index < 0) return;
    this.controls.splice(index, 1); this.observer?.unobserve(control.node); this.widths.delete(control.node); control.node.remove(); this.schedule();
    if (!this.rows) this.more.hidden = !this.menu.children.length;
  }

  configure(rows: ToolbarRows): () => void {
    this.rows = rows;
    try {
      this.editor.toolbar.classList.add('we-toolbar-layout');
      this.containers = rows.map(() => { const row = this.document.createElement('div'); row.className = 'we-toolbar-row'; this.editor.toolbar.append(row); return row; });
      this.observer = new ResizeObserver(entries => {
        if (entries.some(entry => entry.target === this.editor.toolbar || entry.target === this.summary && Math.abs(entry.target.getBoundingClientRect().width - (this.widths.get(this.summary) ?? 0)) > .5 || this.containers.some(row => row.contains(entry.target)) && entry.target !== this.more && Math.abs(entry.target.getBoundingClientRect().width - (this.widths.get(entry.target as HTMLElement) ?? 0)) > .5)) this.schedule();
      });
      this.observer.observe(this.editor.toolbar); this.observer.observe(this.summary);
      for (const control of this.controls) this.observer.observe(control.node);
      this.mutations = new MutationObserver(records => {
        // menu の座標更新を再配置へ戻すと、WebKit のスクロールが巻き戻る。
        // Nếu cập nhật tọa độ menu lại kích hoạt bố trí, vị trí cuộn trong WebKit sẽ bị đặt lại.
        if (records.every(record => record.target === this.menu && record.type === 'attributes' || record.target instanceof Element && record.target.closest('.we-tooltip'))) return;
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
      if (!(node instanceof HTMLElement) || node === this.more || this.containers.includes(node) || this.controls.some(item => item.node === node) || node.classList.contains('we-tooltip')) continue;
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
    const scrollTop = this.menu.scrollTop;
    const focused = this.document.activeElement as HTMLElement | null;
    const focusedInMenu = focused === this.summary || !!focused && this.menu.contains(focused);
    const previouslyInMenu = new Set(this.controls.filter(control => this.menu.contains(control.node)).map(control => control.node));
    const selected = new Map<string, Control>();
    for (const control of this.controls) if (control.id && !control.moreOnly) selected.set(control.id, control);
    const configured = new Set(this.rows.flat(2));
    const rank = Object.values(toolbarControls).flat() as readonly string[];
    const unlisted = this.controls.filter(control => !control.id || !configured.has(control.id) || control.moreOnly || selected.get(control.id) !== control).sort((a, b) => {
      const score = (item: Control) => !item.id ? Number.MAX_SAFE_INTEGER : item.command ? this.controls.indexOf(item) : this.controls.length + (rank.indexOf(item.id) < 0 ? rank.length : rank.indexOf(item.id));
      return score(a) - score(b);
    });
    const tray = this.document.createElement('div'); tray.className = 'we-toolbar-measure'; this.editor.toolbar.append(tray);
    const widths = new Map<string, number>();
    for (const [id, control] of selected) {
      if (!configured.has(id)) continue;
      control.node.classList.remove('we-toolbar-group-start'); setToolbarControlLabel(control.node, false);
      tray.append(control.node); const width = control.node.getBoundingClientRect().width; widths.set(id, width); this.widths.set(control.node, width);
    }
    tray.append(this.more); this.more.hidden = false;
    const summaryWidth = this.summary.getBoundingClientRect().width; this.widths.set(this.summary, summaryWidth);
    const style = this.win.getComputedStyle(this.editor.toolbar);
    const gap = parseFloat(style.columnGap) || 0;
    const available = this.editor.toolbar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const placement = fitToolbarRows(this.rows, widths, available, summaryWidth, gap, unlisted.length > 0, parseFloat(style.getPropertyValue('--we-space-1')) || 0);
    const restored: HTMLElement[] = [];
    placement.visible.forEach((groups, index) => {
      const row = this.containers[index]!;
      for (const [groupIndex, group] of groups.entries()) for (const [buttonIndex, id] of group.entries()) {
        const control = selected.get(id)!; control.node.classList.toggle('we-toolbar-group-start', groupIndex > 0 && buttonIndex === 0);
        if (focusedInMenu && previouslyInMenu.has(control.node)) restored.push(control.node);
        row.append(control.node);
      }
    });
    const overflow = placement.overflow.map(id => selected.get(id)!);
    for (const control of [...overflow, ...unlisted]) {
      control.node.classList.remove('we-toolbar-group-start');
      if (!control.moreOnly) setToolbarControlLabel(control.node, true);
      this.menu.append(control.node);
    }
    this.containers.at(-1)!.append(this.more); this.more.hidden = !placement.more;
    if (!placement.more) this.more.open = false;
    tray.remove();
    this.menu.scrollTop = scrollTop;
    this.updateState();
    if (focused && this.editor.toolbar.contains(focused)) {
      if (focused === this.summary && !placement.more) {
        const enabled = (nodes: HTMLElement[]) => nodes.find(node => node.matches('button:not(:disabled), summary') && node.getClientRects().length);
        (enabled(restored) ?? enabled(this.containers.flatMap(row => Array.from(row.querySelectorAll<HTMLElement>('button')))) ?? this.editor.surface).focus();
      } else if (this.menu.contains(focused) && !this.more.open) this.summary.focus();
      else if (focused.getClientRects().length) focused.focus({ preventScroll: true });
    }
    this.positionMenu();
    this.observeMutations();
  }

  private positionMenu(): void {
    if (!this.more.open || this.more.hidden) return;
    const anchor = this.summary.getBoundingClientRect(), toolbar = this.editor.toolbar.getBoundingClientRect();
    const viewport = this.win.visualViewport;
    const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0;
    const width = viewport?.width ?? this.win.innerWidth, height = viewport?.height ?? this.win.innerHeight;
    if (anchor.bottom <= top || anchor.top >= top + height) { this.more.open = false; return; }
    const belowAnchor = Math.max(top + 4, anchor.bottom + 4), aboveAnchor = Math.min(top + height - 4, anchor.top - 4);
    const below = Math.max(0, top + height - 4 - belowAnchor), above = Math.max(0, aboveAnchor - top - 4);
    const upward = below < Math.min(240, this.menu.scrollHeight) && above > below;
    this.menu.style.position = 'fixed'; this.menu.style.insetInline = 'auto';
    this.menu.style.width = `${Math.min(toolbar.width - 8, width - 8)}px`;
    this.menu.style.left = `${Math.max(left + 4, Math.min(toolbar.left + 4, left + width - Math.min(toolbar.width - 8, width - 8) - 4))}px`;
    this.menu.style.maxHeight = `${upward ? above : below}px`;
    this.menu.style.top = upward ? 'auto' : `${belowAnchor}px`;
    this.menu.style.bottom = upward ? `${this.win.innerHeight - aboveAnchor}px` : 'auto';
  }

  destroy(): void {
    if (this.disposed) return;
    this.disposed = true; this.abort.abort(); this.observer?.disconnect(); this.mutations?.disconnect();
    if (this.frame) this.win.cancelAnimationFrame(this.frame);
    this.frame = 0; toolbars.delete(this.editor.toolbar);
  }
}
