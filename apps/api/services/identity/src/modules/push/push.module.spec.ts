import { Global, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { Effect } from 'effect'
import { beforeAll, describe, expect, it } from 'vitest'

import { EffectRuntime, EffectRuntimeModule } from '@deployer/nest-effect'

import {
    DatabasePort,
    type DatabaseShape,
} from '@identity/core/database/database.port'

import { PushController } from './controllers/push.controller'
import { PushRepository } from './repositories/push.repository'
import { PushService } from './services/push.service'
import { PushDomainModule } from './push.module'

/**
 * The push module's WIRING, as Nest builds it.
 *
 * ── WHY A MODULE TEST AND NOT A HAND-BUILT SERVICE ──────────────────────────
 * `push.service.spec.ts` constructs `new PushService.live(fake)` itself, which is exactly
 * what hid the original defect: `PushService` was a plain class with no `@Injectable()`
 * and its repository was imported as a TYPE, so Nest injected nothing and every push call
 * would have failed with "cannot read properties of undefined". A test that supplies the
 * dependency by hand cannot fail the way the application fails.
 *
 * So this boots the real `PushDomainModule` and reads the service out of the module's
 * Effect context — the same path a request takes. A working call proves the token, the
 * factory and the repository instance all agree.
 */

/** Only the call `recordDelivery` makes: `db.update(table).set(...).where(...)`. */
const fakeDatabase = {
    db: {
        update: () => ({
            set: () => ({ where: async () => [] }),
        }),
    },
} as unknown as DatabaseShape

@Global()
@Module({
    providers: [{ provide: DatabasePort, useValue: fakeDatabase }],
    exports: [DatabasePort],
})
class FakeDatabaseModule {}

describe('PushDomainModule wiring', () => {
    let runtime: EffectRuntime
    let module: Awaited<
        ReturnType<ReturnType<typeof Test.createTestingModule>['compile']>
    >

    beforeAll(async () => {
        module = await Test.createTestingModule({
            imports: [
                EffectRuntimeModule,
                FakeDatabaseModule,
                PushDomainModule,
            ],
        }).compile()
        runtime = module.get(EffectRuntime)
    })

    it('provides an INSTANCE of the repository, not the class itself', () => {
        expect(module.get(PushRepository)).toBeInstanceOf(PushRepository.live)
    })

    it('resolves PushService from the module context and runs a use case', async () => {
        const context = runtime.contextFor(PushController)
        expect(context).not.toBeUndefined()

        const push = await Effect.runPromise(
            Effect.gen(function* () {
                return yield* PushService
            }).pipe(Effect.provideContext(context))
        )

        // `recordDelivery` needs only the repository and the database: no actor, no rules.
        // Calling it exercises the injected collaborator, so a class-or-undefined wiring
        // fails here instead of in production.
        await expect(
            Effect.runPromise(
                push
                    .recordDelivery('sub-1', { delivered: true, gone: false })
                    .pipe(Effect.provideContext(context))
            )
        ).resolves.toBeUndefined()
    })
})
