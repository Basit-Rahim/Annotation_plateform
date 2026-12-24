"""Fold phone and Arabic-keyboard Urdu into one set of code points.

A transcriber on a phone often gets different Unicode for the same key a
desktop Urdu keyboard produces: Arabic yeh/kaf/heh, alef maksura, presentation
forms, Arabic-Indic digits, and invisible bidi marks. This fold makes those
inputs the same string. It does not change wording: punctuation, diacritics,
digits-as-digits, and spacing stay so the verbatim transcript is intact.

The same steps are implemented in frontend/src/urduKeyboard.ts. Keep them
together. Annex E.4 (`normalise`) calls this first, then applies the rules
that do change wording.
"""

import unicodedata

# Arabic / Arabic-keyboard letters -> the Urdu letters they stand in for.
_LOOKALIKE = str.maketrans(
    {
        "\u064a": "\u06cc",  # Arabic yeh -> Farsi yeh
        "\u0649": "\u06cc",  # alef maksura -> Farsi yeh
        "\u0643": "\u06a9",  # Arabic kaf -> keheh
        "\u0647": "\u06c1",  # heh -> heh goal
        "\u0629": "\u06c1",  # teh marbuta -> heh goal
        "\u06c3": "\u06c1",  # teh marbuta goal -> heh goal
        "\u06c2": "\u06c0",  # heh goal + hamza -> Urdu heh-with-hamza
        "\u0660": "\u06f0",
        "\u0661": "\u06f1",
        "\u0662": "\u06f2",
        "\u0663": "\u06f3",
        "\u0664": "\u06f4",
        "\u0665": "\u06f5",
        "\u0666": "\u06f6",
        "\u0667": "\u06f7",
        "\u0668": "\u06f8",
        "\u0669": "\u06f9",
    }
)


def _is_dropped(cp: int) -> bool:
    if unicodedata.category(chr(cp)) == "Cf":
        return True
    # Variation selectors are invisible and sit in Mn, so they are not Cf.
    return 0xFE00 <= cp <= 0xFE0F or 0xE0100 <= cp <= 0xE01EF


def _fold_char(ch: str) -> str:
    cp = ord(ch)
    if _is_dropped(cp):
        return ""
    if unicodedata.category(ch) == "Zs":
        return " "
    if 0xFB50 <= cp <= 0xFDFF or 0xFE70 <= cp <= 0xFEFE:
        ch = unicodedata.normalize("NFKC", ch)
    return ch.translate(_LOOKALIKE)


def canonicalize_urdu(text: str) -> str:
    """Return text with phone/Arabic keyboard code points folded to Urdu."""
    folded: list[str] = []
    i = 0
    while i < len(text):
        ch = text[i]
        if ch == "\r":
            folded.append("\n")
            i += 2 if i + 1 < len(text) and text[i + 1] == "\n" else 1
            continue
        folded.append(_fold_char(ch))
        i += 1
    # NFC composes alef+madda and heh+hamza. Hamza on heh goal becomes U+06C2,
    # which is the other encoding of the Urdu izafat heh (U+06C0).
    return unicodedata.normalize("NFC", "".join(folded)).translate({0x06C2: "\u06c0"})
