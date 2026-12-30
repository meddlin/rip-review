// Several copies of one movie in a folder, named so Jellyfin shows them as versions of the same movie.
// Pure, like plan.ts. https://jellyfin.org/docs/general/server/media/movies/
//
// Jellyfin only groups the files when every one of them starts with the folder's exact name, including a
// [tmdbid-…] tag; one file that doesn't, and they're all listed as separate movies. A movie split over
// several discs is "<version> - part1", "<version> - part2". Jellyfin plays the parts in a row, but only for
// the version it lists first: a file named exactly like the folder (no label) always takes that place.
import { folderName, parseFolderName, VIDEO_EXT } from './media'

const PART = /(?:^|[\s_.-])(?:part|pt|cd|dvd|dis[ck])[\s_.-]?(\d{1,2})$/i

const extOf = (file: string) => /\.[^.]+$/.exec(file)?.[0] ?? ''
export const isVideo = (file: string) => VIDEO_EXT.has(extOf(file).toLowerCase())
const startsWith = (text: string, start: string) => text.toLowerCase().startsWith(start.toLowerCase())

/** The folder's name without its [tmdbid-…] tag: "Heat (1995) [tmdbid-949]" -> "Heat (1995)". */
function untagged(folder: string) {
  const p = parseFolderName(folder)
  return folderName(p.title, p.year, null, false)
}

/** A label without the separators or brackets around it: " - [4K]" -> "4K". Loops, so no regex can backtrack badly. */
function bare(text: string) {
  let [start, end] = [0, text.length]
  while (start < end && ' -_.['.includes(text[start])) start++
  while (end > start && ' -_.]'.includes(text[end - 1])) end--
  return text.slice(start, end)
}

/** "Extended - part2" -> { label: "Extended", part: 2 } */
export function splitPart(label: string): { label: string; part: number | null } {
  const m = PART.exec(label)
  return m ? { label: bare(label.slice(0, m.index)), part: Number(m[1]) } : { label, part: null }
}

/** What follows the movie's name in a file name (" - 4K.mkv"), or null when the file isn't named after the folder. */
function afterName(file: string, folder: string): string | null {
  for (const name of [folder, untagged(folder)]) {
    if (!startsWith(file, name)) continue
    const rest = file.slice(name.length)
    if (/^\s*[-_.[]/.test(rest)) return rest
  }
  return null
}

/** The part a disc label ends with ("LOTR_FELLOWSHIP_OF_THE_RING_P1" -> 1). Only a hint: "Dune Part Two" is a whole movie. */
export function partInDiscLabel(label: string): number | null {
  const m = /[\s_-](?:p|pt|part)[\s_-]?([1-9])$/i.exec(label.trim())
  return m ? Number(m[1]) : null
}

export type MovieVersion = { file: string; label: string; part: number | null }

/** Which version of the movie a video is, from its name. Null when it isn't named after the folder. */
export function versionOf(file: string, folder: string): MovieVersion | null {
  const rest = isVideo(file) ? afterName(file, folder) : null
  if (rest === null) return null
  const { label, part } = splitPart(rest.slice(0, rest.length - extOf(file).length))
  return { file, label: bare(label), part }
}

/** The whole-movie files with no version label. */
export const unlabelledCopies = (files: string[], folder: string) =>
  files.filter((f) => {
    const v = versionOf(f, folder)
    return v !== null && !v.label && v.part === null
  })

export type FileRename = { from: string; to: string }

/**
 * Renames that make a movie folder's files start with its exact name, so Jellyfin groups them. With a label,
 * the copy that has none gets it. Subtitles, .nfo files and artwork named after a video are renamed with it.
 */
export function alignVersions(files: string[], folder: string, unlabelled = ''): FileRename[] {
  const relabel = unlabelled !== '' && unlabelledCopies(files, folder).length > 0
  const out: FileRename[] = []
  for (const from of files) {
    const rest = afterName(from, folder)
    if (rest === null) continue
    // ".mkv", ".en.srt", ".nfo" or "-poster.jpg", as opposed to " - 4K.mkv"
    const belongsToUnlabelled = rest.startsWith('.') || (!isVideo(from) && /^-[a-z]+\d*\.[a-z]+$/i.test(rest))
    // A name that already matches is kept as it is, capitals included
    const name = startsWith(from, folder) ? from.slice(0, folder.length) : folder
    const to = `${name}${relabel && belongsToUnlabelled ? ` - ${unlabelled}` : ''}${rest}`
    if (to !== from) out.push({ from, to })
  }
  return out
}

/** Renames for a movie folder that gets a new name. Files not named after the folder keep theirs. */
export function renamesForFolder(files: string[], oldFolder: string, newFolder: string): FileRename[] {
  const several = files.filter(isVideo).length > 1
  return files.flatMap((from) => {
    const rest = afterName(from, oldFolder)
    if (rest === null) return []
    // Versions need the folder's whole name; a movie on its own keeps the shorter one unless it had the tag already
    const whole = several || (untagged(oldFolder) !== oldFolder && startsWith(from, oldFolder))
    const to = (whole ? newFolder : untagged(newFolder)) + rest
    return to === from ? [] : [{ from, to }]
  })
}
