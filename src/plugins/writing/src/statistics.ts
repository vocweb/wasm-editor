import type { Editor } from '../../../browser/src/editor';

/**
 * 利用者が読む単位で数え、UTF-16 の長さを文字数と混同しない。
 * Đếm theo đơn vị người dùng đọc để không nhầm độ dài UTF-16 với số ký tự.
 * @example const statistics = countText('Xin chào', 'vi');
 */
export interface TextStatistics {
  /** Intl.Segmenter が word-like と判定した単位を数える。
   * Đếm đơn vị Intl.Segmenter xác định là word-like. */
  readonly words: number;
  /** grapheme cluster を数え、結合文字を分割しない。
   * Đếm cụm grapheme để không tách ký tự kết hợp. */
  readonly characters: number
}
/**
 * 言語の分割規則で数え、code unit の長さで利用者の文字を数えない。
 * Đếm bằng quy tắc phân đoạn ngôn ngữ, không đếm chữ người dùng theo độ dài code unit.
 * @param text - 計数する平文。
 * Văn bản thuần cần đếm.
 * @param locale - Intl.Segmenter の locale。既定は en。
 * Locale của Intl.Segmenter; mặc định en.
 * @returns word-like 単位と grapheme の数。無効 locale は例外となる。
 * Số đơn vị word-like và grapheme; locale sai gây exception.
 * @example const statistics = countText('Xin chào', 'vi');
 */
export function countText(text: string, locale = 'en'): TextStatistics {
  let characters = 0;
  for (const _part of new Intl.Segmenter(locale, { granularity: 'grapheme' }).segment(text)) characters++;
  let words = 0;
  for (const part of new Intl.Segmenter(locale, { granularity: 'word' }).segment(text)) if (part.isWordLike) words++;
  return { words, characters };
}
const blockSelector = 'p,h1,h2,h3,h4,h5,h6,pre,figcaption,caption';
function at(root: HTMLElement, path: readonly number[]): HTMLElement | null {
  let node = root.firstElementChild as HTMLElement | null;
  for (const index of path) { if (!node) return null; node = [...node.children].filter(child => child.hasAttribute('data-we-node'))[index] as HTMLElement | undefined ?? null; }
  return node;
}
export function mountStatistics(editor: Editor): () => void {
  const output = editor.element.ownerDocument.createElement('output'); output.className = 'wasme-statistics'; output.setAttribute('aria-label', 'Document statistics');
  editor.ui.querySelector<HTMLElement>(':scope > .wasme-statusbar')!.append(output);
  const cache = new Map<HTMLElement, TextStatistics>(), dirty = new Set<HTMLElement>();
  let all = true, frame = 0, words = 0, characters = 0;
  const refresh = () => {
    frame = 0;
    if (all) {
      for (const [element, count] of cache) if (!editor.surface.contains(element)) { words -= count.words; characters -= count.characters; cache.delete(element); }
      for (const block of editor.surface.querySelectorAll<HTMLElement>(blockSelector)) dirty.add(block);
      all = false;
    }
    for (const block of dirty) {
      if (!editor.surface.contains(block)) continue;
      const text = [...block.querySelectorAll<HTMLElement>('[data-we-node="text"],[data-we-node="hard_break"]')].filter(element => element.closest(blockSelector) === block).map(element => element.dataset.weNode === 'hard_break' ? '\n' : element.textContent ?? '').join('');
      const locale = block.closest('[lang]')?.getAttribute('lang') || 'en';
      let count: TextStatistics;
      try { count = countText(text, locale); } catch { count = countText(text, 'en'); }
      const previous = cache.get(block); words += count.words - (previous?.words ?? 0); characters += count.characters - (previous?.characters ?? 0); cache.set(block, count);
    }
    dirty.clear(); output.textContent = `${words} words · ${characters} characters`;
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(refresh); };
  const unsubscribe = editor.on('documentChange', change => {
    if (!change.deltas.length) all = true;
    for (const delta of change.deltas) {
      if (delta.type === 'children' || delta.type === 'attributes' && delta.path.length === 0) { all = true; continue; }
      if (delta.type === 'selection') continue;
      const node = at(editor.surface, delta.path), block = node?.closest<HTMLElement>(blockSelector); if (block) dirty.add(block);
    }
    schedule();
  });
  schedule();
  return () => { unsubscribe(); cancelAnimationFrame(frame); cache.clear(); dirty.clear(); output.remove(); };
}
