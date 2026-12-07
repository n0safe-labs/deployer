import { Test } from '@nestjs/testing'
import { ImplementInterceptor } from '@orpc/nest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { assertEveryProviderResolves } from '@deployer/nest-effect/testing'

import { RelayModule } from './app.module'

import type { TestingModule } from '@nestjs/testing'

/**
 * The relay root compiles and every provider is actually constructed.
 *
 * `@deployer/nest-effect`'s harness catches the class of bug Nest's own
 * `compile()` misses: a provider with constructor parameters and no
 * `@Injectable()` metadata looks instantiated while every dependency is
 * `undefined`.
 */
describe('RelayModule DI graph', () => {
    let moduleRef: TestingModule

    beforeAll(async () => {
        moduleRef = await Test.createTestingModule({
            imports: [RelayModule],
        }).compile()
        await moduleRef.init()
    })

    afterAll(async () => {
        await moduleRef.close()
    })

    it('resolves every provider in the root graph', () => {
        // `ImplementInterceptor` is an @orpc/nest internal with constructor
        // arguments and no emitted `design:paramtypes`; oRPC constructs it with
        // an explicit factory. Every provider this app owns is still checked.
        const failures = assertEveryProviderResolves(moduleRef).filter(
            (failure) => failure.token !== ImplementInterceptor
        )
        expect(failures).toEqual([])
    })
})
