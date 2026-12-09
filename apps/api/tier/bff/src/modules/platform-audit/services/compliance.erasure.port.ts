import { Context, type Effect } from 'effect'

import type { ErasureRedaction } from '../domain/compliance.dsar'

/**
 * Executes an ALLOWED erasure in the identity service (`B07`).
 *
 * ── WHY THIS IS AN INTERFACE ONLY IN PHASE A ────────────────────────────────
 * The real erasure writes identity-owned tables (user, sessions, API keys,
 * passkeys) and must go through the identity service's own rules. The BFF must
 * not delete those rows directly. Phase B binds this tag to the identity SDK
 * call; until then `ComplianceService` looks the port up with
 * `Effect.serviceOption` and records `failed` — never `completed` — when it is
 * absent. "The port is not wired" and "the delete happened" must not look the
 * same in a DSAR log.
 *
 * ── WHY THE OUTCOME NAMES WHAT WAS APPLIED ──────────────────────────────────
 * The service persists the plan it asked for AND the steps the port reports it
 * applied. A port that skipped a table is visible in the artifact instead of
 * being inferred from silence.
 */
export type DsarErasurePortInput = {
    readonly subjectUserId: string
    readonly subjectEmail: string
    readonly requestedBy: string
    readonly organizationId: string | null
}

export type DsarErasurePortOutcome = {
    /** The redactions the implementation actually applied, by table. */
    readonly applied: readonly ErasureRedaction[]
    /** The instant the implementation finished; ISO string or Date. */
    readonly erasedAt: Date | string
}

export type DsarErasurePortShape = {
    readonly erase: (
        input: DsarErasurePortInput
    ) => Effect.Effect<DsarErasurePortOutcome, unknown>
}

export class DsarErasurePort extends Context.Service<
    DsarErasurePort,
    DsarErasurePortShape
>()('bff/DsarErasurePort') {}
