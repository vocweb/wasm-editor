import type { Editor } from '../../../browser/src/editor';
import { bindToolbarTooltip, setToolbarControl } from '../../../browser/src/ui/toolbar-control';
import { toolbarControls } from '../../../browser/src/ui/toolbar-catalog';
import { focusToolbarOpener, registerToolbarControl } from '../../../browser/src/ui/toolbar-layout';
import type { Result } from '../../../browser/src/api/types';
import type { Asset, AssetManager, AssetOptions, AssetTransform } from './contract';
import { ownsFocus } from '../../../browser/src/dom-context';

export function mountAssetManager(editor: Editor, manager: AssetManager): () => void {
  const document = editor.element.ownerDocument;
  const lifetime = new AbortController();
  const opener = document.createElement('button');
  opener.type = 'button'; setToolbarControl(opener, 'assets', 'Assets'); opener.classList.add('wasme-toolbar-group-start'); opener.setAttribute('aria-haspopup', 'dialog');
  opener.dataset.assetManager = '';
  let closeActive: (() => void) | undefined;
  let disposed = false;
  const refreshOpener = () => {
    const state = editor.getCommandState('insertAssetImage');
    opener.disabled = !state.ok || !state.value.enabled;
  };
  opener.addEventListener('mousedown', event => event.preventDefault(), { signal: lifetime.signal });
  opener.addEventListener('click', () => {
    if (closeActive || disposed) return;
    const captured = editor.getSelection();
    const state = editor.getCommandState('insertAssetImage');
    if (!captured.ok || !state.ok || !state.value.enabled) return;
    const selection = captured.value;
    const session = new AbortController();
    let open = true;
    let stale = false;
    let epoch = 0;
    let selected: Asset | undefined;
    let cursor: string | undefined;
    const dialog = document.createElement('dialog');
    dialog.className = 'wasme-dialog wasme-asset-dialog'; dialog.setAttribute('aria-label', 'Asset manager');
    const heading = document.createElement('h2'); heading.textContent = 'Assets';
    const status = document.createElement('p'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    const error = document.createElement('p'); error.setAttribute('role', 'alert');
    const diagnostics = document.createElement('p');
    const progress = document.createElement('progress'); progress.hidden = true; progress.setAttribute('aria-label', 'Asset task progress');
    const results = document.createElement('ul'); results.className = 'wasme-asset-results'; results.setAttribute('aria-label', 'Available assets');
    const searchForm = document.createElement('form');
    const searchLabel = document.createElement('label'); searchLabel.textContent = 'Search assets';
    const search = document.createElement('input'); search.type = 'search'; search.setAttribute('aria-label', 'Search assets'); searchLabel.append(search);
    const searchButton = document.createElement('button'); searchButton.type = 'submit'; setToolbarControl(searchButton, 'search', 'Search', true); searchButton.disabled = !manager.capabilities.search;
    const searchActions = document.createElement('div'); searchActions.className = 'wasme-dialog-actions'; searchActions.append(searchButton);
    searchForm.append(searchLabel, searchActions);
    const actionBar = document.createElement('div'); actionBar.className = 'wasme-asset-actions wasme-dialog-actions';
    const fields = document.createElement('fieldset');
    const legend = document.createElement('legend'); legend.textContent = 'Selected asset'; fields.append(legend);
    const metadata = document.createElement('p'); metadata.textContent = 'Select an asset from the results or host picker.';
    fields.append(metadata);
    const button = (parent: HTMLElement, semanticName: string, text: string, action: () => void, enabled = true): HTMLButtonElement => {
      const control = document.createElement('button'); control.type = 'button'; setToolbarControl(control, semanticName, text, true); control.disabled = !enabled;
      control.addEventListener('click', action, { signal: session.signal }); parent.append(control); return control;
    };
    const input = (parent: HTMLElement, text: string, type = 'text', value = ''): HTMLInputElement => {
      const label = document.createElement('label'); label.textContent = text;
      const control = document.createElement('input'); control.type = type; control.value = value; control.setAttribute('aria-label', text);
      label.append(control); parent.append(label); return control;
    };
    const name = input(fields, 'Asset name');
    const alt = input(fields, 'Alternative text');
    const selectedActions = document.createElement('div'); selectedActions.className = 'wasme-asset-actions wasme-dialog-actions'; fields.append(selectedActions);
    const variantResults = document.createElement('ul'); variantResults.setAttribute('aria-label', 'Asset variants');
    const isWritable = () => {
      const current = editor.getCommandState('insertAssetImage');
      return current.ok && current.value.enabled;
    };
    const resetBusy = () => { progress.hidden = true; cancel.disabled = true; dialog.removeAttribute('aria-busy'); };
    function choose(asset: Asset): void {
      epoch++; manager.cancel('asset-manager-ui'); resetBusy();
      selected = asset; name.value = asset.name; alt.value = asset.name;
      metadata.textContent = `${asset.name} | ${asset.mimeType} | ${asset.size} bytes | ID: ${asset.id}`;
      width.value = String(asset.width ?? ''); height.value = String(asset.height ?? '');
      variantResults.replaceChildren();
      for (const variant of asset.variants ?? []) button(variantResults.appendChild(document.createElement('li')), 'assetResult', `${variant.name} (${variant.width ?? '?'} px)`, () => choose(variant));
      updateSelected();
    }
    function updateSelected(): void {
      const writable = isWritable();
      insert.disabled = !selected || stale || !writable || !selected.mimeType.startsWith('image/') || selected.mimeType === 'image/svg+xml';
      rename.disabled = !selected || !writable || !manager.capabilities.rename;
      remove.disabled = !selected || !writable || !manager.capabilities.delete;
      applyTransform.disabled = !selected || !writable || !manager.capabilities.transform;
      createVariants.disabled = !selected || !writable || !manager.capabilities.variants;
    }
    async function task<T>(label: string, run: (options: AssetOptions) => Promise<Result<T>>, apply: (value: T) => void): Promise<void> {
      if (!open || !isWritable()) return;
      const token = ++epoch;
      error.textContent = ''; diagnostics.textContent = ''; status.textContent = label;
      progress.hidden = false; progress.removeAttribute('value'); cancel.disabled = false; dialog.setAttribute('aria-busy', 'true');
      const options: AssetOptions = { signal: session.signal, key: 'asset-manager-ui', onProgress: value => {
        if (!open || token !== epoch) return;
        if (value.total !== undefined && value.total > 0) { progress.max = value.total; progress.value = value.loaded; }
        else progress.removeAttribute('value');
        status.textContent = `${value.phase ?? label}: ${value.loaded}${value.total !== undefined ? ` / ${value.total}` : ''}`;
      } };
      try {
        const result = await run(options);
        if (!open || token !== epoch) return;
        resetBusy();
        diagnostics.textContent = result.diagnostics.map(item => `${item.code}: ${item.message}`).join('\n');
        if (!result.ok) { error.textContent = `${result.error.code}: ${result.error.message}`; status.textContent = ''; return; }
        status.textContent = 'Task completed.'; apply(result.value);
      } catch {
        if (open && token === epoch) { resetBusy(); error.textContent = 'ASSET_UI_FAILED'; status.textContent = ''; }
      }
    }
    function browse(next?: string): void {
      const query = { ...(next ? { cursor: next } : {}), limit: 25 };
      const text = search.value.trim();
      void task('Loading assets', options => text ? manager.search({ ...query, text }, options) : manager.list(query, options), page => {
        results.replaceChildren(); cursor = page.cursor;
        for (const asset of page.assets) button(results.appendChild(document.createElement('li')), 'assetResult', `${asset.name} (${asset.mimeType}, ${asset.size} bytes)`, () => choose(asset));
        nextPage.disabled = !cursor;
        if (!page.assets.length) status.textContent = 'No assets found.';
      });
    }
    const browseButton = button(actionBar, 'browseAssets', 'Browse', () => { search.value = ''; browse(); }, manager.capabilities.list);
    button(actionBar, 'chooseAsset', 'Choose from host', () => { void task('Choosing asset', options => manager.select({}, options), choose); }, manager.capabilities.select);
    const upload = document.createElement('input'); upload.type = 'file'; upload.hidden = true; upload.setAttribute('aria-label', 'Upload asset'); upload.disabled = !manager.capabilities.upload;
    button(actionBar, 'uploadAsset', 'Upload file', () => upload.click(), manager.capabilities.upload);
    upload.addEventListener('change', () => {
      const file = upload.files?.[0];
      if (!file) return;
      if (file.type === 'image/svg+xml') { error.textContent = 'SVG assets cannot be uploaded as active images.'; upload.value = ''; return; }
      void task('Uploading asset', options => manager.upload({ file, name: file.name }, options), choose);
      upload.value = '';
    }, { signal: session.signal });
    const nextPage = button(actionBar, 'nextPage', 'Next page', () => browse(cursor), false);
    const cancel = button(actionBar, 'cancelTask', 'Cancel task', () => { epoch++; manager.cancel('asset-manager-ui'); resetBusy(); status.textContent = 'Task cancelled. The host may need to reconcile completed side effects.'; }, false);
    const rename = button(selectedActions, 'renameAsset', 'Rename', () => {
      if (!selected || !name.reportValidity() || !name.value.trim()) return;
      void task('Renaming asset', options => manager.rename(selected!.id, name.value.trim(), options), choose);
    }, false);
    name.required = true;
    const remove = button(selectedActions, 'deleteAsset', 'Delete asset', () => {
      if (!selected) return;
      // 参照削除と倉庫の削除を分け、共有資産を確認なしで失わない。
      // Tách xóa tham chiếu khỏi xóa kho để không mất tài sản dùng chung khi chưa xác nhận.
      if (!document.defaultView?.confirm(`Delete "${selected.name}" from the asset store? Existing references may break.`)) return;
      const id = selected.id;
      void task('Deleting asset', options => manager.delete(id, options), deleted => {
        if (deleted.id !== id) { error.textContent = 'ASSET_ID_MISMATCH'; return; }
        selected = undefined; metadata.textContent = 'Asset deleted from host storage.'; variantResults.replaceChildren(); updateSelected();
        results.replaceChildren(); nextPage.disabled = true;
      });
    }, false);
    remove.classList.add('wasme-danger-action');
    const transforms = document.createElement('details');
    const transformHeading = document.createElement('summary'); transformHeading.textContent = 'Transform image'; transforms.append(transformHeading);
    const transformKind = document.createElement('select'); transformKind.setAttribute('aria-label', 'Image transformation');
    for (const value of ['crop', 'rotate', 'flip', 'resize', 'compress']) { const option = document.createElement('option'); option.value = value; option.textContent = value; transformKind.append(option); }
    transforms.append(transformKind);
    const x = input(transforms, 'Crop X', 'number', '0'); x.min = '0'; x.step = '1';
    const y = input(transforms, 'Crop Y', 'number', '0'); y.min = '0'; y.step = '1';
    const width = input(transforms, 'Width in pixels', 'number'); width.min = '1'; width.step = '1';
    const height = input(transforms, 'Height in pixels', 'number'); height.min = '1'; height.step = '1';
    const degrees = document.createElement('select'); degrees.setAttribute('aria-label', 'Rotation degrees');
    for (const value of ['90', '180', '270']) { const option = document.createElement('option'); option.value = value; option.textContent = `${value} degrees`; degrees.append(option); }
    transforms.append(degrees);
    const axis = document.createElement('select'); axis.setAttribute('aria-label', 'Flip axis');
    for (const value of ['horizontal', 'vertical']) { const option = document.createElement('option'); option.value = value; option.textContent = value; axis.append(option); }
    transforms.append(axis);
    const quality = input(transforms, 'Compression quality (0 to 1)', 'number', '0.8'); quality.min = '0'; quality.max = '1'; quality.step = '0.01';
    const transformActions = document.createElement('div'); transformActions.className = 'wasme-dialog-actions'; transforms.append(transformActions);
    const applyTransform = button(transformActions, 'transformAsset', 'Apply transformation', () => {
      if (!selected) return;
      let operation: AssetTransform;
      if (transformKind.value === 'rotate') operation = { type: 'rotate', degrees: degrees.value === '180' ? 180 : degrees.value === '270' ? 270 : 90 };
      else if (transformKind.value === 'flip') operation = { type: 'flip', axis: axis.value === 'vertical' ? 'vertical' : 'horizontal' };
      else if (transformKind.value === 'compress') {
        if (!quality.value || !quality.reportValidity()) return;
        operation = { type: 'compress', quality: quality.valueAsNumber };
      } else {
        if (!width.value || !height.value || !width.reportValidity() || !height.reportValidity()) { error.textContent = 'Enter valid image dimensions.'; return; }
        if (transformKind.value === 'crop') {
          if (!x.value || !y.value || !x.reportValidity() || !y.reportValidity()) return;
          operation = { type: 'crop', x: x.valueAsNumber, y: y.valueAsNumber, width: width.valueAsNumber, height: height.valueAsNumber };
        } else operation = { type: 'resize', width: width.valueAsNumber, height: height.valueAsNumber };
      }
      const id = selected.id;
      void task('Transforming image', options => manager.transform(id, [operation], options), choose);
    }, false);
    fields.append(transforms);
    const variants = document.createElement('details'); const variantsHeading = document.createElement('summary'); variantsHeading.textContent = 'Responsive variants'; variants.append(variantsHeading);
    const widths = input(variants, 'Variant widths in pixels (comma separated)', 'text', '320,640,1280');
    const variantActions = document.createElement('div'); variantActions.className = 'wasme-dialog-actions'; variants.append(variantActions);
    const createVariants = button(variantActions, 'createVariants', 'Create variants', () => {
      if (!selected) return;
      const values = widths.value.split(',').map(value => Number(value.trim()));
      if (!values.length || values.some(value => !Number.isSafeInteger(value) || value <= 0) || new Set(values).size !== values.length) { error.textContent = 'Enter unique positive pixel widths.'; return; }
      const source = selected;
      void task('Creating variants', options => manager.variants(source.id, values.map(value => ({ name: `${value}w`, width: value })), options), created => choose({ ...source, variants: created }));
    }, false);
    variants.append(variantResults); fields.append(variants);
    const footer = document.createElement('div'); footer.className = 'wasme-dialog-actions';
    const insert = button(footer, 'insertAssetImage', 'Insert image', () => {
      if (!selected || stale || !isWritable()) return;
      const current = editor.getSelection();
      if (!current.ok || current.value.revision !== selection.revision) { stale = true; error.textContent = 'The document changed. Close and reopen Assets.'; updateSelected(); return; }
      const restored = editor.dispatch({ version: 1, revision: selection.revision, kind: 'command', timestampMs: Date.now(), steps: [], selection: selection.selection });
      if (!restored.ok) { error.textContent = restored.error.message; return; }
      const responsive = selected.variants?.filter(variant => variant.width !== undefined);
      const result = editor.executeCommand('insertAssetImage', JSON.stringify({ src: selected.url, asset_id: selected.id, alt: alt.value, ...(selected.width !== undefined ? { width: selected.width } : {}), ...(selected.height !== undefined ? { height: selected.height } : {}), ...(responsive?.length ? { variants: responsive.map(variant => ({ url: variant.url, width: variant.width })) } : {}) }));
      if (!result.ok) { error.textContent = `${result.error.code}: ${result.error.message}`; return; }
      close(false);
    }, false);
    insert.classList.add('wasme-primary-action');
    button(footer, 'close', 'Close', () => close());
    const unsubscribe = editor.on('documentChange', () => {
      if (!open) return;
      stale = true; epoch++; manager.cancel('asset-manager-ui'); resetBusy(); updateSelected(); error.textContent = 'The document changed. Close and reopen Assets before inserting.';
    });
    const unsubscribeState = editor.on('commandStateChange', () => { if (open) updateSelected(); });
    function close(restore = true): void {
      if (!open) return;
      const restoreFocus = !disposed && ownsFocus(dialog);
      open = false; epoch++; session.abort(); manager.cancel('asset-manager-ui'); unsubscribe(); unsubscribeState();
      dialog.close(); dialog.remove(); closeActive = undefined;
      if (restoreFocus) {
        if (restore && !stale && isWritable()) {
          const current = editor.getSelection();
          if (current.ok && current.value.revision === selection.revision) editor.dispatch({ version: 1, revision: current.value.revision, kind: 'command', timestampMs: Date.now(), steps: [], selection: selection.selection });
        }
        if (restore) focusToolbarOpener(editor, opener); else editor.surface.focus();
      }
    }
    closeActive = close;
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); }, { signal: session.signal });
    searchForm.addEventListener('submit', event => { event.preventDefault(); if (manager.capabilities.search && search.value.trim()) browse(); else if (manager.capabilities.list && !search.value.trim()) browse(); }, { signal: session.signal });
    dialog.append(heading, searchForm, upload, actionBar, status, progress, error, diagnostics, results, fields, footer);
    bindToolbarTooltip(dialog, session.signal);
    editor.ui.append(dialog); dialog.showModal(); search.focus();
    browseButton.disabled = !manager.capabilities.list;
    if (manager.capabilities.list) browse();
    else status.textContent = 'Use the host picker or upload a new asset. Unconfigured capabilities are unavailable.';
  }, { signal: lifetime.signal });
  const unregister = registerToolbarControl(editor, toolbarControls.assets[0], opener); refreshOpener();
  const unsubscribe = editor.on('commandStateChange', refreshOpener);
  return () => { disposed = true; closeActive?.(); lifetime.abort(); unsubscribe(); unregister(); opener.remove(); manager.destroy(); };
}
