import { createTierE2eRuntime } from '@deployer/shared/e2e-harness/runtime'

/**
 * The shared e2e harness, bound to THIS service's root module.
 *
 * The harness is app-agnostic: it lives in `shared` and boots whatever module it is given, so it
 * cannot default to `@/app.module` (that specifier only resolves inside an app). Binding it once
 * here means a spec gets the right graph, and exactly one place names which app these e2e tests
 * exercise.
 */
export const {
    getSharedApiRuntimeContext,
    useDescribeSharedApiRuntime,
    createSharedSetupOrpcClient,
    stopSharedApiRuntime,
} = createTierE2eRuntime({
    rootModuleLoader: async () =>
        (await import('@/app.module')).IdentityServiceModule,
})

export type {
    DescribeSharedRuntimeScope,
    SharedApiRuntimeContext,
    SharedApiRuntimeOptions,
} from '@deployer/shared/e2e-harness/runtime'
