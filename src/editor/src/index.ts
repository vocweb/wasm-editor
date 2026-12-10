export * from '../../browser/src/index';
export { localize } from '../../plugins/localize/src/index';
export { formatting } from '../../plugins/formatting/src/index';
export { spoiler } from '../../plugins/spoiler/src/index';
export { lists } from '../../plugins/lists/src/index';
export { links } from '../../plugins/links/src/index';
export { code } from '../../plugins/code/src/index';
export { table } from '../../plugins/table/src/index';
export { image } from '../../plugins/image/src/index';
export { media } from '../../plugins/media/src/index';
export type { MediaOptions } from '../../plugins/media/src/index';
export type { MediaProvider } from '../../browser/src/content/media';
export { assetManager } from '../../plugins/asset-manager/src/index';
export type { Asset, AssetAdapter, AssetManager } from '../../plugins/asset-manager/src/index';
export { writing, countText, specialCharacters, slashCommands } from '../../plugins/writing/src/index';
export type { WritingOptions, TextRule, TextStatistics } from '../../plugins/writing/src/index';
export { search } from '../../plugins/search/src/index';
export type { SearchQuery } from '../../plugins/search/src/index';
export { templates, previewMergeFields, exportResolved } from '../../plugins/templates/src/index';
export type { TemplatesOptions, StaticTemplate } from '../../plugins/templates/src/index';
export { languageTools } from '../../plugins/localization/src/index';
export type { LanguageOptions } from '../../plugins/localization/src/index';
export { clipboard } from '../../plugins/clipboard/src/index';
export type { ClipboardOptions } from '../../plugins/clipboard/src/index';
export { documentTools } from '../../plugins/document/src/index';
export { layout, pageDimensions, defaultPageSettings } from '../../plugins/layout/src/index';
export type { PageSettings } from '../../plugins/layout/src/index';
export { documentImport } from '../../plugins/import/src/index';
export type { DocumentAdapter, DocumentImport, ConvertedDocument, OfficeInput, ImportContext, ImportOptions, ImportProgress } from '../../plugins/import/src/contract';
export { proofing } from '../../plugins/proofing/src/index';
export type { Proofing, ProofingAdapter, ProofingInput, ProofingRange, ProofingReport, ProofingOptions, ProofingContext, ProofingProgress, Annotation } from '../../plugins/proofing/src/contract';
export { mentions } from '../../plugins/mentions/src/index';
export type { Mention, MentionQuery, MentionSource, Mentions, MentionContext, MentionOptions, MentionProgress } from '../../plugins/mentions/src/contract';
export { createContentView } from './view';
export { defaultPlugins } from './default-plugins';
export { defaultToolbar } from './toolbar';
import { createEditor as createBrowserEditor, type Editor } from '../../browser/src/editor';
import type { EditorOptions, Result } from '../../browser/src/api/types';
import { failure } from '../../browser/src/api/types';
import { defaultPlugins } from './default-plugins';
import { defaultToolbar } from './toolbar';
import { toolbarLayoutPlugin } from './toolbar-layout';

/**
 * 標準 plugin を SDK で合成し、browser engine の独立性を保つ。
 * Ghép plugin chuẩn tại SDK để giữ browser engine độc lập.
 * @param options - mount 先、初期内容、同じ id の標準 plugin を置き換える構成。
 * Đích gắn, nội dung ban đầu và cấu hình thay plugin chuẩn cùng id.
 * @returns 初期化済み editor、または初期化や plugin 構成の失敗。
 * Editor đã khởi tạo hoặc thất bại do khởi tạo hay cấu hình plugin.
 * @example
 * const result = await createEditor({ element, html: '<p>Hello</p>' });
 * if (!result.ok) throw new Error(result.error.code);
 * try { const saved = result.value.getState(); if (!saved.ok) throw new Error(saved.error.code); }
 * finally { result.value.destroy(); }
 */
export async function createEditor(options: EditorOptions): Promise<Result<Editor>> {
  try {
    const plugins = defaultPlugins(options.plugins);
    if (options.toolbar !== undefined) return await createBrowserEditor({ ...options, plugins: [...plugins, toolbarLayoutPlugin(plugins, false)] });
    const commands = new Set(['undo', 'redo', 'fullViewport', ...plugins.flatMap(plugin => Object.keys(plugin.commands ?? {}))]);
    return await createBrowserEditor({ ...options, plugins: [...plugins, toolbarLayoutPlugin(plugins)], toolbar: defaultToolbar.filter(name => commands.has(name)) });
  } catch { return failure('INVALID_PLUGIN'); }
}
