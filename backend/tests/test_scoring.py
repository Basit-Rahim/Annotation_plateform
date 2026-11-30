from app.services.scoring import WordJudgementView, score_layer2
from app.services.tokenize import split_punct, tokenize_passage


def test_wcpm_excludes_notes_and_aud_and_ignores_insertions():
    words = [
        WordJudgementView(1, False, None),
        WordJudgementView(2, True, "SUB"),
        WordJudgementView(3, False, "HES"),
        WordJudgementView(4, False, "AUD"),
        WordJudgementView(5, False, "SC"),
    ]
    error_codes = frozenset({"SUB", "MIS", "OMI", "TOLD", "PAR", "WB", "TRN", "UNI"})
    r = score_layer2(
        words,
        passage_word_count=5,
        error_codes=error_codes,
        first_word_mark_seconds=0,
        last_word_mark_seconds=50,
        boundary_60s_mark_seconds=60,
        insertion_count=3,
    )
    # AUD excluded → 4 scored; 1 SUB error; HES/SC notes; correct=3
    assert r.words_scored == 4
    assert r.error_count == 1
    assert r.correct_count == 3
    assert r.self_correction_count == 1
    assert r.insertion_count == 3
    assert r.wcpm == round(3 / (50 / 60), 2)  # finished early → minutes = (last-first)/60


def test_split_punct():
    lead, core, trail = split_punct('"ارے،')
    assert core == "ارے"
    assert '"' in lead or lead.startswith('"')
    assert "،" in trail


def test_tokenize_lines():
    parts = tokenize_passage("ایک دو\nتین")
    assert [p.line_index for p in parts] == [1, 1, 2]


def test_layer1_wcpm_from_transcript_alignment():
    from app.services.scoring import score_layer1_transcript

    # Passage 4 words; transcript misses one and substitutes one → 2 correct
    r = score_layer1_transcript(
        "ایک دو تین چار",
        "ایک دوسرا تین",
        first_word_mark_seconds=0,
        last_word_mark_seconds=30,
        boundary_60s_mark_seconds=60,
    )
    assert r.correct_count == 2  # ایک, تین
    assert r.error_count == 2  # replace دو→دوسرا, delete چار
    assert r.wcpm == round(2 / (30 / 60), 2)


