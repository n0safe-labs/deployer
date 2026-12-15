import { Context } from 'effect'

import type { ApiEnv } from '@deployer/env'
import type { EnvService } from '@deployer/shared/config/env/env.module'

import type { AiEnvSource } from './ai.config'

/**
 * The environment reader the AI service may yield.
 *
 * `EnvService` is an ordinary Nest provider, so it cannot be a `yield*` target.
 * This tag names the one member used; the module binds it to `EnvService` with
 * `useExisting`, exactly like `email.ports.ts`, so business code never reads
 * the process environment.
 */
export class AiEnvPort extends Context.Service<
    AiEnvPort,
    Pick<EnvService, 'get'>
>()('bff/AiEnvPort') {}

/**
 * Widen the typed environment to the resolver's narrow read.
 *
 * The API contract types `get` by the schema's keys; the AI resolver takes a
 * `string` key because a deployment can be configured with a key the schema has
 * not learned yet (it then reads as absent and the resolver reports
 * `AI_NOT_CONFIGURED`, which is the honest answer). Values are stringified
 * because environment variables are strings by definition.
 */
export function envSourceOf(env: Pick<EnvService, 'get'>): AiEnvSource {
    return {
        get: (key) => {
            const value: unknown = env.get(key as keyof ApiEnv)
            if (typeof value === 'string') return value
            if (typeof value === 'number' || typeof value === 'boolean')
                return String(value)
            return undefined
        },
    }
}
