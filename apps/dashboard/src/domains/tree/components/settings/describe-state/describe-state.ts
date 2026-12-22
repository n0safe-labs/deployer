/**
 * The one place the state of a setting becomes words. Pure: no React, no tree. The row builds the
 * facts, this turns them into the marker (a glyph, a 2px rule and a word) and one quiet sentence.
 * Copy rules: sentence case, say what happens then who decided, name the group, present tense.
 */

export type StateKind =
    'inherited' | 'own' | 'locked-here' | 'locked-above' | 'unset'

/** The shape of the marker. A shape, never colour alone: each one also has a word. */
export type StateGlyph = 'ring' | 'dot' | 'square' | 'lock' | 'dash'

/** The 2px rule at the row's left edge: none, the container green, or ink. */
export type StateRule = 'none' | 'live' | 'ink'

export interface StateFacts {
    /** This node has its own value (for the lens in use). */
    setHere: boolean
    /** That value locks the setting for everything below. */
    enforcedHere: boolean
    /** Name of the group above that locks it, if one does. */
    lockedBy: string | null
    /** Name of the level whose value wins, when it is not this node. */
    from: string | null
    /** Some level sets a value (the platform default does not count). */
    hasValue: boolean
    hasDefault: boolean
    /** For a list or map that adds up: what each other level contributes, root first. */
    adds: { from: string; text: string }[] | null
    /** What this node itself contributes, as words, for a list or map. */
    ownText: string | null
    /** The environment the page is looking at, in lower case ("staging"), or null for everywhere. */
    lens: string | null
    /** Under a lens: this node has a value scoped to that environment. */
    lensScoped: boolean
    /** Why the setting cannot be changed here (a precondition), as a sentence. */
    reason: string | null
    isGroup: boolean
    /** The groups that narrow this key above, when any, as a sentence. */
    narrowedBy?: string | null
    /** A stored value outside the allow policy, as a sentence. */
    violation?: string | null
}

export interface DescribedState {
    kind: StateKind
    glyph: StateGlyph
    rule: StateRule
    /** The word beside the glyph: "Set here", "From Acme", "Locked by Acme". */
    word: string
    /** One quiet sentence under it, or null when the word says it all. */
    detail: string | null
    /** Word and detail as one string, for assistive tech. */
    announce: string
}

const upperFirst = (text: string): string =>
    text === '' ? text : `${text.charAt(0).toUpperCase()}${text.slice(1)}`

export function describeState(facts: StateFacts): DescribedState {
    const node = facts.isGroup ? 'group' : 'service'
    let kind: StateKind
    let word: string
    let detail: string | null = null

    if (facts.lockedBy !== null) {
        kind = 'locked-above'
        word = `Locked by ${facts.lockedBy}`
        detail = `Only ${facts.lockedBy} can change it.`
    } else if (facts.setHere && facts.enforcedHere) {
        kind = 'locked-here'
        word = 'Locked here'
        detail = 'Locked for everything below.'
    } else if (facts.setHere) {
        kind = 'own'
        word = 'Set here'
    } else if (facts.hasValue) {
        kind = 'inherited'
        word = facts.from === null ? 'Inherited' : `From ${facts.from}`
    } else if (facts.hasDefault) {
        kind = 'inherited'
        word = 'Platform default'
        detail = 'Change it here to set your own.'
    } else {
        kind = 'unset'
        word = 'Not set'
    }

    if (
        facts.adds !== null &&
        facts.adds.length > 0 &&
        kind !== 'locked-above'
    ) {
        const parts = facts.adds
            .map((part) => `${part.from}: ${part.text}`)
            .join('; ')
        const own =
            facts.setHere && facts.ownText !== null
                ? ` This ${node} adds ${facts.ownText}.`
                : ''
        detail = `Adds up with ${parts}.${own}`
    }

    if (facts.lens !== null && kind !== 'locked-above' && kind !== 'unset') {
        const lead = facts.lensScoped
            ? `Applies to ${facts.lens} only.`
            : `${upperFirst(facts.lens)} follows everywhere.`
        detail = detail === null ? lead : `${lead} ${detail}`
    }

    if (
        facts.narrowedBy !== undefined &&
        facts.narrowedBy !== null &&
        facts.narrowedBy !== ''
    ) {
        const limit = `Choices are limited by ${facts.narrowedBy}.`
        detail = detail === null ? limit : `${detail} ${limit}`
    }

    if (
        facts.violation !== undefined &&
        facts.violation !== null &&
        facts.violation !== ''
    )
        detail =
            detail === null ? facts.violation : `${detail} ${facts.violation}`

    if (facts.reason !== null && kind !== 'locked-above') detail = facts.reason

    const glyph: StateGlyph =
        kind === 'inherited'
            ? 'ring'
            : kind === 'own'
              ? 'dot'
              : kind === 'locked-here'
                ? 'square'
                : kind === 'locked-above'
                  ? 'lock'
                  : 'dash'
    const rule: StateRule =
        kind === 'own'
            ? 'live'
            : kind === 'locked-here' || kind === 'locked-above'
              ? 'ink'
              : 'none'
    return {
        kind,
        glyph,
        rule,
        word,
        detail,
        announce: detail === null ? word : `${word}. ${detail}`,
    }
}
