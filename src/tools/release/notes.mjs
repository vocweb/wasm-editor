import { readFile } from 'node:fs/promises';
import { validateCompatibility } from '../checks/dx.mjs';

try {
  if (process.argv.length !== 4) throw new Error('Usage: node src/tools/release/notes.mjs <baseline.json> <api.json>');
  const [baseline, api] = await Promise.all(process.argv.slice(2).map(async path => JSON.parse(await readFile(path, 'utf8'))));
  if (!validateCompatibility(baseline, api)) throw new Error('Public API changes are incompatible with the declared version');
  const previous = new Map(baseline.exports.map(row => [row.name, row.signature]));
  const current = new Map(api.exports.map(row => [row.name, row.signature]));
  const groups = [
    ['API được thêm', [...current.keys()].filter(name => !previous.has(name))],
    ['API thay đổi chữ ký', [...current.keys()].filter(name => previous.has(name) && previous.get(name) !== current.get(name))],
    ['API được bỏ', [...previous.keys()].filter(name => !current.has(name))],
  ];
  const lines = [`# Ghi chú API ${api.package.version}`, '', 'Bản nháp sinh tự động từ snapshot API, chưa publish. Không thay thế báo cáo nghiệm thu chức năng.', '', `Baseline: ${baseline.package.version}.`, ''];
  for (const [heading, names] of groups) { lines.push(`## ${heading}`, '', ...(names.length ? names.map(name => `- \`${name}\``) : ['Không có.']), ''); }
  process.stdout.write(`${lines.join('\n')}\n`);
} catch (error) { console.error(`Release notes failed: ${error.message}`); process.exitCode = 1; }
