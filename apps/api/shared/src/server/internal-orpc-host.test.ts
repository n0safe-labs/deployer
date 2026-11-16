import { describe, expect, it } from 'vitest'

import { createInternalOrpcModule } from './mesh-orpc-host'

/** The provider `ORPCModule.forRootAsync` created, read without a Nest application. */
function rootProvider(module: ReturnType<typeof createInternalOrpcModule>) {
    const provider = module.providers?.find(
        (candidate) =>
            typeof candidate === 'object' && 'useFactory' in candidate
    )
    if (provider === undefined || !('useFactory' in provider)) {
        throw new Error('the host registered no async factory')
    }
    return provider
}

describe('createInternalOrpcModule', () => {
    /**
     * The regression this host exists for: the orchestrator imports no AuthModule
     * and no DatabaseModule, so an injected `AuthCoreService` makes its whole graph
     * unresolvable — and the orchestrator is the thing that decides whether auth is
     * even reachable yet.
     */
    it('injects nothing unless the caller adds a context', () => {
        expect(rootProvider(createInternalOrpcModule()).inject).toEqual([])
    })
})
