import { failure, success } from '../../../browser/src/api/types';
import type { Attributes, Command, CommandContext, CommandOperation, CommandState, NodeRecord, Plugin, Position, Result, Step } from '../../../browser/src/api/types';
import { mapMarks, selectedText } from '../../formatting/src/selection';
import { codeLanguages, highlightCode } from './highlight';
export { codeLanguages, highlightCode } from './highlight';
export type { CodeLanguage, HighlightSpan, HighlightKind } from './highlight';

interface Block { readonly path: readonly number[]; readonly record: NodeRecord; readonly children: readonly NodeRecord[]; readonly text: string }
interface Edit { readonly from: number; readonly to: number; readonly insert: string }
const plain = (text: string): NodeRecord => ({ kind: 'text', attributes: {}, marks: [], text, children: 0 });
const samePath = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((part, index) => part === b[index]);
const state = (enabled: boolean, active = false): CommandState => ({ enabled, active, mixed: false });

function blockAt(context: CommandContext, position: Position): Block | null {
  const path = position.path.slice(0, -1);
  if (path.length === 0) return null;
  const record = context.nodeAt(path);
  if (!(record.kind === 'paragraph' || /^heading[1-6]$/.test(record.kind) || record.kind === 'code_block')) return null;
  const children = context.childrenAt(path);
  if (children.some(child => child.text === null && child.kind !== 'hard_break')) return null;
  return { path, record, children, text: children.map(child => child.kind === 'hard_break' ? '\n' : child.text ?? '').join('') };
}

function blocksAtSelection(context: CommandContext): readonly Block[] {
  if (context.selection.type !== 'text') return [];
  const items = selectedText(context);
  const positions: readonly Position[] = items.length > 0 ? items.map(item => ({ path: item.path, offset: item.from })) : [context.selection.head];
  const blocks: Block[] = [];
  const seen = new Set<string>();
  for (const position of positions) {
    const key = position.path.slice(0, -1).join('.');
    if (seen.has(key)) continue;
    seen.add(key);
    const block = blockAt(context, position);
    if (!block) return [];
    blocks.push(block);
  }
  return blocks;
}

function codeBlocks(context: CommandContext): readonly Block[] {
  if (context.selection.type !== 'text') return [];
  const anchor = context.nodeAt(context.selection.anchor.path.slice(0, -1));
  const head = context.nodeAt(context.selection.head.path.slice(0, -1));
  if (anchor.kind !== 'code_block' || head.kind !== 'code_block') return [];
  const blocks = blocksAtSelection(context);
  return blocks.every(block => block.record.kind === 'code_block') ? blocks : [];
}

function offsetIn(block: Block, position: Position): number {
  let offset = position.offset;
  const index = position.path[position.path.length - 1] ?? 0;
  for (let child = 0; child < index; child++) {
    const record = block.children[child]!;
    offset += record.kind === 'hard_break' ? 1 : record.text?.length ?? 0;
  }
  return offset;
}

function contains(block: Block, position: Position): boolean {
  return position.path.length === block.path.length + 1 && block.path.every((part, index) => position.path[index] === part);
}

function mapOffset(offset: number, edits: readonly Edit[]): number {
  let delta = 0;
  for (const edit of edits) {
    if (offset < edit.from) break;
    if (offset <= edit.to) return edit.from + delta + edit.insert.length;
    delta += edit.insert.length - (edit.to - edit.from);
  }
  return offset + delta;
}

function editBlocks(context: CommandContext, changes: readonly { readonly block: Block; readonly edits: readonly Edit[] }[], collapse = false): Result<CommandOperation> {
  if (context.selection.type !== 'text') return failure('TEXT_SELECTION_REQUIRED');
  const steps: Step[] = [];
  for (const { block, edits } of changes) {
    let text = block.text;
    for (let index = edits.length - 1; index >= 0; index--) {
      const edit = edits[index]!;
      text = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
    }
    steps.push({ type: 'replaceChildren', path: block.path, from: 0, to: block.record.children, insert: [plain(text)] });
  }
  const map = (position: Position): Position => {
    const change = changes.find(item => contains(item.block, position));
    return change ? { path: [...change.block.path, 0], offset: mapOffset(offsetIn(change.block, position), change.edits) } : position;
  };
  const anchor = map(context.selection.anchor);
  const head = map(context.selection.head);
  return success({ steps, selection: { type: 'text', anchor: collapse ? head : anchor, head }, storedMarks: [] });
}

function indent(context: CommandContext, outdent: boolean): Result<CommandOperation> {
  const blocks = codeBlocks(context);
  if (context.selection.type !== 'text' || blocks.length === 0) return failure('CODE_SELECTION_REQUIRED');
  const { anchor, head } = context.selection;
  const changes = blocks.map(block => {
    const offsets = [anchor, head].filter(position => contains(block, position)).map(position => offsetIn(block, position));
    const anchorHere = contains(block, anchor), headHere = contains(block, head);
    const from = anchorHere && headHere ? Math.min(...offsets) : blocks[0] === block ? offsets[0] ?? 0 : 0;
    const to = anchorHere && headHere ? Math.max(...offsets) : blocks[blocks.length - 1] === block ? offsets[0] ?? block.text.length : block.text.length;
    const start = from === 0 ? 0 : block.text.lastIndexOf('\n', from - 1) + 1;
    const edits: Edit[] = [];
    let line = start;
    while (line <= to) {
      if (line === to && to > from) break;
      const remove = outdent ? block.text[line] === '\t' ? 1 : block.text.slice(line, line + 2).match(/^ {1,2}/)?.[0].length ?? 0 : 0;
      if (!outdent || remove > 0) edits.push({ from: line, to: line + remove, insert: outdent ? '' : '  ' });
      const next = block.text.indexOf('\n', line);
      if (next < 0) break;
      line = next + 1;
    }
    return { block, edits };
  });
  return editBlocks(context, changes);
}

function convert(context: CommandContext): Result<CommandOperation> {
  const blocks = blocksAtSelection(context);
  if (context.selection.type !== 'text' || blocks.length === 0) return failure('TEXT_BLOCK_SELECTION_REQUIRED');
  const kind = blocks.every(block => block.record.kind === 'code_block') ? 'paragraph' : 'code_block';
  const steps: Step[] = [...blocks].reverse().map(block => {
    const attributes: Record<string, Attributes[string]> = {};
    const allowed = context.schema.nodes[kind]?.attributes;
    for (const [key, value] of Object.entries(block.record.attributes)) {
      if (allowed ? key in allowed : ['id', 'reference', 'protected', 'lang', 'dir'].includes(key)) attributes[key] = value;
    }
    if (kind === 'code_block') attributes.language = block.record.kind === 'code_block' ? block.record.attributes.language ?? 'plaintext' : 'plaintext';
    return { type: 'replaceChildren', path: block.path.slice(0, -1), from: block.path[block.path.length - 1]!, to: block.path[block.path.length - 1]! + 1,
      insert: [{ kind, attributes, marks: [], text: null, children: 1 }, plain(block.text)] };
  });
  const map = (position: Position): Position => {
    const block = blocks.find(item => contains(item, position));
    return block ? { path: [...block.path, 0], offset: offsetIn(block, position) } : position;
  };
  return success({ steps, selection: { type: 'text', anchor: map(context.selection.anchor), head: map(context.selection.head) }, storedMarks: [] });
}

/**
 * code の平文を保ったまま編集と装飾を分離する。
 * Tách sửa và tô sáng code mà vẫn giữ văn bản thuần.
 * @returns code 編集 command と遅延 highlight の plugin。
 * Plugin command sửa code và tô sáng trì hoãn.
 * @example const plugin = code();
 */
export function code(): Plugin {
  const inCode = (context: CommandContext): CommandState => { const enabled = codeBlocks(context).length > 0; return state(enabled, enabled); };
  const commands: Record<string, Command> = {
    inlineCode: {
      label: 'Inline code', state: context => {
        const items = selectedText(context);
        const sets = context.selection.type === 'text' && samePath(context.selection.anchor.path, context.selection.head.path) && context.selection.anchor.offset === context.selection.head.offset
          ? [context.storedMarks ?? context.nodeAt(context.selection.head.path).marks] : items.map(item => item.record.marks);
        const values = sets.map(marks => marks.some(mark => mark.kind === 'code'));
        return { enabled: sets.length > 0 && !blocksAtSelection(context).some(block => block.record.kind === 'code_block'), active: values.some(Boolean), mixed: values.some(value => value !== values[0]) };
      },
      execute(context) {
        const current = commands.inlineCode!.state!(context);
        if (!current.enabled) return failure('INLINE_CODE_OUTSIDE_BLOCK_REQUIRED');
        const active = current.active && !current.mixed;
        return mapMarks(context, marks => active ? marks.filter(mark => mark.kind !== 'code') : marks.some(mark => mark.kind === 'code') ? marks : [...marks, { kind: 'code', attributes: {} }]);
      },
    },
    codeBlock: {
      label: 'Code block', state: context => {
        const blocks = blocksAtSelection(context);
        const values = blocks.map(block => block.record.kind === 'code_block');
        return { enabled: blocks.length > 0, active: values.some(Boolean), mixed: values.some(value => value !== values[0]) };
      }, execute: convert,
    },
    codeLanguage: {
      label: 'Code language', input: { label: 'Code language', options: codeLanguages },
      state: context => {
        const blocks = codeBlocks(context);
        const values = blocks.map(block => String(block.record.attributes.language ?? 'plaintext'));
        return { enabled: blocks.length > 0, active: blocks.length > 0, mixed: values.some(value => value !== values[0]), ...(values[0] !== undefined ? { value: values[0] } : {}) };
      },
      execute(context, value) {
        if (!codeLanguages.some(language => language === value)) return failure('UNKNOWN_CODE_LANGUAGE');
        const blocks = codeBlocks(context);
        if (blocks.length === 0) return failure('CODE_SELECTION_REQUIRED');
        return success({ steps: blocks.map(block => ({ type: 'setAttributes', path: block.path, attributes: { ...block.record.attributes, language: value! } })) });
      },
    },
    codeEnter: {
      label: 'New code line', shortcut: 'Enter', state: context => {
        const blocks = codeBlocks(context);
        const block = blocks[0];
        return state(!!block && blocks.length === 1 && context.selection.type === 'text' && contains(block, context.selection.anchor) && contains(block, context.selection.head));
      },
      execute(context) {
        const blocks = codeBlocks(context);
        const block = blocks[0];
        if (context.selection.type !== 'text' || blocks.length !== 1 || !block || !contains(block, context.selection.anchor) || !contains(block, context.selection.head)) return failure('SINGLE_CODE_BLOCK_REQUIRED');
        const from = Math.min(offsetIn(block, context.selection.anchor), offsetIn(block, context.selection.head));
        const to = Math.max(offsetIn(block, context.selection.anchor), offsetIn(block, context.selection.head));
        const lineStart = from === 0 ? 0 : block.text.lastIndexOf('\n', from - 1) + 1;
        const prefix = block.text.slice(lineStart, from).match(/^[\t ]*/)?.[0] ?? '';
        return editBlocks(context, [{ block, edits: [{ from, to, insert: `\n${prefix}` }] }], true);
      },
    },
    codeIndent: { label: 'Indent code', shortcut: 'Tab', state: inCode, execute: context => indent(context, false) },
    codeOutdent: { label: 'Outdent code', shortcut: 'Shift+Tab', state: inCode, execute: context => indent(context, true) },
    codeExit: {
      label: 'Exit code block', state: context => state(codeBlocks(context).length === 1),
      execute(context) {
        const blocks = codeBlocks(context);
        const block = blocks[0];
        if (blocks.length !== 1 || !block) return failure('SINGLE_CODE_BLOCK_REQUIRED');
        const index = block.path[block.path.length - 1]! + 1;
        const parent = block.path.slice(0, -1);
        const position = { path: [...parent, index, 0], offset: 0 };
        return success({ steps: [{ type: 'replaceChildren', path: parent, from: index, to: index,
          insert: [{ kind: 'paragraph', attributes: {}, marks: [], text: null, children: 1 }, plain('')] }],
          selection: { type: 'text', anchor: position, head: position }, storedMarks: [] });
      },
    },
  };
  return { id: 'code', commands, highlightCode };
}
