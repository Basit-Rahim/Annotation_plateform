# Fine-tuning Whisper on the annotation platform's recordings

This file has two parts:

- **Part A** is for you: getting the data off the production VM and onto the GPU laptop.
- **Part B** is the prompt to paste into Claude Code on the GPU laptop.

---

## Part A — Before you start (do this yourself)

### A1. Check how much annotated data exists (read-only)

GCP Console → Compute Engine → VM instances → `annotation-prod` → **SSH**. Then run:

```bash
cd /opt/annotation
sudo docker compose -f docker-compose.prod.yml exec -T postgres sh -c \
  'PGOPTIONS="-c default_transaction_read_only=on" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "
   select (select count(*) from recordings where withdrawn_at is null) as recordings,
          (select round(sum(duration_seconds)/3600,2) from recordings where withdrawn_at is null) as audio_hours,
          (select count(*) from tasks where layer=''layer_1'' and status=''submitted'') as layer1_done,
          (select count(*) from tasks where layer=''layer_2'' and status=''submitted'') as layer2_done;"'
```

The session is read-only (`default_transaction_read_only=on`), so this query cannot change anything.
`layer1_done` is the number of recordings you can train on. As a rough guide, under ~100 is enough for a pilot run only.

### A2. Get the data onto the GPU laptop

1. **Annotations:** log in to the app as admin → **Export** → save the JSON file.
   It contains every recording that has at least one submitted annotation, with its Layer 1 transcript (raw and normalised),
   Layer 2 scoring, timing marks and metadata. Recordings with no submitted annotation are left out.
2. **Audio:** in the VM's SSH window:
   ```bash
   ls -lh /opt/annotation/backups/ | tail -5        # newest audio-*.tar.gz
   sudo cp /opt/annotation/backups/audio-<newest>.tar.gz ~/ && sudo chown $USER ~/audio-*.tar.gz
   ```
   Then use the SSH window's gear menu → **Download file** and enter the file's full path in your home folder.
   Afterwards, delete the copy in your home folder (`rm ~/audio-*.tar.gz`). The archive holds `{recording_id}.{ext}` files
   (about 1 MB per minute of audio).
3. **Code:** clone or copy this repository to the GPU laptop. The prompt uses
   `backend/app/services/normalisation.py`, `backend/app/services/taxonomy.py` and `docs/Annotator_Guidelines.docx`.
4. **Data protection:** these are recordings of children. Before moving them, check that the project's ethics/IRB approval
   and data agreement allow copying them to that laptop. Keep them on an encrypted disk (BitLocker), and delete them when
   the work ends if the agreement requires it.

Put the export JSON and the unpacked audio folder somewhere outside the repository, for example
`D:\urdu-asr-data\export.json` and `D:\urdu-asr-data\audio\`, then fill in those paths at the top of the prompt.

---

## Part B — Prompt for Claude Code on the GPU laptop

Copy everything between the two lines below.

---

```text
# Task: fine-tune Whisper for Urdu children's oral reading (EGRA)

## Inputs (fill these in)
- Repository checkout: <REPO_PATH>   (the Annotation_plateform repo)
- Annotation export JSON: <EXPORT_JSON_PATH>
- Audio folder: <AUDIO_DIR>   (files named {recording_id}.{ext}: mp3/wav/m4a/ogg/flac/webm)
- Work folder for scripts, processed data, models and reports: <WORK_DIR>   (outside the repo)

## Background
The recordings come from an annotation platform for an EGRA-style Urdu oral reading fluency study (LUMS DARE-RC).
In each recording, a Grade 2–3 child in Pakistan reads one of 16 printed Urdu passages (codes P01–P16) aloud.
Each recording lasts AT LEAST 60 seconds and often longer: it can include the assessor's instructions before the child
starts, and the child may keep reading after the timed minute. The study wants to know whether ASR can replace human
scoring of words correct per minute (WCPM). So the ASR must transcribe what the child ACTUALLY said, errors included.
It must NOT output the printed passage.

Each recording gets two independent human annotations (read `docs/Annotator_Guidelines.docx` in the repo, sections 1.4, 2 and 3):
- Layer 1, the verbatim transcript in Urdu (Nastaliq) script. It covers ONLY the scoring window from
  `first_word_mark_seconds` to `last_word_mark_seconds`, which is at most about 60 s after the first word.
  Rules: misreadings are spelled as heard, repetitions and self-corrections are kept, a partial word ends in a hyphen ("ab-"),
  there are no diacritics or punctuation, and filled pauses (um/aa) are not written.
  It uses exactly three tags: `[unintelligible]` (one per unclear word), `[non-target speech]` (the assessor or another
  person speaking, whose words are not transcribed), and `[code-switch]` (placed before a non-Urdu word, which is then
  written in Urdu script).
- Layer 2, word-by-word scoring of the printed passage. Each word has `is_error` and an `error_tag`
  (see `backend/app/services/taxonomy.py`; `counts_as_error` says which tags count as errors), plus inserted words.

Export JSON (schema 1.0.0): top-level `passages[]` (code, title, tokens[{word_index, printed_word, printed_word_normalised}])
and `recordings[]` (recording_id, duration_seconds, passage_code, passage_attempt, grade, gender, first_language,
school_type, noise_level, interruption, assessor_notes, source_ref, and annotations.layer_1[] / annotations.layer_2[]).
Each Layer 1 item has transcript_raw, transcript_normalised (null when normalisation failed; see normalisation_error)
and the three timing marks. There is no speaker/child ID field. `source_ref` is the original audio filename and is
the best proxy for the child. Inspect the real file and confirm the schema before you rely on it.

Text normalisation (Annex E.4) lives in `backend/app/services/normalisation.py`, a pure stdlib function `normalise()`.
Import or copy it, and apply the SAME normalisation to references and hypotheses before every WER/CER computation.
It does not remove the bracketed tags, so handle those yourself (see step 3).

## Hard rules
1. Privacy: these are recordings of children. Never upload audio, transcripts or derived data anywhere:
   no Hugging Face Hub push, no W&B/Comet/cloud logging (`report_to="none"` or TensorBoard only), no pastebins,
   and no audio or text in web searches. Downloading PUBLIC model weights (openai/whisper-*, alignment models) is fine.
   Keep everything under <WORK_DIR>. Never write into <AUDIO_DIR> or the repository.
2. Treat the export JSON and audio as read-only inputs.
3. Stop and show me results at the checkpoints marked STOP. Wait for my go-ahead before continuing.
4. Reproducibility: fixed seeds, one config file (YAML/JSON) per run, logged package versions, and scripts
   (not notebooks) that can be re-run end to end.
5. If anything in this prompt conflicts with what you find in the data, say so and ask. Do not silently pick one.

## Step 0 — Environment
- Detect the OS, GPU (`nvidia-smi`), VRAM, CUDA version and free disk space. Report them.
- Create a dedicated venv in <WORK_DIR> (prefer `uv`). Install a CUDA build of torch that matches the driver, plus
  transformers, datasets, accelerate, evaluate, jiwer, soundfile, librosa, tensorboard, and an aligner (see step 4).
  Check that ffmpeg is available for mp3/m4a decoding. If it is missing, tell me how to install it rather than
  downloading binaries from unofficial sites.
- Verify `torch.cuda.is_available()` and run a 1-batch forward pass of openai/whisper-tiny on GPU.

## Step 1 — Data audit (STOP after this)
Write `audit.py`, which produces `<WORK_DIR>/reports/audit.md` containing:
- the number of recordings, how many have Layer 1, Layer 2, both, or neither, and any audio files that are missing or
  unreadable
- the distribution of recording duration and of the scoring window (last_word − first_word); flag windows over 65 s
  or under 5 s, and marks that fall outside the audio
- counts per passage_code, grade, gender, first_language, school_type and noise_level, plus distinct source_ref values
- per-transcript token counts, tag counts (rate of `[unintelligible]` and `[non-target speech]`), partial words (`-`),
  normalisation errors, and empty transcripts
- for recordings with Layer 1, a rough WER of the Layer 1 transcript against the printed passage over the attempted span
  (how far children deviate from the text). Very high values (> 0.8) may mean the wrong passage was assigned; list them.
- if there are recordings with more than one Layer 1, show how much the annotators agree with each other (WER between them).
STOP: show me the summary and the list of suspicious recordings.

## Step 2 — Zero-shot baselines (STOP after this)
Before any training, on the audio window [first_word − 0.25 s, last_word + 0.25 s] of EVERY recording that has Layer 1,
run openai/whisper-tiny, whisper-base, whisper-small and whisper-large-v3 (or large-v3-turbo) with language="urdu" and
task="transcribe". Use long-form generation for windows over 30 s.
Report WER and CER after normalisation and tag removal, overall and by grade and noise_level.
Also report the "passage-copy rate": how often the hypothesis matches the printed passage more closely than it matches
the Layer 1 reference.
STOP: show me the table. Recommend which sizes are worth fine-tuning given the VRAM and the amount of data.

## Step 3 — Text targets
Build training targets from Layer 1 `transcript_raw` passed through `normalise()`. Make the following configurable and
record the choices in the run config:
- `[non-target speech]`: remove the tag. The audio still contains the adult's voice, and the model should learn to ignore it.
- `[code-switch]`: remove the tag and keep the following word.
- `[unintelligible]`: remove the tag; then for training, drop any segment that contained it. Keep those segments in the
  test set, scoring them with the tag removed, and report them separately.
- partial words "xyz-": default is to keep the partial without the hyphen; make this switchable.
Never use the printed passage as a training target. Never fill gaps from the passage. Layer 2 is used only for evaluation
(step 7), unless I later approve using text reconstructed from Layer 2 as a weak extra source.

## Step 4 — Audio preprocessing and segmentation to ≤30 s
- Decode, convert to mono and resample to 16 kHz. Crop to [first_word − 0.25 s, last_word + 0.25 s], clamped to the file.
  Store the result as 16 kHz WAV/FLAC in <WORK_DIR>/processed/.
- Most windows are ~45–60 s, so they need splitting into chunks of ≤30 s (target 8–28 s) with matching text.
  Get word timestamps by forced-aligning the Layer 1 text to the audio. Use an MMS-based CTC forced aligner
  (e.g. torchaudio's MMS_FA pipeline with uroman romanisation, or the `ctc-forced-aligner` package) if it works on this
  setup. Otherwise, take word timestamps from whisper-large-v3 and align its words to the reference words by edit distance.
  Cut only at gaps between words (prefer pauses ≥ 0.3 s) and never inside a word.
- Quality filter: discard a chunk if the aligner's confidence is low or a large-v3 transcription of the chunk is very far
  from its reference text. Choose the threshold from the data, report how many chunks and minutes it removes, and save
  the dropped chunk IDs.
- Keep a manifest (JSONL/CSV): chunk_id, recording_id, audio path, start/end in the original file, text, passage_code,
  grade, gender, noise_level, source_ref, and has_unintelligible. Also keep the unsplit window manifest for
  recording-level evaluation.

## Step 5 — Splits (no leakage)
- All chunks of one recording, and all recordings sharing a likely child (source_ref pattern; school_type and
  assessor_notes as extra hints), go into the same split.
- There are only 16 passages, so a model can memorise the passage texts. Make two test sets:
  (a) unseen-passage test: hold out 2–3 whole passages that appear in no train or validation data;
  (b) seen-passage test: unseen children reading passages that do appear in training.
  Report both. (a) is the honest number.
- Use about 80/10/10 for train/val/seen-test, plus the held-out passages, stratified by grade and noise_level where possible.
  Freeze the splits to files, then show me their sizes in minutes before training.

## Step 6 — Fine-tuning
- Use Hugging Face `WhisperForConditionalGeneration` + `Seq2SeqTrainer`, starting with openai/whisper-tiny and then any
  larger sizes recommended in step 2. Set language="urdu" and task="transcribe" on the processor/tokenizer and in
  `generation_config` (no forced_decoder_ids hacks on new transformers versions). Labels: tokenizer output with prefix
  tokens, padding replaced by -100, and the leading start-of-transcript token handled the way the current HF Whisper
  fine-tuning example does it.
- Starting hyperparameters (tune on val): learning rate tiny ≈ 3.75e-5, base ≈ 2.5e-5, small ≈ 1.25e-5; linear decay with
  ~10% warmup; effective batch size 16–32; fp16/bf16; gradient checkpointing if VRAM is tight;
  `predict_with_generate=True`; generation_max_length ≈ 225; evaluate every few hundred steps;
  `metric_for_best_model="wer"`, `greater_is_better=False`, `load_best_model_at_end=True`; early stopping with patience 3–5.
- The dataset is small, so use SpecAugment (`apply_spec_augment=True`, mask_time_prob ≈ 0.05) and light audio
  augmentation (speed 0.9–1.1, a little noise). Try freezing the encoder for tiny as an ablation.
- Log to TensorBoard locally and save the processor alongside the model.
STOP after the first tiny run: show the training/val curves and the val WER/CER against the zero-shot baseline.

## Step 7 — Evaluation (the report that matters)
Write `<WORK_DIR>/reports/results.md`. For each model (zero-shot and fine-tuned) on both test sets, report:
- WER and CER on chunks, and on the full recording window (long-form decoding over the unsplit window)
- the same broken down by grade, gender, noise_level, and segments with/without `[unintelligible]`
- **error preservation**: using Layer 2, for printed words marked as errors (SUB/MIS/PAR/CS...), how often the ASR output
  also deviates from the printed word, versus how often it "corrects" the child to the printed word. A model that
  improves WER by copying the passage is a failure for this study, so call it out.
- **WCPM agreement**: align each ASR hypothesis for the window to the printed passage, count words read correctly,
  and divide by the window length in minutes. Compare with WCPM from Layer 2, computing correct words exactly as
  section 3 of the guidelines defines them (read the guidelines and the Layer 2 data to confirm how words after the
  last attempted word are marked). Report MAE, mean bias, Pearson/Spearman, and a Bland–Altman summary.
- 10 example recordings with reference, hypothesis and printed passage side by side, including the worst cases.

## Deliverables in <WORK_DIR>
scripts/ (audit, preprocess, align+segment, split, train, evaluate), configs/, manifests/, splits/, models/<run>/
(best checkpoint + processor), reports/audit.md, reports/baseline.md, reports/results.md, and a README explaining how
to re-run everything from the raw export and audio. Summarise in chat: data used (minutes and recordings per split),
best model, honest unseen-passage WER/CER and WCPM agreement versus the zero-shot baseline, and recommended next steps
(e.g. how much more Layer 1 data is needed, and whether base or small beats tiny enough to justify its cost).
```

---
