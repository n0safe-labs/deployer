import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { selectPermissionStore } from './permission-store-source'
import { PermissionStoreService } from './permission-store.service'
import { RemotePermissionStore } from './remote-permission-store'

import type { PermissionStoreSourceDeps } from './permission-store-source'
import type { PlatformSecretShape } from '../modules/auth/orpc/secrets'
import type { GlobalDatabase } from '../modules/database/global/global-database/global-database.service'

const database: PermissionStoreSourceDeps['database'] = {
    // The store only holds this handle; no case here reads through it.
    db: {} as GlobalDatabase,
}
const clients = {
    systemActorEffectFor: () => ({}),
} as unknown as NonNullable<PermissionStoreSourceDeps['clients']>
const secrets: Pick<PlatformSecretShape, 'get'> = {
    get: () => Effect.succeed('s3cret'),
}

describe('selectPermissionStore', () => {
    it('keeps identity on its own tables for auto', () => {
        const store = selectPermissionStore({
            source: 'auto',
            service: 'identity',
            database,
        })

        expect(store).toBeInstanceOf(PermissionStoreService.live)
    })

    it('derives the identity endpoint for auto on a non-identity service', () => {
        const store = selectPermissionStore({
            source: 'auto',
            service: 'health',
            database,
            clients,
            secrets,
        })

        expect(store).toBeInstanceOf(RemotePermissionStore)
    })

    it('derives the identity endpoint for auto with no service name', () => {
        const store = selectPermissionStore({
            source: 'auto',
            service: undefined,
            database,
            clients,
            secrets,
        })

        expect(store).toBeInstanceOf(RemotePermissionStore)
    })

    it('does not need the service client or the secret to read the database', () => {
        expect(() =>
            selectPermissionStore({
                source: 'database',
                service: 'identity',
                database,
            })
        ).not.toThrow()
    })

    it('keeps an explicit database source for identity', () => {
        const store = selectPermissionStore({
            source: 'database',
            service: 'identity',
            database,
        })

        expect(store).toBeInstanceOf(PermissionStoreService.live)
    })

    it('refuses an explicit database source on a non-identity service, naming the contradiction and the service', () => {
        expect(() =>
            selectPermissionStore({
                source: 'database',
                service: 'health',
                database,
            })
        ).toThrow(/ROLE_CATALOGUE_SOURCE=database cannot work/)
    })

    it('honours an explicit identity source on a non-identity service', () => {
        const store = selectPermissionStore({
            source: 'identity',
            service: 'health',
            database,
            clients,
            secrets,
        })

        expect(store).toBeInstanceOf(RemotePermissionStore)
    })

    it('fails at boot, naming the missing piece, when identity is chosen without the service client', () => {
        expect(() =>
            selectPermissionStore({
                source: 'identity',
                service: 'health',
                database,
                secrets,
            })
        ).toThrow(/ServiceClientModule/)
    })

    it('fails at boot when identity is chosen without the platform secret', () => {
        expect(() =>
            selectPermissionStore({
                source: 'identity',
                service: 'health',
                database,
                clients,
            })
        ).toThrow(/platform secret/)
    })
})
