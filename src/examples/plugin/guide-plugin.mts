import type { Plugin } from '@wasm-editor/editor';

export function guidePlugin(): Plugin {
  return {
    id: 'guide-emphasis',
    marks: { guide_emphasis: { attributes: {}, html: { tag: 'strong', attributes: {}, styles: {} } } },
    commands: {
      guideEmphasis: {
        label: 'Emphasize current text',
        execute(context) {
          if (context.selection.type !== 'text') return { ok: false, error: { code: 'TEXT_REQUIRED', message: 'Choose a text position.' }, diagnostics: [] };
          const path = context.selection.head.path, node = context.nodeAt(path);
          if (node.text === null) return { ok: false, error: { code: 'TEXT_REQUIRED', message: 'Choose a text position.' }, diagnostics: [] };
          return { ok: true, value: { steps: [{ type: 'setMarks', path, marks: [...node.marks.filter(mark => mark.kind !== 'guide_emphasis'), { kind: 'guide_emphasis', attributes: {} }] }] }, diagnostics: [] };
        },
      },
    },
  };
}
