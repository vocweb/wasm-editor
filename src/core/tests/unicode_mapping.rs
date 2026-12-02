use wasm_editor_core::error::EditorError;
use wasm_editor_core::text::{TextBuffer, grapheme_boundary};

#[test]
fn utf16_edits_reject_surrogate_interiors_and_invalid_ranges() {
    let text = TextBuffer::from_text("a😀é");
    assert_eq!(text.len_bytes(), 7);
    assert_eq!(text.len_utf16(), 4);
    for (offset, scalar) in [(0, 0), (1, 1), (3, 2), (4, 3)] {
        assert_eq!(text.scalar_index(offset), Ok(scalar));
    }
    assert_eq!(text.scalar_index(2), Err(EditorError::InvalidPosition));
    assert_eq!(text.scalar_index(5), Err(EditorError::InvalidPosition));
    for (from, to) in [(2, 3), (1, 2), (4, 3), (0, 5)] {
        assert_eq!(text.replace(from, to, "x"), Err(EditorError::InvalidPosition));
    }
    assert_eq!(text.to_text(), "a😀é");
}

#[test]
fn persistent_replacement_retains_original_and_exact_inverse_payload() {
    let original = TextBuffer::from_text(&format!("{}😀e\u{301}{}", "a".repeat(3000), "z".repeat(3000)));
    let retained = original.clone();
    let (edited, removed) = original.replace(3000, 3004, "🇻🇳").unwrap();
    assert_eq!(removed.to_text(), "😀e\u{301}");
    assert_eq!(edited.to_text(), format!("{}🇻🇳{}", "a".repeat(3000), "z".repeat(3000)));
    let (restored, inverse_removed) = edited.replace_buffer(3000, 3004, &removed).unwrap();
    assert_eq!(restored, original);
    assert_eq!(original, retained);
    assert_eq!(inverse_removed.to_text(), "🇻🇳");
    let (inserted, empty) = original.replace(0, 0, "é").unwrap();
    assert!(empty.is_empty());
    assert_eq!(inserted.len_utf16(), original.len_utf16() + 1);
    let (deleted, all) = original.replace(0, original.len_utf16() as u32, "").unwrap();
    assert!(deleted.is_empty());
    assert_eq!(all, original);
}

#[test]
fn persistent_buffer_splice_validates_ranges_and_retains_both_inputs() {
    let original = TextBuffer::from_text("a😀z");
    let inserted = TextBuffer::from_text(&"é".repeat(3000));
    let (edited, removed) = original.replace_buffer(1, 3, &inserted).unwrap();
    assert_eq!(edited.to_text(), format!("a{}z", "é".repeat(3000)));
    assert_eq!(removed.to_text(), "😀");
    assert_eq!(original.to_text(), "a😀z");
    assert_eq!(inserted.len_utf16(), 3000);
    for (from, to) in [(2, 3), (1, 2), (3, 1), (0, 5)] {
        assert_eq!(original.replace_buffer(from, to, &inserted), Err(EditorError::InvalidPosition));
    }
    let (restored, replaced) = edited.replace_buffer(1, 3001, &removed).unwrap();
    assert_eq!(restored, original);
    assert_eq!(replaced, inserted);
}

fn assert_boundaries(parts: &[&str], scalar_offsets: &[u32], boundaries: &[u32]) {
    let buffers: Vec<_> = parts.iter().map(|part| TextBuffer::from_text(part)).collect();
    let runs: Vec<_> = buffers.iter().collect();
    for &offset in scalar_offsets {
        let next = boundaries.iter().copied().find(|&boundary| boundary > offset)
            .unwrap_or(*boundaries.last().unwrap());
        let previous = boundaries.iter().copied().rev().find(|&boundary| boundary < offset)
            .unwrap_or(0);
        assert_eq!(grapheme_boundary(&runs, offset, true), Ok(next), "next {parts:?} at {offset}");
        assert_eq!(grapheme_boundary(&runs, offset, false), Ok(previous), "previous {parts:?} at {offset}");
    }
}

#[test]
fn mark_runs_do_not_break_combining_zwj_hangul_or_regional_pairs() {
    assert_boundaries(&["", "a", "\u{301}", "", "b", ""], &[0, 1, 2, 3], &[0, 2, 3]);
    assert_boundaries(&["👩", "\u{200d}", "👩", "\u{200d}👧", "\u{200d}", "👦", "x"],
        &[0, 2, 3, 5, 6, 8, 9, 11, 12], &[0, 11, 12]);
    assert_boundaries(&["ᄀ", "ᅡ", "ᆨ", "x"], &[0, 1, 2, 3, 4], &[0, 3, 4]);
    assert_boundaries(&["🇻", "🇳", "🇯", "🇵", "🇺", "x"],
        &[0, 2, 4, 6, 8, 10, 11], &[0, 4, 8, 10, 11]);
}

#[test]
fn long_combining_grapheme_crosses_rope_chunks_without_normalization() {
    let text = TextBuffer::from_text(&format!("{}a{}b", "x".repeat(2047), "\u{301}".repeat(3000)));
    let runs = [&text];
    for offset in [2047, 2048, 3000, 5047] {
        assert_eq!(grapheme_boundary(&runs, offset, true), Ok(5048));
    }
    for offset in [2048, 3000, 5047, 5048] {
        assert_eq!(grapheme_boundary(&runs, offset, false), Ok(2047));
    }
    assert_eq!(grapheme_boundary(&runs, 5049, false), Ok(5048));
    assert_eq!(text.len_utf16(), 5049);
}

#[test]
fn regional_pair_parity_uses_context_across_many_chunks_and_runs() {
    let flags = TextBuffer::from_text(&"🇻".repeat(1001));

    let last = TextBuffer::from_text("🇳x");
    let runs = [&flags, &last];
    assert_eq!(grapheme_boundary(&runs, 2002, true), Ok(2004));
    assert_eq!(grapheme_boundary(&runs, 2002, false), Ok(2000));
    assert_eq!(grapheme_boundary(&runs, 2004, false), Ok(2000));
}

#[test]
fn zwj_and_hangul_clusters_cross_multiple_rope_chunks() {
    let emoji = TextBuffer::from_text(&format!("{}{}👩x", "x".repeat(2047), "👩\u{200d}".repeat(599)));
    for offset in [2047, 2049, 2500, 3844, 3846] {
        assert_eq!(grapheme_boundary(&[&emoji], offset, false), Ok(if offset == 2047 { 2046 } else { 2047 }));
    }
    for offset in [2047, 2049, 2500, 3844] {
        assert_eq!(grapheme_boundary(&[&emoji], offset, true), Ok(3846));
    }
    let hangul = TextBuffer::from_text(&format!("{}{}{}x", "ᄀ".repeat(1000), "ᅡ".repeat(1000), "ᆨ".repeat(1000)));
    for offset in [1, 1000, 1500, 2000, 2999] {
        assert_eq!(grapheme_boundary(&[&hangul], offset, false), Ok(0));
        assert_eq!(grapheme_boundary(&[&hangul], offset, true), Ok(3000));
    }
}

#[test]
fn empty_runs_clamp_and_invalid_scalar_offsets_are_rejected() {
    assert_eq!(grapheme_boundary(&[], 0, true), Ok(0));
    assert_eq!(grapheme_boundary(&[], 0, false), Ok(0));
    assert_eq!(grapheme_boundary(&[], 1, true), Err(EditorError::InvalidPosition));
    let empty = TextBuffer::from_text("");
    let emoji = TextBuffer::from_text("😀");
    let runs = [&empty, &emoji, &empty];
    assert_eq!(grapheme_boundary(&runs, 0, false), Ok(0));
    assert_eq!(grapheme_boundary(&runs, 2, true), Ok(2));
    assert_eq!(grapheme_boundary(&runs, 1, true), Err(EditorError::InvalidPosition));
    assert_eq!(grapheme_boundary(&runs, 3, false), Err(EditorError::InvalidPosition));
}

