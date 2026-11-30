import { describe, expect, it } from 'vitest'

import {
    localInstallPayloadOf,
    resolveInstallDatabaseUrl,
} from './install-job.payload'

const local = {
    strategy: 'local',
    name: 'Ada',
    email: 'ada@example.com',
    password: 'correct horse',
    serverUrl: 'http://localhost',
}

describe('localInstallPayloadOf', () => {
    it('reads the admin and the optional database URL of a local trigger', () => {
        expect(
            localInstallPayloadOf({
                ...local,
                existingDatabaseUrl: ' postgres://db/app ',
            })
        ).toEqual({
            adminName: 'Ada',
            adminEmail: 'ada@example.com',
            adminPassword: 'correct horse',
            existingDatabaseUrl: 'postgres://db/app',
        })
        expect(localInstallPayloadOf(local)?.existingDatabaseUrl).toBe('')
    })

    it.each([
        ['a restart (no payload)', null],
        ['a non-object', 'x'],
        ['a remote join', { strategy: 'remote', token: 't' }],
        ['a missing password', { ...local, password: undefined }],
        ['a blank email', { ...local, email: ' ' }],
        ['a missing name', { ...local, name: undefined }],
    ])('is null for %s', (_label, payload) => {
        expect(localInstallPayloadOf(payload)).toBeNull()
    })
})

describe('resolveInstallDatabaseUrl', () => {
    it('lets the deployment-managed URL win', () => {
        expect(
            resolveInstallDatabaseUrl({
                managedUrl: 'postgres://managed/db',
                explicitUrl: '',
            })
        ).toBe('postgres://managed/db')
        expect(
            resolveInstallDatabaseUrl({
                managedUrl: 'postgres://managed/db',
                explicitUrl: 'postgres://managed/db',
            })
        ).toBe('postgres://managed/db')
    })

    it('refuses a different operator URL next to a managed one', () => {
        expect(() =>
            resolveInstallDatabaseUrl({
                managedUrl: 'postgres://managed/db',
                explicitUrl: 'postgres://other/db',
            })
        ).toThrow(/manages its own database/)
    })

    it('uses the operator URL when nothing is managed', () => {
        expect(
            resolveInstallDatabaseUrl({
                managedUrl: null,
                explicitUrl: 'postgres://mine/db',
            })
        ).toBe('postgres://mine/db')
    })

    it('says so when there is no database at all', () => {
        expect(() =>
            resolveInstallDatabaseUrl({ managedUrl: null, explicitUrl: '' })
        ).toThrow(/No database to install into/)
    })
})
