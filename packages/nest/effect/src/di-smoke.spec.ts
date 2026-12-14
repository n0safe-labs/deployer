import { Injectable } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { Context } from 'effect'
import { describe, expect, it } from 'vitest'

import { createModuleContext } from './create-module-context/create-module-context'
import { EffectRuntimeModule } from './effect-runtime.module'
import { assertEveryProviderResolves } from './testing'

/**
 * The DI smoke test (`EFF-085`, `EFF-084`): a real module graph resolves, and the `PushService` bug — a provider with
 * constructor parameters and no `@Injectable()` — is reported instead of shipping as an instance with `undefined`
 * dependencies. A service root adds one case: compile its `AppModule` and expect no failures.
 */

class Receiver extends Context.Service<Receiver, { readonly id: number }>()(
    'di/Receiver'
) {}

class Dependency {
    readonly value = 'dep'
}

/** The bug: constructor parameters, but no decorator, so Nest sees none of them. */
class Undecorated {
    constructor(readonly dependency: Dependency) {}
}

@Injectable()
class Decorated {
    constructor(readonly dependency: Dependency) {}
}

describe('assertEveryProviderResolves', () => {
    it('resolves every provider of a real Effect module graph', async () => {
        const Owner = createModuleContext({
            providers: [{ provide: Receiver, useValue: { id: 1 } }],
            exports: [Receiver],
        })
        const module = await Test.createTestingModule({
            imports: [EffectRuntimeModule, Owner],
        }).compile()

        expect(assertEveryProviderResolves(module)).toEqual([])
    })

    it('reports a provider that declares constructor parameters without @Injectable()', async () => {
        const module = await Test.createTestingModule({
            providers: [Dependency, Undecorated],
        }).compile()

        const failures = assertEveryProviderResolves(module)
        expect(failures.map((failure) => failure.token)).toEqual([Undecorated])
        expect(failures[0]?.reason).toMatch(/@Injectable\(\) metadata/)
    })

    it('accepts the same provider once @Injectable() is present', async () => {
        const module = await Test.createTestingModule({
            providers: [Dependency, Decorated],
        }).compile()

        expect(assertEveryProviderResolves(module)).toEqual([])
        expect(module.get(Decorated).dependency).toBeInstanceOf(Dependency)
    })

    it('leaves a missing declared dependency to compile(), which names it', async () => {
        await expect(
            Test.createTestingModule({ providers: [Decorated] }).compile()
        ).rejects.toThrow(/Decorated/)
    })

    it('says so when it is not handed a compiled module', () => {
        expect(assertEveryProviderResolves({})).toEqual([
            {
                token: {},
                reason: expect.stringContaining('not a compiled Nest module'),
            },
        ])
    })
})
