from app.services.passage_lines import line_indices_for_text


def test_line_indices_follow_newlines():
    text = "ایک دو\nتین\n\nچار پانچ"
    words = text.split()
    assert words == ["ایک", "دو", "تین", "چار", "پانچ"]
    assert line_indices_for_text(text, len(words)) == [1, 1, 2, 4, 4]


def test_single_line():
    text = "ایک دو تین"
    assert line_indices_for_text(text, 3) == [1, 1, 1]


def test_line_indices_fallback_on_mismatch():
    assert line_indices_for_text("ایک دو", 5) == [1, 1, 1, 1, 1]
