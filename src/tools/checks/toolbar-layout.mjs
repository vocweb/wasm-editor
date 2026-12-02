import { readFile, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { defaultToolbar } from '../../editor/src/toolbar.ts';
import { toolbarControls, toolbarPanels } from '../../browser/src/ui/toolbar-catalog.ts';

const supportedControls = new Set([...defaultToolbar, ...Object.values(toolbarControls).flat()]);
const menuPanels = new Set(Object.values(toolbarPanels));

export function validateToolbarLayout(layout, supportedIds = supportedControls) {
  if (layout === null || typeof layout !== 'object' || Array.isArray(layout)) {
    throw new Error('Toolbar layout must be an object with a rows array');
  }
  for (const key of ['showOutline', 'showDocumentMinimap']) {
    if (layout[key] !== undefined && typeof layout[key] !== 'boolean') throw new Error(`${key} must be a boolean`);
  }
  if (!Array.isArray(layout.rows)) throw new Error('rows must be an array containing 1 to 3 rows');
  if (layout.rows.length < 1 || layout.rows.length > 3) throw new Error('rows must contain 1 to 3 rows');
  const seen = new Map();
  for (const [rowIndex, row] of layout.rows.entries()) {
    const rowPath = `rows[${rowIndex}]`;
    if (!Array.isArray(row) || row.length === 0) throw new Error(`${rowPath} must be a non-empty array of groups`);
    for (const [groupIndex, group] of row.entries()) {
      const groupPath = `${rowPath}[${groupIndex}]`;
      if (!Array.isArray(group) || group.length === 0) throw new Error(`${groupPath} must be a non-empty array of control IDs`);
      for (const [controlIndex, id] of group.entries()) {
        const path = `${groupPath}[${controlIndex}]`;
        if (typeof id !== 'string' || id.trim().length === 0) throw new Error(`${path} must be a non-empty string control ID`);
        if (menuPanels.has(id)) throw new Error(`${path}: panel ID ${JSON.stringify(id)} is menu-only and cannot be placed in rows`);
        if (!supportedIds.has(id)) {
          throw new Error(`${path}: unsupported toolbar control ID ${JSON.stringify(id)}. Only standalone controls are allowed in rows; panel IDs and internal panel controls are menu-only.`);
        }
        if (seen.has(id)) throw new Error(`${path}: duplicate toolbar control ID ${JSON.stringify(id)}; first used at ${seen.get(id)}`);
        seen.set(id, path);
      }
    }
  }
  return layout;
}

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    throw new Error(`${file}: ${error instanceof SyntaxError ? 'invalid JSON: ' : ''}${error.message}`, { cause: error });
  }
}

export async function readToolbarLayoutProfile(root) {
  const configFile = join(root, 'src/editor/config/editor.json');
  const config = await readJson(configFile);
  if (config === null || typeof config !== 'object' || Array.isArray(config) ||
    typeof config.layoutProfile !== 'string' || !/^[^/\\\0?#]+\.json$/.test(config.layoutProfile)) {
    throw new Error(`${configFile}: layoutProfile must be a direct .json filename in src/editor/config/layout`);
  }
  const directory = join(root, 'src/editor/config/layout');
  const file = join(directory, config.layoutProfile);
  try {
    if (dirname(await realpath(file)) !== await realpath(directory)) throw new Error('layoutProfile must remain inside the layout directory');
    return { file, layout: validateToolbarLayout(await readJson(file)) };
  } catch (error) {
    throw new Error(`${file}: ${error.message}`, { cause: error });
  }
}

export async function checkToolbarLayout(root) {
  return (await readToolbarLayoutProfile(root)).layout;
}
