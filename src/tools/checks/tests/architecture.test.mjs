import assert from 'node:assert/strict';
import test from 'node:test';
import { dependencyViolations, isDelegatedCommand, layoutViolations, moduleGraphViolations, testExecutionPassed, workflowCommands } from '../architecture.mjs';

function graph(names, edges) {
  return {
    packages: names.map((name) => ({ id: name, name })),
    workspace_members: ['wasm-editor-core'],
    resolve: { nodes: names.map((name) => ({ id: name, dependencies: edges[name] ?? [] })) },
  };
}

test('core pure dependency graph accepts persistent collections and Unicode libraries', () => {
  const metadata = graph(['wasm-editor-core', 'imbl', 'ropey', 'unicode-segmentation', 'smallvec'], {
    'wasm-editor-core': ['imbl', 'ropey', 'unicode-segmentation'], ropey: ['smallvec'],
  });
  assert.deepEqual(dependencyViolations(metadata), []);
});

test('transitive browser and networking dependencies fail rather than only checking direct imports', () => {
  for (const name of ['web-sys', 'js-sys', 'wasm-bindgen', 'wasm-bindgen-shared', 'reqwest', 'tokio', 'socket2', 'hyper', 'ureq', 'hickory-resolver']) {
    const metadata = graph(['wasm-editor-core', 'intermediate', name], {
      'wasm-editor-core': ['intermediate'], intermediate: [name],
    });
    assert.deepEqual(dependencyViolations(metadata), [`Forbidden core dependency: ${name}`]);
  }
});

test('browser packages outside the core reachable graph do not contaminate the core boundary', () => {
  assert.deepEqual(dependencyViolations(graph(['wasm-editor-core', 'web-sys'], {})), []);
});

test('cycles terminate while preserving transitive violations', () => {
  assert.deepEqual(dependencyViolations(graph(['wasm-editor-core', 'bridge', 'js-sys'], {
    'wasm-editor-core': ['bridge'], bridge: ['wasm-editor-core', 'js-sys'],
  })), ['Forbidden core dependency: js-sys']);
});

test('missing or malformed resolved graph cannot establish a clean architecture', () => {
  for (const metadata of [undefined, {}, { packages: [], workspace_members: [], resolve: null }, {
    packages: [null], workspace_members: [], resolve: { nodes: [] },
  }, graph(['other'], {})]) assert.ok(dependencyViolations(metadata).length > 0);
  const unresolved = graph(['wasm-editor-core'], { 'wasm-editor-core': ['missing'] });
  assert.deepEqual(dependencyViolations(unresolved), ['Incomplete dependency node: missing']);
});

test('legitimate source layout and declarative root files are accepted', () => {
  assert.deepEqual(layoutViolations({
    paths: ['Cargo.toml', 'Cargo.lock', 'package.json', 'pnpm-lock.yaml', 'rust-toolchain.toml', '.cargo/config.toml', 'AGENTS.md', 'src/core/src/lib.rs', 'docs/examples/sample.js', 'plans/design.html', 'target/debug/build/generated.rs', '.omp/cache/state.json', '.github/workflows/quality.yml'],
    workspacePaths: ['src/core', 'src/wasm'],
    ciCommands: ['node --test src/tools/checks/tests/runner.test.mjs src/tools/tests/preflight.test.mjs', 'node src/tools/checks/dod.mjs --scope=pr'],
    packageScripts: ['node src/tools/rust.mjs', 'tsc --noEmit -p src/tools/config/tsconfig.json', 'vitest run --config src/tools/config/vitest.config.ts', 'playwright test --config src/tools/config/playwright.config.ts', 'vite --config src/tools/config/vite.config.ts'],
  }), []);
});

test('root module outside src fails even when a workspace manifest is legitimate', () => {
  assert.deepEqual(layoutViolations({ paths: ['Cargo.toml', 'architecture.mjs'] }), ['Implementation outside src: architecture.mjs']);
  assert.deepEqual(layoutViolations({ paths: ['tools/config.ts', 'examples/editor.html', 'tests/setup.py'] }), [
    'Implementation outside src: examples/editor.html', 'Implementation outside src: tests/setup.py', 'Implementation outside src: tools/config.ts',
  ]);
});

test('workspace manifest paths outside src or escaping src fail', () => {
  for (const path of ['core', '../core', '/tmp/src/core', 'src/../../core']) {
    assert.deepEqual(layoutViolations({ workspacePaths: [path] }), [`Workspace package outside src: ${path}`]);
  }
});

test('CI permits delegated source calls but rejects inline implementation and shell composition', () => {
  for (const command of ['node src/tools/checks/architecture.mjs --area=foundation', 'pnpm check:dod --scope=pr', 'bash src/tools/check.sh']) assert.equal(isDelegatedCommand(command), true, command);
  for (const command of ['node -e "process.exit(0)"', 'node --eval=process.exit(0)', 'node src/run.mjs --import=data:text/javascript,evil', 'python -c "print(1)"', 'echo ok', 'node root.mjs', 'pnpm exec node -e evil', 'pnpm dlx tool', 'node src/run.mjs && echo ok', 'node src/run.mjs $(echo evil)', 'node src/run.mjs\necho ok']) {
    assert.equal(isDelegatedCommand(command), false, command);
    assert.ok(layoutViolations({ ciCommands: [command] }).length > 0);
  }
});

test('root package scripts cannot hide inline implementation', () => {
  for (const command of ['node -e "process.exit(0)"', 'vitest run --config root.ts', 'tsc -p src/config.json && echo ok', 'vite --config root.ts', 'vite --config src/tools/config/vite.config.ts && echo ok']) assert.ok(layoutViolations({ packageScripts: [command] }).length > 0);
});

test('observed libtest output must include nonempty execution and every semantic oracle', () => {
  const output = 'running 2 tests\ntest inverse_restores_original ... ok\ntest scalar_boundary_rejects_surrogate ... ok\ntest result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s\n';
  assert.equal(testExecutionPassed(output, ['inverse_restores_original', 'scalar_boundary_rejects_surrogate']), true);
  assert.equal(testExecutionPassed(output, ['absent_oracle']), false);
  assert.equal(testExecutionPassed(output.replace('2 passed', '0 passed'), []), false);
  assert.equal(testExecutionPassed(output.replace('0 failed', '1 failed'), []), false);
  assert.equal(testExecutionPassed(output.replace('0 ignored', '1 ignored'), []), false);
  assert.equal(testExecutionPassed(output.replace('0 filtered out', '1 filtered out'), []), false);
  assert.equal(testExecutionPassed('compilation succeeded', []), false);
});

test('non-code fixture extensions still belong below src', () => {
  assert.deepEqual(layoutViolations({ paths: ['tests/fixture.json', 'fixtures/document.txt'] }), [
    'Implementation outside src: fixtures/document.txt', 'Implementation outside src: tests/fixture.json',
  ]);
});

test('CI YAML command extraction checks scalar and block calls and refuses inline action scripts', () => {
  const commands = workflowCommands('steps:\n  - run: node src/tools/run.mjs\n  - name: tests\n    run: |\n      node --test src/tools/tests/check.test.mjs\n      pnpm check:dod --scope=pr\n  - uses: actions/checkout@pin\n');
  assert.deepEqual(commands, ['node src/tools/run.mjs', 'node --test src/tools/tests/check.test.mjs', 'pnpm check:dod --scope=pr']);
  assert.deepEqual(layoutViolations({ ciCommands: commands }), []);
  for (const source of ['steps:\n  - run: node -e \"evil()\"\n', 'steps:\n  - uses: actions/github-script@pin\n    with:\n      script: |\n        evil()\n', 'steps: [{run: \"node -e evil()\"}]\n']) {
    assert.ok(layoutViolations({ ciCommands: workflowCommands(source) }).length > 0);
  }
});

test('architectural package graph accepts internal cycles without banning benign file dependencies', () => {
  assert.deepEqual(moduleGraphViolations([
    ['src/browser/src/editor.ts', 'src/browser/src/api/types.ts'],
    ['src/browser/src/api/types.ts', 'src/browser/src/editor.ts'],
    ['src/editor/src/index.ts', 'src/plugins/formatting/src/index.ts'],
    ['src/plugins/formatting/src/index.ts', 'src/browser/src/api/types.ts'],
    ['src/browser/src/api/runtime.ts', 'src/wasm/pkg/wasm_editor.js'],
  ]), []);
});

test('architectural graph rejects browser composition imports and real cross-package cycles', () => {
  const violations = moduleGraphViolations([
    ['src/browser/src/editor.ts', 'src/plugins/formatting/src/index.ts'],
    ['src/plugins/formatting/src/index.ts', 'src/browser/src/api/types.ts'],
  ]);
  assert.ok(violations.some(message => message.startsWith('Browser imports composition/plugin module:')));
  assert.ok(violations.some(message => message.startsWith('Module dependency cycle:')));
  assert.deepEqual(moduleGraphViolations([
    ['src/plugins/first/src/index.ts', 'src/plugins/second/src/index.ts'],
    ['src/plugins/second/src/index.ts', 'src/plugins/first/src/index.ts'],
  ]), ['Module dependency cycle: plugins/first -> plugins/second -> plugins/first']);
});
