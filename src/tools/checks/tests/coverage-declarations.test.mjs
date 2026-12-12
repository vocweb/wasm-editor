import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { declarationOnlyAst } from '../coverage-declarations.mjs';

const execute = promisify(execFile);

test('compiler AST distinguishes declaration-only sources from omitted executable code', async () => {
  const directory = await mkdtemp(join(process.cwd(), 'src/tests/artifacts/coverage-ast-control-'));
  try {
    const cases = [
      ['#![forbid(unsafe_code)]\npub mod child; pub use child::Value;', true],
      ['#[derive(Clone, Debug, PartialEq, Eq)] pub struct Position { pub path: Vec<u32>, pub offset: u32 }\npub enum Selection { Text { anchor: Position }, Cells { anchor: [u32; 2] } }', true],
      ['pub fn read_value() -> u8 { 7 }', false],
      ['pub const VALUE: u8 = 7;', false],
      ['pub struct Value { bytes: [u8; calculate()] }', false],
      ['pub struct Value { bytes: hidden!() }', false],
      ['#[custom] pub struct Value;', false],
      ['#[derive(Custom)] pub struct Value;', false],
      ['pub mod inline { pub struct Value; }', false],
      ['pub struct Value; impl Value { pub fn read(&self) -> u8 { 7 } }', false],
    ];
    for (const [index, [source, expected]] of cases.entries()) {
      const file = join(directory, `case_${index}.rs`);
      await writeFile(file, source);
      const { stdout } = await execute('rustup', ['run', 'nightly-2026-11-29', 'rustc', '-Z', 'unpretty=ast-tree', '--edition=2024', '--crate-type', 'lib', file], { timeout: 10000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, RUSTUP_AUTO_INSTALL: '0' } });
      assert.equal(declarationOnlyAst(stdout), expected, source);
    }
    assert.equal(declarationOnlyAst(''), false);
    assert.equal(declarationOnlyAst('Crate {\n    items: [\n        Item {\n'), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
