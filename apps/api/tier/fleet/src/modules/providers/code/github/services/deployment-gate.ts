/**
 * The webhook gate (DEPLOY-098): what makes a verified event NOT worth dispatching.
 *
 * Pure functions only — the controller applies them before it hands the event to the
 * dispatch/relay path, so a skipped event never reaches a deployment decision.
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

type PushPayloadLike = {
    commits?: readonly {
        added?: readonly string[]
        modified?: readonly string[]
        removed?: readonly string[]
    }[]
}

/**
 * Every file a push touched. GitHub sends the per-commit diff lists on the event,
 * so watch paths are evaluated without a second API call.
 */
export function changedFilesFromPush(payload: PushPayloadLike): string[] {
    const files = new Set<string>()
    for (const commit of payload.commits ?? []) {
        for (const file of commit.added ?? []) files.add(file)
        for (const file of commit.modified ?? []) files.add(file)
        for (const file of commit.removed ?? []) files.add(file)
    }
    return [...files]
}
