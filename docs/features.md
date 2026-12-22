# Features

What rip-review adds to disc ripping that [ARM](https://github.com/automatic-ripping-machine/automatic-ripping-machine) doesn't do on its own. Each entry: a one-line headline, then a sentence or two, written so it can go on a product page as is.

**Keeping this list:** when a change adds or removes something here, update this file in the same pull request. Only list what improves on ARM; how-to detail belongs in [usage.md](usage.md).

## Review before it reaches the library

- **Nothing lands on the NAS until you approve it.** ARM files every rip straight into place, right or wrong. rip-review holds each rip in staging for review, and only copies it to the NAS once you approve it.
- **Never overwrites your library.** Saves never replace an existing file. A second copy of a movie you already have must be rejected, labelled as another version (`Heat (1995) - 4K.mkv`, which Jellyfin offers alongside the original), or confirmed as a different film.
- **See where every file goes before it's copied.** A *Will be saved as* preview shows every destination path in Jellyfin's naming before anything moves. ![Save preview](screenshots/03-movie-review-save.jpg)
- **Half-written rips are never offered.** A rip only shows up for review once nothing in it has changed for 10 minutes.
- **Reject is reversible.** Rejected rips go to a Rejected page where they can be restored, not deleted. ![Rejected](screenshots/11-rejected.jpg)

## Movies and TV

- **Bonus features, named and filed.** rip-review matches the rip's titles to the exact disc on [TheDiscDB](https://thediscdb.com) and fills in the main feature, each extra's name and Jellyfin folder (`featurettes/`, `deleted scenes/`, `trailers/`…). ARM puts every extra in one `extras/` folder under MakeMKV's file names (`title_t03.mkv`), and by default skips anything under 10 minutes. ![TheDiscDB match](screenshots/12-thediscdb-movie.jpg)
- **TV episodes numbered correctly.** Episode numbers and names come from TheDiscDB even when disc order isn't episode order; without a match, numbering carries on from what's already on the NAS. "Play All" titles and duplicate episode versions are set aside. ![TV review](screenshots/14-thediscdb-tv.jpg)
- **See the show on the NAS while you review.** The disc's titles are checked in a table of the whole season: every episode is shown as already on the NAS, coming from this disc, both, or still missing (from TMDb's episode list), with the show's bonus features alongside. A disc numbered the way another release is (a DVD episode list used for a Blu-ray) shows up as clashes before anything is copied, not as duplicate episodes in Jellyfin.
- **Exact Jellyfin matching.** A TMDb search fills in title, year and TMDb id, and the folder gets `[tmdbid-…]` so Jellyfin never mismatches it. Fixes discs ARM leaves UNIDENTIFIED or guesses wrong.
- **Watch any title in the browser.** Thumbnails plus an in-page player (streamed at 540p, HLS for Safari) to tell titles apart without downloading them.
- **Choose the audio tracks to keep.** Drop dubbed languages to save space, or save a commentary as its own bonus feature, without re-encoding.
- **Commentaries found by ear.** rip-review listens to each title's audio tracks and spots the commentary, even when the disc leaves it untitled, and tells it apart from dubs. It saves each commentary as its own bonus feature (`Heat (1995) - Commentary.mkv`) and keeps it out of the main file. On TV discs that hold each episode again with its commentary, TheDiscDB's names pick the copy with the regular soundtrack as the episode and file the commentary copy as its bonus feature. An optional audio model on your own Ollama server gives a second opinion on tracks it isn't sure of.
- **Browse the disc's own menus.** The optional disc viewer opens the disc in the drive, with its DVD or Blu-ray menus, in a browser tab, to confirm which title is "Deleted Scenes". It stays off the drive while ARM rips.

## Music

- **Pick the exact edition.** MusicBrainz releases with the right track count are listed first, with cover art, country, label, catalogue number and barcode to match against the case. Track lengths that don't match are highlighted. ![Music review](screenshots/08-music-review-mismatch.jpg)
- **Tagged, filed and converted in one step.** Import tags the FLACs with beets, adds cover art and a genre, files them, and builds the MP3 copy. Picard is one click away for hard albums.

## Games

- **PlayStation 2 discs become verified, named ISOs.** ARM copies a PS2 disc as an anonymous data `.iso` in `unidentified/`. rip-review recognises it, checks it against redump.org's verified checksums, names it (`Ico (USA)`) and files it where RetroArch, PCSX2 and RomM look. A mismatch flags a bad read before you shelve the disc. ![PS2 redump check](screenshots/17-game-redump.jpg)
- **Bad copies are caught.** PS1 discs, which a plain data copy can't preserve, are flagged rather than filed as if they'd play.

## Before and during a rip

- **"Possibly already ripped" warning.** While ARM is still ripping, rip-review flags a disc you already have (same title on the NAS, or the same disc label saved before) with a link to abandon the job in ARM. ![Queue](screenshots/16-queue-leftovers.jpg)
- **Live progress.** The queue shows the file being written and its speed, then a countdown until it's ready; NAS copies show progress, speed and time left.
- **Clean up failed rips.** Abandoned or failed rips leave files in ARM's working folders for good. rip-review lists them and deletes them on confirmation, but never while ARM is writing.
- **Low-disk warning.** The queue warns when the ripper's disk is running out of room for the next Blu-ray.

## Fixing the library later

- **Repair what's already on the NAS.** Rename movies and shows, renumber episodes (swaps handled safely), or re-match an album to a different MusicBrainz release, with files renamed and tags rewritten to match. ![Library](screenshots/09-library-tv.jpg)
- **Sort out old unsorted rips in place.** Folders of `title_t00.mkv` files from earlier ARM rips get the same review as a new rip, and are renamed and sorted on the NAS without re-ripping.

## Tracking the collection

- **Ripping tracker.** A list of discs to rip, ripped, needing another look, or to buy, with progress, a ✓ for titles already in the library, filters and CSV export. ![Tracker](screenshots/15-tracker.jpg)
- **Scan barcodes to add discs.** Point a phone at a shelf of cases (or use photos or a USB scanner); each barcode is looked up on TheDiscDB and added with title, year, season and format.

## Running it

- **Works from an iPad or phone.** Add it to the home screen and it opens full screen like an app.
- **Terminal fallback.** `review-rips` does the same review over SSH when the web page isn't an option.
- **One-command setup.** `host/setup.sh` provisions a fresh VM end to end: NAS mounts, Docker, ARM and rip-review.
- **Keeps ARM from filling the disk.** A guard stops MakeMKV before the VM's disk fills (some Blu-rays carry a dozen full-length decoy copies), keeping what was ripped. ARM has no free-space check.
- **Recovers from NAS and drive hiccups.** A watchdog remounts stale or missing NAS shares within a minute, and ARM restarts by itself when the drive is unplugged and plugged back in.
