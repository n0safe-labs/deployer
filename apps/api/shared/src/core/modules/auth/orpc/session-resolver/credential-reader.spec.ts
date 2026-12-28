import { describe, expect, it, vi } from 'vitest'

import {
    apikey,
    passkey,
    session as sessionTable,
} from '@deployer/schema/global/identity/index'

import { createDbSessionCredentialReader } from './credential-reader'

const fakeDb = (rows: {
    key?: readonly unknown[]
    session?: readonly unknown[]
    passkey?: readonly unknown[]
}) => {
    const queried: unknown[] = []
    const database = {
        select: vi.fn(() => ({
            from: (table: unknown) => {
                queried.push(table)
                return {
                    where: () => ({
                        limit: () =>
                            Promise.resolve(
                                table === apikey
                                    ? (rows.key ?? [])
                                    : table === sessionTable
                                      ? (rows.session ?? [])
                                      : table === passkey
                                        ? (rows.passkey ?? [])
                                        : []
                            ),
                    }),
                }
            },
        })),
    }
    return {
        database: database as never,
        queried,
        select: database.select,
    }
}

describe('createDbSessionCredentialReader', () => {
    it('returns the normalized organization recorded on an API-key row', async () => {
        const db = fakeDb({
            key: [
                {
                    metadata: null,
                    permissions: null,
                    organizationId: '  org-key-1  ',
                },
            ],
            session: [{ activeOrganizationId: 'org-owner-session' }],
            passkey: [],
        })
        const read = createDbSessionCredentialReader(db.database)

        const facts = await read({
            keyId: 'key-1',
            sessionId: 'session-1',
            userId: 'u-1',
            twoFactorEnabled: false,
        })

        expect(facts?.organizationId).toBe('org-key-1')
        expect(facts?.apiKey).toBeDefined()
        expect(db.queried).toEqual([apikey, passkey])
    })

    it('returns null organization when an API-key row is missing or its org is junk', async () => {
        const missing = createDbSessionCredentialReader(
            fakeDb({ passkey: [] }).database
        )
        await expect(
            missing({
                keyId: 'key-missing',
                sessionId: 'session-1',
                userId: 'u-1',
                twoFactorEnabled: false,
            })
        ).resolves.toMatchObject({ organizationId: null })

        const junk = createDbSessionCredentialReader(
            fakeDb({
                key: [
                    {
                        metadata: null,
                        permissions: null,
                        organizationId: 'bad org',
                    },
                ],
                passkey: [],
            }).database
        )
        await expect(
            junk({
                keyId: 'key-junk',
                sessionId: 'session-1',
                userId: 'u-1',
                twoFactorEnabled: false,
            })
        ).resolves.toMatchObject({ organizationId: null })
    })

    it('returns the normalized active organization from the browser session row', async () => {
        const db = fakeDb({
            key: [
                {
                    metadata: null,
                    permissions: null,
                    organizationId: 'ignored',
                },
            ],
            session: [{ activeOrganizationId: '  org-session-1  ' }],
            passkey: [{ id: 'pk-1' }],
        })
        const read = createDbSessionCredentialReader(db.database)

        const facts = await read({
            keyId: null,
            sessionId: 'session-1',
            userId: 'u-1',
            twoFactorEnabled: true,
        })

        expect(facts?.organizationId).toBe('org-session-1')
        expect(facts?.mfa).toEqual({ totp: true, passkey: true })
        expect(facts?.apiKey).toBeUndefined()
        expect(db.queried).toEqual([sessionTable, passkey])
    })

    it('omits organization when no browser sessionId was supplied', async () => {
        const db = fakeDb({ passkey: [] })
        const read = createDbSessionCredentialReader(db.database)

        const facts = await read({
            keyId: null,
            userId: 'u-1',
            twoFactorEnabled: false,
        })

        expect(facts).not.toHaveProperty('organizationId')
        expect(db.queried).toEqual([passkey])
    })

    it('returns null organization when the browser session row is missing', async () => {
        const db = fakeDb({ session: [], passkey: [] })
        const read = createDbSessionCredentialReader(db.database)

        const facts = await read({
            keyId: null,
            sessionId: 'session-missing',
            userId: 'u-1',
            twoFactorEnabled: false,
        })

        expect(facts?.organizationId).toBeNull()
    })
})
