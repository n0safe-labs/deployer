import { runSyncUnwrapped } from '@n0safe-labs/effect-core'

import { makeLenientEnvironment } from '@deployer/environment'

import type { EnvService } from '@/config/env/env.module'
import { setupEnvSchema } from '@/config/env/env.schema'

/**
 * Build a real `EnvService` for a spec, with the given variables in `process.env`.
 *
 * ── WHY A REAL SERVICE AND NOT A STUB ───────────────────────────────────────
 * Specs that assert on resolved configuration should exercise the actual
 * resolution — the schema's coercion, its defaults, and the subclass's binding
 * to `setupEnvSchema`. A stub returning whatever the test wants would assert
 * nothing about the wiring, which is exactly where a mis-declared variable hides
 * (a missing key is `undefined` at runtime, not a compile error).
 *
 * ── WHY IT SAVES AND RESTORES `process.env` ─────────────────────────────────
 * The environment reads `process.env` at construction (that is the contract — one
 * parse, cached). Tests run in the same process, so a variable left behind would
 * leak into every later spec and make failures depend on file order.
 */
export function makeEnvService(
    overrides: Record<string, string> = {}
): EnvService {
    const saved = new Map<string, string | undefined>()

    for (const [key, value] of Object.entries(overrides)) {
        saved.set(key, process.env[key])
        process.env[key] = value
    }

    const service: EnvService = runSyncUnwrapped(
        makeLenientEnvironment(setupEnvSchema)
    )

    // Restore immediately: the service has already parsed and cached its values,
    // so holding the process env mutated for the test's duration would only create
    // cross-spec leakage without changing what the service returns.
    for (const [key, value] of saved) {
        // The key is the dynamic half by definition: these are arbitrary env
        // overrides saved a few lines above, restored verbatim.
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
    }

    return service
}
