import type { Plugin } from '../../browser/src/api/types';

export function composePlugins(defaults: readonly Plugin[], overrides: readonly Plugin[]): readonly Plugin[] {
  const configured = new Map<string, Plugin>();
  for (const plugin of overrides) { if (configured.has(plugin.id)) throw new Error('INVALID_PLUGIN'); configured.set(plugin.id, plugin); }
  const result = defaults.map(plugin => { const replacement = configured.get(plugin.id); configured.delete(plugin.id); return replacement ?? plugin; });
  return [...result, ...configured.values()];
}
