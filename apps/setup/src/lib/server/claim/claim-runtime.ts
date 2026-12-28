import { readSetupEnv, type SetupEnv } from '../../env'

import {
    CLAIM_TTL_MS,
    generateClaimToken,
    isTriggerPath,
    isUsableClaimToken,
    markTriggerOutcome,
    type ClaimState,
} from './claim'

/**
 * The process-wide claim: the token, whether this process minted it, its deadline, and the run's
 * state.
 *
 * Kept on `globalThis` because Next bundles `instrumentation.ts` (which logs the masked claim URL),
 * `proxy.ts` (which enforces it) and the Route Handlers (which retire it) separately, and a module
 * variable would give each of them its own token. The same value must guard the requests; the
 * logged URL masks the token and the token itself is never logged.
 */
export interface ClaimRuntime {
    token: string
    /**
     * Minted in-memory by this process when `SETUP_CLAIM_TOKEN` is unset. Its value is never
     * logged, so the claim URL is not redeemable unless `SETUP_CLAIM_TOKEN` is configured (the
     * dev compose stack supplies a dev-only default).
     */
    generated: boolean
    /** Absolute deadline for the claim link, logged so the window is auditable. */
    expiresAt: number
    state: ClaimState
}

const KEY = Symbol.for('deployer.setup.claim-runtime')

interface Holder {
    [KEY]?: ClaimRuntime
}

export function createClaimRuntime(
    env: Pick<SetupEnv, 'SETUP_CLAIM_TOKEN'>,
    now: number = Date.now()
): ClaimRuntime {
    const supplied = env.SETUP_CLAIM_TOKEN
    const usable = isUsableClaimToken(supplied)
    return {
        token: usable ? supplied : generateClaimToken(),
        generated: !usable,
        expiresAt: now + CLAIM_TTL_MS,
        state: { completed: false, exchanged: false },
    }
}

export function getClaimRuntime(): ClaimRuntime {
    const holder = globalThis as Holder
    const existing = holder[KEY]
    if (existing !== undefined) return existing
    const created = createClaimRuntime(readSetupEnv())
    holder[KEY] = created
    return created
}

/** Record a `/setup/trigger` result and log the lifecycle without ever logging the token. */
export function recordTriggerOutcome(
    pathname: string,
    status: number,
    runtime: ClaimRuntime
): void {
    if (!isTriggerPath(pathname)) return
    const newlyCompleted = markTriggerOutcome(pathname, status, runtime.state)
    if (status < 400) {
        console.info(
            `[setup] trigger succeeded path=${pathname} status=${status} claimLinkRetired=${String(newlyCompleted)}`
        )
        return
    }
    console.warn(`[setup] trigger failed path=${pathname} status=${status}`)
}
