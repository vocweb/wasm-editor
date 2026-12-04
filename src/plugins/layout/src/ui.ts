import type { Editor } from '../../../browser/src/editor';
import { bindToolbarTooltip, setToolbarControl } from '../../../browser/src/ui/toolbar-control';
import { toolbarControls } from '../../../browser/src/ui/toolbar-catalog';
import { focusToolbarOpener, registerToolbarControl } from '../../../browser/src/ui/toolbar-layout';
import { createContentView } from '../../../browser/src/content-view';
import { enhanceContentLinks } from '../../../browser/src/content/mount';
import { documentNodeViews } from '../../document/src/view';
import { pageDimensions, type PageSettings } from './index';
import { ownsFocus } from '../../../browser/src/dom-context';

export function mountLayout(editor: Editor, initial: PageSettings): () => void {
  const doc = editor.element.ownerDocument, win = doc.defaultView!;
  const lifetime = new AbortController();
  let closeActive: (() => void) | undefined;
  let disposed = false;
  const opener = doc.createElement('button'); opener.type = 'button'; setToolbarControl(opener, 'pageLayout', 'Page layout and print'); opener.classList.add('wasme-toolbar-group-start');
  opener.setAttribute('aria-haspopup', 'dialog');
  opener.addEventListener('mousedown', event => event.preventDefault(), { signal: lifetime.signal });
  opener.addEventListener('click', () => {
    if (closeActive || disposed) return;
    const session = new AbortController();
    const dialog = doc.createElement('dialog'); dialog.className = 'wasme-dialog wasme-layout-dialog'; dialog.setAttribute('aria-label', 'Page layout and print');
    const heading = doc.createElement('h2'); heading.textContent = 'Page layout and print';
    const controls = doc.createElement('div'); controls.className = 'wasme-layout-controls';
    const select = (label: string, values: readonly string[], value: string) => {
      const wrapper = doc.createElement('label'); wrapper.textContent = label;
      const input = doc.createElement('select'); input.setAttribute('aria-label', label);
      for (const item of values) { const option = doc.createElement('option'); option.value = item; option.textContent = item; input.append(option); }
      input.value = value; wrapper.append(input); controls.append(wrapper); return input;
    };
    const paper = select('Paper size', ['A4', 'Letter'], initial.paper);
    const orientation = select('Orientation', ['portrait', 'landscape'], initial.orientation);
    const marginLabel = doc.createElement('label'); marginLabel.textContent = 'Margin (mm)';
    const margin = doc.createElement('input'); margin.type = 'number'; margin.min = '0'; margin.max = '50'; margin.step = '1'; margin.value = String(initial.margin); margin.setAttribute('aria-label', 'Margin (mm)'); marginLabel.append(margin); controls.append(marginLabel);
    const status = doc.createElement('p'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    const error = doc.createElement('p'); error.setAttribute('role', 'alert');
    const frame = doc.createElement('iframe'); frame.title = 'Print preview'; frame.className = 'wasme-print-frame';
    frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
    const actions = doc.createElement('div'); actions.className = 'wasme-dialog-actions';
    const button = (name: string, label: string, action: () => void) => { const item = doc.createElement('button'); item.type = 'button'; setToolbarControl(item, name, label, true); item.addEventListener('click', action, { signal: session.signal }); actions.append(item); return item; };
    let viewer: { ui: HTMLElement; surface: HTMLElement; destroy(): void } | undefined, generation = 0, current = 1, total = 1, stride = 1, pending = 0, stale = true;
    let resize: ResizeObserver | undefined;
    let stylesheet: CSSStyleSheet | undefined;
    let contentStylesheet: CSSStyleSheet | undefined;
    let previewAbort: AbortController | undefined;
    session.signal.addEventListener('abort', () => previewAbort?.abort(), { once: true });
    let styled = false;
    const previous = button('previousPage', 'Previous page', () => go(current - 1));
    const next = button('nextPage', 'Next page', () => go(current + 1));
    const settings = (): PageSettings => ({ paper: paper.value as PageSettings['paper'], orientation: orientation.value as PageSettings['orientation'], margin: Number(margin.value) });
    const go = (page: number) => {
      current = Math.max(1, Math.min(total, page)); frame.contentWindow?.scrollTo({ left: (current - 1) * stride, top: 0 });
      status.textContent = stale ? 'Document changed. Refresh preview before printing.' : `Page ${current} of ${total}`; previous.disabled = current === 1; next.disabled = current === total;
    };
    const measure = () => {
      pending = 0;
      const root = viewer?.surface.querySelector<HTMLElement>('[data-we-node="doc"]');
      if (!root) return;
      const breaks = Array.from(root.querySelectorAll<HTMLElement>('[data-we-node="page_break"]'));
      for (const node of breaks) node.style.height = '0px';
      // 明示改ページは空き高で表し、column break 非対応の engine でも同じ位置で分割する。
      // Biểu diễn ngắt trang bằng khoảng trống còn lại để engine chưa hỗ trợ column break vẫn phân trang đúng vị trí.
      for (const node of breaks) node.style.height = `${Math.max(0, root.getBoundingClientRect().height - (node.getBoundingClientRect().top - root.getBoundingClientRect().top))}px`;
      stride = root.clientWidth + 32;
      total = Math.max(1, Math.ceil((root.scrollWidth + 32) / stride)); go(current);
    };
    const schedule = () => { if (!pending) pending = win.requestAnimationFrame(measure); };
    const configure = () => {
      const dimensions = pageDimensions(settings());
      if (!dimensions.ok || margin.value === '') { error.textContent = 'Use A4 or Letter, portrait or landscape, and a margin from 0 to 50 mm.'; print.disabled = true; return false; }
      error.textContent = ''; const document = frame.contentDocument; if (!document) return false;
      if (!stylesheet) { stylesheet = new document.defaultView!.CSSStyleSheet(); document.adoptedStyleSheets = [...document.adoptedStyleSheets, stylesheet]; }
      const { contentWidth, contentHeight } = dimensions.value;
      stylesheet.replaceSync(`html{background:#eef0f3}body{margin:16px}@page{size:${settings().paper} ${settings().orientation};margin:${settings().margin}mm}@media print{html,body{background:white;margin:0}}`);
      if (viewer) {
        const root = viewer.ui.getRootNode() as ShadowRoot;
        if (!contentStylesheet) contentStylesheet = new document.defaultView!.CSSStyleSheet();
        if (!root.adoptedStyleSheets.includes(contentStylesheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, contentStylesheet];
        contentStylesheet.replaceSync(`.wasme-viewer{border:0;border-radius:0;overflow:visible}.wasme-surface{padding:0;max-height:none;min-height:0;overflow:visible}.wasme-content{width:${contentWidth}mm;height:${contentHeight}mm;max-width:none;overflow:visible;column-width:${contentWidth}mm;column-gap:32px;column-fill:auto}.wasme-content h1,.wasme-content h2,.wasme-content h3{break-after:avoid}[data-we-node="page_break"]{break-after:auto!important;border:0;height:0;margin:0}@media print{.wasme-content{width:auto;height:auto;columns:auto;background:transparent}[data-we-node="page_break"]{height:0!important;break-after:page!important}}`);
      }
      print.disabled = !styled || !viewer || stale; if (styled) schedule(); return true;
    };
    const refresh = async () => {
      if (!configure()) return;
      const html = editor.getHTML(), schema = editor.getSchema();
      const theme = editor.surface.querySelector<HTMLElement>('.wasme-content')?.dataset.wasmeTheme;
      if (!html.ok || !schema.ok) { error.textContent = !html.ok ? html.error.message : !schema.ok ? schema.error.message : ''; return; }
      const token = ++generation; previewAbort?.abort(); previewAbort = new AbortController();
      const previewSignal = previewAbort.signal;
      viewer?.destroy(); viewer = undefined; styled = false; print.disabled = true;
      const target = doc.createElement('div');
      // sandbox 内の link callback に依存せず、iframe の load 後に最終 stylesheet を検証する。
      // Kiểm stylesheet đích sau load của iframe, không phụ thuộc callback link bên trong sandbox.
      target.hidden = true; dialog.append(target);
      const rendered = await createContentView({ element: target, html: html.value.content, schema: JSON.stringify(schema.value), stylesheets: editor.stylesheets, ...(theme ? { theme } : {}), plugins: [{ id: 'document-preview', nodeViews: documentNodeViews }], signal: previewSignal, label: 'Print document' });
      if (session.signal.aborted || token !== generation) { if (rendered.ok) rendered.value.destroy(); target.remove(); return; }
      if (!rendered.ok) { target.remove(); error.textContent = rendered.error.code; return; }
      const markup = (rendered.value.ui.getRootNode() as ShadowRoot).innerHTML;
      rendered.value.destroy(); target.remove();
      await new Promise<void>(resolve => {
        const loaded = () => { previewSignal.removeEventListener('abort', loaded); resolve(); };
        frame.addEventListener('load', loaded, { once: true, signal: previewSignal });
        previewSignal.addEventListener('abort', loaded, { once: true });
        frame.srcdoc = `<!doctype html><html><body><div class="wasme-host"><template shadowrootmode="open">${markup}</template></div></body></html>`;
      });
      if (session.signal.aborted || token !== generation) return;
      const document = frame.contentDocument!, root = document.querySelector('.wasme-host')!.shadowRoot!;
      const failedCSS = (document.defaultView!.performance.getEntriesByType('resource') as PerformanceResourceTiming[]).some(entry =>
        entry.initiatorType === 'link' && entry.responseStatus >= 400);
      if (failedCSS || Array.from(root.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')).some(link => !link.sheet)) {
        error.textContent = 'CSS_LOAD_FAILED'; return;
      }
      const ui = root.querySelector<HTMLElement>('.wasme-viewer')!, surface = root.querySelector<HTMLElement>('.wasme-surface')!;
      viewer = { ui, surface, destroy: enhanceContentLinks(root) };
      stylesheet = undefined; contentStylesheet = undefined;
      await document.fonts.ready;
      await Promise.all(Array.from(surface.querySelectorAll('img'), image => image.decode().catch(() => {})));
      if (session.signal.aborted || token !== generation) return;
      styled = true; stale = false; current = 1; configure();
      resize?.disconnect(); resize = new ResizeObserver(schedule); resize.observe(viewer.ui);
      surface.addEventListener('load', schedule, { capture: true, signal: previewSignal });
    };
    button('refreshPreview', 'Refresh preview', () => { void refresh(); });
    const print = button('printDocument', 'Print document', () => { if (configure() && styled && viewer && !stale) { frame.contentWindow?.focus(); frame.contentWindow?.print(); } }); print.classList.add('wasme-primary-action'); print.disabled = true;
    const unsubscribe = editor.on('documentChange', () => { generation++; stale = true; status.textContent = 'Document changed. Refresh preview before printing.'; print.disabled = true; });
    const close = () => { const restoreFocus = !disposed && ownsFocus(dialog); generation++; session.abort(); unsubscribe(); resize?.disconnect(); if (pending) win.cancelAnimationFrame(pending); viewer?.destroy(); dialog.close(); dialog.remove(); closeActive = undefined; if (restoreFocus) focusToolbarOpener(editor, opener); };
    button('close', 'Close', close); closeActive = close;
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); }, { signal: session.signal });
    for (const input of [paper, orientation, margin]) input.addEventListener('change', configure, { signal: session.signal });
    dialog.append(heading, controls, status, error, frame, actions); editor.ui.append(dialog); bindToolbarTooltip(dialog, session.signal); dialog.showModal();
    void refresh();
  }, { signal: lifetime.signal });
  const unregister = registerToolbarControl(editor, toolbarControls.layout[0], opener);
  const minimap = doc.createElement('details'); minimap.className = 'wasme-minimap';
  const summary = doc.createElement('summary'); summary.textContent = 'Document minimap';
  const navigation = doc.createElement('nav'); navigation.setAttribute('aria-label', 'Document minimap'); minimap.append(summary, navigation); editor.ui.append(minimap);
  let pending = 0, rebuild = true; const dirty = new Set<number>(); const entries = new Map<Element, HTMLButtonElement>();
  const update = () => {
    pending = 0; if (!minimap.open) return;
    const root = editor.surface.querySelector('[data-we-node]'); if (!root) return;
    const children = Array.from(root.children);
    if (rebuild) { for (const [node, button] of entries) if (node.parentElement !== root) { button.remove(); entries.delete(node); } }
    children.forEach((node, index) => {
      if (!rebuild && !dirty.has(index)) return;
      let item = entries.get(node);
      if (!item) { item = doc.createElement('button'); item.type = 'button'; item.addEventListener('click', () => node.scrollIntoView({ block: 'center', behavior: 'instant' }), { signal: lifetime.signal }); entries.set(node, item); }
      item.textContent = `${index + 1}. ${(node.textContent || node.getAttribute('data-we-node') || '').slice(0, 80)}`;
      if (rebuild) navigation.append(item);
    });
    dirty.clear(); rebuild = false;
  };
  const schedule = () => { if (minimap.open && !pending) pending = win.requestAnimationFrame(update); };
  minimap.addEventListener('toggle', schedule, { signal: lifetime.signal });
  const unsubscribe = editor.on('documentChange', event => { for (const delta of event.deltas) { if (delta.type === 'selection') continue; if (delta.path.length === 0 || delta.type === 'children') rebuild = true; else dirty.add(delta.path[0]!); } schedule(); });
  return () => { disposed = true; lifetime.abort(); closeActive?.(); unsubscribe(); if (pending) win.cancelAnimationFrame(pending); unregister(); opener.remove(); minimap.remove(); };
}
