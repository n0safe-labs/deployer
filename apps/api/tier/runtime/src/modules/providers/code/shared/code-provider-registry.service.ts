import { Context, Effect } from 'effect'

import type { DeploymentSourceCheckoutContext } from '@deployer/contracts-entities'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import type { CodeProviderShape } from './code-provider.interface'
import type { RuntimeInvalid } from '../../../../core/runtime.errors'

export type CodeProviderRegistryShape = ServiceLifecycleShape & {
    /** Registered provider types (e.g. ["github", "upload", "custom"]). */
    readonly listProviderTypes: () => Effect.Effect<string[]>
    /** The adapter for a source type, or null when unsupported. */
    readonly getProvider: (
        sourceType: string
    ) => Effect.Effect<CodeProviderShape | null>
    /** Shared dispatch: null when no provider handles the source type. */
    readonly resolveSourceCheckout: (
        input: DeploymentTriggerInput
    ) => Effect.Effect<DeploymentSourceCheckoutContext | null, RuntimeInvalid>
}

/**
 * The registry over the collected providers; a later provider of the same type overwrites (and logs it).
 *
 * The collection is constructor state: the module builds it once from its provider tags and a spec passes its own.
 */
export class CodeProviderRegistryImpl implements CodeProviderRegistryShape {
    private readonly providersByType = new Map<string, CodeProviderShape>()
    private readonly overwritten: string[] = []

    constructor(providers: readonly CodeProviderShape[]) {
        for (const provider of providers) {
            const key = provider.sourceType.toLowerCase()
            if (this.providersByType.has(key)) this.overwritten.push(key)
            this.providersByType.set(key, provider)
        }
    }

    listProviderTypes(): ReturnType<
        CodeProviderRegistryShape['listProviderTypes']
    > {
        return Effect.sync(() => [...this.providersByType.keys()])
    }

    getProvider(
        sourceType: string
    ): ReturnType<CodeProviderRegistryShape['getProvider']> {
        return Effect.sync(
            () => this.providersByType.get(sourceType.toLowerCase()) ?? null
        )
    }

    resolveSourceCheckout(
        input: DeploymentTriggerInput
    ): ReturnType<CodeProviderRegistryShape['resolveSourceCheckout']> {
        return Effect.flatMap(
            this.getProvider(input.source?.sourceType ?? ''),
            (provider) =>
                provider
                    ? provider.resolveSourceCheckout(input)
                    : Effect.succeed(null)
        )
    }

    onModuleInit(): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            for (const key of this.overwritten) {
                yield* Effect.logWarning(
                    `CodeProvider '${key}' registered twice, the last one wins`
                )
            }
            yield* Effect.logInfo(
                `Code provider registry initialized: ${[...this.providersByType.keys()].join(', ')}`
            )
        })
    }
}

export class CodeProviderRegistry extends Context.Service<
    CodeProviderRegistry,
    CodeProviderRegistryShape
>()('runtime/CodeProviderRegistry') {
    static readonly live = CodeProviderRegistryImpl
}
