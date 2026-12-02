import { failure, success } from '../../../browser/src/api/types';
import type { Attributes, Command, CommandContext, CommandOperation, CommandState, NodeRecord, Plugin, Position, Result, Selection } from '../../../browser/src/api/types';

type Tree = { record: NodeRecord; children: Tree[]; origin?: readonly number[] };
type ListRange = { path: readonly number[]; from: number; to: number };
const bulletStyles = ['disc', 'circle', 'square'];
const numberStyles = ['decimal', 'lower-alpha', 'upper-alpha', 'lower-roman', 'upper-roman'];
function same(a: readonly number[], b: readonly number[]): boolean { return a.length === b.length && a.every((part, index) => b[index] === part); }
function compare(a: Position, b: Position): number {
  for (let i = 0; i < Math.min(a.path.length, b.path.length); i++) if (a.path[i] !== b.path[i]) return a.path[i]! - b.path[i]!;
  return a.path.length - b.path.length || a.offset - b.offset;
}
function endpoints(context: CommandContext): [Position, Position] | null {
  if (context.selection.type !== 'text') return null;
  const { anchor, head } = context.selection;
  return compare(anchor, head) <= 0 ? [anchor, head] : [head, anchor];
}
function isList(record: NodeRecord): boolean { return record.kind === 'bullet_list' || record.kind === 'ordered_list'; }
function listAt(context: CommandContext, position: Position): readonly number[] | null {
  for (let depth = position.path.length - 1; depth > 0; depth--) {
    const path = position.path.slice(0, depth);
    if (context.schema.nodes[context.nodeAt(path).kind]?.role === 'table') return null;
    if (isList(context.nodeAt(path))) return path;
  }
  return null;
}
function listRange(context: CommandContext): ListRange | null {
  const points = endpoints(context); if (!points) return null;
  const [start, end] = points;
  const path = listAt(context, start); if (!path) return null;
  for (let depth = path.length; depth > 0; depth--) {
    const candidate = path.slice(0, depth);
    if (isList(context.nodeAt(candidate)) && candidate.every((part, index) => end.path[index] === part)) {
      return { path: candidate, from: start.path[depth]!, to: end.path[depth]! + 1 };
    }
  }
  return null;
}
function readTree(context: CommandContext, path: readonly number[]): Tree {
  const records = context.subtree(path); let index = 0;
  const read = (origin: readonly number[]): Tree => {
    const record = records[index++]!;
    const children = Array.from({ length: record.children }, (_, child) => read([...origin, child]));
    return { record, children, origin };
  };
  return read(path);
}
function flatten(tree: Tree): NodeRecord[] { return [{ ...tree.record, children: tree.children.length }, ...tree.children.flatMap(flatten)]; }
function node(kind: string, children: Tree[], attributes: Attributes = {}): Tree { return { record: { kind, attributes, marks: [], text: null, children: children.length }, children }; }
function withoutId(attributes: Attributes): Attributes { const { id: _id, ...rest } = attributes; return rest; }
function cloneContainer(tree: Tree, children: Tree[], retainId: boolean): Tree {
  return { record: { ...tree.record, attributes: retainId ? tree.record.attributes : withoutId(tree.record.attributes) }, children };
}
function findOrigin(trees: readonly Tree[], original: readonly number[], path: readonly number[], from: number): readonly number[] | null {
  for (let index = 0; index < trees.length; index++) {
    const tree = trees[index]!; const current = [...path, from + index];
    if (tree.origin && same(tree.origin, original)) return current;
    const found = findOrigin(tree.children, original, current, 0); if (found) return found;
  }
  return null;
}
function replace(context: CommandContext, path: readonly number[], from: number, to: number, trees: Tree[], caret?: Position): Result<CommandOperation> {
  let selection: Selection = context.selection;
  if (caret) selection = { type: 'text', anchor: caret, head: caret };
  else if (selection.type === 'text') {
    const map = (position: Position): Position => {
      const mapped = findOrigin(trees, position.path, path, from);
      return mapped ? { path: mapped, offset: position.offset } : position;
    };
    selection = { type: 'text', anchor: map(selection.anchor), head: map(selection.head) };
  }
  return success({ steps: [{ type: 'replaceChildren', path, from, to, insert: trees.flatMap(flatten) }], selection });
}
function replaceList(context: CommandContext, path: readonly number[], trees: Tree[], caret?: Position): Result<CommandOperation> {
  return replace(context, path.slice(0, -1), path.at(-1)!, path.at(-1)! + 1, trees, caret);
}
function state(context: CommandContext, predicate: (range: ListRange) => boolean = () => true): CommandState {
  const range = listRange(context);
  return { enabled: range !== null && predicate(range), active: false, mixed: false };
}
function convertTree(tree: Tree, kind: string, task: boolean, multilevel: boolean): Tree {
  const { start: _start, reversed: _reversed, style: _style, multilevel: _multi, ...common } = tree.record.attributes;
  tree.record = { ...tree.record, kind, attributes: { ...common, ...(kind === 'ordered_list' ? { start: tree.record.attributes.start ?? 1 } : {}), ...(multilevel ? { multilevel: true, style: 'decimal' } : {}) } };
  for (const item of tree.children) {
    const { checked: _checked, ...attrs } = item.record.attributes;
    item.record = { ...item.record, attributes: task ? { ...attrs, checked: item.record.attributes.checked ?? false } : attrs };
    for (const child of item.children) if (isList(child.record) && multilevel) convertTree(child, kind, false, true);
  }
  return tree;
}
function promote(tree: Tree, children: Tree[]): Tree[] {
  const id = tree.record.attributes.id;
  if (id === undefined || children.length === 0) return children;
  const first = children[0]!;
  if (first.record.attributes.id === undefined) {
    first.record = { ...first.record, attributes: { ...first.record.attributes, id } };
    return children;
  }
  return [node('blockquote', children, { id })];
}
function enterState(context: CommandContext): CommandState {
  const result = state(context);
  const points = endpoints(context);
  if (points) for (const position of points) {
    for (let depth = position.path.length - 1; depth > 0; depth--) {
      if (context.nodeAt(position.path.slice(0, depth)).kind === 'code_block') return { ...result, enabled: false };
    }
  }
  return result;
}
function makeList(context: CommandContext, kind: string, task = false, multilevel = false): Result<CommandOperation> {
  const range = listRange(context);
  if (range) return replaceList(context, range.path, [convertTree(readTree(context, range.path), kind, task, multilevel)]);
  const points = endpoints(context); if (!points) return failure('INVALID_SELECTION');
  const [start, end] = points;
  const blockPath = (position: Position): readonly number[] => {
    for (let depth = position.path.length - 1; depth > 0; depth--) {
      const path = position.path.slice(0, depth);
      const role = context.schema.nodes[context.nodeAt(path).kind]?.role;
      if (role === 'block' || role === 'table') return path;
    }
    return position.path.slice(0, 1);
  };
  const startBlock = blockPath(start); const endBlock = blockPath(end);
  let depth = 0;
  while (depth < Math.min(startBlock.length, endBlock.length) - 1 && startBlock[depth] === endBlock[depth]) depth++;
  const parent = startBlock.slice(0, depth);
  const from = startBlock[depth]!; const to = endBlock[depth]! + 1;
  const items: Tree[] = [];
  for (let index = from; index < to; index++) {
    const tree = readTree(context, [...parent, index]);
    if (isList(tree.record)) {
      if (tree.record.attributes.id === undefined) items.push(...tree.children);
      else items.push(node('list_item', [tree]));
    }
    else items.push(node('list_item', [tree]));
  }
  return replace(context, parent, from, to, [convertTree(node(kind, items), kind, task, multilevel)]);
}
function changeAttribute(context: CommandContext, name: string, value: string | number | boolean): Result<CommandOperation> {
  const range = listRange(context); if (!range) return failure('INVALID_SELECTION');
  return success({ steps: [{ type: 'setAttributes', path: range.path, attributes: { ...context.nodeAt(range.path).attributes, [name]: value } }] });
}
function indent(context: CommandContext): Result<CommandOperation> {
  const range = listRange(context); if (!range || range.from === 0) return failure('INVALID_SELECTION');
  const tree = readTree(context, range.path);
  const moved = tree.children.splice(range.from, range.to - range.from);
  const previous = tree.children[range.from - 1]!;
  const last = previous.children.at(-1);
  if (last && isList(last.record) && last.record.kind === tree.record.kind) last.children.push(...moved);
  else previous.children.push(cloneContainer(tree, moved, false));
  return replaceList(context, range.path, [tree]);
}
function outdent(context: CommandContext): Result<CommandOperation> {
  const range = listRange(context); if (!range) return failure('INVALID_SELECTION');
  const tree = readTree(context, range.path);
  const selected = tree.children.slice(range.from, range.to);
  const ownerPath = range.path.slice(0, -1);
  if (ownerPath.length && context.nodeAt(ownerPath).kind === 'list_item') {
    const outerPath = ownerPath.slice(0, -1);
    const outer = readTree(context, outerPath);
    const owner = outer.children[ownerPath.at(-1)!]!;
    const nestedIndex = range.path.at(-1)!;
    const nested = owner.children[nestedIndex]!;
    const moved = nested.children.splice(range.from, range.to - range.from);
    const trailing = nested.children.splice(range.from);
    if (trailing.length) moved.at(-1)!.children.push(cloneContainer(nested, trailing, nested.children.length === 0));
    if (nested.children.length === 0) {
      owner.children.splice(nestedIndex, 1);
      if (!trailing.length) moved[0]!.children = promote(nested, moved[0]!.children);
    }
    moved.at(-1)!.children.push(...owner.children.splice(nestedIndex + (nested.children.length ? 1 : 0)));
    outer.children.splice(ownerPath.at(-1)! + 1, 0, ...moved);
    return replaceList(context, outerPath, [outer]);
  }
  const output: Tree[] = [];
  if (range.from) output.push(cloneContainer(tree, tree.children.slice(0, range.from), true));
  for (const item of selected) output.push(...promote(item, item.children));
  if (range.to < tree.children.length) output.push(cloneContainer(tree, tree.children.slice(range.to), range.from === 0));
  if (range.from === 0 && range.to === tree.children.length) return replaceList(context, range.path, promote(tree, output));
  return replaceList(context, range.path, output);
}
function split(tree: Tree, path: readonly number[], offset: number, retainLeft = true): [Tree, Tree] {
  if (!path.length) {
    const text = tree.record.text!;
    return [{ ...tree, record: { ...tree.record, text: text.slice(0, offset), attributes: retainLeft ? tree.record.attributes : withoutId(tree.record.attributes) } }, { record: { ...tree.record, text: text.slice(offset), attributes: retainLeft ? withoutId(tree.record.attributes) : tree.record.attributes }, children: [] }];
  }
  const index = path[0]!;
  const [before, after] = split(tree.children[index]!, path.slice(1), offset, retainLeft);
  return [cloneContainer(tree, [...tree.children.slice(0, index), before], retainLeft), cloneContainer(tree, [after, ...tree.children.slice(index + 1)], !retainLeft)];
}
function firstText(tree: Tree, path: readonly number[]): Position | null {
  if (tree.record.text !== null) return { path, offset: 0 };
  for (let i = 0; i < tree.children.length; i++) { const found = firstText(tree.children[i]!, [...path, i]); if (found) return found; }
  return null;
}
function emptyItem(tree: Tree): boolean {
  return tree.children.length === 1 && tree.children[0]!.record.kind === 'paragraph' && tree.children[0]!.children.every(child => child.record.text === '');
}
function enter(context: CommandContext): Result<CommandOperation> {
  const range = listRange(context); const points = endpoints(context);
  if (!range || !points || !enterState(context).enabled) return failure('INVALID_SELECTION');
  const [start, end] = points;
  const tree = readTree(context, range.path);
  const first = tree.children[range.from]!; const last = tree.children[range.to - 1]!;
  if (range.from === range.to - 1 && emptyItem(first)) return outdent(context);
  const [before] = split(first, start.path.slice(range.path.length + 1), start.offset);
  const [, after] = split(last, end.path.slice(range.path.length + 1), end.offset, range.from === range.to - 1);
  if (Object.hasOwn(after.record.attributes, 'checked')) after.record = { ...after.record, attributes: { ...after.record.attributes, checked: false } };
  tree.children.splice(range.from, range.to - range.from, before, after);
  const caret = firstText(after, [...range.path, range.from + 1]);
  if (!caret) return failure('INVALID_SELECTION');
  return replaceList(context, range.path, [tree], caret);
}
function continueStart(context: CommandContext): number | null {
  const range = listRange(context); if (!range || context.nodeAt(range.path).kind !== 'ordered_list') return null;
  const siblings = context.childrenAt(range.path.slice(0, -1));
  for (let index = range.path.at(-1)! - 1; index >= 0; index--) {
    const previous = siblings[index]!;
    if (previous.kind === 'ordered_list') {
      const start = Number(previous.attributes.start ?? (previous.attributes.reversed ? previous.children : 1));
      const value = start + (previous.attributes.reversed ? -previous.children : previous.children);
      return value >= 1 && value <= 1_000_000 ? value : null;
    }
  }
  return null;
}
function listState(context: CommandContext, kind: string, task: boolean, multi: boolean): CommandState {
  const points = endpoints(context); if (!points) return { enabled: false, active: false, mixed: false };
  const range = listRange(context); if (!range) return { enabled: true, active: false, mixed: listAt(context, points[0]) !== null || listAt(context, points[1]) !== null };
  const record = context.nodeAt(range.path);
  const items = context.childrenAt(range.path).slice(range.from, range.to);
  const matches = items.map(item => record.kind === kind && (task ? Object.hasOwn(item.attributes, 'checked') : !Object.hasOwn(item.attributes, 'checked')) && Boolean(record.attributes.multilevel) === multi);
  return { enabled: true, active: matches.every(Boolean), mixed: matches.some(Boolean) && !matches.every(Boolean) };
}

/**
 * リストの構造変更を operation にまとめ、文字だけの置換で階層を壊さない。
 * Gom thay đổi cấu trúc danh sách thành operation để không hỏng cấp khi chỉ thay chữ.
 * @returns 箇条書き・番号・task リストの plugin。
 * Plugin danh sách chấm, số và task.
 * @example const plugin = lists();
 */
export function lists(): Plugin {
  const orderedState = (context: CommandContext): CommandState => state(context, range => context.nodeAt(range.path).kind === 'ordered_list');
  const commands: Record<string, Command> = {};
  for (const [name, label, kind, task, multi] of [
    ['bulletList', 'Bullet list', 'bullet_list', false, false], ['orderedList', 'Numbered list', 'ordered_list', false, false],
    ['taskList', 'Task list', 'bullet_list', true, false], ['multilevelList', 'Multilevel numbering', 'ordered_list', false, true],
  ] as const) commands[name] = { label, execute: context => makeList(context, kind, task, multi), state: context => listState(context, kind, task, multi) };
  commands.listStyle = { label: 'List style', input: { label: 'List style', options: [...bulletStyles, ...numberStyles], value: 'disc' },
    state: context => { const result = state(context); const range = listRange(context); return range ? { ...result, value: String(context.nodeAt(range.path).attributes.style ?? (context.nodeAt(range.path).kind === 'ordered_list' ? 'decimal' : 'disc')) } : result; },
    execute: (context, value) => {
      const range = listRange(context); if (!range) return failure('INVALID_SELECTION');
      const styles = context.nodeAt(range.path).kind === 'ordered_list' ? numberStyles : bulletStyles;
      return value && styles.includes(value) ? changeAttribute(context, 'style', value) : failure('INVALID_ATTRIBUTE');
    } };
  commands.listStart = { label: 'Starting number', input: { label: 'Starting number', value: '1' }, state: context => { const result = orderedState(context); const range = listRange(context); return range ? { ...result, value: String(context.nodeAt(range.path).attributes.start ?? 1) } : result; },
    execute: (context, value) => orderedState(context).enabled && value && /^[0-9]+$/.test(value) && Number(value) >= 1 && Number(value) <= 1_000_000 ? changeAttribute(context, 'start', Number(value)) : failure('INVALID_ATTRIBUTE') };
  commands.listReversed = { label: 'Reverse numbering', state: context => { const result = orderedState(context); const range = listRange(context); return { ...result, active: range !== null && context.nodeAt(range.path).attributes.reversed === true }; },
    execute: context => { const range = listRange(context); return range && orderedState(context).enabled ? changeAttribute(context, 'reversed', context.nodeAt(range.path).attributes.reversed !== true) : failure('INVALID_SELECTION'); } };
  commands.listContinue = { label: 'Continue numbering', state: context => ({ enabled: continueStart(context) !== null, active: false, mixed: false }), execute: context => { const start = continueStart(context); return start === null ? failure('INVALID_SELECTION') : changeAttribute(context, 'start', start); } };
  commands.listRestart = { label: 'Restart numbering', state: orderedState, execute: context => orderedState(context).enabled ? changeAttribute(context, 'start', 1) : failure('INVALID_SELECTION') };
  commands.toggleTask = { label: 'Toggle task', state: context => { const range = listRange(context); if (!range) return { enabled: false, active: false, mixed: false }; const items = context.childrenAt(range.path).slice(range.from, range.to); return { enabled: items.every(item => Object.hasOwn(item.attributes, 'checked')), active: items.every(item => item.attributes.checked === true), mixed: items.some(item => item.attributes.checked === true) && !items.every(item => item.attributes.checked === true) }; },
    execute: context => {
      const range = listRange(context); if (!range) return failure('INVALID_SELECTION');
      const items = context.childrenAt(range.path).slice(range.from, range.to);
      if (!items.every(item => Object.hasOwn(item.attributes, 'checked'))) return failure('INVALID_SELECTION');
      const checked = !items.every(item => item.attributes.checked === true);
      return success({ steps: items.map((item, index) => ({ type: 'setAttributes' as const, path: [...range.path, range.from + index], attributes: { ...item.attributes, checked } })) });
    } };
  commands.listIndent = { label: 'Indent list', shortcut: 'Tab', state: context => ({ ...state(context, range => range.from > 0), enabled: enterState(context).enabled && state(context, range => range.from > 0).enabled }), execute: indent };
  commands.listOutdent = { label: 'Outdent list', shortcut: 'Shift+Tab', state: enterState, execute: outdent };
  commands.listEnter = { label: 'Split list item', shortcut: 'Enter', state: enterState, execute: enter };
  commands.listBackspace = { label: 'Exit first list item', shortcut: 'Backspace', state: context => {
    const range = listRange(context);
    const points = endpoints(context);
    const enabled = !!range && range.from === 0 && range.to === 1 && !!points && compare(points[0], points[1]) === 0 && points[0].offset === 0 && points[0].path.slice(range.path.length).every(index => index === 0) && enterState(context).enabled;
    return { enabled, active: false, mixed: false };
  }, execute: outdent };
  return { id: 'lists', commands };
}
