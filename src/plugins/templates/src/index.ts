import type { Editor } from '../../../browser/src/editor';
import type { CommandContext, CommandState, Diagnostic, ExportContent, NodeRecord, Plugin, Result, StaticNodeView, Step } from '../../../browser/src/api/types';
import { failure, success } from '../../../browser/src/api/types';
import { mountTemplates } from './ui';

/**
 * host が選んだ fragment を catalog 化し、backend の template 管理を持ち込まない。
 * Lập catalog fragment do host chọn mà không đưa quản lý template backend vào.
 * @example const template: StaticTemplate = { id: 'letter', title: 'Letter', html: '<p>Hello</p>' };
 */
export interface StaticTemplate {
  /** 挿入する template を UI の位置から独立して識別する。
   * Nhận diện template cần chèn độc lập với vị trí UI. */
  readonly id: string;
  /** 選択 UI で利用者へ用途を伝える。
   * Truyền mục đích cho người dùng trong UI chọn. */
  readonly title: string;
  /** 挿入時に通常の HTML 検証を通す fragment。
   * Fragment đi qua kiểm tra HTML thông thường khi chèn. */
  readonly html: string
}
/**
 * 静的な候補と既定値だけを渡し、文書の保存を host に委ねる。
 * Chỉ truyền ứng viên tĩnh và giá trị mặc định, giao host lưu tài liệu.
 * @example const options: TemplatesOptions = { values: { name: 'An' } };
 */
export interface TemplatesOptions {
  /** 挿入 UI に表示する有限の候補列。
   * Dãy ứng viên hữu hạn hiển thị trong UI chèn. */
  readonly templates?: readonly StaticTemplate[];
  /** merge key に対応する平文を既定値として指定する。
   * Chỉ định văn bản thuần ứng với merge key làm mặc định. */
  readonly values?: Readonly<Record<string, string>>
}
interface MergeField { readonly path: readonly number[]; readonly key: string; readonly value?: string; readonly fillable: boolean; readonly attributes: NodeRecord['attributes'] }
const validValue = (value: unknown): value is string => typeof value === 'string' && !value.includes('\0') && new TextEncoder().encode(value).length <= 1_048_576;
const escape = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll('\r', '&#13;').replaceAll('\n', '&#10;').replaceAll('\t', '&#9;');
const missing = (key: string): Diagnostic => ({ code: 'MERGE_VALUE_MISSING', message: `No value supplied for merge field: ${key}` });
const mergeFieldView: StaticNodeView = (element, record) => {
  element.textContent = typeof record.attributes.value === 'string' ? record.attributes.value : `{{${record.attributes.key}}}`;
  element.setAttribute('aria-label', `Merge field ${record.attributes.key}`);
};

// フィールドだけを読み取り、複製された文書を編集用の状態にしない。
// Chỉ đọc các trường, không biến bản sao tài liệu thành trạng thái dùng để chỉnh sửa.
function fields(context: CommandContext): MergeField[] {
  const result: MergeField[] = [];
  const visit = (path: number[]) => {
    const node = context.nodeAt(path);
    if (node.kind === 'merge_field' && typeof node.attributes.key === 'string') result.push({ path, key: node.attributes.key, attributes: node.attributes, fillable: node.attributes.fillable === true && node.attributes.protected !== true, ...(typeof node.attributes.value === 'string' ? { value: node.attributes.value } : {}) });
    for (let child = 0; child < node.children; child++) visit([...path, child]);
  };
  visit([]); return result;
}
function insertionState(context: CommandContext): CommandState {
  if (context.selection.type !== 'text') return { enabled: false, active: false, mixed: false, reason: 'A text selection is required' };
  for (const point of [context.selection.anchor, context.selection.head]) for (let depth = 0; depth <= point.path.length; depth++) {
    const node = context.nodeAt(point.path.slice(0, depth));
    if (node.attributes.protected === true || node.kind === 'code_block') return { enabled: false, active: false, mixed: false, reason: 'This region does not accept templates' };
  }
  return { enabled: true, active: false, mixed: false };
}

/**
 * 正規 HTML を平文の値で投影し、元文書を変更せず見本を作る。
 * Chiếu HTML chuẩn bằng giá trị văn bản thuần để tạo bản xem trước không đổi tài liệu gốc.
 * @param editor - 正規 HTML の読取窓口。
 * Cửa sổ đọc HTML chuẩn.
 * @param values - merge key に対応する平文。省略時は保存値や既定表示を使う。
 * Văn bản thuần ứng với merge key; bỏ qua để dùng giá trị lưu hoặc hiển thị mặc định.
 * @returns 見本 HTML と不足値の診断、または不正値や読取の失敗。
 * HTML xem trước và chẩn đoán thiếu giá trị hoặc thất bại do giá trị sai hay đọc.
 * @example const result = previewMergeFields(editor, { name: 'An' }); if (!result.ok) throw new Error(result.error.code); const html = result.value.content;
 */
export function previewMergeFields(editor: Pick<Editor, 'getHTML'>, values?: Readonly<Record<string, string>>): Result<ExportContent> {
  if (values !== undefined && (values === null || typeof values !== 'object' || Array.isArray(values) || Object.values(values).some(value => !validValue(value)))) return failure('INVALID_MERGE_VALUES');
  const source = editor.getHTML(); if (!source.ok) return source;
  const encoder = new TextEncoder(); let bytes = encoder.encode(source.value.content).length; let exceeded = false;
  const diagnostics: Diagnostic[] = [...source.diagnostics, ...source.value.diagnostics];
  // 正規 serializer が出した有限の atom だけを投影し、DOM parser の画像取得を起こさない。
  // Chỉ chiếu atom hữu hạn do serializer chuẩn xuất ra để không kích hoạt tải ảnh của DOM parser.
  const content = source.value.content.replace(/<span\b([^<>]*\bdata-merge-key="[^"]+"[^<>]*)>([^<]*)<\/span>/gu, (whole: string, attributes: string, fallback: string) => {
    const key = /\bdata-merge-key="([^"]+)"/u.exec(attributes)?.[1];
    if (!key) return whole;
    let replacement: string;
    if (values !== undefined && Object.prototype.hasOwnProperty.call(values, key)) replacement = escape(values[key]!);
    else if (values === undefined && /\bdata-merge-value="/u.test(attributes)) replacement = fallback;
    else { diagnostics.push(missing(key)); replacement = `{{${escape(key)}}}`; }
    const projected = bytes - encoder.encode(whole).length + encoder.encode(replacement).length;
    if (exceeded || projected > 10 * 1_048_576) { exceeded = true; return whole; }
    bytes = projected; return replacement;
  });
  if (exceeded) return { ...failure('QUOTA_EXCEEDED'), diagnostics };
  return success({ content, diagnostics }, diagnostics);
}

/**
 * 必須値が揃った場合だけ解決済み HTML を返し、未完成の出力を成功にしない。
 * Chỉ trả HTML đã điền khi đủ giá trị bắt buộc để đầu ra chưa hoàn tất không thành thành công.
 * @param editor - 正規 HTML の読取窓口。
 * Cửa sổ đọc HTML chuẩn.
 * @param values - merge key に対応する平文の上書き。
 * Giá trị văn bản thuần ghi đè theo merge key.
 * @returns 元文書を変えない解決済み HTML、または不足値などの失敗。
 * HTML đã điền không đổi tài liệu gốc hoặc thất bại như thiếu giá trị.
 * @example const result = exportResolved(editor, { name: 'An' }); if (!result.ok) throw new Error(result.error.code); const html = result.value.content;
 */
export function exportResolved(editor: Pick<Editor, 'getHTML'>, values?: Readonly<Record<string, string>>): Result<ExportContent> {
  const result = previewMergeFields(editor, values);
  if (result.ok && result.diagnostics.some(item => item.code === 'MERGE_VALUE_MISSING')) return { ...failure('MERGE_VALUES_MISSING'), diagnostics: result.diagnostics };
  return result;
}

/**
 * fragment と平文値を登録し、挿入や preview を共通の検証へ通す。
 * Đăng ký fragment cùng giá trị văn bản thuần và đưa chèn hay preview qua kiểm tra chung.
 * @param options - 静的 template と merge の既定値。
 * Template tĩnh và giá trị merge mặc định.
 * @returns template と merge field の command・UI を持つ plugin。
 * Plugin có command và UI template, merge field.
 * @example const plugin = templates({ templates: [{ id: 'letter', title: 'Letter', html: '<p>Hello</p>' }] });
 */
export function templates(options: TemplatesOptions = {}): Plugin {
  const catalog = options.templates ?? [];
  return { id: 'templates', commands: {
    insertTemplate: { label: 'Insert template', input: { label: 'Template', options: catalog.map(item => item.id) }, state: context => ({ ...insertionState(context), ...(catalog.length ? {} : { enabled: false, reason: 'No templates configured' }) }), execute(context, id) {
      if (!insertionState(context).enabled) return failure('INVALID_SELECTION');
      const template = catalog.find(item => item.id === id);
      if (!template || typeof template.html !== 'string') return failure('TEMPLATE_NOT_FOUND');
      return success({ steps: [], content: { text: template.html, format: 'html' } });
    } },
    insertMergeField: { label: 'Insert merge field', input: { label: 'Merge field key' }, state: insertionState, execute(context, key = '') {
      if (!insertionState(context).enabled) return failure('INVALID_SELECTION');
      if (!/^[\p{L}\p{N}_:.-]+$/u.test(key) || new TextEncoder().encode(key).length > 256) return failure('INVALID_MERGE_KEY');
      return success({ steps: [], content: { text: `<span data-node-type="merge_field" data-merge-key="${escape(key)}" data-fillable="true"></span>`, format: 'html' } });
    } },
    fillMergeFields: { label: 'Fill merge fields', input: { label: 'Merge values JSON', value: '{}' }, execute(context, value) {
      let values: unknown = options.values ?? {};
      if (value !== undefined) { try { values = JSON.parse(value); } catch { return failure('INVALID_MERGE_VALUES'); } }
      if (!values || typeof values !== 'object' || Array.isArray(values) || Object.values(values).some(item => !validValue(item))) return failure('INVALID_MERGE_VALUES');
      const data = values as Readonly<Record<string, string>>;
      const steps: Step[] = []; const diagnostics: Diagnostic[] = [];
      const available = fields(context); if (!available.length) return failure('MERGE_FIELDS_MISSING');
      for (const field of available) {
        if (!Object.prototype.hasOwnProperty.call(data, field.key)) { if (field.value === undefined) diagnostics.push(missing(field.key)); continue; }
        if (!field.fillable) return failure('READ_ONLY');
        if (field.value !== data[field.key]) steps.push({ type: 'setAttributes', path: field.path, attributes: { ...field.attributes, value: data[field.key]! } });
      }
      return success({ steps }, diagnostics);
    } },
  }, nodeViews: { merge_field: mergeFieldView }, staticNodeViews: { merge_field: mergeFieldView }, setup: editor => mountTemplates(editor, catalog, options.values) };
}
