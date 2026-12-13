// PlayStation discs: what SYSTEM.CNF says about a disc, and the names its ISO is filed under.
// Shared by the server (which reads the disc) and the review page (which shows the result).

export type Platform = 'ps2' | 'ps1'

export type SystemCnf = {
  platform: Platform // BOOT2 = PlayStation 2, BOOT = PlayStation (1)
  boot: string // the boot line as written, e.g. cdrom0:\SLUS_203.12;1
  serial: string | null // e.g. SLUS-20312
  version: string // VER = 1.00 (PS2 only)
  videoMode: string // VMODE = NTSC / PAL (PS2 only)
}

/**
 * Parse a disc's SYSTEM.CNF. A PlayStation 2 game names its boot file on a BOOT2 line, a PlayStation
 * game on a BOOT line; anything else (a PC or video disc that happens to have the file) is null.
 */
export function parseSystemCnf(text: string): SystemCnf | null {
  const fields: Record<string, string> = {}
  for (const line of text.split(/\r?\n|\r/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/)
    if (m) fields[m[1].toUpperCase()] ??= m[2]
  }
  const platform: Platform | null = fields.BOOT2 ? 'ps2' : fields.BOOT ? 'ps1' : null
  if (!platform) return null
  const boot = platform === 'ps2' ? fields.BOOT2 : fields.BOOT
  return { platform, boot, serial: serialFromBoot(boot), version: fields.VER ?? '', videoMode: fields.VMODE ?? '' }
}

/** "cdrom0:\SLUS_203.12;1" -> "SLUS-20312": the product code printed on the disc and its case. */
export function serialFromBoot(boot: string): string | null {
  const file = boot.split(/[\\/:]/).pop() ?? ''
  const m = file.match(/^([A-Z]{4})[_-]?(\d{3})\.?(\d{2})/i)
  return m ? `${m[1].toUpperCase()}-${m[2]}${m[3]}` : null
}

const REGIONS: [RegExp, string][] = [
  [/^S[CL]US/, 'USA'],
  [/^S[CL](ES|ED)/, 'Europe'],
  [/^S[CL](PS|PM|AJ)/, 'Japan / Asia'],
  [/^S[CL]KA/, 'Korea'],
]

/** Where a disc was sold, going by its serial's prefix (SLUS = USA, SLES = Europe, ...). Empty if unknown. */
export function regionOfSerial(serial: string | null): string {
  if (!serial) return ''
  return REGIONS.find(([re]) => re.test(serial.toUpperCase()))?.[1] ?? ''
}

/** A game's name made safe to use as a file name on any NAS (no / \ : * ? " < > |, no leading or trailing dots). */
export function gameFileName(name: string): string {
  return name
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[. ]+|[. ]+$/g, '')
}

/** Folder in the games library for each platform; the layout emulators and RomM look for. */
export const PLATFORM_FOLDER: Record<Platform, string> = { ps2: 'ps2', ps1: 'psx' }

export const PLATFORM_LABEL: Record<Platform, string> = { ps2: 'PS2', ps1: 'PS1' }

/** redump.org's search page for a serial, where the disc's page shows its name, region and checksums. */
export const redumpSearchUrl = (serial: string) => `http://redump.org/discs/quicksearch/${encodeURIComponent(serial)}/`
