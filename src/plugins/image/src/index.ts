import type { Attributes, Command, CommandContext, CommandOperation, NodeRecord, Plugin, Result } from '../../../browser/src/api/types';
import { failure, success } from '../../../browser/src/api/types';
import { insertBlock } from '../../../browser/src/api/insert';

import { compare } from '../../../browser/src/input/operations';
const record = (kind: string, attributes: Attributes = {}, children = 0, text: string | null = null): NodeRecord => ({ kind, attributes, children, text, marks: [] });
function selected(context: CommandContext): readonly number[] | null {
  if (context.selection.type !== 'text') return null;
  for (const point of [context.selection.anchor, context.selection.head]) {
    if (context.nodeAt(point.path).kind === 'image') return point.path;
    for (let depth = point.path.length - 1; depth > 0; depth--) {
      const path = point.path.slice(0, depth);
      if (context.nodeAt(path).kind === 'image_block') return [...path, 0];
    }
  }
  return null;
}
function state(context: CommandContext) { return { enabled: selected(context) !== null, active: false, mixed: false }; }
function field(attribute: string, label: string, options?: readonly string[]): Command {
  return { label, input: { label, ...(options ? { options } : {}) }, state: context => {
    const path = selected(context); const value = path ? context.nodeAt(path).attributes[attribute] : undefined;
    return { ...state(context), ...(value !== undefined ? { value: String(value) } : {}) };
  }, execute(context, value = '') {
    const path = selected(context); if (!path) return failure('IMAGE_REQUIRED');
    const attributes = { ...context.nodeAt(path).attributes };
    if (value === '' && attribute !== 'alt') delete attributes[attribute]; else attributes[attribute] = value;
    if (attribute === 'href' && value === '') delete attributes.target;
    if (attribute === 'src') { delete attributes.asset_id; delete attributes.srcset; }
    return success({ steps: [{ type: 'setAttributes', path, attributes }] });
  } };
}
function insert(context: CommandContext, value: string, inline: boolean): Result<CommandOperation> {
  const image = record('image', { src: value, alt: '' });
  if (!inline) return insertBlock(context, [record('image_block', {}, 1), image]);
  if (context.selection.type !== 'text') return failure('INVALID_SELECTION');
  const [start, end] = compare(context.selection.anchor, context.selection.head) <= 0 ? [context.selection.anchor, context.selection.head] : [context.selection.head, context.selection.anchor];
  const first = context.nodeAt(start.path), last = context.nodeAt(end.path);
  const path = start.path.slice(0, -1), endPath = end.path.slice(0, -1);
  if (first.text === null || last.text === null || path.join('/') !== endPath.join('/')) return failure('INVALID_SELECTION');
  const index = start.path.at(-1)!, lastIndex = end.path.at(-1)!;
  const point = { path: [...path, index + 2], offset: 0 };
  return success({ steps: [{ type: 'replaceChildren', path, from: index, to: lastIndex + 1, insert: [{ ...first, text: first.text.slice(0, start.offset) }, image, { ...last, text: last.text.slice(end.offset) }] }], selection: { type: 'text', anchor: point, head: point } });
}
function replaceImage(context: CommandContext, text = ''): Result<CommandOperation> {
  const path = selected(context); if (!path) return failure('IMAGE_REQUIRED');
  const block = path.slice(0, -1), isBlock = context.nodeAt(block).kind === 'image_block';
  const target = isBlock ? block : path, parent = target.slice(0, -1), index = target.at(-1)!;
  const point = { path: isBlock ? [...parent, index, 0] : [...parent, index], offset: text.length };
  return success({ steps: [{ type: 'replaceChildren', path: parent, from: index, to: index + 1, insert: isBlock ? [record('paragraph', {}, 1), record('text', {}, 0, text)] : [record('text', {}, 0, text)] }], selection: { type: 'text', anchor: point, head: point } });
}
/**
 * 画像の参照を文書属性で管理し、取得や保存を host に委ねる。
 * Quản lý tham chiếu ảnh bằng thuộc tính tài liệu, giao host tải và lưu.
 * @returns 画像と caption を編集する plugin。
 * Plugin sửa ảnh và caption.
 * @example const plugin = image();
 */
export function image(): Plugin {
  return { id: 'image', commands: {
    insertImage: { label: 'Insert image', input: { label: 'Image URL' }, execute: (context, value = '') => insert(context, value, false) },
    insertInlineImage: { label: 'Insert inline image', input: { label: 'Image URL' }, execute: (context, value = '') => insert(context, value, true) },
    insertAssetImage: { label: 'Insert asset image', execute(context, value = '') {
      let asset: unknown; try { asset = JSON.parse(value); } catch { return failure('INVALID_ASSET'); }
      if (!asset || typeof asset !== 'object' || !('src' in asset) || typeof asset.src !== 'string' || !('asset_id' in asset) || typeof asset.asset_id !== 'string') return failure('INVALID_ASSET');
      const attributes: Record<string, string | number> = { src: asset.src, asset_id: asset.asset_id, alt: 'alt' in asset && typeof asset.alt === 'string' ? asset.alt : '' };
      if ('width' in asset && typeof asset.width === 'number') attributes.width = asset.width;
      if ('height' in asset && typeof asset.height === 'number') attributes.height = asset.height;
      if ('variants' in asset && asset.variants !== undefined) {
        if (!Array.isArray(asset.variants) || asset.variants.length > 16) return failure('INVALID_ASSET');
        const candidates: string[] = [];
        for (const variant of asset.variants) {
          if (!variant || typeof variant !== 'object' || !('url' in variant) || typeof variant.url !== 'string' || /[\s,]/.test(variant.url) || !('width' in variant) || !Number.isInteger(variant.width) || variant.width < 1 || variant.width > 10000) return failure('INVALID_ASSET');
          candidates.push(`${variant.url} ${variant.width}w`);
        }
        if (candidates.length) attributes.srcset = candidates.join(', ');
      }
      return insertBlock(context, [record('image_block', {}, 1), record('image', attributes)]);
    } },
    imageURL: field('src', 'Image URL'), imageAlt: field('alt', 'Alternative text'), imageTitle: field('title', 'Image title'), imageLink: field('href', 'Image link'), imageLinkTarget: field('target', 'Image link target', ['_self', '_blank']),
    removeImage: { label: 'Remove image', state, execute: context => replaceImage(context) },
    imageReplace: { label: 'Replace selected image', inputTypes: ['insertText', 'insertReplacementText', 'deleteContentBackward', 'deleteContentForward'], state: context => ({
      enabled: context.selection.type === 'text' && context.nodeAt(context.selection.anchor.path).kind === 'image' && (context.selection.anchor.path.join('/') !== context.selection.head.path.join('/') || context.selection.anchor.offset !== context.selection.head.offset),
      active: false, mixed: false,
    }), execute: (context, value = '') => replaceImage(context, value) },
    imageWidth: { label: 'Resize image', input: { label: 'Width in pixels' }, state: context => { const path = selected(context); return { ...state(context), ...(path && context.nodeAt(path).attributes.width ? { value: String(context.nodeAt(path).attributes.width) } : {}) }; }, execute(context, value = '') {
      const path = selected(context); if (!path) return failure('IMAGE_REQUIRED');
      const width = Number(value); if (!Number.isInteger(width) || width < 1 || width > 10000) return failure('INVALID_IMAGE_SIZE');
      const attributes = { ...context.nodeAt(path).attributes }; const oldWidth = Number(attributes.width), oldHeight = Number(attributes.height);
      attributes.width = width;
      if (oldWidth > 0 && oldHeight > 0) attributes.height = Math.max(1, Math.round(oldHeight * width / oldWidth)); else delete attributes.height;
      return success({ steps: [{ type: 'setAttributes', path, attributes }] });
    } },
    imageCaption: { label: 'Image caption', input: { label: 'Caption' }, state, execute(context, value = '') {
      const imagePath = selected(context); if (!imagePath) return failure('IMAGE_REQUIRED');
      const path = imagePath.slice(0, -1); if (context.nodeAt(path).kind !== 'image_block') return failure('BLOCK_IMAGE_REQUIRED');
      const children = context.childrenAt(path);
      return success({ steps: [{ type: 'replaceChildren', path, from: 1, to: children.length, insert: value ? [record('image_caption', {}, 1), record('text', {}, 0, value)] : [] }] });
    } },
    imageInline: { label: 'Make image inline', state, execute(context) {
      const path = selected(context); if (!path) return failure('IMAGE_REQUIRED');
      const parent = path.slice(0, -1); if (context.nodeAt(parent).kind !== 'image_block') return success({ steps: [] });
      const index = parent.at(-1)!, container = parent.slice(0, -1), children = context.childrenAt(parent);
      const caption = children.length > 1 ? context.subtree([...parent, 1]) : [];
      const insert = [record('paragraph', {}, 3), record('text', {}, 0, ''), context.nodeAt(path), record('text', {}, 0, ''), ...(caption.length ? [record('paragraph', {}, caption[0]!.children), ...caption.slice(1)] : [])];
      const point = { path: [...container, index, 2], offset: 0 };
      return success({ steps: [{ type: 'replaceChildren', path: container, from: index, to: index + 1, insert }], selection: { type: 'text', anchor: point, head: point } }, caption.length ? [{ code: 'IMAGE_CAPTION_MOVED', message: 'The image caption was preserved as a paragraph.' }] : []);
    } },
    imageBlock: { label: 'Make image block', state, execute(context) {
      const path = selected(context); if (!path) return failure('IMAGE_REQUIRED');
      if (context.nodeAt(path.slice(0, -1)).kind === 'image_block') return success({ steps: [] });
      const parent = path.slice(0, -1), block = context.nodeAt(parent), index = path.at(-1)!, blockIndex = parent.at(-1)!;
      if (!['paragraph', 'heading1', 'heading2', 'heading3', 'heading4', 'heading5', 'heading6'].includes(block.kind)) return failure('INVALID_SELECTION');
      const children = context.childrenAt(parent), before = children.slice(0, index).flatMap((_, child) => context.subtree([...parent, child])), after = children.slice(index + 1).flatMap((_, child) => context.subtree([...parent, index + child + 1]));
      const { id: _id, ...attributes } = block.attributes;
      const point = { path: [...parent.slice(0, -1), blockIndex + 2, 0], offset: 0 };
      return success({ steps: [{ type: 'replaceChildren', path: parent.slice(0, -1), from: blockIndex, to: blockIndex + 1, insert: [
        { ...block, children: index || 1 }, ...(before.length ? before : [record('text', {}, 0, '')]),
        record('image_block', {}, 1), context.nodeAt(path),
        record('paragraph', attributes, after.length ? children.length - index - 1 : 1), ...(after.length ? after : [record('text', {}, 0, '')]),
      ] }], selection: { type: 'text', anchor: point, head: point } });
    } },
  } };
}
