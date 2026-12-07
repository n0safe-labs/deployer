import z from 'zod/v4'

/**
 * FEAT-046: a service-owned FILE OVERLAY applied to the build checkout before
 * the builder runs. The record is deliberately tiny — a relative path and text
 * content. It is never executable and it may only add or replace a file inside
 * the context; the build-side applier resolves the path against the checkout,
 * refuses symlink escapes and refuses to overwrite a directory.
 *
 * The bounds live here so the API contract, the project write path and the
 * runtime deploy path all enforce the same numbers. Content never appears in an
 * issue message: a validation error names the path and the rule only.
 */

/** A service carries a handful of overlays, not a source tree. */
export const SERVICE_PATCH_MAX_COUNT = 50

/** One file is bounded so a patch cannot become an arbitrary blob. */
export const SERVICE_PATCH_MAX_BYTES = 256 * 1024

/** The whole overlay must stay small enough to travel with a plan. */
export const SERVICE_PATCH_TOTAL_MAX_BYTES = 1024 * 1024

/** A path is a repository-relative file name, not a paragraph. */
export const SERVICE_PATCH_MAX_PATH_LENGTH = 1024

const DRIVE_LETTER = /^[A-Za-z]:/

const utf8Bytes = (value: string): number =>
    new TextEncoder().encode(value).length

/** POSIX normalization for a path whose `..` segments were already refused. */
function normalizePatchPath(candidate: string): string {
    const segments: string[] = []
    for (const segment of candidate.split('/')) {
        if (segment === '' || segment === '.') continue
        segments.push(segment)
    }
    return segments.join('/')
}

/**
 * Why a patch path cannot be applied. Returns a sentence fragment so callers
 * can prefix it with the path; `null` means the path is safe.
 *
 * The contract refuses the ambiguous forms up front; the applier repeats the
 * checks because a queue payload or a legacy row is re-validated at build time.
 */
export function servicePatchPathIssue(candidate: string): string | null {
    if (candidate.trim().length === 0) {
        return 'must not be empty'
    }
    if (candidate.length > SERVICE_PATCH_MAX_PATH_LENGTH) {
        return `must be at most ${String(SERVICE_PATCH_MAX_PATH_LENGTH)} characters`
    }
    if (/[\0\r\n]/.test(candidate)) {
        return 'must not contain a NUL or a line break'
    }
    if (candidate.includes('\\')) {
        return 'must use "/" separators and must not contain "\\"'
    }
    if (candidate.startsWith('/')) {
        return 'must be relative to the build context'
    }
    if (DRIVE_LETTER.test(candidate)) {
        return 'must not start with a drive letter'
    }
    const segments = candidate.split('/')
    if (segments.includes('..')) {
        return 'must not contain a ".." segment'
    }
    if (segments.includes('')) {
        return 'must not contain an empty segment'
    }
    if (segments[segments.length - 1] === '.') {
        return 'must name a file, not a directory'
    }
    const normalized = normalizePatchPath(candidate)
    if (normalized.length === 0 || normalized.startsWith('../')) {
        return 'must resolve inside the build context'
    }
    return null
}

/** A cross-entry issue. Paths and rules only — never the content. */
export type ServicePatchIssue = {
    readonly field: 'patches'
    readonly message: string
}

/**
 * Cross-entry rules: duplicate paths (normalized, so `a/./b` and `a/b` are the
 * same file) and the service-wide byte budget. Per-file bounds are enforced by
 * the field schema; these are the rules a single field cannot express.
 */
export function servicePatchIssues(
    patches: readonly { readonly path: string; readonly content: string }[]
): ServicePatchIssue[] {
    const issues: ServicePatchIssue[] = []
    const seen = new Map<string, string>()
    let total = 0

    for (const patch of patches) {
        total += utf8Bytes(patch.content)
        const normalized = normalizePatchPath(patch.path)
        const first = seen.get(normalized)
        if (first !== undefined) {
            issues.push({
                field: 'patches',
                message: `patch path '${patch.path}' is applied twice (also as '${first}')`,
            })
        } else {
            seen.set(normalized, patch.path)
        }
    }

    if (total > SERVICE_PATCH_TOTAL_MAX_BYTES) {
        issues.push({
            field: 'patches',
            message: `patch content totals ${String(total)} bytes, over the ${String(SERVICE_PATCH_TOTAL_MAX_BYTES)} byte service limit`,
        })
    }

    return issues
}

export const servicePatchPathSchema = z
    .string()
    .superRefine((candidate, ctx) => {
        const issue = servicePatchPathIssue(candidate)
        if (issue !== null) {
            ctx.addIssue({
                code: 'custom',
                message: `patch path '${candidate}' ${issue}`,
            })
        }
    })

export const servicePatchSchema = z
    .object({
        /** Relative path inside the checkout; `/` separators only. */
        path: servicePatchPathSchema,
        /** UTF-8 text; an empty string creates an empty file. */
        content: z
            .string()
            .refine(
                (content) => utf8Bytes(content) <= SERVICE_PATCH_MAX_BYTES,
                `patch content exceeds ${String(SERVICE_PATCH_MAX_BYTES)} bytes`
            ),
    })
    .strict()

/** The stored/read list of patches of a service. */
export const servicePatchesSchema = z
    .array(servicePatchSchema)
    .max(
        SERVICE_PATCH_MAX_COUNT,
        `at most ${String(SERVICE_PATCH_MAX_COUNT)} patches are allowed per service`
    )
    .superRefine((patches, ctx) => {
        for (const issue of servicePatchIssues(patches)) {
            ctx.addIssue({ code: 'custom', message: issue.message })
        }
    })

/** The create/update input list; the same bounds as the stored shape. */
export const servicePatchesInputSchema = servicePatchesSchema

export type ServicePatch = z.infer<typeof servicePatchSchema>
