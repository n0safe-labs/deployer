import { runSyncUnwrapped } from '@n0safe-labs/effect-core'

import { apiEnvSchema } from '@deployer/env'
import { makeLenientEnvironment } from '@deployer/environment'
import type { EnvService } from '@deployer/shared/config/env/env.module'

/**
 * Build a real `EnvService` for a spec, with the given variables in `process.env`.
 *
 * Same contract as the setup app's helper: the schema's coercion and defaults are
 * exercised for real, and `process.env` is restored before the test runs so one
 * spec cannot leak a value into the next.
 */
export function testEnvService(
    overrides: Record<string, string> = {}
): EnvService {
    const saved = new Map<string, string | undefined>()

    for (const [key, value] of Object.entries(overrides)) {
        saved.set(key, process.env[key])
        process.env[key] = value
    }

    const service: EnvService = runSyncUnwrapped(
        makeLenientEnvironment(apiEnvSchema)
    )

    for (const [key, value] of saved) {
        // The key is the dynamic half by definition: these are arbitrary env
        // overrides saved a few lines above, restored verbatim.
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
    }

    return service
}
    