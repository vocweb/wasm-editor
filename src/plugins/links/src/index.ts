import { failure, success } from '../../../browser/src/api/types';
import type { Attributes, Command, CommandContext, CommandState, Mark, Plugin } from '../../../browser/src/api/types';
import { mapMarks, selectedText } from '../../formatting/src/selection';

function marksAtSelection(context: CommandContext): readonly (readonly Mark[])[] {
  if (context.selection.type !== 'text') return [];
  const { anchor, head } = context.selection;
  if (anchor.offset === head.offset && anchor.path.length === head.path.length && anchor.path.every((part, index) => part === head.path[index])) {
    return [context.storedMarks ?? context.nodeAt(head.path).marks];
  }
  return selectedText(context).map(item => item.record.marks);
}

function linkState(context: CommandContext, attribute = 'href'): CommandState {
  const sets = marksAtSelection(context);
  const values = sets.map(marks => marks.find(mark => mark.kind === 'link')?.attributes[attribute]);
  const active = values.some(value => value !== undefined);
  const first = values[0];
  return { enabled: sets.length > 0, active, mixed: values.some(value => value !== first), ...(typeof first === 'string' ? { value: first } : {}) };
}

function field(attribute: 'href' | 'title' | 'target', label: string): Command {
  return {
    label, input: { label, ...(attribute === 'target' ? { options: ['_self', '_blank'] } : {}) },
    state: context => {
      const state = linkState(context, attribute);
      return { ...state, enabled: state.enabled && (attribute === 'href' || linkState(context).active) };
    },
    execute(context, value) {
      if (value === undefined || (attribute === 'href' && value.trim() === '')) return failure('LINK_URL_REQUIRED');
      if (attribute === 'target' && value !== '_self' && value !== '_blank') return failure('INVALID_LINK_TARGET');
      if (attribute !== 'href' && !linkState(context).active) return failure('LINK_REQUIRED');
      return mapMarks(context, marks => {
        const existing = marks.find(mark => mark.kind === 'link');
        if (!existing && attribute !== 'href') return marks;
        const attributes: Record<string, string | number | boolean> = { ...existing?.attributes, [attribute]: value };
        if (attribute === 'title' && value === '') delete attributes.title;
        const updated: Mark = { kind: 'link', attributes };
        return existing ? marks.map(mark => mark.kind === 'link' ? updated : mark) : [...marks, updated];
      });
    },
  };
}

function anchorPath(context: CommandContext): readonly number[] | null {
  if (context.selection.type !== 'text') return null;
  for (let depth = context.selection.head.path.length - 1; depth > 0; depth--) {
    const path = context.selection.head.path.slice(0, depth);
    const record = context.nodeAt(path);
    if (record.text === null) return path;
  }
  return null;
}

/**
 * リンクと anchor の変更を schema の検証に通す。
 * Đưa thay đổi liên kết và anchor qua kiểm tra schema.
 * @returns リンクと anchor の command を持つ plugin。
 * Plugin có command liên kết và anchor.
 * @example const plugin = links();
 */
export function links(): Plugin {
  return {
    id: 'links',
    commands: {
      link: field('href', 'Link URL'),
      linkTitle: field('title', 'Link title'),
      linkTarget: field('target', 'Link target'),
      unlink: {
        label: 'Remove link', state: context => ({ ...linkState(context), enabled: linkState(context).active }),
        execute: context => mapMarks(context, marks => marks.filter(mark => mark.kind !== 'link')),
      },
      anchor: {
        label: 'Anchor ID', input: { label: 'Anchor ID (empty generates an ID)' },
        state: context => {
          const path = anchorPath(context);
          const id = path ? context.nodeAt(path).attributes.id : undefined;
          return { enabled: path !== null, active: typeof id === 'string', mixed: false, ...(typeof id === 'string' ? { value: id } : {}) };
        },
        execute(context, value) {
          const path = anchorPath(context);
          if (!path) return failure('TEXT_SELECTION_REQUIRED');
          const record = context.nodeAt(path);
          const records = context.subtree([]);
          const identifiers = records.map(node => node.attributes.id).filter((id): id is string => typeof id === 'string');
          let id = value?.trim() ?? '';
          if (id === '') {
            const used = new Set(identifiers);
            for (const node of records) for (const mark of node.marks) for (const [name, mapping] of Object.entries(context.schema.marks[mark.kind]!.html.attributes)) {
              const target = mark.attributes[name];
              if (mapping === 'href' && typeof target === 'string' && target.startsWith('#')) {
                try { used.add(decodeURIComponent(target.slice(1))); } catch { used.add(target.slice(1)); }
              }
            }
            let suffix = 1;
            while (used.has(`anchor-${suffix}`)) suffix++;
            id = `anchor-${suffix}`;
          }
          if (identifiers.filter(existing => existing === id).length > (record.attributes.id === id ? 1 : 0)) return failure('DUPLICATE_ANCHOR_ID');
          return success({ steps: [{ type: 'setAttributes', path, attributes: { ...record.attributes, id } }] });
        },
      },
      removeAnchor: {
        label: 'Remove anchor',
        state: context => { const path = anchorPath(context); const active = !!path && typeof context.nodeAt(path).attributes.id === 'string'; return { enabled: active, active, mixed: false }; },
        execute(context) {
          const path = anchorPath(context);
          if (!path) return failure('TEXT_SELECTION_REQUIRED');
          const attributes: Record<string, Attributes[string]> = { ...context.nodeAt(path).attributes };
          delete attributes.id;
          return success({ steps: [{ type: 'setAttributes', path, attributes }] });
        },
      },
    },
  };
}
