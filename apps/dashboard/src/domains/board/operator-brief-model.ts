import type {
    Brief,
    BriefDelta,
    BriefSection,
    BriefTone,
} from '@deployer/bff-contracts/modules/brief'

export type {
    Brief,
    BriefDelta,
    BriefSection,
    BriefTone,
    BriefWindow,
} from '@deployer/bff-contracts/modules/brief'

/**
 * The pure brief labels the panel and its spec share.
 *
 * ── WHY THE EMPTY AND FIRST-VISIT WORDS LIVE HERE ───────────────────────────
 * "Nothing changed" is a server verdict (`empty`: every section read and
 * counted zero), not a client guess from the rows it happens to hold — a
 * failed section holds no rows too, and must never read as empty. These
 * helpers only translate the contract's fields into sentences; they never
 * re-derive a verdict the server already sent.
 */

/** The sentence for a brief with no earlier visit recorded. */
export const FIRST_VISIT_LINE = 'First visit — no earlier mark'

/** The sentence for a successful brief in which nothing happened. */
export const NOTHING_CHANGED_LINE = 'Nothing changed since your last visit'

/** The total number of deltas across every section (failed sections count 0). */
export function briefChangeCount(brief: Brief): number {
    return brief.sections.reduce((sum, section) => sum + section.total, 0)
}

/** The panel's headline for a brief: first visit, empty, or a counted change. */
export function briefHeadline(brief: Brief): string {
    if (brief.firstVisit) return FIRST_VISIT_LINE
    if (brief.empty) return NOTHING_CHANGED_LINE
    const total = briefChangeCount(brief)
    return `${String(total)} ${total === 1 ? 'change' : 'changes'} since your last visit`
}

/** The ISO range a brief covers, or the first-visit line when there is none. */
export function briefWindowText(brief: Brief): string {
    if (brief.window === null) return FIRST_VISIT_LINE
    return `${brief.window.from} → ${brief.window.to}`
}

/** The failed sections' titles, for the not-checked copy. */
export function failedSectionTitles(brief: Brief): string[] {
    return brief.sections
        .filter((section) => !section.ok)
        .map((section) => section.title)
}

/**
 * What an empty-looking section means: `null` when it carries items, the
 * server reason when it failed, and "Nothing" only when it was read and
 * counted zero.
 */
export function sectionEmptyText(section: BriefSection): string | null {
    if (!section.ok) return section.reason ?? 'Not checked'
    return section.total === 0 ? 'Nothing' : null
}

/** Whether a section has more deltas than the capped page being shown. */
export function sectionIsTruncated(section: BriefSection): boolean {
    return section.total > section.items.length
}

/** The word for a delta's tone, said with its shape so colour is not alone. */
export function deltaToneWord(tone: BriefTone): string {
    if (tone === 'good') return 'Good'
    if (tone === 'bad') return 'Bad'
    return 'Neutral'
}

/** One delta's title line, with its detail when the server sent one. */
export function deltaDetailText(delta: BriefDelta): string | null {
    return delta.detail !== null && delta.detail !== '' ? delta.detail : null
}
