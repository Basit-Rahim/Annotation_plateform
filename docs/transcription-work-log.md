# Urdu oral reading transcription: dated work log

Scope: the transcription of Urdu recordings of primary-school children reading aloud. This log covers the verbatim Urdu transcript only. It leaves out data collection, word-level scoring and the annotation software.

Each entry gives a date, what was done, and where the record comes from. Anything the project files do not show is listed at the end under "Not in the record" and must be filled in by the team before it goes in the paper.

Dates are 2026. Sources are the project's git history and the team's working notes and email drafts.

---

## 1. Defining the transcript

**14 October.** The transcript was defined as a verbatim Urdu record of what the child said in a 60-second reading, including mispronunciations. Three labels were fixed for material that is not a target Urdu word: `[unintelligible]`, `[non-target speech]` and `[code-switch]`. Text is typed right to left in Noto Nastaliq Urdu.

**14 October.** A separate comparison form of the transcript was defined as Annex E.4, version 1.0.0. The typed transcript is kept unchanged and the comparison form is derived from it. The rules, in order:

1. Compose characters to Unicode NFC.
2. Remove zero-width joiners.
3. Collapse whitespace to single spaces.
4. Map Arabic yeh to Urdu yeh. Keep bari yeh only at the end of a word.
5. Map Arabic kaf to Urdu kaf.
6. Map Arabic heh to Urdu heh.
7. Collapse the spellings of *chahiye* to one form.
8. Remove zabar, zer, pesh, tashdeed, jazm and khari zabar.
9. Remove the Urdu full stop, the Arabic comma and the Arabic question mark.
10. Write digits 0 to 100 as Urdu number words.
11. Split a fixed list of joined compound verbs into two words.

Source: `backend/app/services/normalisation.py`, commit of 14 October.

**19 October.** Annex E.4 was raised to version 1.1.0. Digits are now written as Urdu number words from 0 to 9999, because the reading texts contain years. Years from 1100 to 1999 use the hundreds form used in speech, so 1947 becomes "unees sau sainthalis". From 2000 upward the thousands form is used, so 2007 becomes "do hazaar saat". A number above 9999 is rejected and the transcriber must write it in words.
Source: commit of 19 October.

## 2. Literature and guideline writing

**9 December.** Literature was gathered to ground the transcription guidelines. It included the EGRA Toolkit (second edition), the DIBELS 8 scoring guide, Hasbrouck and Tindal's oral reading fluency norms, and a 2026 child oral reading corpus with annotation guidelines (Storiza). Open transcription decisions were listed for the team to settle:

- how to write partial or cut-off words
- whether to write letters sounded out before a word
- how to treat accent and dialect
- how to write a mispronunciation that produces another real word
- how to treat whispered speech and overlapping adult speech

**10 December.** A first guideline for the verbatim transcript was drafted. It sets the rule that the transcriber writes what the child said and never corrects the child toward the printed text.

**11 December.** Two further guideline documents were drafted:

- a language-neutral methods document on child read-speech transcription, covering orthographic and phonetic tiers, disfluency handling, timing and agreement checks
- an Urdu-specific guideline, covering Nastaliq spelling conventions, handling of Punjabi and English speech, and phonetic contrasts that matter for early Urdu readers

Both were shared with project colleagues for review on 11 December. The Urdu guideline is a draft and has not been tested on real transcripts.

## 3. Transcription workload and transcribers

**1 December.** Audio available for transcription, counting only recordings of one minute or longer: 431.3 minutes from 206 recordings. Fifteen recordings under one minute were excluded.

**7 December.** Global Edge AI Lab asked National AI Hub (LUMS) how to hire Urdu transcribers. The email gave the workload as "approximately 570 minutes" of audio and proposed a rate of PKR 100 per minute. This differs from the 1 December figure, and the two must be reconciled before either is reported.

**8 December.** The request was passed to Dr. Abdul Hameed Azeemi, whose team works with annotators across several languages.

**9 December.** Dr. Azeemi asked whether the work was Urdu speech-to-text transcription or another kind of annotation. A reply describing the transcription task was drafted the same day.

**11 December.** Dr. Azeemi's guidance was summarised for the project lead:

- Get quotations from more than one vendor, including NUML.
- A recent Punjabi quotation was about PKR 200 per minute.
- A teammate was asked to obtain a rough Urdu quotation.
- Run automatic speech recognition first and have people correct it, though child speech may not work well with it.
- Hire through a short project contract with an NDA, payment terms and CNIC.

**13 December.** A request to NUML for availability, procedure and pricing for transcription was drafted.

## 4. Keyboard and encoding

**16 December.** Phone keyboards and desktop Urdu keyboards were found to store different code points for the same letters, so identical-looking transcripts compared as different strings. The typed transcript is now folded to one Urdu encoding before it is stored. The fold changes no wording: punctuation, pronunciation marks and digits stay in the verbatim text.

- Arabic yeh and alef maksura become Urdu yeh.
- Arabic kaf becomes Urdu kaf.
- Arabic heh, teh marbuta and teh marbuta goal become heh goal.
- Heh with hamza is stored as one character.
- Arabic-Indic digits become Urdu digits.
- Arabic presentation forms are expanded to normal letters.
- Invisible direction marks and zero-width joiners are removed.
- Phone line breaks become a single newline.

Annex E.4 was raised to version 1.2.0 so that it starts from this same encoding and then applies the earlier rules.
Source: `backend/app/services/urdu_keyboard.py` and `normalisation.py`. These changes are in the working tree and had not been committed when this log was written. The folding was checked by tests, not on a real phone.

---

## Not in the record

The team needs to supply these before the paper is written.

1. **Total audio.** 431.3 minutes on 1 December against about 570 minutes on 7 December.
2. **Who transcribed.** Whether anyone has transcribed recordings yet, how many, and under what contract. The record shows hiring discussions, not completed transcription.
3. **Training and agreement.** Transcriber training, a double-transcription sample, and agreement figures.
4. **Open style decisions.** The five items listed under 9 December. The guideline drafts propose answers, but the team has not recorded a decision.
5. **Sample transcripts.** None are in the repository.
