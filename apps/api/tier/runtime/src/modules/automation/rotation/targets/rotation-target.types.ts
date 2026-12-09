import type { RotationTarget } from '../rotation.rules'

/**
 * What one adapter attempt answers.
 *
 * `succeeded` means the credential was REALLY rotated and the owner persisted
 * it. `unsupported` is terminal: the policy leaves the retry loop. `failed` is
 * retryable on the engine's bounded backoff. None of these carries a secret
 * except `credential`, which the engine seals into the lease and never logs.
 */
export type RotationTargetResult =
    | {
          readonly status: 'succeeded'
          /** Safe adapter facts for the run detail: ids, engine, key name, timestamps. */
          readonly detail: Record<string, unknown>
          /** Only an API-key rotation returns material: its owner cannot return it twice. */
          readonly credential?: string
      }
    | { readonly status: 'unsupported'; readonly reason: string }
    | { readonly status: 'failed'; readonly reason: string }

/** Context every adapter gets: the target ids, the policy and the run that is asking. */
export type RotationAttemptContext = {
    readonly target: RotationTarget
    readonly policyId: string
    readonly policyName: string
    readonly organizationId: string
    readonly runId: string
}

/** A bounded, credential-free sentence from any thrown value. */
export function rotationReason(cause: unknown): string {
    if (cause instanceof Error) return cause.message.slice(0, 500)
    if (typeof cause === 'string') return cause.slice(0, 500)
    return 'the rotation call failed'
}
