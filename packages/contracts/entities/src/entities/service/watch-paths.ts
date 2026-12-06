import z from 'zod/v4'

/**
 * DEPLOY-041 / PROJ-046: the monorepo watch list of a service.
 *
 * A push deploys a service only when one of the paths it changed matches a
 * pattern here; an empty list means "every push to the tracked branch deploys
 * it", which is the pre-watch-path behaviour and stays the default.
 *
 * The syntax is the one the deployment-rule engine already uses (`DEPLOY-098`):
 * `*` inside one path segment, `**` as a whole segment, everything else
 * literal. Rejecting the rest at the write boundary is deliberate — a pattern
 * the matcher cannot honour would silently never match, which reads as "this
 * path does not deploy" while the operator believes it does.
 */

/** Bounded so one service cannot turn the webhook into a glob sweep. */
export const WATCH_PATHS_MAX_PATTERNS = 50
const WATCH_PATH_MAX_LENGTH = 256

function hasControlCharacter(value: string): boolean {
    for (const char of value) {
        const code = char.codePointAt(0) ?? 0
        if (code < 0x20 || code === 0x7f) return true
    }
    return false
}

/** Why a pattern cannot be evaluated, or `null` when it can. */
export function watchPathSyntaxIssue(pattern: string): string | null {
    if (pattern.length === 0) return 'must not be empty'
    if (pattern.length > WATCH_PATH_MAX_LENGTH) {
        return `must be at most ${String(WATCH_PATH_MAX_LENGTH)} characters`
    }
    if (pattern.startsWith('/')) {
        return 'must be relative to the repository root (no leading "/")'
    }
    if (pattern.includes('\\')) {
        return 'must use "/" as the path separator'
    }
    if (hasControlCharacter(pattern)) {
        return 'must not contain control characters'
    }
    if (/[?[\]{}]/.test(pattern)) {
        return 'supports only "*", "**" and literal path segments'
    }
    for (const segment of pattern.split('/')) {
        if (segment.length === 0)
            return 'must not contain an empty segment ("//")'
        if (segment === '.' || segment === '..') {
            return 'must not contain "." or ".." segments'
        }
        if (segment !== '**' && segment.includes('**')) {
            return '"**" must be a whole path segment'
        }
    }
    return null
}

/**
 * One watched glob. The refinement is what the create/update write path runs
 * (`providerConfigIssues`), so an unevaluable pattern is refused at save time.
 */
export const watchPathGlobSchema = z
    .string()
    .min(1)
    .max(WATCH_PATH_MAX_LENGTH)
    .superRefine((pattern, ctx) => {
        const issue = watchPathSyntaxIssue(pattern)
        if (issue !== null) {
            ctx.addIssue({ code: 'custom', message: issue })
        }
    })

export const watchPathsSchema = z
    .array(watchPathGlobSchema)
    .max(WATCH_PATHS_MAX_PATTERNS)
    .optional()

/** The per-commit file lists GitHub puts on a `push` event. */
export type PushCommitFiles = {
    added?: readonly string[]
    modified?: readonly string[]
    removed?: readonly string[]
}

/**
 * Every file a push touched. GitHub sends the per-commit diff lists on the
 * event, so watch paths are evaluated without a second API call.
 */
export function changedFilesFromPush(
    payload: { commits?: readonly PushCommitFiles[] } | null | undefined
): string[] {
    const files = new Set<string>()
    for (const commit of payload?.commits ?? []) {
        for (const file of commit.added ?? []) files.add(file)
        for (const file of commit.modified ?? []) files.add(file)
        for (const file of commit.removed ?? []) files.add(file)
    }
    return [...files]
}

/**
 * `pattern` against one repository-relative path. `*` (alone or inside a
 * segment, e.g. `*.ts`) matches within ONE segment; `**` is the only token that
 * spans segments.
 */
export function matchesWatchPath(pattern: string, filePath: string): boolean {
    const tokens = pattern.split('/')
    const parts = filePath.split('/')
    // dp(i, j) = tokens[i..] matches parts[j..]; a `**` either ends here or eats
    // one more segment, everything else consumes exactly one. Flat and explicit
    // so `noUncheckedIndexedAccess` has nothing to complain about.
    const columns = parts.length + 1
    const dp = new Uint8Array((tokens.length + 1) * columns)
    const get = (i: number, j: number): boolean => dp[i * columns + j] === 1
    const set = (i: number, j: number, value: boolean): void => {
        dp[i * columns + j] = value ? 1 : 0
    }
    set(tokens.length, parts.length, true)
    for (let i = tokens.length - 1; i >= 0; i -= 1) {
        const token = tokens[i]
        for (let j = parts.length; j >= 0; j -= 1) {
            if (token === '**') {
                set(i, j, get(i + 1, j) || (j < parts.length && get(i, j + 1)))
                continue
            }
            if (j === parts.length) continue
            const part = parts[j]
            const segmentOk =
                token === part ||
                (token !== undefined &&
                    part !== undefined &&
                    token.includes('*') &&
                    segmentMatch(token, part))
            set(i, j, segmentOk && get(i + 1, j + 1))
        }
    }
    return get(0, 0)
}

function segmentMatch(pattern: string, segment: string): boolean {
    const regex = new RegExp(
        `^${pattern.split('*').map(escapeRegex).join('.*')}$`
    )
    return regex.test(segment)
}

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Whether a push may deploy the service.
 *
 * True when no watch list is configured, and when the push names no files at
 * all (a truncated or force-push payload): "we cannot prove this push is
 * unrelated" must not silently drop a deployment.
 */
export function watchPathsMatch(
    watchPaths: readonly string[] | null | undefined,
    changedFiles: readonly string[]
): boolean {
    if (!watchPaths || watchPaths.length === 0) return true
    if (changedFiles.length === 0) return true
    return changedFiles.some((file) =>
        watchPaths.some((pattern) => matchesWatchPath(pattern, file))
    )
}
