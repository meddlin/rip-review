# Finding commentary tracks by listening

**Question.** TheDiscDB only catches a commentary when the disc's record has a separate "with commentary" copy. On most Blu-rays the commentary is just another audio track, usually without a title. Can rip-review tell from the sound alone which track is a commentary, in any language, without speech recognition?

**Answer: yes, on the disc tested, with a wide margin and little CPU.** It's now built into the review page ([below](#in-rip-review)). A local model on the user's Ollama server (gemma4:e2b, listening to the audio directly) also got every track right, dubs included, in about 1.5 s per track. It covers what the audio score can't: a commentary-only title with no other track to compare against. Recommendation at the end.

Code: [`src/lib/commentary.ts`](../src/lib/commentary.ts) (scoring, pure), [`src/server/commentary.ts`](../src/server/commentary.ts) (ffmpeg sampler, `checkCommentary(file)`, and `audioCheck(file)`, which the review page calls), [`src/server/ollama.ts`](../src/server/ollama.ts) (the model's second opinion), tests in [`test/commentary.test.ts`](../test/commentary.test.ts), [`test/server/commentary.test.ts`](../test/server/commentary.test.ts) and [`test/server/ollama.test.ts`](../test/server/ollama.test.ts), with synthetic soundtracks from [`test/synthetic-audio.ts`](../test/synthetic-audio.ts). How it's used on the review page is in [usage.md](usage.md) and [below](#in-rip-review).

## How it works

A disc commentary is the film's own mix turned down, with people talking on top. So each track is compared with the title's main track: the first track in its language, or the first track overall when its language has none (a dub).

1. ffmpeg decodes 6 samples (15 s each by default) spread over the title (skipping the first and last 8%). One ffmpeg run per sample decodes every audio track at once, as mono float32 at 8 kHz.
2. Each sample of each track becomes a magnitude spectrogram (256-point FFT, 16 ms hop, 60 Hz–3.75 kHz).
3. Spectrograms are compared bin by bin. In each second, the most common level difference between candidate and main is the **gain** of the sound they share. Then:
   - **missing**: the share of the main track's sound that is 10 dB or more below main × gain in the candidate. This is dialogue that was taken out.
   - **extra**: the share of the candidate's sound that is 10 dB or more above main × gain. This is something added on top.
   - **shared**: the share of the main track's loud bins that the candidate matches within ±3 dB.
4. Each sample is scored on its own and the medians are reported. A sample **looks like a commentary** when gain ≤ −6 dB and extra ≥ 0.3. That is also the **vote**.

| verdict | rule | what it is |
|---|---|---|
| `same` | gain within ±1.5 dB, missing and extra < 0.05 | another encode of the main mix (the DTS core next to DTS-HD MA) |
| `commentary` | half or more of the samples vote commentary, and median gain ≤ −6 dB | the film turned down under other speech |
| `dub` | gain > −4 dB, no commentary votes, some missing or extra | music and effects at full level, dialogue replaced |
| `unrelated` | shared < 0.25 | hardly any of the main track's sound |
| `unsure` | anything else | |

A dub keeps the film at full level and swaps the dialogue. A commentary keeps everything, including the original dialogue, at −10 to −15 dB. So the **gain** is what really separates them. Language tags aren't needed, which means a mislabelled or untagged dub still comes out right.

## Results: Avatar Book One, Disc Three (Blu-ray)

The samples were fetched through the running app's `/api/preview` stream. That stream re-encodes the chosen track to 160 kbps stereo AAC, so every track went through the same lossy step. Reading the files directly, as `checkCommentary` does, should only make the result cleaner. All tracks are labelled plain "Stereo", with nothing marking the commentary.

Six 30 s samples per track (medians):

| track | truth | gain | shared | missing | extra | votes | verdict |
|---|---|---|---|---|---|---|---|
| `_t00` 2: English DTS | regular | −0.0 dB | 0.99 | 0.00 | 0.00 | 0/6 | same ✅ |
| `_t00` 3: Spanish AC-3 | dub | −2.2 dB | 0.35 | 0.33 | 0.35 | 0/6 | dub ✅ |
| `_t00` 4: French AC-3 | dub | +0.3 dB | 0.38 | 0.39 | 0.35 | 0/6 | dub ✅ |
| `_t00` 5: English AC-3 | **commentary** | **−13.4 dB** | 0.64 | 0.02 | **0.86** | 5/6 | commentary ✅ |
| `_t09` (only track) vs `_t00` track 1 | **commentary** | **−15.0 dB** | 0.61 | 0.02 | 0.85 | 5/6 | commentary ✅ (offset 0.54 s found) |
| `_t09` vs `_t00` track 5 | same commentary | −0.1 dB | 0.75 | 0.01 | 0.01 | 0/6 | same |
| `_t01` 2 / 3 / 4 | regular / dub / dub | −0.0 / −1.8 / +0.3 dB | | | | 0/6 | same / dub / dub |
| `_t01` 5: English AC-3 | (not given; same layout) | −10.8 dB | 0.31 | 0.20 | 0.93 | 5/6 | commentary |
| `_t01` track 1 vs `_t00` track 1 | different episodes | −12.5 dB | **0.20** | 0.55 | 0.86 | 4/6 | unrelated (only just) |

- **Separation.** The commentaries sit at −11 to −15 dB, while every regular track and dub is within 2.2 dB of the main track. On extra, commentaries score 0.85–0.93 against at most 0.6 for the dubs. No track was misjudged.
- **Single samples are noisier.** Per sample, a dub matches the main track exactly in a scene without dialogue (missing and extra ≈ 0.03). In one dialogue-heavy stretch the commentary's film bed was only 5–8 dB down and partly different from the main mix (missing 0.5). That's why the verdict uses medians and votes over 6 samples, not one.
- **Shorter samples work too.** With 6 × 15 s or 6 × 10 s, every verdict above stays the same (commentary gain −10 to −15 dB, dubs within 1.5 dB).
- **`_t09`**, the commentary-only copy, has no main track in its own file. It was found by comparing it with `_t00`'s main track using the offset search (`maxLagSec: 3`). Picking which other file to compare against (the same length, give or take a few seconds) isn't written yet.
- **Weak spot: telling unrelated tracks apart.** Two different episodes scored shared 0.20, against 0.29–0.31 for the real commentary on `_t01`. They also got commentary votes, because the gain of unrelated sound is noise. Within one file this doesn't come up. Across files it would need a better check, such as how strong the offset correlation peak is.

## Cost per title

| step | cost |
|---|---|
| ffmpeg, 6 × 30 s, all 5 tracks in one pass per sample | 0.22 s per sample on an M-series Mac (0.44 s CPU, 39 MB RAM), **≈1.3 s per title** (file cached; DTS, AC-3 and FLAC tracks) |
| Scoring (JS, single thread) | **≈140 ms per track** against the main track; ≈400 ms with the cross-file offset search |
| Disc reading | ffmpeg has to read the video packets too: 6 × 30 s at ~35 Mbps ≈ **800 MB per title** |

On the VM, expect a few seconds of CPU per title (it's slower than the Mac, and DTS-HD MA and TrueHD decode cost more than the DTS core). Reading is the real cost. On a freshly ripped file it's mostly page cache. On a cold disk, 6 × 15 s halves it to ≈400 MB without changing any result above. The image needs nothing new: ffmpeg is already in it.

## Second opinion: a local model on the Ollama server (measured)

The audio score compares a track with another track. A model can instead judge a track by what is said in it: people talking about making the show (commentary), or the characters' own lines. That needs no other track to compare against, so it covers a commentary-only title, and it works in any language the model understands.

**Setup.** The user's Ollama server on the RTX 3080 Ti machine (192.168.1.164, Ollama 0.40.13, 12 GB, reachable from the VM) had only text models, so `gemma4:e2b` was pulled for this test (4.59 GB, Q4_K_M, 4.6B parameters). It accepts audio in two ways:

- `POST /v1/audio/transcriptions` (OpenAI-compatible multipart upload: `model`, `file` = WAV) returns a transcript.
- `POST /api/chat` with the WAV files base64-encoded in a message's `images` field, the same field the Ollama CLI uses for audio files. Each 30 s clip costs about 770 prompt tokens, so 6 clips need `num_ctx` 8192 (the default 4096 is too small).

The samples were the same 6 × 30 s per track as above: the 8 kHz samples, after the preview's AAC re-encode, resampled to 16 kHz mono WAV. So the model only heard sound below 4 kHz; clips decoded straight at 16 kHz can only be clearer. Every call used temperature 0, thinking off and JSON output. Scratch scripts, not in the repo, are in the session's scratchpad: `stt_ollama.py`, `judge2.py` and `direct.py`.

Two routes were tried:

- **A. Transcribe, then judge:** gemma4:e2b transcribes each sample, then `qwen3:8b` (already on the server) gets one track's 6 transcripts and answers `{"commentary", "confidence", "evidence"}`. Its instructions: COMMENTARY means people such as the director, writers or cast talking about making the show; SOUNDTRACK means only the characters' lines, in any language.
- **B. Judge straight from the audio:** gemma4:e2b gets one track's 6 clips in one request, with the same question, and is also asked for the spoken language.

**Results**

| track | truth | A: transcripts + qwen3:8b | B: gemma4 from audio | audio score (above) |
|---|---|---|---|---|
| `_t00` 1 | main | soundtrack | soundtrack, English | (the main track) |
| `_t00` 2 | DTS core | soundtrack | soundtrack, English | same |
| `_t00` 3 | Spanish dub | soundtrack | soundtrack, Spanish | dub |
| `_t00` 4 | French dub | soundtrack | soundtrack, French | dub |
| `_t00` 5 | **commentary** | **commentary** | **commentary**, English | **commentary** |
| `_t09` (alone) | **commentary** | **commentary** | **commentary**, English | needs another file |
| `_t01` 1 | main | soundtrack | soundtrack, English | (the main track) |
| `_t01` 2 | DTS core | soundtrack | soundtrack, English | same |
| `_t01` 3 | Spanish dub | soundtrack | soundtrack, Spanish | dub |
| `_t01` 4 | French dub | soundtrack | soundtrack, French | dub |
| `_t01` 5 | commentary (same layout) | **commentary** | **commentary**, English | **commentary** |

- **Per track, both routes got 11 of 11.** Confidence was always 0.9–0.95, so it isn't calibrated and says nothing about how close a call was.
- **One clip at a time, both get it wrong too often:**

  | route | wrong | how |
  |---|---|---|
  | A | 7 of 62 | |
  | B | 9 of 66 | Missed 3 of 6 commentary clips on `_t00` and 4 of 6 on `_t09`. One `_t01` scene fooled it on all four regular tracks. |

  When the commentators pause, a clip is just the film's own dialogue; the audio score is weakest in the same stretch. So a judgment must always cover the whole track, never one clip.
- **The transcripts are good**, French and Spanish included (for example "Este es un templo sagrado, no puedes tratarlo de esta forma…"). Route A produces text that could be shown to the reviewer.
- **The language route B reports** can be checked against the track's language tag, to catch mislabelled dubs.
- **Earlier dead ends:** qwen3:0.6b called every track "not commentary". macOS 27's on-device `SpeechTranscriber` transcribes English well (0.15–0.45 s per sample on the M4 Pro), but it's Mac-only, so it's no use on the VM.

**Different stretches of the same tracks.** The 11 of 11 above came from one set of clips per track. To check the model isn't just lucky with those, two more sets were cut from the real titles at other points (each clip 30 s of continuous audio, decoded at 16 kHz from the app's preview stream), for the 8 tracks that matter (`_t00` 1–5, `_t01` 1 and 5, `_t09`). The model got all **16 of 16** right, with the prompt above and with the app's slightly reworded one (film or TV episode), at 0.9–1.9 s per track.

What does throw it: clips that splice two unrelated moments. A test file built by joining the original 30 s clips end to end, sampled at other start times so that each clip was half one scene and half another, made it call both commentaries soundtrack. Real titles don't have splices like that, but it shows the answer depends on which moments it hears, so the audio score stays the first signal.

**Cost per track** on the RTX 3080 Ti, model already loaded:

| step | time |
|---|---|
| A: transcribe 6 × 30 s with gemma4:e2b | ≈3.1 s (0.52 s per clip, at most 0.76 s) |
| A: qwen3:8b judgment | ≈0.5 s |
| **A: total** | **≈3.6 s**, two models (4.6 + 5.2 GB) |
| **B: gemma4:e2b, 6 clips in one request** | **≈1.5 s**, one model |
| First call after the model was unloaded | +14 to 36 s to load gemma4:e2b; +2.5 s for qwen3:8b |

`/api/ps` reported implausible VRAM figures for gemma4:e2b (0.3 GB), so memory use wasn't measured. Both models together are about 10 GB on disk, within the card's 12 GB.

**What rip-review would need:** no change to the image. It sends 6 short WAV clips per track (≈1 MB each at 16 kHz) to the Ollama server over HTTP, which the ffmpeg sampler can decode with a 16 kHz variant of its arguments. The server has to be up when it's needed, so this step should be optional: without it, rip-review falls back to the audio score and the reviewer.

## Recommendation

**Ship the audio score as the first signal. Add gemma4:e2b on the Ollama server as an optional second opinion, judging the whole track straight from the audio, where the audio score can't decide.** Both are now built in (below). Before trusting either on more than this disc, collect a few more discs:

- a movie Blu-ray with a 5.1 or 7.1 main track (this disc is stereo throughout)
- a DVD
- a disc with two commentaries
- an audio-description track, which is also the film turned down with a voice on top, so the audio score will call it a commentary; its track title or flag usually says so, and the model can be asked about it too
- a foreign-language commentary

## In rip-review

- **When.** The review page asks for each title it would save (main feature, episode, bonus feature), one title at a time, as soon as the page opens; *Listening for commentaries…* shows under the title being checked. `audioCheck(file)` keeps the result by path, size and mtime, in memory and in `STATE_DIR/commentary/`, so a title is listened to once. "Play all" and unwanted titles aren't checked.
- **What it decides.** A track the audio score calls `commentary` is a commentary. A track it's `unsure` of, and the only track of a title at least 10 minutes long, go to the model when `OLLAMA_URL` is set (`OLLAMA_AUDIO_MODEL`, default `gemma4:e2b`): its answer decides. Without the setting, or when the server doesn't answer, those stay as they are; the page says the model couldn't be asked, and asks again after 5 minutes.
- **What the page does with it.** Each commentary track found in a title with other tracks is marked *Audio 5 is a commentary: saved as its own bonus feature*, and set to **Save on its own (commentary)** in the title's audio list (each track: **Keep in this file**, **Save on its own (commentary)** or **Leave out**, with what the check made of it). A title with a single track that sounds like a commentary only gets a note; nothing changes on its own. Once tracks are chosen by hand, the choice is the reviewer's.
- **Saving.** Each commentary is a copy of the title with the video, subtitles, chapters and only that track, written before the title itself is moved: `Heat (1995)/extras/Heat (1995) - Commentary.mkv`, `Show/extras/Show - S01E03 - Name - Commentary.mkv`, or next to a bonus feature that has one (`… - Commentary 1`, `… - Commentary 2` with several). The title is saved without its commentaries. If the save fails, copies whose title is still in staging are removed, so saving again works. Titles already in the library are rewritten in place, so a commentary can't be split off them there.
- **Cost.** About 1–2 s of ffmpeg and scoring per title on the M4 Pro (more on the VM), plus about 1.5 s per track the model is asked about (14–40 s more when it has to load first). Each commentary saved on its own stores the video again.
