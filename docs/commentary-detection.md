# Finding commentary tracks by listening (prototype)

**Question.** TheDiscDB only catches a commentary when the disc's record has a separate "with commentary" copy. On most Blu-rays the commentary is just another audio track, usually without a title. Can rip-review tell from the sound alone which track is a commentary, in any language, without speech recognition?

**Answer: yes, on the disc tested, with a wide margin and little CPU.** Speech-to-text plus a local LLM (qwen3:8b on the user's Ollama server) also got every track right, and covers what the audio score can't: a commentary-only title with no other track to compare against. Recommendation at the end.

Code: [`src/lib/commentary.ts`](../src/lib/commentary.ts) (scoring, pure), [`src/server/commentary.ts`](../src/server/commentary.ts) (ffmpeg sampler, `checkCommentary(file)`), tests in [`test/commentary.test.ts`](../test/commentary.test.ts) and [`test/server/commentary.test.ts`](../test/server/commentary.test.ts), with synthetic soundtracks from [`test/synthetic-audio.ts`](../test/synthetic-audio.ts). None of it is wired into saving.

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

## Second opinion: speech-to-text plus a local LLM (measured)

The idea: transcribe the samples of a track, then have a text model judge whether the transcript is people talking about making the show (commentary) or the characters' own lines. It needs no other track to compare against, so it also works on a commentary-only title, and in any language the transcriber handles.

**What's available.** The user's two Ollama servers (this Mac, Ollama 0.40.11; the RTX 3080 Ti machine at 192.168.1.164, 0.40.13, reachable from the VM) only have text and embedding models; none takes audio. So speech-to-text has to come from somewhere else. Nothing was installed for this test. Transcripts came from macOS 27's on-device `SpeechTranscriber` (Speech framework), which already had the English models, needed no permission prompt, and only runs on a Mac. Spanish and French models weren't installed (macOS would download them), so only the English tracks were transcribed. The scratch scripts (a 30-line Swift transcriber and a Python judge) aren't in the repo.

**Prompt.** The system prompt told qwen3:8b, run with temperature 0, thinking off and JSON output, that it gets imperfect transcripts of several 30 s samples of one track. It had to decide between COMMENTARY (people such as the director, writers or cast talking about making the show) and the SOUNDTRACK (only the characters' lines, in any language), and answer `{"commentary", "confidence", "evidence"}`. Each request held one track's 6 samples, about 550–800 prompt tokens.

**Results.** Same samples as above (6 × 30 s):

| track | truth | qwen3:8b on the 3080 Ti | per sample (C = commentary, f = film) |
|---|---|---|---|
| `_t00` track 1 | main | not commentary (0.95) | f f **C** f – f |
| `_t00` track 5 | commentary | commentary (0.95) | C **f** C C C C |
| `_t09` (alone) | commentary | commentary (0.95), no other file needed | C **f** C C C C |
| `_t01` track 1 | main | not commentary (0.95) | f f f – f f |
| `_t01` track 5 | commentary | commentary (0.95) | C C C C C C |

- **Per track: 5 of 5 right.** Per single sample: 2 wrong out of 28. In some samples the commentators are quiet and the transcript is just the film's dialogue underneath; on `_t00` that was 3 of 6, and the audio score was weakest in the same stretch. So the judgment has to cover the whole track, not one sample.
- **qwen3:0.6b** (on the Mac) called every track "not commentary": too small for this.
- **A simpler transcript check:** the share of a sample's words that aren't in the main track's transcript at the same moment. Commentary samples score 0.29–1.0 (0.00 where the commentators are quiet), and the main track scores 0 against itself. But it needs a same-language main track, so it adds little over the audio score.

**Cost per track.**

| step | cost |
|---|---|
| Transcription (macOS `SpeechTranscriber`, M4 Pro) | 0.15–0.45 s per 30 s sample, ≈2 s per track, 21 MB RAM |
| qwen3:8b on the RTX 3080 Ti | **≈0.5 s per track** once loaded; 6.3 s to load the model on the first call |
| qwen3:8b on the Mac (M4 Pro) | ≈2.4 s per track; 3.8 s to load |

**What the VM would need.** rip-review runs on Linux, so macOS's transcriber is out. The options, none installed or measured here:

- **A GPU speech-to-text server on the 3080 Ti machine**, such as faster-whisper or whisper.cpp with a large-v3-turbo-class model (about 1.5 GB, well within 12 GB). The VM would send it audio over HTTP. This adds nothing to the image, and the model also detects the language, which catches mislabelled dubs.
- **whisper.cpp in the container:** +75–470 MB for the model, and CPU-only on the VM, roughly 20–40 s per track with `base`.

Either way the judge is one Ollama `/api/chat` call per track to the 3080 Ti server. That server has to be up when it's needed, so this step should be optional: without it, rip-review falls back to the audio score and the reviewer.

## Recommendation

**Ship the audio score as the first signal; add transcription plus the qwen3:8b judge as an optional second opinion, only where the audio score can't decide.**

1. Run `checkCommentary` on video titles with more than one audio track when a rip is scanned. Use 6 × 15 s samples to halve disc reading. Cache the result by path, size and mtime like `probe()`, and show it next to each track ("English · AC-3 stereo · sounds like a commentary, −13 dB").
2. When saving: keep the main track and any `same` or `dub` tracks in the main file. File a `commentary` track as `extras/<name> - Commentary`, as TheDiscDB commentaries already are. Anything `unsure` goes to the reviewer.
3. For commentary-only titles (like `_t09`) and `unsure` tracks, use the second opinion: transcribe the samples and ask qwen3:8b on the 3080 Ti server, which judged `_t09` correctly from its own transcript. That needs a speech-to-text service on that machine (the user's call; nothing was installed). Without it, compare a commentary-only title with the closest-length title's main track (the offset search works), after adding a stronger unrelated check.
4. Collect a few more discs before trusting the thresholds: a movie Blu-ray with a 5.1 or 7.1 main track (this disc is stereo throughout), a DVD, a disc with two commentaries or an audio-description track, and a foreign-language commentary for the transcript route. Audio description is also the film turned down with a voice on top, so the audio score will call it a commentary. Its track title or flag usually says so, and the LLM judge could be asked about it too.
