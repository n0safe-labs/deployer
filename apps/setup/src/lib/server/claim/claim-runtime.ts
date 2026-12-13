import { readSetupEnv, type SetupEnv } from '../../env'

import {
    CLAIM_TTL_MS,
    generateClaimToken,
    isUsableClaimToken,
    type ClaimState,
} from './claim'

/**
 * The process-wide claim: the token, whether this process minted it, its deadline, and the run's
 * state.
 *
 * Kept on `globalThis` because Next bundles `instrumentation.ts` (which logs the claim URL),
 * `proxy.ts` (which enforces it) and the Route Handlers (which retire it) separately, and a module
 * variable would give each of them its own token. The same value must guard the requests AND
 * appear in the logged claim URL.
 */
export interface ClaimRuntime {
    token: string
    /** Minted by this process, so the log line is the only place the operator can get it. */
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
