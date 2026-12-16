import type { AlertEvaluatorCredentialStatus } from '@deployer/bff-contracts/modules/alerts'
import type { AlertEvaluatorNotChecked } from '@deployer/schema/global/platform/alert-evaluator'

export const ALERT_EVALUATOR_CREDENTIAL_ENV =
    'OBSERVABILITY_BACKGROUND_API_KEY' as const
export const ALERT_EVALUATOR_CREDENTIAL_MANUAL_PATH =
    'scripts/provision-observability-key.ts' as const

export const ALERT_EVALUATOR_CREDENTIAL_MISSING_REASON = `${ALERT_EVALUATOR_CREDENTIAL_ENV} is not set: the alert evaluator has no background identity, so platform-derived alert sources are notChecked (never healthy/checked). Configure it manually with ${ALERT_EVALUATOR_CREDENTIAL_MANUAL_PATH} or set ${ALERT_EVALUATOR_CREDENTIAL_ENV} on the BFF.`

export type CredentialStatusInput = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: Date
}

/**
 * Honest presence check for the operator-provisioned background credential.
 *
 * Missing/blank is `notChecked` with the named dependency + manual path, never
 * a fabricated healthy/configured state. Present is `configured` (the variable
 * exists) — it is still not a claim that every service accepted the key.
 */
export function alertEvaluatorCredentialStatusOf(
    input: CredentialStatusInput = {}
): AlertEvaluatorCredentialStatus {
    const env = input.env ?? process.env
    const raw = env[ALERT_EVALUATOR_CREDENTIAL_ENV]
    const present = typeof raw === 'string' && raw.trim() !== ''
    const checkedAt = (input.now ?? new Date()).toISOString()
    if (present) {
        return {
            status: 'configured',
            envVar: ALERT_EVALUATOR_CREDENTIAL_ENV,
            checked: true,
            reason: null,
            manualPath: ALERT_EVALUATOR_CREDENTIAL_MANUAL_PATH,
            checkedAt,
        }
    }
    return {
        status: 'notChecked',
        envVar: ALERT_EVALUATOR_CREDENTIAL_ENV,
        checked: false,
        reason: ALERT_EVALUATOR_CREDENTIAL_MISSING_REASON,
        manualPath: ALERT_EVALUATOR_CREDENTIAL_MANUAL_PATH,
        checkedAt,
    }
}

/** The structured notChecked entry a missing background credential contributes. */
export function alertEvaluatorCredentialNotChecked(
    credential: AlertEvaluatorCredentialStatus
): AlertEvaluatorNotChecked | null {
    if (credential.status === 'configured') return null
    return {
        source: credential.envVar,
        reason: credential.reason ?? ALERT_EVALUATOR_CREDENTIAL_MISSING_REASON,
        ruleId: null,
        conditionId: null,
        subjectKey: 'platform',
        kind: null,
    }
}
