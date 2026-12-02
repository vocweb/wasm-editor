import { failure, success } from '../../../browser/src/api/types';
import type { Attributes, Command, CommandContext, CommandOperation, CommandState, Mark, NodeRecord, Plugin, Position, Result, Selection, Step } from '../../../browser/src/api/types';
import { backgroundColorValues, colorValues } from '../../../browser/src/ui/color-palette';
import { caretMarks, collapsed, comparePaths, mapMarks, mapSelectedText, selectedText } from './selection';

const decoration: Readonly<Record<string, true>> = Object.freeze({ strong: true, em: true, underline: true, strike: true, sup: true, sub: true, code: true, font: true, size: true, color: true, background: true });
const enabled: CommandState = { enabled: true, active: false, mixed: false };
const disabled: CommandState = { enabled: false, active: false, mixed: false, reason: 'Select editable text' };
function markSets(context: CommandContext): readonly (readonly Mark[])[] { return collapsed(context) ? [caretMarks(context)] : selectedText(context).map(item => item.record.marks); }
function textState(context: CommandContext): CommandState {
  const texts = selectedText(context);
  return texts.length && texts.every(item => !context.schema.nodes[context.nodeAt(item.path.slice(0, -1)).kind]?.text_only) ? enabled : disabled;
}
function markState(context: CommandContext, kind: string): CommandState {
  const sets = markSets(context); const values = sets.map(marks => marks.find(mark => mark.kind === kind));
  const first = values[0];
  return { ...textState(context), active: values.length > 0 && values.every(Boolean), mixed: values.some(value => JSON.stringify(value) !== JSON.stringify(first)), ...(typeof first?.attributes.value === 'string' ? { value: first.attributes.value } : {}) };
}
function values(context: CommandContext, kind: string, attribute = 'value', node = false): readonly string[] {
  const domain = (node ? context.schema.nodes[kind] : context.schema.marks[kind])?.attributes[attribute]?.domain;
  return domain && (domain.type === 'css' || domain.type === 'enum') ? domain.values : [];
}
function replaceMark(marks: readonly Mark[], kind: string, attributes: Attributes | null): readonly Mark[] {
  const kept = marks.filter(mark => mark.kind !== kind && !(kind === 'sup' && mark.kind === 'sub') && !(kind === 'sub' && mark.kind === 'sup'));
  return attributes === null ? kept : [...kept, { kind, attributes }];
}
function textBlock(record: NodeRecord): boolean { return record.kind === 'paragraph' || /^heading[1-6]$/.test(record.kind); }
function blocks(context: CommandContext): readonly { path: readonly number[]; record: NodeRecord }[] {
  const result = new Map<string, { path: readonly number[]; record: NodeRecord }>();
  for (const text of selectedText(context)) {
    const path = text.path.slice(0, -1); const record = context.nodeAt(path);
    if (textBlock(record)) result.set(path.join('/'), { path, record });
  }
  return [...result.values()];
}
function inList(context: CommandContext, path: readonly number[]): boolean {
  for (let depth = path.length - 1; depth > 0; depth--) {
    const record = context.nodeAt(path.slice(0, depth));
    if (context.schema.nodes[record.kind]?.role === 'table') return false;
    if (record.kind === 'list_item') return true;
  }
  return false;
}
function blockState(context: CommandContext, attribute?: string, fallback = ''): CommandState {
  const selected = blocks(context);
  if (!selected.length) return disabled;
  const stateValues = selected.map(item => attribute ? String(item.record.attributes[attribute] ?? fallback) : item.record.kind);
  return { ...enabled, value: stateValues[0]!, mixed: stateValues.some(value => value !== stateValues[0]) };
}
function blockAttribute(context: CommandContext, attribute: string, value: string | undefined): Result<CommandOperation> {
  const selected = blocks(context);
  if (!selected.length) return failure('INVALID_SELECTION');
  if (value === undefined || selected.some(item => !values(context, item.record.kind, attribute, true).includes(value))) return failure('INVALID_ATTRIBUTE');
  return success({ steps: selected.map<Step>(item => ({ type: 'setAttributes', path: item.path, attributes: { ...item.record.attributes, [attribute]: value } })) });
}
function changeBlock(context: CommandContext, kind: string): Result<CommandOperation> {
  const selected = blocks(context);
  if (!selected.length || !context.schema.nodes[kind]) return failure('INVALID_SELECTION');
  return success({ steps: [...selected].reverse().map<Step>(item => {
    const subtree = context.subtree(item.path);
    const attributes = Object.fromEntries(Object.entries(item.record.attributes).filter(([name]) => context.schema.nodes[kind]!.attributes[name]));
    return { type: 'replaceChildren', path: item.path.slice(0, -1), from: item.path.at(-1)!, to: item.path.at(-1)! + 1, insert: [{ ...item.record, kind, attributes }, ...subtree.slice(1)] };
  }), selection: context.selection });
}
function mapSelection(selection: Selection, transform: (position: Position) => Position): Selection { return selection.type === 'text' ? { type: 'text', anchor: transform(selection.anchor), head: transform(selection.head) } : selection; }
function quotePath(context: CommandContext, path: readonly number[]): readonly number[] | undefined {
  for (let depth = path.length - 1; depth > 0; depth--) if (context.nodeAt(path.slice(0, depth)).kind === 'blockquote') return path.slice(0, depth);
  return undefined;
}
function quote(context: CommandContext): Result<CommandOperation> {
  const selected = blocks(context);
  if (!selected.length) return failure('INVALID_SELECTION');
  const quoted = selected.map(item => quotePath(context, item.path));
  const steps: Step[] = []; let selection = context.selection;
  if (quoted.every(Boolean)) {
    const paths = [...new Map(quoted.map(path => [path!.join('/'), path!])).values()].sort(comparePaths).reverse();
    for (const path of paths) {
      const parent = path.slice(0, -1); const index = path.at(-1)!; const record = context.nodeAt(path);
      steps.push({ type: 'replaceChildren', path: parent, from: index, to: index + 1, insert: context.subtree(path).slice(1) });
      selection = mapSelection(selection, position => {
        if (!parent.every((part, depth) => position.path[depth] === part)) return position;
        const sibling = position.path[parent.length]!;
        if (sibling === index) return { ...position, path: [...parent, index + position.path[path.length]!, ...position.path.slice(path.length + 1)] };
        if (sibling > index) return { ...position, path: [...parent, sibling + record.children - 1, ...position.path.slice(parent.length + 1)] };
        return position;
      });
    }
  } else {
    const groups = new Map<string, { parent: readonly number[]; from: number; to: number }>();
    for (const item of selected) {
      const parent = item.path.slice(0, -1); const index = item.path.at(-1)!; const key = parent.join('/'); const group = groups.get(key);
      groups.set(key, { parent, from: Math.min(group?.from ?? index, index), to: Math.max(group?.to ?? index + 1, index + 1) });
    }
    for (const { parent, from, to } of [...groups.values()].sort((a, b) => comparePaths(a.parent, b.parent)).reverse()) {
      const insert: NodeRecord[] = [{ kind: 'blockquote', attributes: {}, marks: [], text: null, children: to - from }];
      for (let index = from; index < to; index++) insert.push(...context.subtree([...parent, index]));
      steps.push({ type: 'replaceChildren', path: parent, from, to, insert });
      selection = mapSelection(selection, position => {
        if (!parent.every((part, depth) => position.path[depth] === part)) return position;
        const index = position.path[parent.length]!;
        if (index >= from && index < to) return { ...position, path: [...parent, from, index - from, ...position.path.slice(parent.length + 1)] };
        if (index >= to) return { ...position, path: [...parent, index - (to - from) + 1, ...position.path.slice(parent.length + 1)] };
        return position;
      });
    }
  }
  return success({ steps, selection });
}
function horizontalRule(context: CommandContext): Result<CommandOperation> {
  if (context.selection.type !== 'text' || !collapsed(context)) return failure('INVALID_SELECTION');
  const caret = context.selection.head; const path = caret.path.slice(0, -1); const record = context.nodeAt(path);
  if (!textBlock(record)) return failure('INVALID_SELECTION');
  const children = context.childrenAt(path); const index = caret.path.at(-1)!;
  const leaf = children[index]!;
  if (leaf.text === null) return failure('INVALID_SELECTION');
  const before = [...children.slice(0, index), { ...leaf, text: leaf.text.slice(0, caret.offset) }];
  const after = [{ ...leaf, text: leaf.text.slice(caret.offset) }, ...children.slice(index + 1)];
  const blockIndex = path.at(-1)!; const parent = path.slice(0, -1);
  const target = { path: [...parent, blockIndex + 2, 0], offset: 0 };
  return success({ steps: [{ type: 'replaceChildren', path: parent, from: blockIndex, to: blockIndex + 1, insert: [{ ...record, children: before.length }, ...before, { kind: 'horizontal_rule', attributes: {}, marks: [], text: null, children: 0 }, { kind: 'paragraph', attributes: Object.fromEntries(Object.entries(record.attributes).filter(([key]) => key !== 'id')), marks: [], text: null, children: after.length }, ...after] }], selection: { type: 'text', anchor: target, head: target } });
}
function locale(context: CommandContext, path: readonly number[], marks: readonly Mark[]): string | undefined {
  const language = marks.find(mark => mark.kind === 'lang' || mark.kind === 'language');
  const marked = language?.attributes.lang ?? language?.attributes.value;
  if (typeof marked === 'string') { try { return Intl.getCanonicalLocales(marked)[0]; } catch { return undefined; } }
  for (let depth = path.length; depth >= 0; depth--) {
    const lang = context.nodeAt(path.slice(0, depth)).attributes.lang;
    if (typeof lang === 'string') { try { return Intl.getCanonicalLocales(lang)[0]; } catch { return undefined; } }
  }
  return undefined;
}
function changeCase(context: CommandContext, mode: 'upper' | 'lower' | 'title'): Result<CommandOperation> {
  if (collapsed(context)) return failure('INVALID_SELECTION');
  let blockKey = ''; let blockOffset = 0; let starts = new Set<number>();
  const titleOffsets = new Map<string, Set<number>>();
  if (mode === 'title') {
    for (const selected of selectedText(context)) {
      const parent = selected.path.slice(0, -1); const key = parent.join('/');
      if (key !== blockKey) {
        blockKey = key; blockOffset = 0;
        const text = context.childrenAt(parent).map(child => child.text ?? '\ufffc').join('');
        starts = new Set([...new Intl.Segmenter(locale(context, selected.path, selected.record.marks), { granularity: 'word' }).segment(text)].filter(part => part.isWordLike).map(part => part.index));
      }
      const children = context.childrenAt(parent);
      blockOffset = children.slice(0, selected.path.at(-1)!).reduce((sum, child) => sum + (child.text?.length ?? 1), 0);
      titleOffsets.set(selected.path.join('/'), new Set([...starts].map(offset => offset - blockOffset)));
    }
  }
  return mapSelectedText(context, selected => {
    const source = selected.record.text!.slice(selected.from, selected.to); const lang = locale(context, selected.path, selected.record.marks);
    let text: string;
    if (mode === 'upper') text = source.toLocaleUpperCase(lang);
    else if (mode === 'lower') text = source.toLocaleLowerCase(lang);
    else {
      const wordStarts = [...titleOffsets.get(selected.path.join('/'))!].filter(offset => offset >= selected.from && offset < selected.to).map(offset => offset - selected.from).sort((left, right) => left - right);
      let cursor = 0; text = '';
      for (const start of wordStarts) {
        text += source.slice(cursor, start).toLocaleLowerCase(lang);
        const character = String.fromCodePoint(source.codePointAt(start)!);
        text += character.toLocaleUpperCase(lang); cursor = start + character.length;
      }
      text += source.slice(cursor).toLocaleLowerCase(lang);
    }
    return { ...selected.record, text };
  });
}
/**
 * 文字と段落の command を共有し、toolbar と shortcut の挙動を揃える。
 * Chia sẻ command chữ và đoạn để thống nhất toolbar với shortcut.
 * @returns 文字装飾・段落・書式コピーの plugin。
 * Plugin định dạng chữ, đoạn và sao chép định dạng.
 * @example const plugin = formatting();
 */
export function formatting(): Plugin {
  let copied: readonly Mark[] | undefined; let repeating = false;
  const commands: Record<string, Command> = {};
  for (const [name, kind, label, shortcut] of [ ['bold', 'strong', 'Bold', 'Mod+b'], ['italic', 'em', 'Italic', 'Mod+i'], ['underline', 'underline', 'Underline', 'Mod+u'], ['strike', 'strike', 'Strikethrough', undefined], ['superscript', 'sup', 'Superscript', undefined], ['subscript', 'sub', 'Subscript', undefined] ] as const) {
    commands[name] = { label, ...(shortcut ? { shortcut } : {}), state: context => markState(context, kind), execute: context => {
      if (!textState(context).enabled || !context.schema.marks[kind]) return failure('INVALID_SELECTION');
      const active = markState(context, kind).active;
      return mapMarks(context, marks => replaceMark(marks, kind, active ? null : {}));
    } };
  }
  for (const [name, kind, label, options] of [ ['font', 'font', 'Font family', ['sans-serif', 'serif', 'monospace']], ['fontSize', 'size', 'Font size', ['10px', '12px', '14px', '16px', '18px', '24px', '32px', '48px']], ['textColor', 'color', 'Text color', colorValues], ['backgroundColor', 'background', 'Background color', backgroundColorValues], ['highlight', 'background', 'Highlight', backgroundColorValues] ] as const) {
    commands[name] = { label, input: { label, options, ...((kind === 'color' || kind === 'background') ? { type: 'color' as const } : {}) }, state: context => markState(context, kind), execute: (context, value) => {
      if (!textState(context).enabled) return failure('INVALID_SELECTION');
      const normalized = (kind === 'color' || kind === 'background') ? value?.toLowerCase() : value;
      if (normalized === undefined || !values(context, kind).includes(normalized)) return failure('INVALID_ATTRIBUTE');
      return mapMarks(context, marks => replaceMark(marks, kind, { value: normalized }));
    } };
  }
  for (const kind of ['paragraph', 'heading1', 'heading2', 'heading3', 'heading4', 'heading5', 'heading6']) commands[kind] = { label: kind === 'paragraph' ? 'Paragraph' : `Heading ${kind.at(-1)}`, execute: context => changeBlock(context, kind), state: context => ({ ...blockState(context), active: blocks(context).length > 0 && blocks(context).every(item => item.record.kind === kind) }) };
  commands.quote = { label: 'Block quote', execute: quote, state: context => { const selected = blocks(context); const statuses = selected.map(item => !!quotePath(context, item.path)); return { ...blockState(context), active: statuses.length > 0 && statuses.every(Boolean), mixed: statuses.some(Boolean) && !statuses.every(Boolean) }; } };
  for (const [name, attribute, label, options] of [ ['alignment', 'align', 'Alignment', ['left', 'center', 'right', 'justify', 'start', 'end']], ['lineHeight', 'line_height', 'Line height', ['1', '1.15', '1.5', '2']], ['namedStyle', 'style_name', 'Named style', ['body', 'lead', 'small']] ] as const) commands[name] = { label, input: { label, options }, state: context => blockState(context, attribute), execute: (context, value) => blockAttribute(context, attribute, value) };
  for (const [name, amount] of [['indent', 40], ['outdent', -40]] as const) commands[name] = { label: name === 'indent' ? 'Increase paragraph indent' : 'Decrease paragraph indent', state: context => ({ ...blockState(context, 'indent', '0px'), enabled: blocks(context).length > 0 && blocks(context).every(item => !inList(context, item.path) && Number.parseInt(String(item.record.attributes.indent ?? '0px'), 10) + amount >= 0 && Number.parseInt(String(item.record.attributes.indent ?? '0px'), 10) + amount <= 320) }), execute: context => {
    const selected = blocks(context);
    if (!selected.length || selected.some(item => inList(context, item.path))) return failure('INVALID_SELECTION');
    const steps: Step[] = [];
    for (const item of selected) {
      const value = `${Number.parseInt(String(item.record.attributes.indent ?? '0px'), 10) + amount}px`;
      if (!values(context, item.record.kind, 'indent', true).includes(value)) return failure('INVALID_ATTRIBUTE');
      steps.push({ type: 'setAttributes', path: item.path, attributes: { ...item.record.attributes, indent: value } });
    }
    return success({ steps });
  } };
  commands.horizontalRule = { label: 'Horizontal rule', state: context => ({ ...blockState(context), enabled: collapsed(context) && blocks(context).length === 1 }), execute: horizontalRule };
  commands.clearFormat = { label: 'Clear text formatting', state: textState, execute: context => mapMarks(context, marks => marks.filter(mark => !decoration[mark.kind])) };
  commands.copyFormat = { label: 'Copy text formatting', state: textState, execute: context => {
    if (!textState(context).enabled) return failure('INVALID_SELECTION');
    const marks = collapsed(context) ? caretMarks(context) : selectedText(context)[0]!.record.marks;
    copied = marks.filter(mark => decoration[mark.kind]).map(mark => ({ kind: mark.kind, attributes: { ...mark.attributes } })); repeating = false;
    return success({ steps: [] });
  } };
  for (const [name, repeat] of [['paintFormat', false], ['paintFormatRepeat', true]] as const) commands[name] = { label: repeat ? 'Apply formatting repeatedly' : 'Apply copied formatting once', state: context => ({ ...textState(context), enabled: copied !== undefined && textState(context).enabled, active: copied !== undefined && repeating === repeat }), execute: context => {
    if (copied === undefined || !textState(context).enabled) return failure('FORMAT_PAINT_UNAVAILABLE');
    const captured = copied;
    const result = mapMarks(context, marks => [...marks.filter(mark => !decoration[mark.kind]), ...captured]);
    if (result.ok) { repeating = repeat; if (!repeat) copied = undefined; }
    return result;
  } };
  commands.cancelFormatPaint = { label: 'Cancel format painter', state: () => ({ ...enabled, enabled: copied !== undefined, active: copied !== undefined }), execute: () => { copied = undefined; repeating = false; return success({ steps: [] }); } };
  for (const [name, mode, label] of [['upperCase', 'upper', 'Uppercase'], ['lowerCase', 'lower', 'Lowercase'], ['titleCase', 'title', 'Title case']] as const) commands[name] = { label, state: context => ({ ...textState(context), enabled: context.selection.type === 'text' && !collapsed(context) && selectedText(context).length > 0 }), execute: context => changeCase(context, mode) };
  return { id: 'formatting', commands };
}
