import { failure, success } from '../../../browser/src/api/types';
import type { Command, CommandContext, CommandOperation, NodeRecord, Plugin, Position, Result } from '../../../browser/src/api/types';
import { ordered } from '../../../browser/src/input/operations';

const record = (kind: string, attributes: NodeRecord['attributes'] = {}, children = 0, text: string | null = null): NodeRecord => ({ kind, attributes, marks: [], text, children });
const containers: Readonly<Record<string, true>> = { document: true, nav: true, section: true, blockquote: true, li: true, td: true, th: true, details: true };

interface Target { readonly container: readonly number[]; readonly from: number; readonly to: number }

function commonPrefix(a: readonly number[], b: readonly number[]): number[] {
  const result: number[] = [];
  for (let index = 0; index < Math.min(a.length, b.length) && a[index] === b[index]; index++) result.push(a[index]!);
  return result;
}

// 選択の共通祖先から block を入れられる container を探し、複数 block を一つの spoiler にまとめる。
// Tìm container nhận block từ tổ tiên chung để gom nhiều block vào một spoiler.
function locate(context: CommandContext): Target | undefined {
  if (context.selection.type !== 'text') return undefined;
  if (!context.schema.nodes.spoiler) return undefined;
  const [start, end] = ordered(context.selection);
  const lca = commonPrefix(start.path, end.path);
  let container: readonly number[] | undefined;
  for (let depth = lca.length; depth >= 0; depth--) {
    const path = lca.slice(0, depth);
    const spec = context.schema.nodes[context.nodeAt(path).kind];
    if (spec?.children.includes('block') && containers[spec.html.tag] === true) { container = path; break; }
  }
  if (!container) return undefined;
  const first = start.path[container.length];
  const last = end.path[container.length];
  if (first === undefined || last === undefined) return undefined;
  const from = Math.min(first, last);
  const to = Math.max(first, last) + 1;
  for (let index = from; index < to; index++) {
    const role = context.schema.nodes[context.nodeAt([...container, index]).kind]?.role;
    if (role !== 'block' && role !== 'table') return undefined;
  }
  return { container, from, to };
}

interface TitleTarget { readonly path: readonly number[]; readonly summaryPath: readonly number[] }

// 選択を含む最も内側の spoiler と、その summary を返す。
// Trả spoiler gần nhất chứa vùng chọn và summary tương ứng.
function findSpoiler(context: CommandContext): TitleTarget | undefined {
  if (context.selection.type !== 'text') return undefined;
  const search = (path: readonly number[]): readonly number[] | undefined => {
    for (let depth = path.length; depth >= 0; depth--) {
      const candidate = path.slice(0, depth);
      if (context.nodeAt(candidate).kind === 'spoiler') return candidate;
    }
    return undefined;
  };
  const anchor = search(context.selection.anchor.path);
  const head = search(context.selection.head.path);
  if (!anchor || !head || anchor.join('/') !== head.join('/')) return undefined;
  const index = context.childrenAt(anchor).findIndex(child => context.schema.nodes[child.kind]?.html.tag === 'summary');
  if (index < 0) return undefined;
  return { path: anchor, summaryPath: [...anchor, index] };
}

const insertSpoiler: Command = {
  label: 'Insert spoiler',
  input: { label: 'Spoiler title' },
  state: context => locate(context) ? { enabled: true, active: false, mixed: false } : { enabled: false, active: false, mixed: false },
  execute(context, value = ''): Result<CommandOperation> {
    if (!context.schema.nodes.spoiler) return failure('SPOILER_UNAVAILABLE');
    const selection = context.selection;
    if (selection.type !== 'text') return failure('INVALID_SELECTION');
    const title = value.trim();
    if (!title) return failure('SPOILER_TITLE_REQUIRED');
    const target = locate(context);
    if (!target) return failure('INVALID_SELECTION');
    const { container, from, to } = target;
    const count = to - from;
    const insert: NodeRecord[] = [
      record('spoiler', {}, 1 + count),
      record('spoiler_title', {}, 1),
      record('text', {}, 0, title),
    ];
    for (let index = from; index < to; index++) insert.push(...context.subtree([...container, index]));
    const map = (position: Position): Position => ({
      ...position,
      path: [...container, from, 1 + position.path[container.length]! - from, ...position.path.slice(container.length + 1)],
    });
    return success({ steps: [{ type: 'replaceChildren', path: container, from, to, insert }], selection: { type: 'text', anchor: map(selection.anchor), head: map(selection.head) } });
  },
};

const spoilerTitle: Command = {
  label: 'Spoiler title',
  input: { label: 'Spoiler title' },
  state: context => {
    const target = findSpoiler(context);
    if (!target) return { enabled: false, active: false, mixed: false };
    const value = context.subtree(target.summaryPath).map(record => record.text ?? '').join('');
    return { enabled: true, active: false, mixed: false, value };
  },
  execute(context, value = ''): Result<CommandOperation> {
    const target = findSpoiler(context);
    if (!target) return failure('SPOILER_REQUIRED');
    const title = value.trim();
    if (!title) return failure('SPOILER_TITLE_REQUIRED');
    const summary = context.nodeAt(target.summaryPath);
    return success({ steps: [{ type: 'replaceChildren', path: target.summaryPath, from: 0, to: summary.children, insert: [record('text', {}, 0, title)] }] });
  },
};

/**
 * 見出し付きの折りたたみ領域を native disclosure として挿入する。
 * Chèn vùng gấp có tiêu đề dưới dạng disclosure native.
 * @returns spoiler command を提供する plugin。
 * Plugin cung cấp command spoiler.
 * @example const plugin = spoiler(); const result = await createEditor({ element, plugins: [plugin] });
 */
export function spoiler(): Plugin {
  return { id: 'spoiler', commands: { insertSpoiler, spoilerTitle } };
}
