import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, createServer } from 'vite';
import { checkToolbarLayout, readToolbarLayoutProfile, validateToolbarLayout } from '../toolbar-layout.mjs';
import { toolbarLayoutProfile } from '../../build/toolbar-layout-profile.mjs';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const single = id => ({ rows: [[[id]]] });
const select = name => JSON.stringify({ layoutProfile: name });
const defaultLayout = {
  showOutline: false,
  showDocumentMinimap: false,
  rows: [
    [
      ['undo', 'redo'],
      ['paragraph', 'heading1', 'heading2', 'heading3'],
      ['font', 'fontSize'],
      ['bold', 'italic', 'underline', 'strike'],
      ['clearFormat'],
    ],
    [
      ['textColor', 'backgroundColor', 'highlight'],
      ['superscript', 'subscript', 'inlineCode'],
      ['alignment', 'lineHeight'],
      ['bulletList', 'orderedList', 'taskList'],
      ['outdent', 'indent'],
    ],
    [
      ['link', 'insertImage', 'insertTable', 'insertEmbed'],
      ['quote', 'codeBlock', 'horizontalRule', 'insertCharacter'],
      ['search', 'sourceEdit'],
      ['fullViewport'],
    ],
  ],
};
const alternativeLayout = { showDocumentMinimap: true, rows: [[['fullViewport'], ['sourceEdit', 'search']], [['redo', 'undo', 'bold']]] };

async function profileSandbox(t, profiles, config) {
  // macOS の tmpdir はシンボリックリンク経由のため、Vite のモジュール ID と比較できる実パスに揃える。
  // tmpdir trên macOS đi qua symlink nên chuẩn hóa về đường dẫn thật để so sánh được với ID module của Vite.
  const sandbox = await realpath(await mkdtemp(join(tmpdir(), 'toolbar-layout-profile-')));
  t.after(() => rm(sandbox, { recursive: true, force: true }));
  const layoutDirectory = join(sandbox, 'src/editor/config/layout');
  await mkdir(layoutDirectory, { recursive: true });
  for (const [name, content] of Object.entries(profiles)) {
    await writeFile(join(layoutDirectory, name), typeof content === 'string' ? content : JSON.stringify(content));
  }
  const configFile = join(sandbox, 'src/editor/config/editor.json');
  if (config !== undefined) await writeFile(configFile, config);
  return { sandbox, configFile, layoutDirectory };
}

async function copyFromRoot(sandbox, paths) {
  for (const path of paths) {
    await mkdir(dirname(join(sandbox, path)), { recursive: true });
    await copyFile(join(root, path), join(sandbox, path));
  }
  await symlink(join(root, 'node_modules'), join(sandbox, 'node_modules'), 'dir');
}

async function assertProfileInventory(sandbox, modules, expected) {
  for (const id of modules) {
    assert.ok(!isAbsolute(id) && !id.includes('\0') && !id.startsWith('virtual:') && !id.split('/').includes('..'), `module ID ${JSON.stringify(id)} must be a workspace file`);
    assert.equal(await realpath(join(sandbox, id)), join(sandbox, id));
  }
  assert.deepEqual(modules.filter(id => id.startsWith('src/editor/config/')), [expected]);
}

for (const [name, layout] of [
  ['one row', { rows: [[['bold'], ['sourceEdit', 'search']]] }],
  ['two rows', { rows: [[['undo', 'redo']], [['bold', 'insertImage']]] }],
  ['three rows', { rows: [[['bold']], [['search']], [['pageLayout', 'templates']]] }],
]) {
  test(`accepts ${name} without requiring the owning plugins to be enabled`, () => {
    assert.equal(validateToolbarLayout(layout), layout);
  });
}

for (const key of ['showOutline', 'showDocumentMinimap']) {
  test(`${key} accepts independent visibility choices and rejects non-booleans`, () => {
    for (const value of [true, false]) {
      const layout = { ...single('bold'), [key]: value };
      assert.equal(validateToolbarLayout(layout), layout);
    }
    for (const value of [null, 0, 1, 'false', [], {}]) {
      assert.throws(() => validateToolbarLayout({ ...single('bold'), [key]: value }), new RegExp(`${key} must be a boolean`));
    }
  });
}

test('validates against the supplied control set without accepting arbitrary IDs', () => {
  const layout = single('customControl');
  assert.equal(validateToolbarLayout(layout, new Set(['customControl'])), layout);
  assert.throws(() => validateToolbarLayout(single('bold'), new Set(['customControl'])), /rows\[0\]\[0\]\[0\].*bold/);
});

test('accepts standalone controls from every catalog owner without an instance plugin list', () => {
  const layout = { rows: [[[
    'sourceEdit', 'insertCharacter', 'slashCommand', 'search', 'templates',
    'documentTitle', 'insertTOC', 'updateTOC', 'insertFootnote', 'editFootnote', 'removeFootnote',
    'pageLayout', 'assets',
  ]]] };
  assert.equal(validateToolbarLayout(layout), layout);
});

for (const [name, layout, expected] of [
  ['null layout', null, /toolbar layout.*object/i],
  ['array layout', [], /toolbar layout.*object/i],
  ['missing rows', {}, /rows.*array/i],
  ['non-array rows', { rows: 'bold' }, /rows.*array/i],
  ['zero rows', { rows: [] }, /rows.*1.*3/],
  ['four rows', { rows: [[['bold']], [['italic']], [['underline']], [['strike']]] }, /rows.*1.*3/],
  ['empty row', { rows: [[]] }, /rows\[0\].*non-empty array/i],
  ['object row', { rows: [{}] }, /rows\[0\].*non-empty array/i],
  ['missing group layer', { rows: [['bold']] }, /rows\[0\]\[0\].*non-empty array/i],
  ['empty group', { rows: [[[]]] }, /rows\[0\]\[0\].*non-empty array/i],
  ['object group', { rows: [[{}]] }, /rows\[0\]\[0\].*non-empty array/i],
  ['null control', single(null), /rows\[0\]\[0\]\[0\].*non-empty string/i],
  ['numeric control', single(1), /rows\[0\]\[0\]\[0\].*non-empty string/i],
  ['empty ID', single(''), /rows\[0\]\[0\]\[0\].*non-empty string/i],
  ['blank ID', single('  '), /rows\[0\]\[0\]\[0\].*non-empty string/i],
  ['whitespace-padded ID', single(' bold '), /rows\[0\]\[0\]\[0\].* bold /],
  ['unknown ID', { rows: [[['bold']], [['search', 'notAToolbarControl']]] }, /rows\[1\]\[0\]\[1\].*notAToolbarControl/],
  ['separator as ID', single('|'), /rows\[0\]\[0\]\[0\].*"\|"/],
  ['duplicate within group', { rows: [[['bold', 'bold']]] }, /rows\[0\]\[0\]\[1\].*bold.*rows\[0\]\[0\]\[0\]/],
  ['duplicate across groups', { rows: [[['bold'], ['bold']]] }, /rows\[0\]\[1\]\[0\].*bold.*rows\[0\]\[0\]\[0\]/],
  ['duplicate across rows', { rows: [[['bold']], [['bold']]] }, /rows\[1\]\[0\]\[0\].*bold.*rows\[0\]\[0\]\[0\]/],
]) {
  test(`rejects ${name} with the offending field and ID when present`, () => {
    assert.throws(() => validateToolbarLayout(layout), expected);
  });
}

for (const id of [
  'importOfficeContent', 'proofing', 'insertMention',
  'cancelImport', 'cancelProofing', 'cancelMention', 'applyProofing',
  'apply', 'cancel', 'findNext',
]) {
  test(`rejects menu-only panel or internal control ${id} descriptively`, () => {
    assert.throws(() => validateToolbarLayout(single(id)), error => {
      assert.match(error.message, /rows\[0\]\[0\]\[0\]/);
      assert.ok(error.message.includes(`"${id}"`));
      assert.match(error.message, /menu-only/i);
      assert.match(error.message, /panel/i);
      return true;
    });
  });
}

test('reads the approved three-row default selected by the real editor config', async () => {
  assert.deepEqual(JSON.parse(await readFile(join(root, 'src/editor/config/editor.json'), 'utf8')), { layoutProfile: 'default.json' });
  assert.deepEqual(await checkToolbarLayout(root), defaultLayout);
  assert.deepEqual(await readToolbarLayoutProfile(root), { file: join(root, 'src/editor/config/layout/default.json'), layout: defaultLayout });
});

test('applies only the selected profile without merging the default or validating unselected files', async t => {
  const { sandbox, configFile, layoutDirectory } = await profileSandbox(t, {
    'default.json': defaultLayout, 'alternative.json': alternativeLayout, 'broken.json': '{"rows":',
  }, select('alternative.json'));
  assert.deepEqual(await readToolbarLayoutProfile(sandbox), { file: join(layoutDirectory, 'alternative.json'), layout: alternativeLayout });
  assert.deepEqual(await checkToolbarLayout(sandbox), alternativeLayout);
  assert.notDeepEqual(await checkToolbarLayout(sandbox), defaultLayout);
  await writeFile(configFile, select('default.json'));
  assert.deepEqual(await readToolbarLayoutProfile(sandbox), { file: join(layoutDirectory, 'default.json'), layout: defaultLayout });
});

test('rejects a missing or malformed editor config with the config path', async t => {
  const { sandbox, configFile } = await profileSandbox(t, { 'default.json': defaultLayout });
  await assert.rejects(checkToolbarLayout(sandbox), error => {
    assert.ok(error.message.includes(configFile));
    assert.match(error.message, /ENOENT|no such file/);
    return true;
  });
  await writeFile(configFile, '{"layoutProfile":');
  await assert.rejects(checkToolbarLayout(sandbox), error => {
    assert.ok(error.message.includes(configFile));
    assert.match(error.message, /invalid JSON/i);
    return true;
  });
});

test('rejects config shapes and profile names outside the direct layout directory filename contract', async t => {
  const { sandbox, configFile, layoutDirectory } = await profileSandbox(t, { 'default.json': defaultLayout });
  await writeFile(join(sandbox, 'src/editor/config/escape.json'), JSON.stringify(alternativeLayout));
  await mkdir(join(layoutDirectory, 'nested'));
  await writeFile(join(layoutDirectory, 'nested/default.json'), JSON.stringify(alternativeLayout));
  await writeFile(join(layoutDirectory, 'default.json?alternative.json'), JSON.stringify(alternativeLayout));
  await writeFile(join(layoutDirectory, 'default.json#alternative.json'), JSON.stringify(alternativeLayout));
  for (const config of [
    'null', '[]', '"default.json"', '{}', '{"layoutProfile":null}', '{"layoutProfile":1}', '{"layoutProfile":["default.json"]}',
    ...['', 'default', '.json', 'default.JSON', 'default.json.bak', '../escape.json', '../layout/default.json', 'nested/default.json',
      './default.json', join(layoutDirectory, 'default.json'), 'nested\\default.json', '..\\escape.json', 'default\0.json',
      'default.json?alternative.json', 'default.json#alternative.json'].map(select),
  ]) {
    await writeFile(configFile, config);
    await assert.rejects(checkToolbarLayout(sandbox), error => {
      assert.ok(error.message.includes(configFile), config);
      assert.match(error.message, /layoutProfile must be a direct \.json filename/, config);
      return true;
    }, config);
  }
  await writeFile(configFile, select('default.json'));
  assert.deepEqual(await checkToolbarLayout(sandbox), defaultLayout);
});

test('rejects a selected profile that is missing or resolves outside the layout directory', async t => {
  const { sandbox, configFile, layoutDirectory } = await profileSandbox(t, { 'default.json': defaultLayout }, select('missing.json'));
  await assert.rejects(checkToolbarLayout(sandbox), error => {
    assert.ok(error.message.includes(join(layoutDirectory, 'missing.json')));
    assert.match(error.message, /ENOENT|no such file/);
    return true;
  });
  const outside = join(sandbox, 'outside.json');
  await writeFile(outside, JSON.stringify(alternativeLayout));
  await symlink(outside, join(layoutDirectory, 'escape.json'));
  await writeFile(configFile, select('escape.json'));
  await assert.rejects(checkToolbarLayout(sandbox), error => {
    assert.ok(error.message.includes(join(layoutDirectory, 'escape.json')));
    assert.match(error.message, /inside the layout directory/);
    return true;
  });
  await copyFile(outside, join(layoutDirectory, 'copied.json'));
  await writeFile(configFile, select('copied.json'));
  assert.deepEqual(await checkToolbarLayout(sandbox), alternativeLayout);
});

for (const [name, content, expected] of [
  ['malformed JSON', '{"rows":', /invalid JSON/i],
  ['non-object layout', '[]', /toolbar layout.*object/i],
  ['empty row', JSON.stringify({ rows: [[]] }), /rows\[0\].*non-empty array/i],
  ['unsupported ID', JSON.stringify({ rows: [[['bold']], [['search', 'brokenLayoutID']]] }), /rows\[1\]\[0\]\[1\].*brokenLayoutID/],
  ['duplicate ID', JSON.stringify({ rows: [[['bold'], ['bold']]] }), /rows\[0\]\[1\]\[0\].*bold.*rows\[0\]\[0\]\[0\]/],
  ['menu-only ID', JSON.stringify(single('proofing')), /rows\[0\]\[0\]\[0\].*"proofing".*menu-only/],
  ['non-boolean panel option', JSON.stringify({ ...single('bold'), showOutline: 'false' }), /showOutline must be a boolean/],
]) {
  test(`rejects a selected profile with ${name} and reports the profile path`, async t => {
    const { sandbox, layoutDirectory } = await profileSandbox(t, { 'default.json': defaultLayout, 'selected.json': content }, select('selected.json'));
    for (const read of [checkToolbarLayout, readToolbarLayoutProfile, toolbarLayoutProfile]) {
      await assert.rejects(read(sandbox), error => {
        assert.ok(error.message.includes(join(layoutDirectory, 'selected.json')));
        assert.match(error.message, expected);
        return true;
      });
    }
  });
}

test('Vite build with the production plugin bundles only the selected real profile file', async t => {
  const { sandbox, configFile, layoutDirectory } = await profileSandbox(t, {
    'default.json': defaultLayout, 'alternative.json': alternativeLayout, 'unselected.json': single('unselectedProfileMarker'),
  }, select('alternative.json'));
  const entry = join(sandbox, 'src/editor/src/profile-entry.js');
  await mkdir(dirname(entry), { recursive: true });
  await writeFile(entry, "import layout from 'virtual:toolbar-layout-profile';\nexport default layout;\n");
  const bundle = async (name, plugin) => {
    const outDir = join(sandbox, 'dist', name);
    const result = await build({ configFile: false, root: sandbox, logLevel: 'silent', plugins: [plugin], build: {
      outDir, emptyOutDir: true, minify: false, lib: { entry, formats: ['es'], fileName: () => 'profile.mjs' },
    } });
    const chunks = (Array.isArray(result) ? result : [result]).flatMap(output => output.output).filter(chunk => chunk.type === 'chunk');
    const modules = [...new Set(chunks.flatMap(chunk => Object.keys(chunk.modules)))].sort().map(id => id.startsWith(`${sandbox}${sep}`) ? relative(sandbox, id) : id);
    const file = join(outDir, 'profile.mjs');
    return { modules, code: await readFile(file, 'utf8'), layout: (await import(pathToFileURL(file).href)).default };
  };

  const alternative = await bundle('alternative', await toolbarLayoutProfile(sandbox));
  assert.deepEqual(alternative.layout, alternativeLayout);
  assert.notDeepEqual(alternative.layout, defaultLayout);
  assert.doesNotMatch(alternative.code, /unselectedProfileMarker|insertEmbed/);
  await assertProfileInventory(sandbox, alternative.modules, 'src/editor/config/layout/alternative.json');
  assert.ok(alternative.modules.includes('src/editor/src/profile-entry.js'));

  await writeFile(configFile, select('default.json'));
  const selectedDefault = await bundle('default', await toolbarLayoutProfile(sandbox));
  assert.deepEqual(selectedDefault.layout, defaultLayout);
  assert.doesNotMatch(selectedDefault.code, /unselectedProfileMarker/);
  await assertProfileInventory(sandbox, selectedDefault.modules, 'src/editor/config/layout/default.json');
  await assert.rejects(assertProfileInventory(sandbox, selectedDefault.modules, 'src/editor/config/layout/alternative.json'), assert.AssertionError);

  // 同じ内容でも仮想モジュールは実ファイルの inventory 契約に違反するため、検査が検出できることを示す。
  // Dù cùng nội dung, module ảo vẫn vi phạm hợp đồng inventory file thật nên cần chứng minh phép kiểm tra phát hiện được.
  const virtual = await bundle('virtual', {
    name: 'virtual-profile-control',
    resolveId: id => id === 'virtual:toolbar-layout-profile' ? '\0virtual:toolbar-layout-profile' : undefined,
    load: id => id === '\0virtual:toolbar-layout-profile' ? `export default ${JSON.stringify(alternativeLayout)};` : undefined,
  });
  assert.deepEqual(virtual.layout, alternativeLayout);
  await assert.rejects(assertProfileInventory(sandbox, virtual.modules, 'src/editor/config/layout/alternative.json'), assert.AssertionError);

  await writeFile(configFile, select('unselected.json'));
  await assert.rejects(toolbarLayoutProfile(sandbox), error => {
    assert.ok(error.message.includes(join(layoutDirectory, 'unselected.json')));
    assert.match(error.message, /unselectedProfileMarker/);
    return true;
  });
});

test('dev server from the production Vite config rejects invalid profiles and a fresh server resolves the new selection', async t => {
  const { sandbox, configFile, layoutDirectory } = await profileSandbox(t, {
    'default.json': defaultLayout, 'alternative.json': alternativeLayout, 'invalid.json': { rows: [[['bold']], [['search', 'devSandboxInvalidID']]] },
  }, select('invalid.json'));
  await copyFromRoot(sandbox, [
    'package.json',
    'src/tools/config/vite.config.ts',
    'src/tools/build/toolbar-layout-profile.mjs',
    'src/tools/checks/toolbar-layout.mjs',
    'src/editor/src/toolbar.ts',
    'src/browser/src/ui/toolbar-catalog.ts',
  ]);
  await mkdir(join(sandbox, 'src/examples/acceptance'), { recursive: true });
  // listen しないことで共有ポート 4173 を占有せず、利用者のサーバーとも衝突しない。
  // Không gọi listen để không chiếm cổng dùng chung 4173 và không xung đột với server của người dùng.
  const start = () => createServer({ configFile: join(sandbox, 'src/tools/config/vite.config.ts'), logLevel: 'silent' });

  await assert.rejects(start(), error => {
    assert.ok(error.message.includes(join(layoutDirectory, 'invalid.json')));
    assert.match(error.message, /rows\[1\]\[0\]\[1\].*devSandboxInvalidID/);
    return true;
  });
  await writeFile(configFile, select('../editor.json'));
  await assert.rejects(start(), error => {
    assert.ok(error.message.includes(configFile));
    assert.match(error.message, /layoutProfile must be a direct \.json filename/);
    return true;
  });

  for (const [name, expected] of [['alternative.json', alternativeLayout], ['default.json', defaultLayout]]) {
    await writeFile(configFile, select(name));
    const server = await start();
    try {
      const resolved = await server.pluginContainer.resolveId('virtual:toolbar-layout-profile', join(sandbox, 'src/examples/acceptance/index.html'));
      assert.equal(resolved?.id, join(layoutDirectory, name));
      assert.deepEqual((await server.ssrLoadModule(resolved.id)).default, expected);
    } finally {
      await server.close();
    }
  }
});

test('real package entry rejects invalid selection or layout before stale fingerprint and preserves existing output', async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'toolbar-layout-build-'));
  try {
    await copyFromRoot(sandbox, [
      'package.json',
      'src/tools/build/packages.mjs',
      'src/tools/build/toolbar-layout-profile.mjs',
      'src/tools/checks/dod.mjs',
      'src/tools/checks/toolbar-layout.mjs',
      'src/editor/config/editor.json',
      'src/editor/config/layout/default.json',
      'src/editor/src/toolbar.ts',
      'src/browser/src/ui/toolbar-catalog.ts',
      'src/tests/test-environment.json',
    ]);
    const gitDirectory = spawnSync('git', ['-C', root, 'rev-parse', '--absolute-git-dir'], { encoding: 'utf8', timeout: 5000 });
    assert.equal(gitDirectory.status, 0, gitDirectory.stderr);
    await symlink(gitDirectory.stdout.trim(), join(sandbox, '.git'));
    await mkdir(join(sandbox, 'src/tests/artifacts/wasm'), { recursive: true });
    await writeFile(join(sandbox, 'src/tests/artifacts/wasm/bundle.json'), JSON.stringify({
      context: { commit: '0'.repeat(40), sourceDigest: '0'.repeat(64), environmentDigest: '0'.repeat(64) },
    }));
    const destination = join(sandbox, 'src/editor/dist');
    await mkdir(destination, { recursive: true });
    const sentinel = Buffer.from([0, 255, 17, 42]);
    await writeFile(join(destination, 'sentinel.bin'), sentinel);
    await writeFile(join(destination, 'editor.js'), 'existing package output\n');
    const manifest = join(sandbox, 'src/tests/artifacts/package-build.json');
    await writeFile(manifest, 'existing package manifest\n');
    const configFile = join(sandbox, 'src/editor/config/editor.json');
    const run = () => spawnSync(process.execPath, ['src/tools/build/packages.mjs'], {
      cwd: sandbox, encoding: 'utf8', timeout: 10000,
    });
    const assertPreserved = async () => {
      assert.deepEqual(await readdir(destination), ['editor.js', 'sentinel.bin']);
      assert.deepEqual(await readFile(join(destination, 'sentinel.bin')), sentinel);
      assert.equal(await readFile(join(destination, 'editor.js'), 'utf8'), 'existing package output\n');
      assert.equal(await readFile(manifest, 'utf8'), 'existing package manifest\n');
    };
    const assertRejected = async expected => {
      const result = run();
      assert.equal(result.error, undefined);
      assert.equal(result.signal, null);
      assert.equal(result.status, 1);
      const output = `${result.stdout}${result.stderr}`;
      for (const pattern of expected) assert.match(output, pattern);
      assert.doesNotMatch(output, /Run build:wasm first|INVALID_PLUGIN|Optimized artifact mismatch/);
      await assertPreserved();
    };

    await writeFile(configFile, select('../editor.json'));
    await assertRejected([/src\/editor\/config\/editor\.json/, /layoutProfile must be a direct \.json filename/]);
    await writeFile(join(sandbox, 'src/editor/config/layout/broken.json'), JSON.stringify({ rows: [[['bold']], [['search', 'buildSandboxInvalidID']]] }));
    await writeFile(configFile, select('broken.json'));
    await assertRejected([/src\/editor\/config\/layout\/broken\.json/, /rows\[1\]\[0\]\[1\].*buildSandboxInvalidID/]);
    await writeFile(configFile, select('default.json'));
    const stale = run();
    assert.equal(stale.error, undefined);
    assert.equal(stale.status, 1);
    assert.match(`${stale.stdout}${stale.stderr}`, /Wasm source or environment changed\. Run build:wasm first\./);
    await assertPreserved();
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});
