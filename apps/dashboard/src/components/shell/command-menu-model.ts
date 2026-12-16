/**
 * The palette's mode decisions, pure so they are testable without a DOM:
 * what the user typed selects between the empty state (favourites, then
 * recents), command mode (a leading `>` — commands only, the historical
 * behaviour) and resource search (the server's permission-aware search).
 */

export type PaletteMode = 'empty' | 'commands' | 'search'

/** Leading `>` keeps the palette to commands; anything else typed searches resources. */
export function paletteMode(rawQuery: string): PaletteMode {
    if (rawQuery.trim() === '') return 'empty'
    return rawQuery.trimStart().startsWith('>') ? 'commands' : 'search'
}

/** The needle a command filter runs on: in command mode, the text after `>`. */
export function commandNeedle(rawQuery: string): string {
    const mode = paletteMode(rawQuery)
    const trimmed = rawQuery.trim()
    return mode === 'commands' ? trimmed.slice(1).trim() : trimmed
}

/**
 * Local command filtering: every whitespace token of the needle must
 * appear in the haystack (label, hint and keywords), case-insensitively.
 * The server ranks resources; commands are a fixed local list, so a
 * token-substring match is the whole contract — no fuzzy score to
 * second-guess, and a `>` prefix can never poison the match.
 */
export function matchesPaletteQuery(haystack: string, needle: string): boolean {
    const hay = haystack.toLowerCase()
    return needle
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean)
        .every((token) => hay.includes(token))
}

/** What a search with no matches anywhere must say, verbatim. */
export const SEARCH_EMPTY_COPY =
    'No results — search covers projects, services, releases, databases, domains, incidents, schedules, previews, runbooks, and templates.'

/** The empty-state line for the current mode and whether anything rendered. */
export function paletteEmptyLabel(mode: PaletteMode): string {
    return mode === 'commands' ? 'Nothing matches' : SEARCH_EMPTY_COPY
}
