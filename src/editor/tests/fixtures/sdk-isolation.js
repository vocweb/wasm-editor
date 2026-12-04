import { createEditor, createContentView, templates } from './nested/sdk/package/dist/editor.js';

const parameters = new URLSearchParams(location.search);
const container = document.querySelector('[data-instances]');
const status = document.querySelector('[data-status]');
const wrappers = [], mounts = [], editors = [], controllers = [], events = [], setupStyles = [];
const originalNodes = [];
const css = parameters.has('override') ? { ui: new URL('./nested/sdk/overrides/wasme-editor.css', location.href).href, content: new URL('./nested/sdk/overrides/wasme-style.css', location.href).href } : undefined;
for (let index = 0; index < 5; index++) {
  const wrapper = document.createElement('section'); wrapper.dataset.instance = String(index);
  const heading = document.createElement('h2'); heading.textContent = `Instance ${index + 1}`;
  const mount = document.createElement('div'); mount.dataset.mount = '';
  const original = document.createElement('span'); original.textContent = `Original ${index + 1}`;
  if (index === 2) mount.attachShadow({ mode: 'open' }).append(original); else mount.append(original);
  const button = document.createElement('button'); button.type = 'button'; button.textContent = `Export ${index + 1}`; button.dataset.export = ''; button.disabled = true;
  const label = document.createElement('label'); label.append(`HTML ${index + 1}`);
  const output = document.createElement('textarea'); output.dataset.output = ''; output.readOnly = true; label.append(output);
  wrapper.append(heading, mount, button, label); container.append(wrapper);
  wrappers.push(wrapper); mounts.push(mount); originalNodes.push(original);
}
function ownPlugin(index) {
  return { id: 'isolation-owner', stylesheets: [new URL('./sdk-isolation.css', location.href).href], setup(editor) {
    const probe = document.createElement('span'); probe.className = 'wasme-isolation-probe'; probe.textContent = 'Plugin CSS ready'; editor.ui.append(probe);
    setupStyles[index] = { index, ui: getComputedStyle(editor.ui).fontSize, root: editor.ui.getRootNode() instanceof ShadowRoot, plugin: getComputedStyle(probe).color };
    const observe = event => events.push({ index, type: event.type, inputType: event.inputType ?? null, data: event.data ?? null, trusted: event.isTrusted, selection: editor.getSelection(), text: editor.surface.textContent });
    for (const type of ['compositionstart', 'compositionupdate', 'compositionend', 'beforeinput', 'input', 'focus', 'blur']) editor.surface.addEventListener(type, observe);
    const changed = editor.on('documentChange', change => events.push({ index, type: 'documentChange', revision: change.revision }));
    return () => { changed(); probe.remove(); for (const type of ['compositionstart', 'compositionupdate', 'compositionend', 'beforeinput', 'input', 'focus', 'blur']) editor.surface.removeEventListener(type, observe); };
  } };
}
async function mount(index, options = {}) {
  const controller = new AbortController(); controllers[index] = controller;
  const result = await createEditor({ element: mounts[index], html: `<p id="shared-note">Seed ${index + 1}</p>`, label: `SDK document ${index + 1}`, toolbar: ['bold', 'italic', 'undo', 'redo'], theme: index === 1 ? 'dark' : undefined, readOnly: index === 4, stylesheets: index === 0 && parameters.has('missing-css') ? { ui: './missing.css', content: css?.content } : css, plugins: [templates({ values: { name: `Value ${index + 1}` } }), ownPlugin(index)], signal: controller.signal, ...options });
  if (result.ok) {
    editors[index] = result.value;
    const button = wrappers[index].querySelector('[data-export]'), output = wrappers[index].querySelector('[data-output]');
    const exportHTML = () => { const html = result.value.getHTML(); if (html.ok) output.value = html.value.content; };
    button.addEventListener('click', exportHTML, { signal: controller.signal }); button.disabled = false;
  }
  return result;
}
function destroy(index) { controllers[index]?.abort(); editors[index]?.destroy(); wrappers[index].querySelector('[data-export]').disabled = true; }
const started = performance.now();
const results = await Promise.all(mounts.map((_, index) => mount(index)));
window.packedIsolation = { editors, mounts, wrappers, originalNodes, results, events, setupStyles, readyMs: performance.now() - started, css, createEditor, createContentView, mount, destroy };
status.textContent = results.every(result => result.ok) ? 'Ready' : results.find(result => !result.ok).error.code;
window.addEventListener('pagehide', () => { for (let index = 0; index < mounts.length; index++) destroy(index); }, { once: true });
