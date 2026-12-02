import { access, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateRustIdentity } from '../preflight.mjs';
import { request, run, finish } from './component.mjs';
import { validateBrowserRun, validateUnitRun } from './behavior.mjs';

const foundationIds = ['B01', 'B02', 'B03', 'B05', 'B06'];
const transactionAssertions = {
  B01: ['atomic_middle_failure_preserves_tree_selection_revision_and_history',
    'invalid_mark_and_scalar_boundary_are_rejected',
    'id_reference_and_attribute_domains_are_validated_atomically',
    'marks_attributes_split_join_and_sharing_are_reversible',
    'protected_descendants_cannot_be_removed_and_history_quota_is_atomic'],
  B06: ['stale_readonly_and_quota_fail_without_commit',
    'node_depth_and_step_quotas_reject_candidates',
    'history_rejects_an_edit_whose_redo_payload_cannot_fit',
    'marks_and_attributes_inverse_restore_exact_values',
    'ordered_deltas_capture_each_intermediate_payload'],
};
const unicodeAssertions = ['utf16_edits_reject_surrogate_interiors_and_invalid_ranges',
  'persistent_replacement_retains_original_and_exact_inverse_payload',
  'persistent_buffer_splice_validates_ranges_and_retains_both_inputs',
  'mark_runs_do_not_break_combining_zwj_hangul_or_regional_pairs',
  'long_combining_grapheme_crosses_rope_chunks_without_normalization',
  'regional_pair_parity_uses_context_across_many_chunks_and_runs',
  'zwj_and_hangul_clusters_cross_multiple_rope_chunks',
  'empty_runs_clamp_and_invalid_scalar_offsets_are_rejected'];

const browser = (file, names, config = 'src/tools/config/playwright.config.ts') => ({ kind: 'browser', file, names, config });
const unit = (file, names) => ({ kind: 'unit', file, names });
const viewerPolicy = browser('src/tests/e2e/viewer.spec.ts', [
  'editor and reading view share inert HTML, URL and CSS policy without network side effects',
  'relative resource URLs use the validated policy base, not an unrelated host base element']);
const pluginSchema = browser('src/tests/e2e/viewer.spec.ts', [
  'invalid initialization leaves host content intact and failed schema registration cannot inject tags',
  'registered plugin declarations render through Rust schema and commands use the current selection']);
const trustedPlugin = browser('src/tools/checks/tests/security-browser.spec.ts', [
  'trusted plugins can access host DOM but their returned writes still obey schema'],
  'src/tools/checks/tests/security-playwright.config.ts');
const wasmPolicy = { kind: 'node', file: 'src/wasm/tests/boundary.mjs', names: [
  'actual Wasm runs HTML and Markdown policy without retaining active contents',
  'actual Wasm edits deliver local payload, Unicode, undo, redo and snapshot round-trip'] };
const wasmBoundaries = { kind: 'node', file: wasmPolicy.file, names: [
  'actual Wasm rejects lone surrogates before string conversion and preserves committed content',
  'actual Wasm grapheme navigation crosses marks without crossing blocks',
  'actual Wasm never applies a transaction from a replaced document or restored snapshot'] };
const inputWrites = browser('src/tests/e2e/input.spec.ts', [
  'synthetic composition commits once, rejects busy host writes and restores failed input',
  'readonly, reentrancy, stale transactions and destroy cannot silently mutate content',
  'pending native input blocks host writes and applies only to its captured revision']);
const clipboardWrites = browser('src/tests/e2e/clipboard.spec.ts', [
  'basic browser binder still handles plain and HTML paste with no clipboard plugin',
  'basic office and spreadsheet fixtures retain supported style without active content',
  'basic stale or invalid drag cannot delete its source and external drop is sanitized']);
const sourceWrites = browser('src/tests/e2e/writing.spec.ts', [
  'basic source apply uses filtering and one Undo without resetting history',
  'basic stale source cannot overwrite document replacement and readonly source cannot apply']);
const imagePolicy = browser('src/tests/e2e/assets-media.spec.ts', [
  'basic image URL policy rejects a forbidden source before document mutation']);
const importOutput = browser('src/plugins/import/tests/ui.spec.ts', [
  'synthetic converted HTML is rejected for unmapped assets and sanitized by core before one import commit'],
  'src/plugins/import/tests/playwright.config.ts');
const importContract = unit('src/plugins/import/tests/contract.test.ts', [
  'calls only after a mounted explicit import, preserves Blob identity and diagnostics, commits one operation',
  'handles host rejection, denial, malformed output, invalid progress and already-aborted signals',
  'requires stable embedded asset identifiers and URLs rather than blobs or credential URLs']);
const assetContract = unit('src/plugins/asset-manager/tests/contract.test.ts', [
  'does not treat unvalidated adapter URLs as a document insertion',
  'preserves host errors but does not expose thrown credentials or reject after cancellation',
  'normalizes an asynchronous host rejection without leaking its message']);
const proofingContract = unit('src/plugins/proofing/tests/contract.test.ts', [
  'sends configured plaintext/ranges/lang only on explicit check and applies one approved transaction',
  'validates current revision, original text and UTF-16 boundaries']);
const mentionContract = unit('src/plugins/mentions/tests/contract.test.ts', [
  'does not query on setup and inserts selected stable identity as escaped finite mention HTML',
  'validates bounded IDs, label bytes, duplicate identities and result limits']);
const productAssertions = {
  B01: [wasmPolicy, wasmBoundaries, pluginSchema, trustedPlugin, inputWrites, clipboardWrites, sourceWrites, imagePolicy, importOutput, assetContract, proofingContract, mentionContract],
  B02: [wasmPolicy, viewerPolicy, clipboardWrites, sourceWrites, importOutput],
  B03: [wasmPolicy, viewerPolicy, imagePolicy, importOutput],
  B04: [wasmPolicy, viewerPolicy, pluginSchema, sourceWrites, importOutput],
  B06: [wasmBoundaries, inputWrites, proofingContract, mentionContract],
  B07: [browser('src/tests/e2e/assets-media.spec.ts', [
    'basic audio loads only on explicit activation in editor and reading view',
    'basic video uses a real local file only after loading and can play to completion',
    'basic configured embed stays inert until activation and uses a sandboxed real frame'])],
  B08: [importContract, assetContract, proofingContract, mentionContract, importOutput],
  B09: [trustedPlugin, assetContract, importContract, proofingContract, mentionContract,
    browser('src/tests/e2e/assets-media.spec.ts', ['basic optional integrations are absent from the default editor']),
    browser('src/plugins/import/tests/ui.spec.ts', [
      'synthetic host UI is opt-in and performs explicit import, proofing apply and stable mention insertion with Undo'],
    'src/plugins/import/tests/playwright.config.ts')],
};
const targetKey = target => JSON.stringify([target.kind, target.config ?? null, target.file]);

// 同じファイルを重複実行せず、要求された ID の実名 assertion だけを集約する。
// Gộp đúng tên assertion của ID được yêu cầu để không chạy trùng cùng tệp.
export function securityTargets(ids) {
  const targets = new Map();
  for (const id of ids) for (const target of Object.hasOwn(productAssertions, id) ? productAssertions[id] : []) {
    const key = targetKey(target);
    if (!targets.has(key)) targets.set(key, { ...target, names: new Set() });
    for (const name of target.names) targets.get(key).names.add(name);
  }
  return [...targets.values()].map(target => ({ ...target, names: [...target.names] }));
}
const successful = result => result?.exitCode === 0 && result.signal === null && result.error === null;

// 空の実行を証拠にしないため、引数 result と names から実行済みの成功を返す。例: validateTestRun(output, ['atomic_test'])。
// Để không coi lần chạy rỗng là bằng chứng, nhận result và names rồi trả thành công thực thi. Ví dụ: validateTestRun(output, ['atomic_test']).
export function validateTestRun(result, names) {
  if (!successful(result) || !Array.isArray(names) || names.length === 0) return false;
  const passed = new Set([...result.stdout.matchAll(/^test ([a-zA-Z0-9_]+) \.\.\. ok\r?$/gm)].map(match => match[1]));
  const summary = result.stdout.match(/^test result: ok\. (\d+) passed; 0 failed; 0 ignored; 0 measured; 0 filtered out;/m);
  return summary !== null && Number(summary[1]) === passed.size && names.every(name => passed.has(name));
}

// 別のコンパイルエラーを成功と誤認しないため、引数 positive と negative の unsafe_code 診断を判定する。例: validateUnsafeControls(safe, unsafe)。
// Để không nhầm lỗi biên dịch khác là đạt, nhận positive và negative rồi xét chẩn đoán unsafe_code. Ví dụ: validateUnsafeControls(safe, unsafe).
export function validateUnsafeControls(positive, negative) {
  if (!successful(positive) || !Number.isInteger(negative?.exitCode) || negative.exitCode <= 0
    || negative.signal !== null || negative.error !== null) return false;
  const diagnostics = negative.stderr.split(/\r?\n/).filter(Boolean).flatMap(line => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
  return diagnostics.some(diagnostic => diagnostic.$message_type === 'diagnostic'
    && diagnostic.level === 'error' && diagnostic.code?.code === 'unsafe_code');
}

// provider の安全性を偽証しないよう、ここでは library の入力検証と UI 境界だけを判定する。
// Chỉ xét kiểm tra đầu vào và ranh giới UI của thư viện để không giả chứng nhận an toàn nhà cung cấp.
export function securityResults(input, checks) {
  return input.requirements.map(row => {
    const supported = foundationIds.includes(row.id);
    const nativeRequired = supported || ['B04', 'B08'].includes(row.id);
    const corePassed = nativeRequired && checks[row.id] === true;
    const foundation = input.area === 'foundation';
    const mapping = Object.hasOwn(productAssertions, row.id) ? securityTargets([row.id]) : undefined;
    const product = checks.product?.[row.id];
    const productPassed = mapping && Array.isArray(product) && product.length === mapping.length
      && product.every(value => value === true);
    const missing = [
      nativeRequired && !corePassed ? 'Native-core assertions did not pass' : null,
      !foundation && row.id !== 'B05' && !productPassed ? 'Mapped named assertions did not pass in every required product layer' : null,
      !nativeRequired && !mapping ? 'No executable assertion mapping for this requirement' : null,
      foundation && !supported ? 'Requirement is outside the native-core foundation scope' : null,
    ].filter(Boolean);
    const complete = !foundation && missing.length === 0;
    const completeRust = row.id === 'B05' && corePassed;
    return { id: row.id, assertion: row.assertion,
      status: (foundation && supported && corePassed) || complete || completeRust ? 'OK' : 'FAIL',
      expected: completeRust ? 'All project Rust crates pass native/Wasm Clippy and actual unsafe compiler controls'
        : foundation && supported ? 'Native-core and codec assertions pass; not full product security evidence'
          : 'Complete requirement assertions across all required product layers',
      actual: { area: input.area, layer: foundation || completeRust ? 'native-core' : 'native-core/wasm/browser/plugin',
        releaseEvidence: complete || completeRust, coreEvidence: nativeRequired ? (corePassed ? 'OK' : 'FAIL') : 'not-required',
        productEvidence: productPassed ? 'OK' : 'FAIL', layers: product ?? [], tests: mapping ?? [],
        missingRequiredAssertions: missing } };
  });
}

async function unsafeControls(input, evidence) {
  const baseline = JSON.parse(await readFile(join(input.root, 'src/tests/test-environment.json'), 'utf8'));
  const expected = baseline.expected;
  validateRustIdentity(expected, {});
  const env = { RUSTUP_TOOLCHAIN: expected.rustToolchain, RUSTUP_AUTO_INSTALL: '0' };
  const observe = async (command, args) => {
    const result = await run(command, args, { env });
    evidence.commands.push(result);
    return result;
  };
  const cargo = await observe(process.execPath, ['src/tools/rust.mjs', '--version']);
  const which = await observe('rustup', ['which', '--toolchain', expected.rustToolchain, 'rustc']);
  if (!successful(cargo) || !successful(which) || !isAbsolute(which.stdout.trim())) return false;
  const compiler = await realpath(which.stdout.trim());
  if (!(await stat(compiler)).isFile()) return false;
  await access(compiler, constants.X_OK);
  const identity = await observe(compiler, ['-vV']);
  if (!successful(identity)) return false;
  evidence.compilerIdentity = validateRustIdentity(expected, { rust: identity.stdout, cargo: cargo.stdout });
  if (!evidence.compilerIdentity.ok) return false;
  const directory = await mkdtemp(join(tmpdir(), 'wasm-editor-security-'));
  try {
    const sources = {
      positive: 'pub fn read_value() -> u8 { let value = 7_u8; value }\n',
      negative: 'pub fn read_value() -> u8 { let value = 7_u8; unsafe { core::ptr::read(&value) } }\n',
    };
    const results = {};
    for (const [name, source] of Object.entries(sources)) {
      const file = join(directory, `${name}.rs`);
      const output = join(directory, `${name}.rmeta`);
      await writeFile(file, source, { flag: 'wx' });
      results[name] = await observe(compiler, [file, '--crate-name', name, '--crate-type', 'lib',
        '--edition=2024', '--emit=metadata', '--error-format=json', '-Funsafe_code', '-o', output]);
      if (name === 'positive' && successful(results[name]) && (await stat(output)).size === 0) return false;
    }
    evidence.unsafeControls = { sources, ...results };
    return validateUnsafeControls(results.positive, results.negative);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function main() {
  let input;
  const evidence = { commands: [] };
  try {
    input = await request('security', foundationIds);
    const ids = new Set(input.requirements.map(row => row.id));
    const checks = {};
    let transactions;
    if (ids.has('B01') || ids.has('B06')) {
      transactions = await run(process.execPath, ['src/tools/rust.mjs', 'test', '--locked', '--offline',
        '-p', 'wasm-editor-core', '--test', 'transaction_invariants', '--', '--color', 'never']);
      evidence.commands.push(transactions);
    }
    if (['B01', 'B02', 'B03', 'B04', 'B06', 'B08'].some((id) => ids.has(id))) {
      const parser = await run(process.execPath, ['src/tools/rust.mjs', 'test', '--locked', '--offline',
        '-p', 'wasm-editor-core', '--test', 'parser_security', '--', '--color', 'never']);
      const roundtrip = await run(process.execPath, ['src/tools/rust.mjs', 'test', '--locked', '--offline',
        '-p', 'wasm-editor-core', '--test', 'interchange_roundtrip', '--', '--color', 'never']);
      evidence.commands.push(parser, roundtrip);
      checks.parser = validateTestRun(parser, [
        'active_subtrees_namespaces_and_events_cannot_survive_output_reload',
        'url_normalization_and_origin_allowlists_fail_closed',
        'css_tokenization_filters_executable_tokens_and_preserves_registered_values',
        'transaction_url_attributes_use_the_same_policy',
        'bytes_nodes_depth_and_snapshot_preflight_reject_instead_of_truncating',
        'malformed_html5_foster_parenting_and_adoption_are_not_hand_parsed',
        'json_schema_plugins_roundtrip_safe_tags_without_grammar_or_url_bypass',
        'snapshot_preflight_bounds_node_arrays_before_serde_and_rejects_url_payloads',
        'image_and_media_network_paths_never_borrow_an_assumed_https_scheme',
        'integer_domains_and_transactions_cannot_lose_precision_at_the_js_boundary']);
      checks.roundtrip = validateTestRun(roundtrip, [
        'html_semantic_roundtrip_preserves_unicode_marks_lists_tables_and_code',
        'markdown_extensions_and_combined_raw_html_use_same_pipeline',
        'snapshot_preserves_revision_selection_and_depth_sixty_four',
        'cached_sizes_are_exact_after_text_marks_attributes_and_structure',
        'accumulated_escape_and_snapshot_overhead_reject_before_atomic_commit',
        'canonical_sizes_follow_attribute_mark_and_child_count_digit_changes',
        'markdown_loss_diagnostics_do_not_change_the_original_state',
        'empty_and_atomic_html_keep_a_valid_caret_and_mark_runs_stay_separate',
        'markdown_adjacent_identical_emphasis_leaves_are_not_ambiguous',
        'sixty_four_applied_marks_reload_with_tiny_model_limits_and_sixty_five_reject']);
      for (const [check, target, assertions] of [
        ['declarations', 'declared_html_semantics', ['renamed_spans_enforce_grid_quotas', 'renamed_spans_keep_cell_selection_merged_closed', 'language_mapping_rejects_unsafe_registered_info', 'html_nul_input_rejects_before_tokenizer_repair', 'protected_mapping_rejects_noncanonical_node_and_mark_keys', 'canonical_protected_marks_guard_text_and_ancestor_removal', 'atom_only_html_reload_preserves_transaction_state_with_same_node_quota']],
        ['markdown', 'markdown_export_roundtrip', ['table_code_pipes_preserve_cell_grid_and_marks', 'punctuation_emphasis_preserves_intraword_marks', 'leading_indentation_stays_a_paragraph', 'paragraph_blank_lines_preserve_single_block', 'html_fallback_escapes_markup_and_linefeeds', 'declared_code_language_mapping_roundtrips']],
        ['snapshotHistory', 'history_snapshot_limits', ['history_rejects_edit_if_revision_growth_would_make_undo_exceed_snapshot_quota', 'reserved_revision_digits_keep_undo_and_redo_replayable_across_nine_to_ten', 'snapshot_mark_quota_rejects_before_reading_a_late_malformed_payload', 'attribute_containers_are_rejected_without_deserializing_their_contents']],
      ]) {
        const execution = await run(process.execPath, ['src/tools/rust.mjs', 'test', '--locked', '--offline', '-p', 'wasm-editor-core', '--test', target, '--', '--color', 'never']);
        evidence.commands.push(execution);
        checks[check] = validateTestRun(execution, assertions);
      }
      const boundedAttributes = validateTestRun(parser, ['excessive_attributes_abort_before_quadratic_work']);
      evidence.parserBoundedness = { boundedAttributes, missingOracle: boundedAttributes ? null : 'excessive_attributes_abort_before_quadratic_work', risk: boundedAttributes ? null : 'Missing executed evidence for early tokenizer attribute limits and nonquadratic duplicate detection' };
      if (ids.has('B02')) checks.B02 = checks.parser && checks.roundtrip && checks.declarations && checks.markdown && boundedAttributes;
      if (ids.has('B03')) checks.B03 = checks.parser && checks.roundtrip && checks.declarations && checks.markdown;
      if (ids.has('B04')) checks.B04 = checks.parser && checks.roundtrip && checks.declarations && checks.markdown;
      if (ids.has('B08')) checks.B08 = checks.parser && checks.roundtrip && checks.declarations;
    }
    if (ids.has('B01')) checks.B01 = validateTestRun(transactions, transactionAssertions.B01) && checks.parser && checks.roundtrip && checks.declarations && checks.snapshotHistory;
    if (ids.has('B06')) {
      const unicode = await run(process.execPath, ['src/tools/rust.mjs', 'test', '--locked', '--offline',
        '-p', 'wasm-editor-core', '--test', 'unicode_mapping', '--', '--color', 'never']);
      evidence.commands.push(unicode);
      checks.B06 = validateTestRun(transactions, transactionAssertions.B06) && validateTestRun(unicode, unicodeAssertions) && checks.parser && checks.roundtrip && checks.declarations && checks.snapshotHistory;
    }
    if (ids.has('B05')) {
      const clippy = await run(process.execPath, ['src/tools/rust.mjs', 'clippy', '--locked', '--offline',
        '--workspace', '--lib', '--tests', '--', '-Dclippy::all', '-Funsafe_code']);
      const wasmClippy = await run(process.execPath, ['src/tools/rust.mjs', 'clippy', '--locked', '--offline',
        '--workspace', '--lib', '--target', 'wasm32-unknown-unknown', '--', '-Dclippy::all', '-Funsafe_code']);
      evidence.commands.push(clippy, wasmClippy);
      const controls = await unsafeControls(input, evidence);
      checks.B05 = successful(clippy) && successful(wasmClippy) && controls;
    }
    if (input.area !== 'foundation') {
      const targets = securityTargets(ids), executions = new Map();
      evidence.productTargets = targets;
      for (const target of targets) {
        const pattern = `(?:${target.names.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`;
        const args = target.kind === 'node' ? ['--test', '--test-reporter=tap', target.file]
          : target.kind === 'browser' ? ['node_modules/@playwright/test/cli.js', 'test', '--config', target.config,
            target.file, '--project=chromium', '--grep', pattern, '--reporter=json']
            : ['node_modules/vitest/vitest.mjs', 'run', '--config', 'src/tools/config/vitest-evidence.config.ts',
              target.file];
        const execution = await run(process.execPath, args);
        evidence.commands.push(execution);
        executions.set(targetKey(target), execution);
      }
      checks.product = {};
      for (const id of ids) checks.product[id] = securityTargets([id]).map(target => {
        const execution = executions.get(targetKey(target));
        if (target.kind === 'browser') return validateBrowserRun(execution, target.names);
        if (target.kind === 'unit') return validateUnitRun(execution, target.names);
        const passed = [...execution.stdout.matchAll(/^ok \d+ - (.+)\r?$/gm)].map(match => match[1]);
        return successful(execution) && /^# fail 0\r?$/m.test(execution.stdout)
          && /^# skipped 0\r?$/m.test(execution.stdout)
          && Number(execution.stdout.match(/^# pass (\d+)\r?$/m)?.[1]) === passed.length
          && target.names.every(name => passed.includes(name));
      });
    }
    evidence.checks = checks;
    await finish(input, securityResults(input, checks), evidence);
  } catch {
    if (input) {
      await finish(input, input.requirements.map(row => ({ id: row.id, assertion: row.assertion,
        status: 'FAIL', expected: 'Complete executed security evidence', actual: 'security-execution-failed' })),
      { ...evidence, error: 'security-execution-failed' });
    } else {
      process.stderr.write('Security checker input is invalid.\n');
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
