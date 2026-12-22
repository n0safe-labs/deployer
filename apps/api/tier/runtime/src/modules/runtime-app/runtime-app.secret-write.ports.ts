import { Context, Effect } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

export type RuntimeStepUpProofAction = 'secret.bind' | 'secret.write'

export type RuntimeStepUpProofVerifyInput = {
    readonly proof: string
    readonly action: RuntimeStepUpProofAction
    readonly resourceRef: string
}

export type RuntimeStepUpProofVerifyResult =
    { readonly ok: true } | { readonly ok: false; readonly reason: string }

export class RuntimeStepUpProofVerifierUnavailableError extends Error {
    readonly code = 'WORKLOAD_STEP_UP_UNAVAILABLE' as const
    readonly reason: string

    constructor(reason = 'workload_step_up_unavailable') {
        super('Workload step-up proof verifier is unavailable')
        this.name = 'RuntimeStepUpProofVerifierUnavailableError'
        this.reason = reason
    }
}

/**
 * Port for validating workload step-up proofs. H03 feature 3 supplies the
 * live implementation; absent the port a step-up-required grant refuses with
 * a typed 412 naming the `workload-step-up` dependency and manual path.
 */
export type RuntimeStepUpProofVerifierPortShape = {
    readonly verify: (
        claims: WorkloadAssertionClaims,
        input: RuntimeStepUpProofVerifyInput
    ) => Effect.Effect<
        RuntimeStepUpProofVerifyResult,
        RuntimeStepUpProofVerifierUnavailableError
    >
}

export class RuntimeStepUpProofVerifierPort extends Context.Service<
    RuntimeStepUpProofVerifierPort,
    RuntimeStepUpProofVerifierPortShape
>()('runtime/RuntimeStepUpProofVerifierPort') {}
