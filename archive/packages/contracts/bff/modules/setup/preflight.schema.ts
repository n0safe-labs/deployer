import z from 'zod/v4'

/**
 * Setup preflight — what the installer node provides, as data.
 *
 * These checks run WHERE the node is, before the wizard's first choice: they
 * are the welcome screen's answer to "can this box host the platform at all?".
 * They are deliberately NOT the boot preflight in
 * `apps/api/shared/src/server/preflight` (database/migrations/redis, run by
 * every app before it may serve): an app that cannot reach Postgres must not
 * also require WireGuard, and setup must be able to report a broken Docker
 * daemon before any app exists.
 *
 * A check that cannot be observed truthfully is `skipped` with the reason.
 * Inventing an `ok` for a port this process cannot inspect is the false
 * success the whole preflight exists to prevent.
 */
export const setupPreflightCheckIdSchema = z.enum([
    'docker',
    'ports',
    'wireguard',
    'memory',
    'disk',
    'already-installed',
])
export type SetupPreflightCheckId = z.infer<
    typeof setupPreflightCheckIdSchema
>

export const setupPreflightOutcomeSchema = z.enum(['ok', 'failed', 'skipped'])
export type SetupPreflightOutcome = z.infer<typeof setupPreflightOutcomeSchema>

export const setupPreflightCheckSchema = z.object({
    id: setupPreflightCheckIdSchema,
    /** One line naming the fact that was checked. */
    label: z.string().min(1),
    outcome: setupPreflightOutcomeSchema,
    /** The observed value, or why the check could not observe one. */
    detail: z.string().min(1),
    /** The exact command/action that fixes a failure. Absent when `ok`. */
    fix: z.string().min(1).optional(),
    /** Whether a failure blocks setup. */
    required: z.boolean(),
})
export type SetupPreflightCheck = z.infer<typeof setupPreflightCheckSchema>

export const setupPreflightReportSchema = z.object({
    /** False while any required check failed. */
    ready: z.boolean(),
    checks: z.array(setupPreflightCheckSchema),
    checkedAt: z.date(),
})
export type SetupPreflightReport = z.infer<typeof setupPreflightReportSchema>

/**
 * The header carrying the claim token the installer printed.
 *
 * The token is not a credential in the auth sense (it proves the caller received
 * the URL printed on the host's console, i.e. owns the box). It is required on
 * the mutating setup procedures once the node has a secret to derive it from.
 */
export const SETUP_CLAIM_HEADER = 'x-setup-claim'
