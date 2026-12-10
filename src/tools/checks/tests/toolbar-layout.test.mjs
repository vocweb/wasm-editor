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
import { defaultToolbar } from '../../../editor/src/toolbar.ts';
import { toolbarControls } from '../../../browser/src/ui/toolbar-catalog.ts';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const single = id => ({ rows: [[[id]]] });
const select = name => JSON.stringify({ layoutProfile: name });
const menu = (id, items, overrides = {}) => ({ id, label: 'Text group', icon: 'bold', items, ...overrides });
const grouped = group => ({ rows: [[[group]]] });
const supportedIds = [...new Set([...defaultToolbar, ...Object.values(toolbarControls).flat()])];
const listGroup = {
  id: 'listTools',
  label: 'List group',
  icon: 'bulletList',
  items: ['multilevelList', 'listStyle', 'listStart', 'listReversed', 'listContinue', 'listRestart', 'toggleTask', 'listIndent', 'listOutdent'],
};
const tableGroup = {
  id: 'tableTools',
  label: 'Table group',
  icon: 'insertTable',
  items: [
    'addRowBefore', 'addRowAfter', 'addColumnBefore', 'addColumnAfter', 'deleteRow', 'deleteColumn',
    'selectRow', 'selectColumn', 'selectTable', 'mergeCells', 'splitCells', 'headerRow', 'headerColumn',
    'headerScope', 'tableCaption', 'tableLayout', 'tableAlign', 'cellAlign', 'cellVerticalAlign',
    'tableWidth', 'tableHeight', 'cellWidth', 'cellHeight', 'columnWidth', 'tableBorderWidth',
    'cellBorderWidth', 'tableBorderStyle', 'cellBorderStyle', 'tableBorderColor', 'cellBorderColor',
    'tableBackground', 'cellBackground',
  ],
};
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
      ['bulletList', 'orderedList', 'taskList', listGroup],
      ['outdent', 'indent'],
    ],
    [
      ['link', 'insertImage', 'insertTable', tableGroup, 'insertEmbed'],
      ['quote', 'insertSpoiler', 'codeBlock', 'horizontalRule', 'insertCharacter'],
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

for (const [name, layout] of [
  ['a toolbar group mixed with controls on row 1', { rows: [[['bold', menu('textTools', ['italic', 'underline']), 'strike']]] }],
  ['a toolbar group on row 2', { rows: [[['undo']], [['bold'], [menu('textTools', ['italic'])]]] }],
  ['a toolbar group after a direct control on row 3', { rows: [[['undo']], [['redo']], [['insertTable', menu('gridTools', ['mergeCells', 'splitCells'], { icon: 'insertTable' })]]] }],
  ['several toolbar groups across rows', { rows: [
    [[menu('textTools', ['italic'])]],
    [[menu('scriptTools', ['superscript', 'subscript'], { icon: 'superscript' }), 'bold']],
    [[menu('gridTools', ['mergeCells'], { icon: 'insertTable' })]],
  ] }],
  ['a toolbar group icon that reuses a control placed directly', { rows: [[['bold', menu('textTools', ['italic'], { icon: 'bold' })]]] }],
]) {
  test(`accepts ${name}`, () => {
    assert.equal(validateToolbarLayout(layout), layout);
  });
}

test('validates toolbar groups against the supplied control set while keeping group IDs distinct', () => {
  const supported = new Set(['customControl', 'otherControl']);
  const custom = overrides => ({ id: 'customTools', label: 'Custom', icon: 'customControl', items: ['otherControl'], ...overrides });
  const layout = { rows: [[[custom({}), 'customControl']]] };
  assert.equal(validateToolbarLayout(layout, supported), layout);
  for (const [group, expected] of [
    [custom({ icon: 'bold' }), /rows\[0\]\[0\]\[0\]\.icon: "bold" must be a supported toolbar control ID/],
    [custom({ items: ['bold'] }), /rows\[0\]\[0\]\[0\]\.items\[0\]: unsupported toolbar control ID "bold"/],
    [custom({ id: 'customControl' }), /rows\[0\]\[0\]\[0\]\.id: toolbar group ID "customControl" collides/],
    [custom({ id: 'bold' }), /rows\[0\]\[0\]\[0\]\.id: toolbar group ID "bold" collides/],
    [custom({ id: 'proofing' }), /rows\[0\]\[0\]\[0\]\.id: toolbar group ID "proofing" collides/],
  ]) {
    assert.throws(() => validateToolbarLayout(grouped(group), supported), expected);
  }
  assert.throws(
    () => validateToolbarLayout(grouped(menu('textTools', ['bold'], { icon: 'proofing' })), new Set(['bold', 'proofing'])),
    /rows\[0\]\[0\]\[0\]\.icon: "proofing" must be a supported toolbar control ID/,
  );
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
  ['an array row element', single(['bold']), /rows\[0\]\[0\]\[0\] must be a non-empty string control ID or a toolbar group object/],
  ['a boolean row element', single(true), /rows\[0\]\[0\]\[0\] must be a non-empty string control ID or a toolbar group object/],
  ['a toolbar group with an unknown key', grouped({ ...menu('textTools', ['italic']), title: 'Text' }), /rows\[0\]\[0\]\[0\]: unknown toolbar group key "title"/],
  ['a toolbar group with a misspelled items key', grouped({ id: 'textTools', label: 'Text', icon: 'bold', item: ['italic'] }), /rows\[0\]\[0\]\[0\]: unknown toolbar group key "item"/],
  ['a toolbar group without an id', grouped({ label: 'Text', icon: 'bold', items: ['italic'] }), /rows\[0\]\[0\]\[0\]\.id must be a non-empty string/],
  ['a toolbar group with an empty id', grouped(menu('', ['italic'])), /rows\[0\]\[0\]\[0\]\.id must be a non-empty string/],
  ['a toolbar group with a padded id', grouped(menu(' textTools ', ['italic'])), /rows\[0\]\[0\]\[0\]\.id must be .*whitespace/],
  ['a toolbar group with a numeric id', grouped(menu(1, ['italic'])), /rows\[0\]\[0\]\[0\]\.id must be a non-empty string/],
  ['a toolbar group id that collides with a control', grouped(menu('bold', ['italic'])), /rows\[0\]\[0\]\[0\]\.id: toolbar group ID "bold" collides/],
  ['a toolbar group id that collides with a panel', grouped(menu('proofing', ['italic'])), /rows\[0\]\[0\]\[0\]\.id: toolbar group ID "proofing" collides/],
  ['duplicate toolbar group ids within a cluster', { rows: [[[menu('textTools', ['italic']), menu('textTools', ['underline'])]]] }, /rows\[0\]\[0\]\[1\]\.id: duplicate toolbar group ID "textTools"; first used at rows\[0\]\[0\]\[0\]\.id/],
  ['duplicate toolbar group ids across rows', { rows: [[[menu('textTools', ['italic'])]], [[menu('textTools', ['underline'])]]] }, /rows\[1\]\[0\]\[0\]\.id: duplicate toolbar group ID "textTools"; first used at rows\[0\]\[0\]\[0\]\.id/],
  ['a toolbar group without a label', grouped({ id: 'textTools', icon: 'bold', items: ['italic'] }), /rows\[0\]\[0\]\[0\]\.label must be a non-empty string/],
  ['a toolbar group with a blank label', grouped(menu('textTools', ['italic'], { label: '  ' })), /rows\[0\]\[0\]\[0\]\.label must be a non-empty string/],
  ['a toolbar group with a non-string label', grouped(menu('textTools', ['italic'], { label: ['Text'] })), /rows\[0\]\[0\]\[0\]\.label must be a non-empty string/],
  ['a toolbar group without an icon', grouped({ id: 'textTools', label: 'Text', items: ['italic'] }), /rows\[0\]\[0\]\[0\]\.icon: undefined must be a supported toolbar control ID/],
  ['a toolbar group with an unsupported icon', grouped(menu('textTools', ['italic'], { icon: 'notAnIcon' })), /rows\[0\]\[0\]\[0\]\.icon: "notAnIcon"/],
  ['a toolbar group icon naming a menu-only panel', grouped(menu('textTools', ['italic'], { icon: 'proofing' })), /rows\[0\]\[0\]\[0\]\.icon: "proofing"/],
  ['a toolbar group icon given as markup', grouped(menu('textTools', ['italic'], { icon: '<svg></svg>' })), /rows\[0\]\[0\]\[0\]\.icon: "<svg><\/svg>"/],
  ['a toolbar group icon given as an object', grouped(menu('textTools', ['italic'], { icon: { id: 'bold' } })), /rows\[0\]\[0\]\[0\]\.icon: \{"id":"bold"\}/],
  ['a toolbar group without items', grouped({ id: 'textTools', label: 'Text', icon: 'bold' }), /rows\[0\]\[0\]\[0\]\.items must be a non-empty array/],
  ['a toolbar group with empty items', grouped(menu('textTools', [])), /rows\[0\]\[0\]\[0\]\.items must be a non-empty array/],
  ['a toolbar group with string items', grouped(menu('textTools', 'italic')), /rows\[0\]\[0\]\[0\]\.items must be a non-empty array/],
  ['a toolbar group with a non-string item', grouped(menu('textTools', ['italic', 1])), /rows\[0\]\[0\]\[0\]\.items\[1\] must be a non-empty string control ID/],
  ['a toolbar group with a blank item', grouped(menu('textTools', ['  '])), /rows\[0\]\[0\]\[0\]\.items\[0\] must be a non-empty string control ID/],
  ['a nested toolbar group object', grouped(menu('textTools', [menu('innerTools', ['italic'])])), /rows\[0\]\[0\]\[0\]\.items\[0\]: nested toolbar groups are not allowed/],
  ['a nested array inside toolbar group items', grouped(menu('textTools', [['italic']])), /rows\[0\]\[0\]\[0\]\.items\[0\]: nested toolbar groups are not allowed/],
  ['an unknown ID inside a toolbar group', grouped(menu('textTools', ['italic', 'notAToolbarControl'])), /rows\[0\]\[0\]\[0\]\.items\[1\]: unsupported toolbar control ID "notAToolbarControl"/],
  ['an unknown ID inside a deep toolbar group', { rows: [[['undo']], [['redo'], ['bold'], ['italic'], ['underline', 'strike', 'superscript', menu('textTools', ['notAToolbarControl'])]]] }, /rows\[1\]\[3\]\[3\]\.items\[0\]: unsupported toolbar control ID "notAToolbarControl"/],
  ['a duplicate inside one toolbar group', grouped(menu('textTools', ['italic', 'italic'])), /rows\[0\]\[0\]\[0\]\.items\[1\]: duplicate toolbar control ID "italic"; first used at rows\[0\]\[0\]\[0\]\.items\[0\]$/],
  ['a toolbar group item already placed directly', { rows: [[['italic', menu('textTools', ['italic'])]]] }, /rows\[0\]\[0\]\[1\]\.items\[0\]: duplicate toolbar control ID "italic"; first used at rows\[0\]\[0\]\[0\]$/],
  ['a direct control already placed in a toolbar group', { rows: [[[menu('textTools', ['italic'])]], [['italic']]] }, /rows\[1\]\[0\]\[0\]: duplicate toolbar control ID "italic"; first used at rows\[0\]\[0\]\[0\]\.items\[0\]$/],
  ['the same control in two toolbar groups', { rows: [[[menu('textTools', ['italic'])]], [[menu('moreTools', ['italic'])]]] }, /rows\[1\]\[0\]\[0\]\.items\[0\]: duplicate toolbar control ID "italic"; first used at rows\[0\]\[0\]\[0\]\.items\[0\]$/],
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

for (const id of ['importOfficeContent', 'proofing', 'insertMention', 'cancelImport', 'applyProofing', 'apply', 'findNext']) {
  test(`rejects menu-only panel or internal control ${id} inside a toolbar group`, () => {
    assert.throws(() => validateToolbarLayout(grouped(menu('textTools', [id]))), error => {
      assert.ok(error.message.startsWith('rows[0][0][0].items[0]: '));
      assert.ok(error.message.includes(`"${id}"`));
      assert.match(error.message, /menu-only/i);
      return true;
    });
  });
}

test('reads the approved three-row default selected by the real editor config', async () => {
  assert.deepEqual(JSON.parse(await readFile(join(root, 'src/editor/config/editor.json'), 'utf8')), { layoutProfile: 'default.json' });
  assert.deepEqual(await checkToolbarLayout(root), defaultLayout);
  assert.deepEqual(await readToolbarLayoutProfile(root), { file: join(root, 'src/editor/config/layout/default.json'), layout: defaultLayout });
});

test('validates the default List and Table groups by position and exact members', async () => {
  const layout = JSON.parse(await readFile(join(root, 'src/editor/config/layout/default.json'), 'utf8'));
  assert.deepEqual(layout.rows[1][3], ['bulletList', 'orderedList', 'taskList', listGroup]);
  assert.deepEqual(layout.rows[2][0], ['link', 'insertImage', 'insertTable', tableGroup, 'insertEmbed']);
  assert.equal(listGroup.items.length, 9);
  assert.equal(tableGroup.items.length, 32);
});

function catalogRows(markdown, file) {
  const start = markdown.search(/^## 9\. /m);
  const end = markdown.search(/^## 10\. /m);
  assert.ok(start >= 0 && end > start, `${file}: section 9 must precede section 10`);
  const rows = [];
  let columns;
  for (const line of markdown.slice(start, end).split('\n')) {
    if (!line.startsWith('|')) {
      columns = undefined;
      continue;
    }
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());
    if (columns === undefined) {
      columns = cells;
      continue;
    }
    if (cells.every(cell => /^:?-+:?$/.test(cell))) continue;
    const idColumn = columns.indexOf('ID');
    const defaultColumn = columns.indexOf('Default profile');
    assert.ok(idColumn >= 0 && defaultColumn >= 0, `${file}: catalog table "${columns.join(' | ')}" needs ID and Default profile columns`);
    const id = /^`([^`]+)`$/.exec(cells[idColumn])?.[1];
    assert.ok(id !== undefined, `${file}: catalog row ${JSON.stringify(line)} must name one ID in code formatting`);
    rows.push([id, cells[defaultColumn].replace(/^`(.*)`$/, '$1')]);
  }
  return rows;
}

for (const [language, row, none] of [['en', 'Row', 'No'], ['vi', 'Hàng', 'Không']]) {
  test(`validates the ${language} button catalog against supported IDs and the real default profile`, async () => {
    const file = join(root, `docs/guides/README-${language}.md`);
    const rows = catalogRows(await readFile(file, 'utf8'), file);
    assert.deepEqual(rows.map(([id]) => id).sort(), [...supportedIds].sort());
    const layout = validateToolbarLayout(JSON.parse(await readFile(join(root, 'src/editor/config/layout/default.json'), 'utf8')));
    const expected = new Map(supportedIds.map(id => [id, none]));
    for (const [rowIndex, clusters] of layout.rows.entries()) {
      for (const item of clusters.flat()) {
        if (typeof item === 'string') expected.set(item, `${row} ${rowIndex + 1}`);
        else for (const id of item.items) expected.set(id, `${row} ${rowIndex + 1} > ${item.label}`);
      }
    }
    assert.deepEqual(Object.fromEntries(rows), Object.fromEntries(expected));
  });
}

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
  ['invalid toolbar group', JSON.stringify({ rows: [[['bold', menu('textTools', ['bold'])]]] }), /rows\[0\]\[0\]\[1\]\.items\[0\].*"bold".*rows\[0\]\[0\]\[0\]/],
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
      'src/tools/preflight.mjs',
      'src/tools/build/packages.mjs',
      'src/tools/build/toolbar-layout-profile.mjs',
      'src/tools/checks/behavior.mjs',
      'src/tools/checks/component.mjs',
      'src/tools/checks/dod.mjs',
      'src/tools/checks/dx.mjs',
      'src/tools/checks/security.mjs',
      'src/tools/checks/tests.mjs',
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
