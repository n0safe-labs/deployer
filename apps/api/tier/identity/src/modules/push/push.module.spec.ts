import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Global, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { Effect } from 'effect'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import {
    EffectHostModule,
    EffectRuntime,
    EffectRuntimeModule,
} from '@deployer/nest-effect'
import { EnvModule } from '@deployer/shared/config/env/env.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { ChannelAdapterRegistry } from '@deployer/shared/core/modules/notifications/index'

import {
    DatabasePort,
    type DatabaseShape,
} from '@identity/core/database/database.port'

import { PushController } from './controllers/push.controller'
import { PushDomainModule } from './push.module'
import { PushRepository } from './repositories/push.repository'
import { PushService } from './services/push.service'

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

const stubRegistry = {
    register: vi.fn(() => Effect.void),
    get: vi.fn(() => null),
    kinds: [],
}

/** Only the call `recordDelivery` makes: `db.update(table).set(...).where(...)`. */
const fakeDatabase = {
    db: {
        update: () => ({
            set: () => ({ where: () => Promise.resolve([]) }),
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
        // The notification engine imports the shared event outbox, which owns a local
        // SQLite database. Point it at a throwaway file: this spec boots the REAL graph
        // (the point is the wiring), not a second, simplified one.
        process.env.NODE_LOCAL_DB_PATH = join(
            tmpdir(),
            `identity-push-${randomUUID()}.sqlite`
        )

        module = await Test.createTestingModule({
            imports: [
                EnvModule,
                DatabaseModule,
                EffectHostModule,
                EffectRuntimeModule,
                FakeDatabaseModule,
                PushDomainModule,
            ],
        })
            .overrideProvider(ChannelAdapterRegistry)
            .useValue(stubRegistry)
            // The event outbox lives in the shared database module, but THIS spec has no
            // use for a node-local SQLite file: the host is a handle nobody queries here.
            .overrideProvider(Symbol.for('shared/LocalDatabaseHost'))
            .useValue({
                database: {
                    client: {},
                    db: {},
                    use: () => Effect.succeed(null),
                },
                onModuleInit: () => Effect.void,
                onModuleDestroy: () => Effect.void,
            })
            .compile()
        runtime = module.get(EffectRuntime)
    })

    it('registers the push adapter into the shared channel registry', () => {
        expect(stubRegistry.register).toHaveBeenCalledWith(
            expect.objectContaining({ kind: 'push' })
        )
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
