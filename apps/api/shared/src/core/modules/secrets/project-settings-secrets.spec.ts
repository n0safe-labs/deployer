import { beforeEach, describe, expect, it } from 'vitest'

import {
    configureSchemaCodecs,
    decryptSecret,
    isSealedValue,
} from '@deployer/nest-schema/codecs/codec-registry'
import type { PgQueryable } from '@deployer/nest-schema/codecs/reseal'

import {
    PROJECT_SETTINGS_SECRET_KEYS,
    sealProjectSettingsSecrets,
    sealStoredProjectSettingsSecrets,
} from './project-settings-secrets'

/**
 * A deterministic, reversible sealer: this spec is about WHERE the envelope goes
 * and whether the sweep reaches every row, not about the crypto (the codec spec
 * owns that).
 */
const PREFIX = 'enc:v1:{'

beforeEach(() => {
    configureSchemaCodecs({
        encryption: { resolveKey: () => Buffer.alloc(32, 7) },
        sealing: {
            seal: (plaintext) =>
                `${PREFIX}"kid":"2","data":"${Buffer.from(plaintext).toString('base64')}"}`,
            open: (stored) => {
                const match = /"data":"([^"]+)"/.exec(stored)
                if (match?.[1] === undefined) throw new Error('not a seal')
                return Buffer.from(match[1], 'base64').toString('utf8')
            },
        },
    })
})

describe('project settings secrets (PROJ-022)', () => {
    it('seals both secret keys and leaves every other setting untouched', () => {
        const sealed = sealProjectSettingsSecrets({
            webhookSecret: 'whsec_live',
            basicAuthPassword: 'hunter2',
            basicAuthUsername: 'staging',
            autoCleanupDays: 30,
        })

        expect(sealed).not.toBeNull()
        expect(isSealedValue(String(sealed?.webhookSecret))).toBe(true)
        expect(isSealedValue(String(sealed?.basicAuthPassword))).toBe(true)
        expect(decryptSecret(String(sealed?.webhookSecret))).toBe('whsec_live')
        expect(decryptSecret(String(sealed?.basicAuthPassword))).toBe('hunter2')
        expect(sealed?.basicAuthUsername).toBe('staging')
        expect(sealed?.autoCleanupDays).toBe(30)
        // The stored text carries no plaintext (the whole point of the item).
        expect(JSON.stringify(sealed)).not.toContain('whsec_live')
        expect(JSON.stringify(sealed)).not.toContain('hunter2')
    })

    it('is idempotent: an already sealed value is returned byte-for-byte', () => {
        const once = sealProjectSettingsSecrets({ webhookSecret: 'whsec_live' })
        const twice = sealProjectSettingsSecrets(once)
        expect(twice).toBe(once)
        expect(decryptSecret(String(twice?.webhookSecret))).toBe('whsec_live')
    })

    it('returns the same object when no secret is present', () => {
        const settings = { autoCleanupDays: 30 }
        expect(sealProjectSettingsSecrets(settings)).toBe(settings)
    })

    it('passes null, undefined, empty and non-string values through', () => {
        expect(sealProjectSettingsSecrets(null)).toBeNull()
        expect(sealProjectSettingsSecrets(undefined)).toBeUndefined()
        const empty = sealProjectSettingsSecrets({ webhookSecret: '' })
        expect(empty?.webhookSecret).toBe('')
        const numeric = sealProjectSettingsSecrets({
            webhookSecret: 42 as unknown as string,
        })
        expect(numeric?.webhookSecret).toBe(42)
    })

    it('covers exactly the two keys the security config contract writes', () => {
        expect([...PROJECT_SETTINGS_SECRET_KEYS]).toEqual([
            'webhookSecret',
            'basicAuthPassword',
        ])
    })
})

/** `projects` rows with a mutable store, honouring the sweep's two statements. */
function memoryPg(rows: { id: string; settings: unknown }[]) {
    const store = rows.map((row) => ({
        id: row.id,
        settings: JSON.stringify(row.settings),
    }))
    const statements: string[] = []

    const pg: PgQueryable = {
        async query(text, params = []) {
            await Promise.resolve()
            statements.push(text)
            if (text.startsWith('SELECT')) {
                const after =
                    params[0] === null
                        ? null
                        : typeof params[0] === 'string'
                          ? params[0]
                          : JSON.stringify(params[0])
                const limit = Number(params[1])
                const start =
                    after === null
                        ? 0
                        : store.findIndex((row) => row.id === after) + 1
                return {
                    rows: store
                        .slice(start, start + limit)
                        .map((row) => ({ id: row.id, settings: row.settings })),
                }
            }
            const [next, id, expected] = params
            const row = store.find((entry) => entry.id === id)
            if (row === undefined || row.settings !== expected)
                return { rows: [] }
            row.settings = String(next)
            return { rows: [{ ok: 1 }] }
        },
    }

    return { pg, store, statements }
}

describe('project settings secrets sweep (PROJ-022 migration)', () => {
    it('reports without writing on a dry run', async () => {
        const { pg, store, statements } = memoryPg([
            {
                id: '00000000-0000-0000-0000-000000000001',
                settings: { webhookSecret: 'whsec_live', autoCleanupDays: 7 },
            },
        ])

        const report = await sealStoredProjectSettingsSecrets(pg, {
            dryRun: true,
        })

        expect(report).toMatchObject({ scanned: 1, rewritten: 1, conflicts: 0 })
        expect(statements.every((text) => text.startsWith('SELECT'))).toBe(true)
        expect(store[0]?.settings).toContain('whsec_live')
    })

    it('rewrites a pre-seal plaintext row into the sealed form', async () => {
        const { pg, store } = memoryPg([
            {
                id: '00000000-0000-0000-0000-000000000001',
                settings: {
                    webhookSecret: 'whsec_live',
                    basicAuthPassword: 'hunter2',
                },
            },
        ])

        const report = await sealStoredProjectSettingsSecrets(pg, {
            dryRun: false,
        })

        expect(report).toMatchObject({
            dryRun: false,
            scanned: 1,
            rewritten: 1,
            conflicts: 0,
        })
        const stored = JSON.parse(String(store[0]?.settings)) as Record<
            string,
            string
        >
        expect(stored.webhookSecret).toContain('enc:v1:')
        expect(stored.basicAuthPassword).toContain('enc:v1:')
        const sealedWebhook = stored.webhookSecret
        const sealedPassword = stored.basicAuthPassword
        if (sealedWebhook === undefined || sealedPassword === undefined) {
            throw new Error('expected sealed project secrets')
        }
        expect(decryptSecret(sealedWebhook)).toBe('whsec_live')
        expect(decryptSecret(sealedPassword)).toBe('hunter2')
    })

    it('re-seals a value that is already sealed (rotation, not plaintext)', async () => {
        const oldSeal = sealProjectSettingsSecrets({
            webhookSecret: 'whsec_live',
        })
        const { pg, store } = memoryPg([
            {
                id: '00000000-0000-0000-0000-000000000001',
                settings: oldSeal,
            },
        ])

        const report = await sealStoredProjectSettingsSecrets(pg, {
            dryRun: false,
        })

        // A same-key reseal is byte-identical, so `rewritten` may stay 0; what
        // matters is that the value is still readable and never double-sealed.
        expect(report.failed).toEqual([])
        const stored = JSON.parse(String(store[0]?.settings)) as Record<
            string,
            string
        >
        const resealed = stored.webhookSecret
        if (resealed === undefined) throw new Error('expected a sealed secret')
        expect(decryptSecret(resealed)).toBe('whsec_live')
    })

    it('counts a row another writer changed between read and write as a conflict', async () => {
        const { pg } = memoryPg([
            {
                id: '00000000-0000-0000-0000-000000000001',
                settings: { webhookSecret: 'whsec_live' },
            },
        ])
        const racing: PgQueryable = {
            async query(text, params = []) {
                if (!text.startsWith('SELECT')) return { rows: [] }
                return pg.query(text, params)
            },
        }

        const report = await sealStoredProjectSettingsSecrets(racing, {
            dryRun: false,
        })

        expect(report).toMatchObject({ rewritten: 0, conflicts: 1 })
    })

    it('leaves a row that cannot be opened untouched and reports it', async () => {
        const { pg, store } = memoryPg([
            {
                id: '00000000-0000-0000-0000-000000000001',
                settings: { webhookSecret: 'enc:v1:{"kid":"1","data":"%%%"}' },
            },
        ])
        // A sealer that fails to open the earlier form.
        configureSchemaCodecs({
            sealing: {
                seal: (plaintext) => `enc:v1:{"kid":"2","data":"${plaintext}"}`,
                open: () => {
                    throw new Error('old key is gone')
                },
            },
        })

        const report = await sealStoredProjectSettingsSecrets(pg, {
            dryRun: false,
        })

        expect(report.failed).toEqual(['00000000-0000-0000-0000-000000000001'])
        expect(report.rewritten).toBe(0)
        expect(store[0]?.settings).toContain('%%%')
    })
})
