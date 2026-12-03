import { mountContent, enhanceContentLinks, enhanceContentMedia } from '../sdk/content.js';

const response = await fetch(`./api/content${location.search}`);
if (!response.ok) throw new Error('CONTENT_REJECTED');
const { html } = await response.json();
const element = document.querySelector('#articles'), mounts = [], cleanups = [];
for (const label of ['Bài viết một', 'Bài viết hai']) {
  const template = document.createElement('template'); template.innerHTML = html;
  const mounted = mountContent({ element, content: template.content, stylesheetUrl: element.dataset.stylesheet, label });
  mounts.push(mounted);
}
const results = await Promise.all(mounts.map(async mounted => {
  const result = await mounted.ready;
  if (result.ok) {
    cleanups.push(enhanceContentLinks(mounted.host.shadowRoot));
    cleanups.push(enhanceContentMedia(mounted.host.shadowRoot, { baseURL: new URL('./', location.href).href, allowedOrigins: [] }));
  }
  return result;
}));
document.querySelector('#status').textContent = results.every(result => result.ok) ? 'Ready' : results.find(result => !result.ok).error.code;
window.contentFixture = { mounts, results, mountContent, enhanceContentLinks, enhanceContentMedia, destroy() { for (const cleanup of cleanups) cleanup(); for (const mounted of mounts) mounted.destroy(); } };
window.addEventListener('pagehide', () => window.contentFixture.destroy(), { once: true });
