import { failure, success } from '../../../browser/src/api/types';
import type { Command, MarkSpec, Plugin } from '../../../browser/src/api/types';
import { mapMarks } from '../../formatting/src/selection';

const language: MarkSpec = { attributes: { value: { required: true, domain: { type: 'text', max_bytes: 64 } } }, html: { tag: 'span', attributes: { value: 'lang' }, styles: {} } };
const direction: MarkSpec = { attributes: { value: { required: true, domain: { type: 'enum', values: ['ltr', 'rtl', 'auto'] } } }, html: { tag: 'span', attributes: { value: 'dir' }, styles: {} } };
/**
 * UI の向きを文書の言語や方向と分離する。
 * Tách hướng UI khỏi ngôn ngữ và hướng tài liệu.
 * @example const options: LanguageOptions = { uiDirection: 'rtl' };
 */
export interface LanguageOptions {
  /** toolbar の向きだけを指定し、cleanup で元に戻す。
   * Chỉ định riêng hướng toolbar và khôi phục khi cleanup. */
  readonly uiDirection?: 'ltr' | 'rtl'
}
/**
 * 言語と方向を schema の装飾として扱い、UI の向きとは分ける。
 * Xử lý ngôn ngữ và hướng bằng định dạng schema, tách khỏi hướng UI.
 * @param options - toolbar の任意の方向指定。
 * Hướng toolbar tùy chọn.
 * @returns 文書と選択テキストの言語 command を持つ plugin。
 * Plugin có command ngôn ngữ cho tài liệu và văn bản đã chọn.
 * @example const plugin = languageTools({ uiDirection: 'rtl' });
 */
export function languageTools(options: LanguageOptions = {}): Plugin {
  const field = (attribute: 'lang' | 'dir', wholeDocument: boolean): Command => {
    const kind = attribute === 'lang' ? 'language' : 'direction';
    const label = `${wholeDocument ? 'Document' : 'Selected text'} ${attribute === 'lang' ? 'language' : 'direction'}`;
    return { label, input: { label, ...(attribute === 'dir' ? { options: ['ltr', 'rtl', 'auto'] } : { value: 'en' }) }, state: context => ({ enabled: !wholeDocument || !!context.schema.nodes[context.schema.root]?.attributes[attribute], active: false, mixed: false, ...(wholeDocument && context.nodeAt([]).attributes[attribute] ? { value: String(context.nodeAt([]).attributes[attribute]) } : {}) }), execute(context, input = '') {
      let value = input;
      if (attribute === 'lang') { try { value = new Intl.Locale(input).toString(); } catch { return failure('INVALID_LANGUAGE'); } }
      else if (!['ltr', 'rtl', 'auto'].includes(value)) return failure('INVALID_DIRECTION');
      if (wholeDocument) return success({ steps: [{ type: 'setAttributes', path: [], attributes: { ...context.nodeAt([]).attributes, [attribute]: value } }] });
      return mapMarks(context, marks => [...marks.filter(mark => mark.kind !== kind), { kind, attributes: { value } }]);
    } };
  };
  return { id: 'language-tools', marks: { language, direction }, commands: {
    contentLanguage: field('lang', true), contentDirection: field('dir', true), textLanguage: field('lang', false), textDirection: field('dir', false),
  }, setup(editor) {
    const previous = editor.toolbar.dir;
    if (options.uiDirection) editor.toolbar.dir = options.uiDirection;
    return () => { editor.toolbar.dir = previous; };
  } };
}
