#![no_main]
use libfuzzer_sys::fuzz_target;
fuzz_target!(|data: &[u8]| { wasm_editor_fuzz::transactions(data); });
