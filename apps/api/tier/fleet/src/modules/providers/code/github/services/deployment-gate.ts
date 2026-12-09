/**
 * The webhook gate (DEPLOY-098): what makes a verified event NOT worth dispatching.
 *
 * Pure functions only — the controller applies them before it hands the event to the
 * dispatch/relay path, so a skipped event never reaches a deployment decision.
 *
 * `changedFilesFromPush` lives in `@deployer/contracts-entities` alongside the watch
 * paths that evaluate it (PROJ-046): the fleet gate and the runtime push trigger must
 * read the same file list.
 */

/** Markers that ask for no deployment, in a PR title or a commit message. */
export const SKIP_MARKERS = ['[skip deploy]', '[skip ci]'] as const

/**
 * The marker that asks to skip, or `null`. Case-insensitive and safe on the
 * `null`/`undefined` fields GitHub omits (a push without a head commit).
 */
export function skipMarker(
    ...texts: readonly (string | null | undefined)[]
): string | null {
    for (const text of texts) {
        if (!text) continue
        const lower = text.toLowerCase()
        const marker = SKIP_MARKERS.find((candidate) =>
            lower.includes(candidate)
        )
        if (marker) return marker
    }
    return null
}

/** `refs/heads/main` → `main`; `refs/tags/v1` → `v1`. */
export function shortRef(ref: string): string {
    return ref.replace(/^refs\/(heads|tags)\//, '')
}

/** `refs/tags/v1` is a tag publication, not a branch push. */
export function isTagRef(ref: string): boolean {
    return ref.startsWith('refs/tags/')
}
