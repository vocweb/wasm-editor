import { failure, success } from '../../../browser/src/api/types';
import type { Command, CommandContext, CommandOperation, CommandState, Plugin, Result } from '../../../browser/src/api/types';
import { comparePositions } from '../../formatting/src/selection';
import { replacementSteps, searchMatches, selectedMatch } from './matches';
import type { SearchQuery } from './matches';
import { mountSearch } from './ui';
export type { SearchQuery } from './matches';

/**
 * 検索状態を instance 内に閉じ、別 editor の検索条件を共有しない。
 * Giữ trạng thái tìm trong instance để không chia sẻ điều kiện giữa editor.
 * @returns 検索と置換の command・UI を持つ plugin。
 * Plugin command và UI tìm, thay thế.
 * @example const plugin = search();
 */
export function search(): Plugin {
  let query: SearchQuery = { text: '' };
  function configure(value?: string): Result<SearchQuery> {
    if (value === undefined) return success(query);
    let input: unknown;
    try { input = JSON.parse(value); } catch { return failure('INVALID_SEARCH_QUERY'); }
    if (!input || typeof input !== 'object' || !('text' in input) || typeof input.text !== 'string') return failure('INVALID_SEARCH_QUERY');
    const candidate = input as SearchQuery;
    if ((candidate.replacement !== undefined && typeof candidate.replacement !== 'string') || (candidate.matchCase !== undefined && typeof candidate.matchCase !== 'boolean') || (candidate.wholeWord !== undefined && typeof candidate.wholeWord !== 'boolean')) return failure('INVALID_SEARCH_QUERY');
    query = { text: candidate.text, replacement: candidate.replacement ?? '', matchCase: candidate.matchCase ?? false, wholeWord: candidate.wholeWord ?? false };
    return success(query);
  }
  function state(context: CommandContext, replacing = false, all = false): CommandState {
    const matches = searchMatches(context, query); const current = selectedMatch(context, matches);
    const writable = matches.filter(match => !match.protected).length;
    return { enabled: replacing ? (all ? writable > 0 : current >= 0 && !matches[current]!.protected) : query.text.length > 0, active: false, mixed: false, value: JSON.stringify({ total: matches.length, current: current + 1, writable }) };
  }
  function find(context: CommandContext, value: string | undefined, previous: boolean): Result<CommandOperation> {
    const configured = configure(value); if (!configured.ok) return configured;
    const matches = searchMatches(context, query);
    if (!matches.length) return failure('SEARCH_NOT_FOUND');
    let index = previous ? matches.length - 1 : 0;
    if (context.selection.type === 'text') {
      const { anchor, head } = context.selection;
      const forward = comparePositions(anchor, head) <= 0;
      const edge = previous ? (forward ? anchor : head) : (forward ? head : anchor);
      const current = selectedMatch(context, matches);
      const candidates = matches.map((match, candidateIndex) => ({ match, candidateIndex }));
      const candidate = (previous ? candidates.reverse() : candidates).find(item => item.candidateIndex !== current && (previous ? comparePositions(item.match.selection.head, edge) <= 0 : comparePositions(item.match.selection.anchor, edge) >= 0));
      if (candidate) index = candidate.candidateIndex;
    }
    return success({ steps: [], selection: matches[index]!.selection });
  }
  function replace(context: CommandContext, value: string | undefined, all: boolean): Result<CommandOperation> {
    const configured = configure(value); if (!configured.ok) return configured;
    const matches = searchMatches(context, query);
    if (!matches.length) return failure('SEARCH_NOT_FOUND');
    const current = selectedMatch(context, matches);
    if (!all && current < 0) return failure('SEARCH_MATCH_NOT_SELECTED');
    const targets = all ? matches.filter(match => !match.protected) : [matches[current]!];
    if (!targets.length || targets.some(match => match.protected)) return failure('READ_ONLY');
    const diagnostics = all && targets.length < matches.length ? [{ code: 'SEARCH_PROTECTED_SKIPPED', message: `${matches.length - targets.length} protected matches were not replaced.` }] : [];
    return success({ steps: replacementSteps(targets, query.replacement ?? '') }, diagnostics);
  }
  const commands: Record<string, Command> = {
    findNext: { label: 'Find next', readOnly: true, execute: (context, value) => find(context, value, false), state: context => state(context) },
    findPrevious: { label: 'Find previous', readOnly: true, execute: (context, value) => find(context, value, true), state: context => state(context) },
    replaceMatch: { label: 'Replace match', execute: (context, value) => replace(context, value, false), state: context => state(context, true) },
    replaceAll: { label: 'Replace all', execute: (context, value) => replace(context, value, true), state: context => state(context, true, true) },
  };
  return { id: 'search', commands, setup: editor => mountSearch(editor, value => { query = value; }) };
}
