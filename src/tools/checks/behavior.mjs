import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { request, run, finish } from './component.mjs';
import { validateTestRun } from './security.mjs';

const unit = (file, names) => ({ kind: 'vitest', file, names });
const rust = (file, names) => ({ kind: 'rust', file, names });
const node = (file, names) => ({ kind: 'node', file, names });
const browser = (file, names, config = 'src/tools/config/playwright.config.ts') => ({ kind: 'browser', file, names, config });
const formatUnit = names => unit('src/plugins/formatting/tests/commands.test.ts', names);
const formatBrowser = names => browser('src/tests/e2e/formatting.spec.ts', names);
const tableBrowser = names => browser('src/tests/e2e/tables.spec.ts', names);
const writingBrowser = names => browser('src/tests/e2e/writing.spec.ts', names);
const documentBrowser = names => browser('src/plugins/document/tests/document.spec.ts', names, 'src/plugins/document/tests/playwright.config.ts');
const tableStyle = 'basic table header caption styles and layout conversion preserve caption with diagnostics';
const documentStructure = 'title outline TOC and footnote dialogs keep real HTML/snapshot semantics and one-step undo';
const imageEditing = 'basic block image alt caption link resize and inline conversion preserve export and Undo';
const mappings = {
  C01: [rust('transaction_invariants', ['stale_readonly_and_quota_fail_without_commit']), browser('src/tests/e2e/viewer.spec.ts', ['invalid initialization leaves host content intact and failed schema registration cannot inject tags', 'an explicit retry can initialize after an earlier Wasm load failure'])],
  C02: [browser('src/tests/e2e/input.spec.ts', ['synthetic composition commits once, rejects busy host writes and restores failed input', 'composition keeps the original side of atom and mark boundaries', 'pending native input blocks host writes and applies only to its captured revision'])],
  C03: [rust('transaction_invariants', ['atomic_middle_failure_preserves_tree_selection_revision_and_history']), browser('src/tests/e2e/input.spec.ts', ['typing, Unicode deletion and undo keep untouched DOM and export committed content', 'synthetic composition commits once, rejects busy host writes and restores failed input', 'post-commit render failure recovers from core, and unrecoverable views stop further edits', 'undo restores a caret moved in the same event turn and replacement uses the browser target range'])],
  C04: [rust('interchange_roundtrip', ['snapshot_preserves_revision_selection_and_depth_sixty_four']), node('src/wasm/tests/boundary.mjs', ['actual Wasm edits deliver local payload, Unicode, undo, redo and snapshot round-trip']), browser('src/tests/e2e/input.spec.ts', ['reverse selection replacement and inline rich import remain one undoable mutation']), documentBrowser([documentStructure])],
  C05: [unit('src/plugins/asset-manager/tests/contract.test.ts', ['destroys every tracked operation, suppresses callbacks and refuses future work']), browser('src/tests/e2e/input.spec.ts', ['readonly, reentrancy, stale transactions and destroy cannot silently mutate content', 'pending native input blocks host writes and applies only to its captured revision']), browser('src/tests/e2e/viewer.spec.ts', ['independent instances, abort and repeated destroy restore host DOM and allow a fresh mount'])],
  F01: [formatBrowser(['basic formatting applies only selected text and undo restores content and selection', 'basic stored formatting follows typing and can be explicitly turned off', 'basic paragraph tools retain text through heading alignment and clear formatting', 'basic lists create multiple items split on Enter nest and undo']), rust('interchange_roundtrip', ['html_semantic_roundtrip_preserves_unicode_marks_lists_tables_and_code'])],
  F02: [browser('src/tests/e2e/clipboard.spec.ts', ['basic rich Copy uses only selected model marks and never serializes editor UI', 'basic failed write preserves Cut source, successful Cut and Undo are one operation', 'basic internal drag maps a forward move and Undo restores the entire source', 'basic stale or invalid drag cannot delete its source and external drop is sanitized'])],
  F03: [browser('src/tests/e2e/editor-shell.spec.ts', ['basic full viewport preserves selection keyboard focus and host layout on a narrow screen', 'basic empty placeholder stays view-only in readonly and UI direction remains independent of content']), formatBrowser(['basic link dialog preserves selection filters unsafe URL and supports safe target']), browser('src/tests/e2e/assets-media.spec.ts', [imageEditing])],
  S01: [formatUnit(['toggles strike on selected text', 'toggles superscript on selected text', 'toggles subscript on selected text']), unit('src/plugins/code/tests/commands.test.ts', ['uses stored inline marks and rejects content that cannot become plaintext without loss'])],
  S02: [formatUnit(['applies and round-trips font', 'applies and round-trips fontSize', 'applies and round-trips textColor', 'applies and round-trips highlight', 'rejects values outside the schema without producing steps'])],
  S03: [formatUnit(['sets paragraph attributes without removing content and reverses indentation'])],
  S04: [formatUnit(['clears decoration without changing link, language or paragraph attributes']), formatBrowser(['basic paragraph tools retain text through heading alignment and clear formatting'])],
  S05: [formatUnit(['painter copies only decoration and is one-shot and instance-local', 'keeps painter repeat available until cancellation and never copies a link target', 'uses inherited Turkish locale and maps length-changing case selections', 'maps the range end when uppercasing expands a character'])],
  S06: [formatUnit(['inserts a separator with a usable trailing paragraph'])],
  S07: [unit('src/plugins/writing/tests/commands.test.ts', ['autoformat creates semantic heading and immediate Undo keeps the typed marker', 'automatic inline formatting and links preserve the following space']), writingBrowser(['basic writing autoformat creates headings and Undo restores the literal marker', 'basic automatic link and replacement are separate reversible actions', 'basic writing rules do not rewrite code and character insertion preserves Unicode'])],
  S08: [unit('src/plugins/writing/tests/commands.test.ts', ['bounded replacement can be disabled and never rewrites code or protected text']), writingBrowser(['basic automatic link and replacement are separate reversible actions'])],
  S09: [unit('src/plugins/lists/tests/commands.test.ts', ['changes type, numbering, and toggles task checked state', 'continues numbering from the preceding ordered list', 'sets marker styles and hierarchical decimal attributes through core validation']), formatBrowser(['basic lists create multiple items split on Enter nest and undo'])],
  S10: [unit('src/plugins/lists/tests/commands.test.ts', ['changes type, numbering, and toggles task checked state']), formatBrowser(['basic task checkbox changes model and undo restores checked state'])],
  S11: [unit('src/plugins/lists/tests/commands.test.ts', ['sets marker styles and hierarchical decimal attributes through core validation']), formatBrowser(['basic block formatting includes empty paragraphs and multilevel lists show one marker'])],
  S12: [unit('src/plugins/lists/tests/commands.test.ts', ['indents and outdents items retaining multiple blocks and IDs', 'splits an item at the caret without duplicating IDs or losing later blocks']), tableBrowser(['basic table inside a list keeps Enter and Tab local and accepts a nested table']), formatBrowser(['basic code indentation inside a list does not restructure list items'])],
  S13: [rust('table_schema_contract', ['caption_scope_and_finite_styles_survive_html_and_snapshot']), tableBrowser([tableStyle, 'basic header rows include cells spanning from a preceding row'])],
  S14: [unit('src/plugins/table/tests/grid.test.ts', ['copies actual multiline contents as TSV and Rust-serializable table fragments', 'expands single-cell paste and rejects mismatched rectangular paste without mutation']), tableBrowser(['basic table matrix clipboard expands cells rejects mismatches and copies rich content', 'basic keyboard cell selection can contract past a merged cell'])],
  S15: [unit('src/plugins/table/tests/grid.test.ts', ['merges in row-major order and splits keeping all content in the first cell']), tableBrowser(['basic cell selection merge split and Undo retain row-major text'])],
  S16: [rust('table_schema_contract', ['caption_scope_and_finite_styles_survive_html_and_snapshot', 'direct_layout_and_invalid_table_changes_reject_atomically']), tableBrowser([tableStyle])],
  S17: [unit('src/plugins/table/tests/grid.test.ts', ['traverses cells, adds a row on final Tab, and keeps nested tables inside lists']), tableBrowser(['basic table inside a list keeps Enter and Tab local and accepts a nested table'])],
  S18: [unit('src/plugins/table/tests/grid.test.ts', ['preserves captions when converting layout semantics and restores metadata on Undo']), tableBrowser([tableStyle])],
  S19: [unit('src/plugins/image/tests/commands.test.ts', ['block insertion splits marked content at the requested selection and is one Undo', 'caption survives conversion to inline and Undo restores the complete figure']), browser('src/tests/e2e/assets-media.spec.ts', [imageEditing, 'basic inline image insertion keeps text and supports block conversion'])],
  S20: [unit('src/plugins/image/tests/commands.test.ts', ['resize preserves declared aspect ratio and invalid source cannot commit']), browser('src/tests/e2e/assets-media.spec.ts', [imageEditing, 'basic image URL policy rejects a forbidden source before document mutation'])],
  S21: [unit('src/plugins/code/tests/commands.test.ts', ['preserves leading whitespace on Enter and places the caret after it', 'converts text blocks without trimming whitespace and exits into a paragraph']), formatBrowser(['basic code tools preserve whitespace while highlighting and editing', 'basic code indentation inside a list does not restructure list items'])],
  S22: [unit('src/plugins/code/tests/commands.test.ts', ['recognizes tokens without interpreting markup or executing source']), formatBrowser(['basic code tools preserve whitespace while highlighting and editing'])],
  S23: [unit('src/plugins/links/tests/commands.test.ts', ['rejects duplicate anchors and generates an available identifier', 'applies only a link mark and leaves URL policy to the transaction boundary']), formatBrowser(['basic link dialog preserves selection filters unsafe URL and supports safe target', 'basic copied anchors receive unique IDs without changing existing link targets'])],
  S24: [unit('src/plugins/search/tests/commands.test.ts', ['finds a canonically equivalent Vietnamese match across Mark boundaries without normalizing stored bytes', 'uses case and Unicode whole-word options rather than ASCII word boundaries']), browser('src/plugins/search/tests/ui.spec.ts', ['dialog finds canonical text across marks, navigates both ways and atomically replaces all', 'dialog options and replace-one preserve unselected formatting and expose empty results', 'protected matches remain findable and replacement skips them with diagnostics'], 'src/plugins/search/tests/playwright.config.ts')],
  S25: [browser('src/tests/e2e/clipboard.spec.ts', ['basic explicit plain paste inserts literal text with no clipboard permission or HTML parser', 'basic browser binder still handles plain and HTML paste with no clipboard plugin'])],
  S26: [browser('src/tests/e2e/clipboard.spec.ts', ['basic office and spreadsheet fixtures retain supported style without active content'])],
  S27: [rust('interchange_roundtrip', ['markdown_loss_diagnostics_do_not_change_the_original_state', 'markdown_extensions_and_combined_raw_html_use_same_pipeline']), rust('table_schema_contract', ['markdown_reports_caption_layout_and_style_loss_without_mutating_state'])],
  S28: [browser('src/tests/e2e/clipboard.spec.ts', ['basic Markdown toggle, structured HTML priority and ModShiftV stay independent', 'basic code paste keeps Markdown literal and ignores rich HTML formatting'])],
  S29: [unit('src/plugins/writing/tests/commands.test.ts', ['document language metadata and text direction use checked schema registrations']), browser('src/tests/e2e/viewer.spec.ts', ['the localization plugin changes UI labels without changing document data']), writingBrowser(['basic slash command removes trigger and content language direction survives reading view'])],
  S30: [unit('src/plugins/writing/tests/commands.test.ts', ['document language metadata and text direction use checked schema registrations']), writingBrowser(['basic slash command removes trigger and content language direction survives reading view']), browser('src/tests/e2e/editor-shell.spec.ts', ['basic empty placeholder stays view-only in readonly and UI direction remains independent of content'])],
  S31: [writingBrowser(['basic writing rules do not rewrite code and character insertion preserves Unicode'])],
  S32: [browser('src/tests/e2e/input.spec.ts', ['readonly, reentrancy, stale transactions and destroy cannot silently mutate content']), browser('src/tests/e2e/viewer.spec.ts', ['independent instances, abort and repeated destroy restore host DOM and allow a fresh mount']), browser('src/tests/e2e/editor-shell.spec.ts', ['basic empty placeholder stays view-only in readonly and UI direction remains independent of content'])],
  S33: [unit('src/plugins/writing/tests/commands.test.ts', ['statistics count extended graphemes and wordlike Unicode segments']), writingBrowser(['basic writing rules do not rewrite code and character insertion preserves Unicode'])],
  S34: [browser('src/tests/e2e/editor-shell.spec.ts', ['basic full viewport preserves selection keyboard focus and host layout on a narrow screen'])],
  S35: [browser('src/tests/e2e/viewer.spec.ts', ['the localization plugin changes UI labels without changing document data']), formatBrowser(['basic formatting applies only selected text and undo restores content and selection', 'basic link dialog preserves selection filters unsafe URL and supports safe target']), tableBrowser([tableStyle])],
  S36: [unit('src/plugins/templates/tests/commands.test.ts', ['static templates return checked-core content operations, unknown IDs do not write']), writingBrowser(['basic slash command removes trigger and content language direction survives reading view']), browser('src/plugins/templates/tests/ui.spec.ts', ['template insertion, missing value preview, resolved export and one-step fill undo use real editor'], 'src/plugins/templates/tests/playwright.config.ts')],
  S38: [unit('src/plugins/templates/tests/commands.test.ts', ['field fill is one real core transaction and undo preserves protected structure', 'missing values produce diagnostics and untrusted values cannot create markup in resolved output', 'locked fields and code contexts reject commands before dispatch']), browser('src/plugins/templates/tests/ui.spec.ts', ['template insertion, missing value preview, resolved export and one-step fill undo use real editor', 'protected area permits only designated fill and read-only disables field writes'], 'src/plugins/templates/tests/playwright.config.ts'), rust('transaction_invariants', ['protected_descendants_cannot_be_removed_and_history_quota_is_atomic'])],
  S39: [writingBrowser(['basic source apply uses filtering and one Undo without resetting history', 'basic stale source cannot overwrite document replacement and readonly source cannot apply'])],
  S41: [documentBrowser([documentStructure])],
  S42: [unit('src/plugins/document/tests/structure.test.ts', ['TOC builds nested standard lists, reserves dangling targets and updates only explicitly', 'footnote insert edit copy paste delete and undo preserve reciprocal IDs and numbering']), documentBrowser([documentStructure, 'browser clipboard carries full definition, remaps IDs and Backspace removes its paired definition'])],
  S43: [unit('src/plugins/document/tests/structure.test.ts', ['title is designated once, preserved in HTML/snapshot and changed with one undo']), documentBrowser([documentStructure]), browser('src/tests/e2e/layout.spec.ts', ['automatic pagination and minimap preserve content and reject invalid margins'])],
  S44: [unit('src/plugins/layout/tests/settings.test.ts', ['uses real A4 dimensions and swaps printable axes for landscape', 'rejects margins that cannot enter the supported layout contract']), browser('src/tests/e2e/layout.spec.ts', ['explicit page break persists and Undo restores text while preview remains view-only', 'automatic pagination and minimap preserve content and reject invalid margins', 'preview reports stale content and readonly documents remain printable']), browser('src/plugins/layout/tests/print.spec.ts', ['print control invokes real frame printing without changing document content'], 'src/plugins/layout/tests/playwright.config.ts')],
  S46: [browser('src/tests/e2e/assets-media.spec.ts', ['basic audio loads only on explicit activation in editor and reading view', 'basic video uses a real local file only after loading and can play to completion', 'basic configured embed stays inert until activation and uses a sandboxed real frame'])],
  S37: [unit('src/plugins/mentions/tests/contract.test.ts', ['does not query on setup and inserts selected stable identity as escaped finite mention HTML', 'validates bounded IDs, label bytes, duplicate identities and result limits', 'settles cancel and destroy before a noncooperative source returns', 'rejects stale document and wire revisions and consumes source exceptions']), browser('src/plugins/import/tests/ui.spec.ts', ['synthetic host UI is opt-in and performs explicit import, proofing apply and stable mention insertion with Undo'], 'src/plugins/import/tests/playwright.config.ts')],
  S45: [unit('src/plugins/import/tests/contract.test.ts', ['calls only after a mounted explicit import, preserves Blob identity and diagnostics, commits one operation', 'immediately settles cancel and destroy, consumes late responses without mutation', 'rejects changed document generations and changed wire revisions', 'handles host rejection, denial, malformed output, invalid progress and already-aborted signals', 'requires stable embedded asset identifiers and URLs rather than blobs or credential URLs']), browser('src/plugins/import/tests/ui.spec.ts', ['synthetic host UI is opt-in and performs explicit import, proofing apply and stable mention insertion with Undo', 'synthetic noncooperative converter cannot mutate after cancellation, document reset or destroy', 'synthetic converted HTML is rejected for unmapped assets and sanitized by core before one import commit'], 'src/plugins/import/tests/playwright.config.ts')],
  S47: [unit('src/plugins/asset-manager/tests/contract.test.ts', ['is an opt-in Plugin and exposes only configured capabilities', 'forwards all operations and preserves stable metadata and diagnostics', 'settles cancellation immediately when the host ignores abort and suppresses late progress', 'supersedes stale work in the same lane without affecting independent keys or instances', 'supports external abort and skips already aborted calls', 'preserves host errors but does not expose thrown credentials or reject after cancellation', 'destroys every tracked operation, suppresses callbacks and refuses future work', 'does not treat unvalidated adapter URLs as a document insertion', 'normalizes an asynchronous host rejection without leaking its message', 'aborts work when a progress observer throws and ignores later success']), browser('src/plugins/asset-manager/tests/ui.spec.ts', ['opt-in asset UI browses searches transforms variants and inserts validated metadata', 'asset search empty error and diagnostics reflect host results', 'asset delete requires explicit confirmation and does not delete on dismissal', 'cancel suppresses a noncooperative upload and late progress without inserting', 'document replacement blocks insertion even when revision aliases the captured value', 'editor destruction aborts UI jobs and removes plugin controls', 'closing the asset dialog preserves selection aborts work and respects read-only state'], 'src/plugins/asset-manager/tests/playwright.config.ts')],
  S50: [unit('src/plugins/proofing/tests/contract.test.ts', ['sends configured plaintext/ranges/lang only on explicit check and applies one approved transaction', 'validates current revision, original text and UTF-16 boundaries', 'cancels noncooperative checks on document change and destruction', 'invalidates suggestions when only the wire revision changes and rejects exceptions safely', 'keeps the captured proofing range separate from a host-mutated request']), browser('src/plugins/import/tests/ui.spec.ts', ['synthetic host UI is opt-in and performs explicit import, proofing apply and stable mention insertion with Undo'], 'src/plugins/import/tests/playwright.config.ts'), rust('transaction_invariants', ['marks_attributes_split_join_and_sharing_are_reversible'])],
};
const areas = {
  foundation: ['C01', 'C03', 'C04', 'C05', 'F01', 'F03', 'S32', 'S34'],
  interchange: ['C04', 'S27'], input: ['C01', 'C02', 'C03', 'C05', 'F03', 'S32', 'S34'],
  formatting: ['F01', 'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S09', 'S10', 'S11', 'S21', 'S22', 'S23', 'S35'],
  tables: ['S12', 'S13', 'S14', 'S15', 'S16', 'S17', 'S18'],
  'assets-media': ['S19', 'S20', 'S46', 'S47'],
  writing: ['F02', 'S07', 'S08', 'S24', 'S25', 'S26', 'S28', 'S29', 'S30', 'S31', 'S33', 'S36', 'S38', 'S39'],
  layout: ['S41', 'S42', 'S43', 'S44'], host: ['S37', 'S45', 'S47', 'S50'], release: null,
};

// 空の成功や skip を証拠にしないため、result と names から実行された assertion だけを確認する。
// Để không coi lần chạy rỗng hoặc bỏ qua là bằng chứng, chỉ xác nhận assertion đã thực thi từ result và names.
export function validateUnitRun(result, names) {
  if (result?.exitCode !== 0 || result.signal !== null || result.error !== null || !names?.length) return false;
  try {
    const report = JSON.parse(result.stdout);
    const assertions = report.testResults.flatMap(file => file.assertionResults);
    return report.success === true && report.numFailedTests === 0 && report.numPendingTests === 0 &&
      assertions.length > 0 && assertions.every(row => row.status === 'passed') &&
      names.every(name => assertions.some(row => row.title === name && row.status === 'passed'));
  } catch { return false; }
}

// reporter の成功文字列だけを信用しないため、result と names の各 Chromium assertion の完走を検証する。
// Để không chỉ tin chuỗi thành công của reporter, kiểm tra từng assertion Chromium đã hoàn tất từ result và names.
export function validateBrowserRun(result, names) {
  if (result?.exitCode !== 0 || result.signal !== null || result.error !== null || !names?.length) return false;
  try {
    const report = JSON.parse(result.stdout);
    if (report.errors?.length || report.stats?.unexpected !== 0 || report.stats?.skipped !== 0 || report.stats?.flaky !== 0) return false;
    const specs = [];
    const visit = suites => { for (const suite of suites) { specs.push(...(suite.specs ?? [])); visit(suite.suites ?? []); } };
    visit(report.suites);
    return specs.length > 0 && specs.every(spec => spec.tests?.length === 1 && spec.tests.every(test =>
      test.projectName === 'chromium' && test.expectedStatus === 'passed' && test.status === 'expected' &&
      test.results?.length === 1 && test.results[0].status === 'passed')) &&
      names.every(name => specs.filter(spec => spec.title === name).length === 1);
  } catch { return false; }
}

function validateNodeRun(result, names) {
  if (result?.exitCode !== 0 || result.signal !== null || result.error !== null || !names?.length) return false;
  const passed = [...result.stdout.matchAll(/^ok \d+ - (.+)\r?$/gm)].map(match => match[1]);
  return /^# fail 0\r?$/m.test(result.stdout) && /^# skipped 0\r?$/m.test(result.stdout) &&
    Number(result.stdout.match(/^# pass (\d+)\r?$/m)?.[1]) === passed.length &&
    passed.length > 0 && names.every(name => passed.includes(name));
}

// 部分テストを要件全体へ昇格させないため、input と checks を不足理由と共に要件別に返す。
// Để không nâng kiểm tra một phần thành toàn yêu cầu, trả từng yêu cầu từ input và checks kèm lý do còn thiếu.
export function behaviorResults(input, checks) {
  return input.requirements.map(row => {
    const mapping = mappings[row.id];
    const missing = !mapping ? 'No complete executable assertion mapping for this requirement' : null;
    const passed = mapping && Array.isArray(checks[row.id]) && checks[row.id].length === mapping.length && checks[row.id].every(check => check === true);
    return { id: row.id, assertion: row.assertion, status: passed && !missing ? 'OK' : 'FAIL',
      expected: 'Every declared requirement assertion executes successfully across its required layers',
      actual: { tests: mapping ?? null, executedAssertions: passed ? 'OK' : 'FAIL', layers: checks[row.id] ?? [], missing: [!passed ? 'Mapped named assertions did not execute successfully in every required layer' : null, missing].filter(Boolean) } };
  });
}

async function main() {
  let input;
  const evidence = { commands: [] };
  try {
    input = await request('behavior', areas.foundation, { areas });
    const checks = {}, executions = new Map(), targets = new Map();
    const keyOf = target => JSON.stringify([target.kind, target.config ?? null, target.file]);
    for (const row of input.requirements) for (const target of mappings[row.id] ?? []) {
      const key = keyOf(target);
      if (!targets.has(key)) targets.set(key, { ...target, names: new Set() });
      for (const name of target.names) targets.get(key).names.add(name);
    }
    for (const [key, target] of targets) {
      const names = [...target.names];
      const pattern = `(?:${names.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`;
      const args = target.kind === 'rust' ? ['src/tools/rust.mjs', 'test', '--locked', '--offline', '-p', 'wasm-editor-core', '--test', target.file, '--', '--color', 'never']
        : target.kind === 'node' ? ['--test', '--test-reporter=tap', target.file]
          : target.kind === 'browser' ? ['node_modules/@playwright/test/cli.js', 'test', '--config', target.config, target.file, '--project=chromium', '--grep', pattern, '--reporter=json']
            : ['node_modules/vitest/vitest.mjs', 'run', '--config', 'src/tools/config/vitest-evidence.config.ts', target.file];
      const result = await run(process.execPath, args);
      executions.set(key, result); evidence.commands.push(result);
    }
    for (const row of input.requirements) {
      checks[row.id] = (mappings[row.id] ?? []).map(target => {
        const result = executions.get(keyOf(target));
        return target.kind === 'rust' ? validateTestRun(result, target.names) : target.kind === 'node' ? validateNodeRun(result, target.names)
          : target.kind === 'browser' ? validateBrowserRun(result, target.names) : validateUnitRun(result, target.names);
      });
    }
    await finish(input, behaviorResults(input, checks), evidence);
  } catch (error) {
    if (input) await finish(input, input.requirements.map(row => ({ id: row.id, assertion: row.assertion, status: 'FAIL', expected: 'Executed mapped assertions', actual: error.message })), evidence);
    else { process.stderr.write(`Behavior checker: ${error.message}\n`); process.exitCode = 1; }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
