# Using rip-review

Insert discs as usual; ARM rips each one and ejects it. Then open `http://<host>:8090`. Rips are only offered for review once nothing in them has changed for 10 minutes, so a disc that's still being written is never reviewed half-finished. Nothing reaches the NAS until you approve it, and nothing on the NAS is ever overwritten.

Screenshots of every page: [`screenshots/`](screenshots/). Setup: [deploy.md](deploy.md).

## On an iPad or phone: add it to the home screen

rip-review can sit on the home screen like an app, opening full screen without Safari's address bar and tabs. On an iPad or iPhone, open `http://<host>:8090` in Safari, tap **Share**, then **Add to Home Screen** (under **View More** on newer iPadOS), and leave **Open as Web App** on. Android Chrome offers **Add to Home screen** (or **Install app**) in its menu.

- **Signing in:** iOS copies Safari's sign-in when the icon is added. If you weren't signed in, or the 30-day sign-in runs out, the app shows the sign-in page.
- **No address bar:** there are no back or reload buttons; use the links along the top. **ARM ↗** and **Picard ↗** open in Safari.
- **Needs the server:** nothing works offline. Every page asks the server for the latest state.
- **Watching a title (▶)** works as in the browser. **⛶** switches to the iPad's own full screen player, with a bar over the whole title, ±10 s and AirPlay; tap **✕** (or swipe down) to come back.

## Queue

- **Ripping now:** what ARM is working on. If the disc looks like something you already have (same title on the NAS, or the same disc label saved before), it's flagged with a link to the job in ARM so you can abandon it before it finishes.
- **In ARM's working folders:** shown when ARM's `raw` or `transcode` folder has anything in it. While MakeMKV (or HandBrake) is writing there, each entry shows the file it's writing and its speed. A rip that was abandoned or failed partway leaves its files there for good (and keeps ARM looking busy); **Delete** removes one permanently, after you confirm. Deleting is off while ARM is still writing anything in those folders, so a rip or transcode in progress can't be broken.
- **Still being written:** rips in staging that changed in the last 10 minutes (`SETTLE_MINUTES`). Each shows the file being written and its speed, or, once it stops changing, a countdown until it's ready for review. They're on the ripper's disk, not the NAS.
- **Waiting for review:** movie, TV, unidentified, music and game rips. Click one to review it. A rip stays here until you save or reject it.
- Copies to the NAS and music imports run in the background; progress shows in the bottom-right corner. A copy to the NAS shows how much has been copied, the speed and the time left.

## Movies and TV

- **TheDiscDB fills in the details.** As soon as the rip has a title, rip-review looks the disc up on [TheDiscDB](https://thediscdb.com), a community catalogue of individual discs. It matches your rip's titles to a catalogued disc by length and by their order on the disc, and when the match is clear it fills in:
  - which title is the main feature,
  - each bonus feature's **name** and Jellyfin folder (`featurettes/`, `deleted scenes/`, `trailers/`, `interviews/`…),
  - for TV, each title's **season, episode number and name**, even when the disc's order isn't episode order,
  - which titles are "Play All", a shorter version of an episode (for example "No Intro"), or a second copy of the main feature (ARM's renamed main feature when the same title was also ripped into `extras/`), which are set aside,
  - an episode's **commentary versions**: the copy with the regular soundtrack is the episode, and the commentary is saved as its own bonus feature in `extras/`, named after the episode like a commentary track saved on its own (`Show/extras/Show - S01E17 - Name - Commentary.mkv`), so Jellyfin lists it with the show's extras. A copy that has the regular soundtrack and the commentary together is set aside when the disc also has each one on its own; when it doesn't, that copy is saved with only the tracks needed (the commentary track is told apart from the regular ones by comparing the copies' audio tracks), shown on the title's **Audio** button,
  - the TMDb id.

  Each title shows what TheDiscDB said about it. A menu lists other close matches (another edition or disc) with **Apply** and **Clear**. Titles TheDiscDB doesn't name (often logos or menus) keep ARM's file name; type a name if you want one. If your edition isn't catalogued, everything works as before, and you can add the disc at thediscdb.com.
- **Identify it:** search TMDb and click the right result. This fills in the title, year and TMDb id (the folder gets `[tmdbid-…]` so Jellyfin matches it exactly). Or type the title and year yourself.
- **Check each title.** **Titles on the disc** lists each title on one line: its middle frame, its file name (without the disc label ARM puts at the start of every title's name), its length and what it is. Click a row (or **Open all**) to open the title: its three thumbnails, size, what TheDiscDB said about it, and its role, episode, name and audio. Click a thumbnail to see it larger, or **▶** to watch the title in the page (**Play from here** in the larger view starts at that frame). The player picks any point with its bar, the jump buttons or ← / → (shift for a minute), and lists the title's audio tracks, so a second copy of the main feature can be told apart from one with a commentary. It streams a 540p copy made as you watch (HDR shown tone-mapped), so the original's quality isn't what you see. Safari (and other browsers that play HLS) gets it in 6-second pieces made as they're needed, so its own controls can seek too; a jump far ahead takes a moment while the server starts there. Then say what it is: main feature, bonus feature (with the Jellyfin folder: `featurettes/`, `deleted scenes/`, `trailers/`…), episode, "play all", or not wanted. **Name** sets a bonus feature's file name (Jellyfin shows it as the title) or an episode's name.
- **Still not sure which title is which?** Look at the disc's own menu in the [disc viewer](#the-discs-own-menu-disc-viewer) and match lengths. Hover a length to see the exact time.
- **Audio tracks:** each title you save has an **Audio** button under its role. It lists the title's audio tracks: for each, choose **Keep in this file**, **Save on its own (commentary)** or **Leave out**, or use **Only this one**; **▶ Listen** plays the title with that track. The saved file keeps the video, subtitles and chapters with only the tracks kept in it (the first one plays by default); nothing is re-encoded, so it takes about as long as a normal copy. **Will be saved as** shows which tracks each file keeps. Common uses:
  - **Commentaries are found for you.** While you review, rip-review listens to every title you'd save (a few seconds each, one at a time; *Listening for commentaries…* shows under the title) and marks each commentary track: *Audio 5 is a commentary: saved as its own bonus feature.* It's saved as a copy of the title with only that track, named after it, in the `extras/` folder (`Heat (1995)/extras/Heat (1995) - Commentary.mkv`, `Show/extras/Show - S01E03 - Name - Commentary.mkv`; next to it for a bonus feature), and the title itself is saved without it. Each copy stores the video again. If it's wrong, set the track to **Keep in this file** or **Leave out**. It compares each track with the title's main soundtrack (a commentary is the film's sound turned down with voices on top), so it tells a commentary from a dub; how it works and how well it did is in [commentary-detection.md](commentary-detection.md). With `OLLAMA_URL` set (an [Ollama](https://ollama.com) server with an audio model, `gemma4:e2b` by default), tracks it isn't sure of are played to the model for a second opinion, and so is a long title with a single track; a title that sounds like a commentary on its own says so under its role. Titles already in the library are rewritten in place, so a commentary can't be split off them there.
  - **A commentary copy of the movie.** Some discs have a second copy of the movie that their "Commentary" menu plays (TheDiscDB sets it aside as another copy of the main feature). Make it a **Bonus feature**, name it `Commentary`, and keep **only** the commentary track (usually the last English stereo track; **▶ Listen** to be sure). Jellyfin then lists it under the movie's extras. Disc commentaries are already mixed with the film's sound, so the commentary track on its own is what the disc plays. It stores the video a second time (about the size of the main feature).
  - **Dropping dubbed languages** from the main feature to save space (a few GB on a 4K disc).
- **TV:** pick the season. Without a TheDiscDB match, numbering continues from what's already on the NAS and episode names come from TMDb. Type an episode number and press Enter (or leave the box): the title moves to that episode's row, still open. ↑/↓ swap it with its neighbour.
- **The season, next to what's on the NAS (TV):** for a TV disc, **Titles on the disc** is the season itself: a row for every episode, with its name from TMDb, the file already on the NAS and the title this disc adds. A row with a title from this disc opens to check it; the disc's other titles (bonus features, "Play all", not wanted) are listed under the episodes. Above the table, every episode is a chip: green is already on the NAS, blue comes from this disc, red is both (saving would add a second file for that episode, and Jellyfin would list it twice), and dashed is on neither (TMDb lists it, so it's still to rip); click a blue or red chip to open its row. When this disc's name for a title is TMDb's name for another episode, its row says so (*This disc: Lake Laogai (E17 on TMDb)*), which usually means the numbering is off. Other seasons on the NAS, and the show's bonus features (with this disc's marked), are listed under the table. A different disc numbering (a DVD's list used for a Blu-ray, say) shows up as red rows before anything is saved.
- **Duplicates:** if the movie is already on the NAS, saving is blocked until you choose: reject the rip, give it a **version label** (e.g. `4K`; it's saved next to the existing copy as `Heat (1995) - 4K.mkv` and Jellyfin offers both), or confirm it's a different movie with the same title.
- **Versions in Jellyfin:** versions are one movie with a version list, not separate movies. Jellyfin only groups files that start with the folder's exact name, so in a folder with a `[tmdbid-…]` tag the tag is in the file name too (`Heat (1995) [tmdbid-949] - 4K.mkv`), and copies already there without it are renamed when you save (listed under **Will be saved as** first). **Label for the copy on the NAS** names a copy that has no label yet, e.g. `Theatrical`. Subtitles, `.nfo` files and artwork named after a video are renamed with it.
- **A movie split over several discs** (e.g. the extended *Lord of the Rings* films on 4K): save each disc with the same title, year and version label, and choose its part under **Split over discs**. They're saved as `… - Extended - part1.mkv` and `… - Extended - part2.mkv`, and Jellyfin plays them in a row.
  - If the copy on the NAS has no version label, it needs one: Jellyfin plays every part only of the version it lists first, and an unlabelled copy always takes that place.
  - For the same reason only one version of a movie can be in parts. Join another one's parts into a single file, e.g. with MKVToolNix.
  - Jellyfin 12 lists the version in parts first. Older releases list versions alphabetically (resolutions such as `2160p` first), so there the split version's label has to come first (`Extended` before `Theatrical` works).
- **Will be saved as** shows every file's destination before anything is copied.
- **Reject** moves the rip to the Rejected page; nothing is deleted.

ARM keeps every title of at least its `MINLENGTH` (about 2 minutes is a good value), so bonus features reach the review. ARM's own default of 10 minutes skips most trailers, featurettes and deleted scenes.

### The disc's own menu (disc viewer)

When the thumbnails and TheDiscDB don't settle it, the disc's own menu does: its "Deleted Scenes" or "Making Of" entry plays one particular title. The disc viewer (the **Disc** link at the top, if you run it; see [deploy.md](deploy.md#disc-viewer-optional)) is VLC in a browser tab, showing the disc in the VM's drive with its menus.

1. **Stop ARM ripping it again.** In ARM, open **Settings → Drives**, edit the drive and set **Drive Mode** to **Manual**. ARM then only reads the disc's title list and waits for you to choose titles. Choose none: after 30 minutes it gives up and ejects the disc. Set it back to **Auto** when you're done. (Or stop ARM for the time being: `sudo docker stop arm-rippers`, and `sudo docker start arm-rippers` afterwards.)
2. **Insert the disc** and open the disc viewer. Within a few seconds VLC starts the disc at its menu. (While ARM is ripping a disc, the viewer leaves the drive alone and its log says so; it opens the disc once ARM is done.) Sound starts muted: open the viewer's side panel (the small tab on the left edge) and turn up **Audio**.
3. **Pick a menu item** (click it, or use the arrow keys and Enter) and note how long it is: the right-hand time under the picture, or **Playback → Title** for which title it is. Then find the file of that length on the review page (hover a length for the exact time). Don't go by title numbers: MakeMKV numbers titles differently from the disc, and skips the short ones.

To start over, close VLC (**Media → Quit** or Ctrl+Q): it opens again, back at the menu.

What works:

- **DVDs:** menus work.
- **Blu-rays:** VLC needs a keys file to read the disc (see [deploy.md](deploy.md#disc-viewer-optional)). With one, it shows the menu if libbluray can run it; most Blu-ray menus are Java programs, and some don't load or hang. Many discs play trailers first and ignore the menu button meanwhile: skip them with **Next chapter** (the second-last button under the picture). Java menus don't respond to the mouse: use the arrow keys and Enter. First click the picture once (a black band above or below the video is fine), so the keys go to the disc and not to VLC's buttons. If the menu can't start, VLC shows a "Failed to start bluray playback" error and the viewer opens the disc again without menus a few seconds later; close the error. A "region mismatch" screen means the disc is for another region than the viewer's (`BLURAY_REGION`, region A by default; see [deploy.md](deploy.md#disc-viewer-optional)). Without a menu, VLC plays the disc's titles directly: **Playback → Title** lists them with their lengths. (To do it by hand: **Media → Open Disc**, **Blu-ray**, tick **No disc menus**, **Play**.)
- **4K UHD:** not supported in practice (newer encryption, and 4K is too slow to decode in the VM). The bonus features are usually on the Blu-ray in the same box; for anything on the 4K disc itself, use another player (a PS5, say) and match the running time it shows.

The picture is streamed to the browser, so it's choppy; it's for finding your way around the menu, not for watching. To watch a ripped file, use **▶** on the review page.

**Fixing titles before ripping (optional):** ARM can wait after identifying a movie disc (its manual-wait setting). During that time you can correct the title in the ARM web UI, which saves an edit later.

## Music

- rip-review searches MusicBrainz using the rip's tags. Releases with the same number of tracks as your CD are listed first, with cover art, country, label, catalog number and barcode, so you can match the exact edition against the case.
- Selecting a release shows the rip's tracks next to the release's, highlighting lengths that don't match.
- Paste a musicbrainz.org release URL to use a specific release, or **Use the rip's own tags** to keep what abcde wrote.
- **Import** tags the files, fetches cover art and a genre, files the FLACs and builds the MP3 copy.
- **Hard album?** Click **Open in Picard** (if you run Picard; see [deploy.md](deploy.md#picard-optional)), match and save it there (the staging folder is `/storage`), then **Re-read tags**: rip-review sees the release Picard chose and selects it.

## Games (PlayStation 2)

ARM doesn't know about games: a PlayStation 2 DVD has no video folder, so ARM treats it as a data disc and copies the whole disc into one `.iso` file (in `unidentified/`). That copy is exactly what emulators such as PCSX2 play. rip-review spots it by the `SYSTEM.CNF` file on the disc, which names the game's serial (e.g. `SCUS-97113`), and lists it under **Games** instead of with the videos.

- **Check against redump:** [redump.org](http://redump.org) lists the exact size and checksum of a verified copy of every PlayStation 2 disc. **Check against redump** reads the whole image (a minute or two; progress shows in the bottom-right corner) and compares it. A match means the copy is perfect, and fills in the disc's name, such as `Shadow of the Colossus (USA)`. Before you check, a disc in the list with the same size is offered as a likely match. rip-review downloads redump's list the first time it's needed and refreshes it every 30 days.
- **No match** means the copy differs from every verified one. If redump lists a disc of the same size, the copy almost certainly has read errors: clean the disc and rip it again. If nothing has that size, the disc may be missing from redump's list (**Look up … on redump.org** searches it by serial). You can still save it under a name you type.
- **Save game** copies the image to the games share as `ps2/<Name>.iso` (`GAMES_DIR`, `/mnt/nas/games` by default). That's the layout RetroArch, PCSX2 and [RomM](https://romm.app) look for. It never overwrites a game that's already there. Saving needs a games share: add `games` under `nas_shares` in `host/settings.yml` and run `./setup.sh` again.
- **PlayStation (PS1) discs:** ARM copies a PS1 CD the same way, but a plain data copy loses the CD's XA audio and video sectors, and a PS1 disc with CD audio tracks is ripped by ARM as a music CD instead. These copies don't play properly, so rip-review shows them with a warning and only lets you reject them. PS1 needs a raw BIN/CUE rip, which isn't supported yet.
- **PlayStation 2 games on CD** (blue-bottomed discs, about a quarter of redump's list): redump keeps these as raw BIN/CUE images, 2352 bytes per sector, while ARM's copy has the 2048 bytes of game data in each. So the checksums can never match, and there's nothing to check. Instead, rip-review compares the length: an ISO with the same number of sectors as a redump CD game is shown as that game, and named after it. ARM's copy only finishes if every sector read without error. PCSX2 plays these ISOs. A PS2 CD with audio tracks is ripped by ARM as a music CD, like a PS1 disc with them.

## Library: fixing things later

- **Movies:** change the title, year or TMDb id; the folder and main file are renamed.
- **Movies saved as they were ripped** (folders full of `title_t00.mkv`-style files, marked **unsorted titles**): click **Review titles**. It opens the same review page as a new rip, with TMDb, TheDiscDB, thumbnails and a role for each title, but for the folder already on the NAS. **Rename on NAS** renames and sorts the files in place (main feature, `featurettes/`, `trailers/`…) and renames the folder; nothing is copied or overwritten, and artwork and other files in the folder stay with it. Titles marked **Not wanted** move to Rejected, where **Restore** sends them to the review queue. The **Audio** list works here too, but it rewrites the file on the NAS: the tracks you untick are removed from it for good. No need to re-rip.
- **TV:** rename a show, or change episode numbers and names in a season (swaps are handled safely).
- **Music:** edit album artist, album, year or genre; re-match an album to a different MusicBrainz release; or rebuild its MP3 copy. The FLACs are re-tagged, folders renamed, and the MP3 copy rebuilt to match.

## Tracker

A list you keep by hand of the discs you're working through: what's left to rip, what's done, what to buy, and rips that need another look. Nothing changes it for you; saving a rip doesn't mark anything.

- Each title is **To rip** (you own it), **Needs attention** (ripped, but something's wrong), **Want to buy** (you don't own it yet) or **Ripped**. The bar at the top shows how many of the discs you own are ripped.
- **Add to the list:** the title, and if you like the year, a season or edition (`Season 2`, `Extended Edition`; each season of a show gets its own row), the format and a note. **Several at once** takes a pasted list, one title per line: `Heat (1995)`, just the title, or title and year columns copied from a spreadsheet. A title that's already on the list is skipped, not added twice.
- **Scan barcodes** adds discs from the barcode on the back of the case, which is quicker than typing when you have a shelf of them. Each barcode is looked up on [TheDiscDB](https://thediscdb.com), and a disc it knows is added straight away with its title, year, movie or TV, season (`Season 1`, `Complete Series`) and format (DVD, Blu-ray or 4K UHD). **Undo** takes it off again. For a barcode TheDiscDB doesn't know (it's a community catalogue, so some discs, more often DVDs, aren't in it), type the title, as `Title (Year)` if you like; the barcode is kept with it, so scanning that case again says it's already on the list. **Add as** picks the status: To rip, Want to buy (scanning in a shop), or Ripped (for discs you ripped before keeping this list). Ways to scan:
  - **Start camera** (only on an HTTPS address, see below): point the phone at one case after another. It beeps for each barcode it reads, and a case it already read is ignored.
  - **Take a photo** opens the camera for one photo; **Choose photos** takes several from your photo library at once. One photo can hold several cases: lay a few face down and get close enough that each barcode is sharp.
  - **Or type the barcode** (12 or 13 digits). A USB or Bluetooth barcode scanner types the digits and presses Enter for you, so it works here too.

  A barcode with a misread digit is caught by its check digit and not looked up. The barcode is in the CSV export, and the search box finds it.
- **Change a title's status** in its row. **Needs attention** asks what's wrong, for example *Bonus features not detected* for a movie whose extras didn't come through (common problems are suggested). Setting it back to **Ripped** once it's fixed clears that.
- **In library** shows a ✓ when the title is already on the NAS: a movie folder with a video file, matched by title and year, or a show with episodes. A TV row that names seasons (`Season 2`, `S03`, `Seasons 1-3`) needs each of them to have episodes. Click the ✓ to open the title in the library. The library is read once each time you open the page; if a share can't be read (the NAS isn't mounted), its rows show **?** and a note says why, rather than looking unripped.
- Filter by status or type (the address keeps the filter, so you can bookmark *Needs attention*), search titles and notes, and sort by title or last changed. **Export CSV** downloads the rows shown, for a spreadsheet or a backup.
- The list is kept in `state.db` in `STATE_DIR`, next to the save history; back up that folder to keep it.

### Live scanning needs HTTPS

Browsers only let a page use the live camera when it's opened over HTTPS (or on the same computer, as `localhost`). At the usual `http://<host>:8090` address, Scan barcodes offers **Take a photo** and **Choose photos** instead, and says so. To scan live from your phone, put HTTPS in front of rip-review, for example with `tailscale serve --bg 8090` on the host if you use [Tailscale](https://tailscale.com/kb/1312/serve), or a reverse proxy such as Caddy with a certificate your phone trusts. Nothing else changes: the barcode reader runs in the browser and is served by rip-review itself, so it works without internet access (looking a barcode up on TheDiscDB is done by the server).

## Rejected

Rejected rips and leftovers (such as "play all" titles) wait here. **Restore** puts one back in the review queue; **Delete** removes it permanently after you confirm.

## Reviewing in the terminal

If the web app's page won't load, or you're already in an SSH session, `review-rips` does the same review with text prompts. It runs inside the rip-review container, so it uses the same settings and the same beets library:

```bash
sudo docker exec -it rip-review review-rips
```

| Command | What it does |
|---|---|
| `review-rips` | Shows what's waiting, then reviews music, then movies/TV |
| `review-rips status` | Only shows what's waiting and whether ARM is busy |
| `review-rips music` | Reviews CD rips with beets |
| `review-rips movies` | Reviews movie and TV rips |
| `review-rips sync` | Makes MP3 copies of any FLAC album that doesn't have one |

Like the web app, `review-rips` only shows rips that have been untouched for 10 minutes.

### Music

beets looks up each album on MusicBrainz and shows the best matches with a confidence score. Common answers:

| Key | Meaning |
|---|---|
| `A` | Apply the match shown |
| `1`–`5` | Pick a numbered candidate |
| `M` | Show more candidates |
| `I` | Paste a MusicBrainz release ID or URL (best for picking the exact edition) |
| `E` | Search by artist and album name |
| `U` | Use as-is: keep the tags from the rip |
| `S` | Skip: the album stays in staging for later |

Approved albums are tagged, given cover art and a genre, and moved to the FLAC library. Then `review-rips` makes the MP3 copy (with cover art) for Navidrome.

**Picking the right edition:** compare the track count, release year and barcode with the CD case. If none of the candidates match, find the release on musicbrainz.org and paste its URL with `I`.

### Movies and TV

For each rip you see the folder ARM created, the files with their size and length, and where it will be saved:

- **a** accept: for a movie, save it to the NAS as `movies/Title (Year)/Title (Year).mkv`, with bonus features in `extras/`. For TV, go on to episode numbering (below).
- **e** edit: fix the title or year. The folder and main file are renamed to match.
- **t** toggle: switch between movie and TV.
- **s** skip: leave it in staging for later.
- **r** reject: move it to the rejected folder (`/home/arm/media/rejected/`). Nothing is deleted.

Discs ARM couldn't identify show as **UNIDENTIFIED** and need a title before they can be saved.

For a movie, the largest title is the feature and everything else is saved to `extras/`, which Jellyfin and Emby show as extras. Plex expects folders such as `Featurettes/` or `Behind The Scenes/` instead; rename `extras/` on the NAS if you use Plex. (The web app files bonus features by type instead.)

### TV shows

Example: a season of *Avatar: The Last Airbender* spread over several discs.

1. Rip each disc as usual. ARM looks up the disc label, which often fails for TV (it may show as UNIDENTIFIED) or matches the wrong thing, such as the 2009 *Avatar* movie. That's fine; you fix it in review.
2. In `review-rips movies`, for each disc: press **e** to set the show's title and first-air year (`Avatar The Last Airbender`, `2005`), press **t** until it says TV, then **a**.
3. Enter the season number. `review-rips` measures every title and shows a table:

   ```
     #  title              length  saved as
     0  title_t00.mkv      22m00s  Avatar The Last Airbender - S01E01.mkv
     1  title_t01.mkv      21m30s  Avatar The Last Airbender - S01E02.mkv
     2  title_t02.mkv      22m15s  Avatar The Last Airbender - S01E03.mkv
     3  title_t03.mkv      21m50s  Avatar The Last Airbender - S01E04.mkv
     4  title_t04.mkv       1h27m  (PLAY ALL? not saved; moved to rejected)
     5  title_t05.mkv       3m00s  extras/
   ```

   - Titles much longer than the typical one are treated as **"play all"** titles (all episodes joined together) and set aside, not saved.
   - Titles much shorter are treated as **bonus features** and go to the show's `extras/` folder.
   - **Numbering continues across discs:** if Season 1 already has E01–E04 on the NAS, the next disc starts at E05.
4. **Check the order** against the episode list on the disc case or the show's wiki. Disc order is usually episode order, but not always. To fix it, press **e** and type the `#` numbers in episode order (for example `1 2 0 3`); titles you leave out become extras. Press **n** to change the season or first episode number.
5. Press **a**. Episodes are saved as `tv/Show (Year)/Season 01/Show - S01E01.mkv`, the format Jellyfin, Plex and Emby all match. Anything set aside goes to the rejected folder.

Specials (double-length finales, recap episodes) may be flagged as "play all" or extras. Use **e** to include them as episodes.

## Music maintenance

**Fix an album's tags after it was imported:** use the Library page (Music tab). From the terminal instead: re-tag it in the FLAC library, delete its folder from the MP3 library, then rebuild the MP3s:

```bash
sudo docker exec -it rip-review beet import -L "album:Album Name"
sudo docker exec -it rip-review review-rips sync
```

**Change MP3 quality:** change `-q:a` in `beets/config.yaml` (0 = V0, ~245 kbps; 2 = V2, ~190 kbps), recreate the container (`docker compose up -d --force-recreate`), delete the MP3 library's contents, and run `review-rips sync`.

## Troubleshooting

| Problem | Fix |
|---|---|
| rip-review isn't reachable on port 8090 | `sudo docker compose ps` and `sudo docker compose logs rip-review` in the deploy folder |
| "is not a mounted NAS share" | The NAS was down when the host booted. On the host, run `sudo mount -a`. rip-review sees the share without a restart |
| "The NAS share … has gone stale", or "Stale file handle" | The share changed on the NAS (recreated, restored from a snapshot, re-exported), so the host has to mount it again. A VM set up with `setup.sh` does this within a minute (`journalctl -u nas-watchdog` shows it). Otherwise run `sudo umount -f -l /mnt/nas/movies && sudo mount /mnt/nas/movies` on the host, with the share's path. rip-review sees the fresh mount without a restart (if your `.env` has no `NAS_ROOT`, it predates that: re-run `setup.sh`, or add `NAS_ROOT` and use the current `compose.yaml`). A save that failed this way copied nothing: the rip is still in staging, and at most an empty folder was left on the NAS. If it keeps happening with an SMB share (`findmnt /mnt/nas/movies` shows `cifs`), and the options include `serverino`, the NAS doesn't keep inode numbers stable (Unraid user shares do this). Add `noserverino` to the share's options in `/etc/fstab` (`setup.sh` does this), then unmount and mount it as above |
| Nothing appears in the queue | Rips appear 10 minutes after ARM stops writing them. Check ARM stages them in `/home/arm/media/completed` and `/home/arm/music` (see [deploy.md](deploy.md#what-the-host-needs)) |
| Saving fails with "permission denied" | UID 1001 can't write to that NAS share, or something under `/home/arm` isn't owned by `arm` |
| An abandoned rip left files on the VM | Delete them on the Queue page under **In ARM's working folders** |
| ARM does nothing when a disc goes in, after the drive was unplugged | On a VM set up with `setup.sh`, ARM restarts by itself a few seconds after the drive is plugged back in (`journalctl -u 'rip-drive-replug@*'` on the VM shows it; re-run `setup.sh` if the VM predates that). Check the VM sees the drive: `lsscsi -g`. Otherwise `sudo docker restart arm-rippers disc-viewer`. See [deploy.md](deploy.md#when-the-drive-is-unplugged) |
| A disc rips as UNIDENTIFIED | Normal for some discs. Set the title during review |
| "MusicBrainz is busy (rate limited)" | MusicBrainz allows about one request per second. Wait a minute and search again |
| beets finds no good match (terminal) | Use `E` to search by name, or `I` with the release URL from musicbrainz.org |
| TMDb search says no API key | Set `TMDB_API_KEY` in `.env`, then `sudo docker compose up -d` |
| Music comes out as `.ogg` | ARM's `abcde.conf` lost `OUTPUTTYPE=flac`, for example if you saved settings in the ARM web UI |
