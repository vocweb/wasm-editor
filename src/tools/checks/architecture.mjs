import { readdir, readFile, realpath } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { validateBrowserRun } from './behavior.mjs';
import { validatePluginGuide } from './dx.mjs';
import { validateEngines } from './tests.mjs';

const foundationIds = ['A01', 'A02', 'A04'];
const forbiddenDependency = /^(?:web-sys|js-sys|wasm-bindgen(?:-.+)?|stdweb|gloo(?:-.+)?|dom|reqwest|hyper(?:-.+)?|http(?:-body(?:-.+)?)?|ureq(?:-.+)?|curl(?:-.+)?|tokio(?:-.+)?|async-std|mio|socket2|tungstenite|tokio-tungstenite|rustls(?:-.+)?|native-tls|tonic(?:-.+)?|quinn(?:-.+)?|trust-dns(?:-.+)?|hickory(?:-.+)?|libp2p(?:-.+)?|actix(?:-.+)?|surf|warp|axum(?:-.+)?|isahc)$/;
const exemptDirectories = new Set(['docs', 'plans', 'node_modules', 'target', 'dist', 'build', 'coverage', '.git', '.omp', '.scratch', '.lavish', '.cache', '.pnpm-store', '.turbo']);
const codeExtensions = new Set(['.rs', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx', '.vue', '.svelte', '.py', '.sh', '.bash', '.zsh', '.fish', '.ps1', '.bat', '.cmd', '.c', '.h', '.cpp', '.cc', '.hpp', '.go', '.swift', '.java', '.kt', '.rb', '.php', '.wasm', '.html', '.css', '.scss', '.sass', '.less', '.sql', '.ipynb']);

function beneathSrc(path) {
  return !isAbsolute(path) && path.replaceAll('\\', '/').startsWith('src/') && !path.split(/[\\/]/).includes('..');
}

// 推移依存の境界違反を隠さないため、引数 metadata の解決グラフから違反一覧を返す。例: dependencyViolations(metadata)。
// Để không bỏ sót vi phạm gián tiếp, nhận metadata và trả danh sách vi phạm từ đồ thị đã phân giải. Ví dụ: dependencyViolations(metadata).
export function dependencyViolations(metadata) {
  if (!metadata || !Array.isArray(metadata.packages) || !Array.isArray(metadata.workspace_members) || !Array.isArray(metadata.resolve?.nodes)) {
    return ['Cargo metadata has no complete resolved graph'];
  }
  if (metadata.packages.some((item) => !item || typeof item.id !== 'string' || typeof item.name !== 'string')
      || metadata.resolve.nodes.some((item) => !item || typeof item.id !== 'string' || !Array.isArray(item.dependencies) || item.dependencies.some((id) => typeof id !== 'string'))) {
    return ['Cargo metadata contains invalid package or dependency records'];
  }
  const packages = new Map(metadata.packages.map((item) => [item.id, item]));
  const nodes = new Map(metadata.resolve.nodes.map((item) => [item.id, item]));
  const core = metadata.packages.filter((item) => item.name === 'wasm-editor-core' && metadata.workspace_members.includes(item.id));
  if (core.length !== 1) return ['Expected exactly one workspace core package'];
  const violations = [];
  const pending = [core[0].id];
  const visited = new Set();
  while (pending.length) {
    const id = pending.pop();
    if (visited.has(id)) continue;
    visited.add(id);
    const item = packages.get(id);
    const node = nodes.get(id);
    if (!item || !node || !Array.isArray(node.dependencies) || typeof item.name !== 'string') {
      violations.push(`Incomplete dependency node: ${id}`);
      continue;
    }
    if (forbiddenDependency.test(item.name.replaceAll('_', '-'))) violations.push(`Forbidden core dependency: ${item.name}`);
    for (const dependency of node.dependencies) pending.push(dependency);
  }
  return violations.sort();
}

// ルート CI に実装を埋め込ませないため、引数 command の限定呼出し可否を返す。例: isDelegatedCommand('node src/tools/run.mjs')。
// Để CI gốc không chứa triển khai nội tuyến, nhận command và trả tính hợp lệ của lời gọi giới hạn. Ví dụ: isDelegatedCommand('node src/tools/run.mjs').
export function isDelegatedCommand(command) {
  if (typeof command !== 'string' || /[;&|<>`\n\r\\]/.test(command) || /\$\(/.test(command)) return false;
  const words = command.trim().split(/\s+/);
  if (words[0] === 'pnpm') return /^[a-z][\w:-]*$/i.test(words[1] ?? '') && !['exec', 'dlx', 'node', 'create', 'install', 'add', 'remove', 'update'].includes(words[1]) && !words.some((word) => /^(?:-e|--eval|--print)$/.test(word));
  if (['bash', 'sh'].includes(words[0])) return beneathSrc(words[1] ?? '') && words[1].endsWith('.sh');
  if (words[0] !== 'node' || words.some((word) => /^(?:-e|-p|--eval|--print|--import|--require|-r)(?:=|$)/.test(word))) return false;
  let index = 1;
  while (words[index]?.startsWith('--')) {
    if (!['--test', '--no-warnings'].includes(words[index])) return false;
    index += 1;
  }
  return beneathSrc(words[index] ?? '') && /\.(?:mjs|cjs|js)$/.test(words[index]);
}

// 配置規則をデータで検証できるよう、引数の paths・workspacePaths・ciCommands から違反一覧を返す。例: layoutViolations({paths: ['main.rs']})。
// Để kiểm chứng bố trí bằng dữ liệu, nhận paths, workspacePaths, ciCommands và trả danh sách vi phạm. Ví dụ: layoutViolations({paths: ['main.rs']}).
export function layoutViolations({ paths = [], workspacePaths = [], ciCommands = [], packageScripts = [] }) {
  const violations = [];
  for (const path of workspacePaths) if (!beneathSrc(path)) violations.push(`Workspace package outside src: ${path}`);
  for (const path of paths) {
    const normalized = path.replaceAll('\\', '/');
    if (beneathSrc(normalized) || exemptDirectories.has(normalized.split('/')[0])) continue;
    if (normalized.startsWith('.github/PULL_REQUEST_TEMPLATE/') || normalized.startsWith('.gitlab/issue_templates/') || normalized.startsWith('.gitlab/merge_request_templates/')) continue;
    if (codeExtensions.has(extname(normalized).toLowerCase()) || /^(?:tools|tests|test|examples|fixtures|packages|crates|scripts)\//.test(normalized) || /(?:^|\/)(?:Dockerfile|Makefile|Justfile|CMakeLists\.txt)$/.test(normalized)) violations.push(`Implementation outside src: ${path}`);
  }
  for (const command of ciCommands) if (!isDelegatedCommand(command)) violations.push(`CI inline or unsupported command: ${command}`);
  for (const command of packageScripts) {
    if (isDelegatedCommand(command)) continue;
    if (/^(?:tsc|vitest|playwright|vite)\s/.test(command) && /(?:^|\s)src\//.test(command) && !/[;&|<>`\n\r]/.test(command) && !/\$\(/.test(command)) continue;
    violations.push(`Root package script is not a source CLI call: ${command}`);
  }
  return violations.sort();
}

// 空のテスト実行を成功にしないため、引数 output と requiredNames から実行済み意味検証の可否を返す。例: testExecutionPassed(log, names)。
// Để lượt chạy rỗng không được tính đạt, nhận output và requiredNames rồi trả tính hợp lệ của kiểm chứng đã chạy. Ví dụ: testExecutionPassed(log, names).
export function testExecutionPassed(output, requiredNames) {
  const summary = /test result: ok\. (\d+) passed; 0 failed; (\d+) ignored; (\d+) measured; (\d+) filtered out/.exec(output);
  return Boolean(summary && Number(summary[1]) > 0 && summary.slice(2).every((value) => Number(value) === 0) && requiredNames.every((name) => output.includes(`test ${name} ... ok`)));
}

async function inventory(root, directory = '') {
  const paths = [];
  for (const entry of await readdir(resolve(root, directory), { withFileTypes: true })) {
    const path = directory ? `${directory}/${entry.name}` : entry.name;
    if (!directory && (entry.name === 'src' || exemptDirectories.has(entry.name))) continue;
    if (entry.isDirectory()) paths.push(...await inventory(root, path));
    else paths.push(path);
  }
  return paths.sort();
}

async function rustSources(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...await rustSources(path));
    else if (extname(entry.name) === '.rs') files.push({ path, source: await readFile(path, 'utf8') });
  }
  return files;
}

// CI の別表記で検証を迂回させないため、引数 source から呼出しと未対応構文を返す。例: workflowCommands('run: node src/run.mjs')。
// Để cú pháp CI khác không vượt qua kiểm tra, nhận source và trả lời gọi cùng cú pháp chưa hỗ trợ. Ví dụ: workflowCommands('run: node src/run.mjs').
export function workflowCommands(source) {
  const lines = source.split(/\r?\n/);
  const commands = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (/\b(?:run|script)\s*:/.test(lines[index]) && !/^\s*(?:-\s+)?run:/.test(lines[index])) {
      commands.push(`unsupported-inline-workflow: ${lines[index].trim()}`);
      continue;
    }
    const match = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(lines[index]);
    if (!match) continue;
    const value = match[2].trim();
    if (/^[|>][-+]?\s*$/.test(value)) {
      let block = '';
      while (index + 1 < lines.length && (!lines[index + 1].trim() || /^\s*/.exec(lines[index + 1])[0].length > match[1].length)) block += `${lines[++index].trim()}\n`;
      commands.push(...block.trim().split('\n').filter(Boolean));
    } else commands.push(value.replace(/^(['"])(.*)\1$/, '$2'));
  }
  return commands;
}
const authorityNames = ['synthetic composition commits once, rejects busy host writes and restores failed input', 'post-commit render failure recovers from core, and unrecoverable views stop further edits'];
const moduleOf = path => path.replaceAll('\\', '/').match(/^src\/((?:plugins|adapters)\/[^/]+|browser|editor|wasm|core)(?:\/|$)/)?.[1];

// ファイル内の相互参照まで禁止しないため、依存辺を設計上の package 境界へ縮約する。
// Để không cấm tham chiếu nội bộ hợp lệ, thu gọn cạnh phụ thuộc về ranh giới package của thiết kế.
export function moduleGraphViolations(edges) {
  const graph = new Map(), violations = new Set();
  for (const [source, target] of edges) {
    const from = moduleOf(source), to = moduleOf(target);
    if (!from || !to || from === to) continue;
    if (!graph.has(from)) graph.set(from, new Set());
    graph.get(from).add(to);
    if (from === 'browser' && /^(?:plugins\/|editor$)/.test(to)) violations.add(`Browser imports composition/plugin module: ${to}`);
  }
  const visited = new Set(), active = new Set();
  const visit = (name, trail) => {
    if (active.has(name)) { violations.add(`Module dependency cycle: ${[...trail.slice(trail.indexOf(name)), name].join(' -> ')}`); return; }
    if (visited.has(name)) return;
    active.add(name);
    for (const dependency of graph.get(name) ?? []) visit(dependency, [...trail, name]);
    active.delete(name); visited.add(name);
  };
  for (const name of [...graph.keys()].sort()) visit(name, []);
  return [...violations].sort();
}

async function moduleGraph(root) {
  const { API } = await import('typescript/unstable/sync');
  const api = new API({ cwd: root });
  let snapshot;
  try {
    const config = resolve(root, 'src/tools/config/tsconfig.json');
    snapshot = api.updateSnapshot({ openProjects: [config] });
    const project = snapshot.getProject(config);
    if (!project) throw new Error('missing-typescript-project');
    const edges = [];
    for (const name of project.program.getSourceFileNames()) {
      const source = relative(root, name).split(sep).join('/');
      if (!/^src\/(?:(?:browser|editor)\/src\/|(?:plugins|adapters)\/[^/]+\/src\/)/.test(source) || name.endsWith('.d.ts')) continue;
      const file = project.program.getSourceFile(name);
      if (!file) throw new Error(`unreadable-module:${source}`);
      for (const specifier of file.imports) {
        if (typeof specifier.text !== 'string') throw new Error(`unresolved-module-specifier:${source}`);
        if (specifier.text.startsWith('.')) edges.push([source, relative(root, resolve(dirname(name), specifier.text)).split(sep).join('/')]);
        else if (specifier.text === '@wasm-editor/editor' || specifier.text.startsWith('@wasm-editor/editor/')) edges.push([source, 'src/editor/src/index.ts']);
      }
    }
    if (!edges.length) throw new Error('empty-production-module-graph');
    return { edges, violations: moduleGraphViolations(edges) };
  } finally { snapshot?.dispose(); api.close(); }
}

async function pluginEvidence(input) {
  const report = JSON.parse(await readFile(resolve(input.root, 'src/tests/artifacts/plugin-guide.json'), 'utf8'));
  if (!validatePluginGuide(report, input.context)) throw new Error('missing-current-public-plugin-guide-execution');
  const bytes = [];
  for (const reference of [report.guide, report.example, report.runtimeReport]) {
    const path = resolve(input.root, reference.path);
    const content = await readFile(path);
    if (await realpath(path) !== path || createHash('sha256').update(content).digest('hex') !== reference.sha256) throw new Error(`plugin-guide-integrity:${reference.path}`);
    bytes.push(content);
  }
  const runtime = JSON.parse(bytes[2]);
  if (!validateEngines(runtime, ['chromium'])) throw new Error('plugin-guide-browser-execution-failed');
  const specs = [];
  const visit = suites => { for (const suite of suites) { specs.push(...(suite.specs ?? [])); visit(suite.suites ?? []); } };
  visit(runtime.suites);
  const name = 'public plugin guide registers schema executes command roundtrips HTML and destroys';
  if (!specs.some(spec => spec.title === name && spec.tests?.some(test => test.projectName === 'chromium'))) throw new Error('public-plugin-guide-oracle-missing');
  return report;
}

async function main() {
  const { request, run, finish } = await import('./component.mjs');
  let input;
  try {
    input = await request('architecture', foundationIds);
    const evidence = { commands: [], limitations: ['Dependency checks cover the resolved Cargo graph for the current feature selection.', 'Rust source network patterns are supplemental policy, not a proof of all architecture behavior.'] };
    const results = new Map();
    const requested = new Set(input.requirements.map((item) => typeof item === 'string' ? item : item.id));
    const metadataRun = await run(process.execPath, ['src/tools/rust.mjs', 'metadata', '--locked', '--offline', '--format-version', '1']);
    evidence.commands.push(metadataRun);
    let metadata;
    if (metadataRun.exitCode === 0 && !metadataRun.error && !metadataRun.signal) {
      try { metadata = JSON.parse(metadataRun.stdout); } catch { evidence.metadataError = 'invalid-cargo-metadata-json'; }
    }
    if (requested.has('A01')) {
      const violations = dependencyViolations(metadata);
      const sourceFindings = [];
      for (const file of await rustSources(resolve(input.root, 'src/core/src'))) {
        if (/\b(?:std|core)\s*::\s*net\b|\bstd\s*::\s*\{[^}]*\bnet\b|\bextern\s*"[^"]*"/.test(file.source)) sourceFindings.push(relative(input.root, file.path));
      }
      evidence.networkSourceFindings = sourceFindings;
      let authorityPassed = input.area === 'foundation';
      if (input.area !== 'foundation') {
        const pattern = `(?:${authorityNames.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`;
        const browser = await run(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--config', 'src/tools/config/playwright.config.ts', 'src/tests/e2e/input.spec.ts', '--project=chromium', '--grep', pattern, '--reporter=json'], { cwd: input.root });
        evidence.commands.push(browser);
        authorityPassed = validateBrowserRun(browser, authorityNames);
      }
      results.set('A01', { id: 'A01', status: violations.length === 0 && sourceFindings.length === 0 && authorityPassed ? 'OK' : 'FAIL', assertion: 'Core excludes browser/network dependencies; full acceptance executes browser committed-state authority and recovery assertions.', expected: { dependencyViolations: [], sourceFindings: [], authorityPassed: true }, actual: { dependencyViolations: violations, sourceFindings, authorityPassed, layer: input.area === 'foundation' ? 'native-foundation' : 'native-and-browser' } });
    }
    if (requested.has('A02')) {
      const targets = [
        ['transaction_invariants', ['atomic_middle_failure_preserves_tree_selection_revision_and_history', 'marks_attributes_split_join_and_sharing_are_reversible', 'text_mapping_preserves_orientation_and_unmodified_sibling_identity', 'typing_groups_and_undo_redo_restore_selection_and_clear_redo']],
        ['unicode_mapping', ['utf16_edits_reject_surrogate_interiors_and_invalid_ranges', 'persistent_replacement_retains_original_and_exact_inverse_payload', 'mark_runs_do_not_break_combining_zwj_hangul_or_regional_pairs']],
      ];
      const executions = [];
      for (const [target, names] of targets) {
        const execution = await run(process.execPath, ['src/tools/rust.mjs', 'test', '--locked', '--offline', '-p', 'wasm-editor-core', '--test', target, '--', '--color', 'never']);
        evidence.commands.push(execution);
        executions.push({ target, passed: execution.exitCode === 0 && !execution.error && !execution.signal && testExecutionPassed(execution.stdout, names), requiredAssertions: names });
      }
      results.set('A02', { id: 'A02', status: executions.every((item) => item.passed) ? 'OK' : 'FAIL', assertion: 'Run native transaction invariants and Unicode mapping semantic integration targets.', expected: 'Both nonempty targets pass all tests including named semantic oracles without ignored/filtered tests.', actual: executions });
    }
    if (requested.has('A03')) {
      try {
        evidence.pluginGuide = await pluginEvidence(input);
        results.set('A03', { id: 'A03', status: 'OK', assertion: 'Current public plugin guide executes Schema extension, command, HTML round-trip and destroy in Chromium.', expected: 'Current context, matching guide/example/runtime hashes and executed public plugin oracle.', actual: { report: 'src/tests/artifacts/plugin-guide.json', assertions: evidence.pluginGuide.assertions } });
      } catch (error) {
        results.set('A03', { id: 'A03', status: 'FAIL', assertion: 'Public plugin guide extends Schema, command and HTML through public APIs.', expected: 'Current hashed executable public plugin guide evidence.', actual: error.message });
      }
    }
    if (requested.has('A04')) {
      const paths = await inventory(input.root);
      const workspacePaths = [];
      let metadataValid = Boolean(metadata && Array.isArray(metadata.workspace_members) && metadata.workspace_members.length && Array.isArray(metadata.packages));
      if (metadataValid) {
        for (const id of metadata.workspace_members) {
          const item = metadata.packages.find((entry) => entry.id === id);
          if (!item || typeof item.manifest_path !== 'string') { metadataValid = false; continue; }
          workspacePaths.push(relative(input.root, dirname(await realpath(item.manifest_path))).split(sep).join('/'));
        }
      }
      const ciCommands = [];
      for (const path of paths.filter((path) => /^\.github\/workflows\/.*\.ya?ml$/.test(path) || path === '.gitlab-ci.yml')) ciCommands.push(...workflowCommands(await readFile(resolve(input.root, path), 'utf8')));
      const packageJson = JSON.parse(await readFile(resolve(input.root, 'package.json'), 'utf8'));
      const violations = layoutViolations({ paths, workspacePaths, ciCommands, packageScripts: Object.values(packageJson.scripts ?? {}) });
      if (!metadataValid) violations.push('Workspace paths could not be established from Cargo metadata');
      try {
        evidence.moduleGraph = await moduleGraph(input.root);
        violations.push(...evidence.moduleGraph.violations);
      } catch (error) { violations.push(error.message); }
      evidence.layout = { paths, workspacePaths, ciCommands, violations };
      results.set('A04', { id: 'A04', status: violations.length === 0 ? 'OK' : 'FAIL', assertion: 'Implementation stays below src; root/CI delegate; architectural package graph has no cycles or browser-to-composition imports.', expected: [], actual: violations });
    }
    await finish(input, input.requirements.map(row => {
      const observed = results.get(row.id);
      return observed ? { ...observed, description: observed.assertion, assertion: row.assertion } : {
        id: row.id, status: 'FAIL', assertion: row.assertion,
        expected: 'Implemented required assertion with executable consumer evidence.',
        actual: row.id === 'A03' ? 'Missing real JavaScript plugin sample and consumer assertion.' : 'Missing required architecture assertion.',
      };
    }), evidence);
  } catch {
    if (input) await finish(input, input.requirements.map(row => ({ id: row.id, status: 'FAIL', assertion: row.assertion, expected: 'Complete observed evidence.', actual: 'architecture-execution-failed' })), { error: 'architecture-execution-failed' });
    else { process.stderr.write('Architecture checker input failed.\n'); process.exitCode = 1; }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => { process.stderr.write('Architecture checker failed.\n'); process.exitCode = 1; });
}
