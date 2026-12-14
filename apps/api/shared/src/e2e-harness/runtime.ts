// Installs `.effect()` on oRPC's procedure builder. An app's `main.ts` does this for the running
// app, but the e2e harness loads the root module directly and never runs `main.ts`, so without this
// import every Effect-based controller fails with `.effect is not a function` (a 500 on each
// request) and no spec could ever make an authorised call to one.
import '@orpc/effect/extensions/effect'
import type { Type } from '@nestjs/common'

import {
    createSharedSetupOrpcClient as createSharedSetupOrpcClientRaw,
    getSharedApiRuntimeContext as getShared,
    stopSharedApiRuntime,
    useDescribeSharedApiRuntime as useDescribeShared,
} from './shared-api-runtime'

import type {
    DescribeSharedRuntimeScope,
    SharedApiRuntimeContext,
    SharedApiRuntimeOptions,
    SharedRuntimeOrpcClientOptions,
} from './shared-api-runtime'

export type TierE2eRuntimeOptions = {
    /** The service's root module: `(await import('@/app.module')).SomeServiceModule`. */
    rootModuleLoader: () => Promise<Type<unknown>>
    /**
     * Options every boot of this app gets, applied AFTER the root module is bound — a tier's
     * fixture plugins (or a runtime override) go here, never in the harness.
     */
    extendOptions?: (
        options: SharedApiRuntimeOptions
    ) => SharedApiRuntimeOptions
}

/**
 * The shared e2e harness, bound to ONE service's root module.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * The harness is app-agnostic (it boots whatever module it is given), so `@/app.module` cannot
 * default: that specifier only resolves inside an app, and repeating the loader in every spec
 * would be a copy per file that silently boots the wrong service the day one drifts. Each tier's
 * `e2e/runtime.ts` used to carry this binding (and the same four delegations) verbatim; it now
 * passes only what is genuinely app-specific.
 */
export function createTierE2eRuntime({
    rootModuleLoader,
    extendOptions,
}: TierE2eRuntimeOptions) {
    function withRootModule(
        options: SharedApiRuntimeOptions = {}
    ): SharedApiRuntimeOptions {
        const bound: SharedApiRuntimeOptions = {
            ...options,
            nest: { ...options.nest, rootModuleLoader },
        }

        return extendOptions ? extendOptions(bound) : bound
    }

    async function getSharedApiRuntimeContext(
        options?: SharedApiRuntimeOptions
    ): Promise<SharedApiRuntimeContext> {
        return getShared(withRootModule(options))
    }

    function useDescribeSharedApiRuntime(
        options: SharedApiRuntimeOptions = {}
    ): DescribeSharedRuntimeScope {
        return useDescribeShared(withRootModule(options))
    }

    /**
     * The setup-surface client, bound to this app's root module.
     *
     * Bound here rather than called directly because it takes the same runtime options the
     * context does — an unbound call would boot a runtime with no root module and now fail.
     */
    async function createSharedSetupOrpcClient(
        options?: SharedRuntimeOrpcClientOptions,
        runtimeOptions?: SharedApiRuntimeOptions
    ) {
        return createSharedSetupOrpcClientRaw(
            options,
            withRootModule(runtimeOptions)
        )
    }

    return {
        getSharedApiRuntimeContext,
        useDescribeSharedApiRuntime,
        createSharedSetupOrpcClient,
        stopSharedApiRuntime,
    }
}

export type {
    DescribeSharedRuntimeScope,
    SharedApiRuntimeContext,
    SharedApiRuntimeOptions,
}
