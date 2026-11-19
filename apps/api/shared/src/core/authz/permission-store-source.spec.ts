import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { RemotePermissionStore } from './remote-permission-store'
import { PermissionStoreService } from './permission-store.service'
import { selectPermissionStore } from './permission-store-source'

const database = { db: {} } as never
const clients = { systemActorClientFor: () => ({}) } as never
const secrets = { get: () => Effect.succeed('s3cret') }

describe('selectPermissionStore', () => {
    it('keeps today\'s behaviour by default: the database-backed store', () => {
        const store = selectPermissionStore({ source: 'database', database })

        expect(store).toBeInstanceOf(PermissionStoreService.live)
    })

    it('does not need the service client or the secret to read the database', () => {
        expect(() =>
            selectPermissionStore({ source: 'database', database })
        ).not.toThrow()
    })

    it('asks identity when told to, given a client and the platform secret', () => {
        const store = selectPermissionStore({
            source: 'identity',
            database,
            clients,
            secrets,
        })

        expect(store).toBeInstanceOf(RemotePermissionStore)
    })

    it('fails at boot, naming the missing piece, when identity is chosen without the service client', () => {
        expect(() =>
            selectPermissionStore({ source: 'identity', database, secrets })
        ).toThrow(/ServiceClientModule/)
    })

    it('fails at boot when identity is chosen without the platform secret', () => {
        expect(() =>
            selectPermissionStore({ source: 'identity', database, clients })
        ).toThrow(/platform secret/)
    })
})
