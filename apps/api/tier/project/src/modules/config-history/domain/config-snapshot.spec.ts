import { describe, expect, it } from 'vitest'

import {
    diffSnapshots,
    isRedacted,
    redactedPaths,
    redactSnapshot,
    restoreWithRedaction,
    snapshotHash,
} from './config-snapshot'

describe('config snapshot redaction (PROJ-029)', () => {
    it('replaces credential values with a stable hash and keeps the rest', () => {
        const snapshot = redactSnapshot({
            name: 'api',
            basicAuthPassword: 'hunter2',
            webhookSecret: 'whsec_1',
            hasWebhookSecret: true,
            nested: { tokenRef: 'ghp_secret' },
        }) as Record<string, unknown>

        expect(snapshot.name).toBe('api')
        expect(isRedacted(snapshot.basicAuthPassword)).toBe(true)
        expect(isRedacted(snapshot.webhookSecret)).toBe(true)
        // A boolean flag leaks nothing and stays readable.
        expect(snapshot.hasWebhookSecret).toBe(true)
        expect(JSON.stringify(snapshot)).not.toContain('hunter2')
        expect(JSON.stringify(snapshot)).not.toContain('whsec_1')
        expect(JSON.stringify(snapshot)).not.toContain('ghp_secret')
    })

    it('redacts every value of an environment map', () => {
        const snapshot = redactSnapshot({
            defaultEnvironmentVariables: { PLAIN: 'x', TOKEN: 'y' },
        }) as { defaultEnvironmentVariables: Record<string, string> }

        expect(isRedacted(snapshot.defaultEnvironmentVariables.PLAIN)).toBe(
            true
        )
        expect(isRedacted(snapshot.defaultEnvironmentVariables.TOKEN)).toBe(
            true
        )
    })

    it('is deterministic: the same value yields the same hash, a new value does not', () => {
        const first = redactSnapshot({ password: 'a' }) as {
            password: string
        }
        const same = redactSnapshot({ password: 'a' }) as { password: string }
        const changed = redactSnapshot({ password: 'b' }) as {
            password: string
        }

        expect(first.password).toBe(same.password)
        expect(first.password).not.toBe(changed.password)
        expect(snapshotHash({ a: 1, b: 2 })).toBe(snapshotHash({ b: 2, a: 1 }))
    })
})

describe('config snapshot diff', () => {
    it('reports added, removed and changed leaves by path', () => {
        const changes = diffSnapshots(
            { name: 'api', port: 3000, settings: { replicas: 1 } },
            { name: 'api', port: 8080, settings: { replicas: 1, debug: true } }
        )

        expect(changes).toEqual([
            {
                path: 'port',
                kind: 'changed',
                redacted: false,
                before: 3000,
                after: 8080,
            },
            {
                path: 'settings.debug',
                kind: 'added',
                redacted: false,
                before: null,
                after: true,
            },
        ])
    })

    it('withholds both values when a secret changed', () => {
        const before = redactSnapshot({ password: 'old' }) as {
            password: string
        }
        const after = redactSnapshot({ password: 'new' }) as {
            password: string
        }

        const changes = diffSnapshots(before, after)
        expect(changes).toHaveLength(1)
        expect(changes[0]).toMatchObject({
            path: 'password',
            kind: 'changed',
            redacted: true,
            before: null,
            after: null,
        })
        expect(JSON.stringify(changes)).not.toContain('old')
        expect(JSON.stringify(changes)).not.toContain('new')
    })

    it('reports nothing when only the snapshot was re-serialised', () => {
        expect(
            diffSnapshots(
                { b: [1, 2], a: { c: null } },
                { a: { c: null }, b: [1, 2] }
            )
        ).toEqual([])
    })
})

describe('config snapshot restore', () => {
    it('keeps the live value for a redacted leaf and restores the rest', () => {
        const stored = {
            name: 'old-name',
            password: (
                redactSnapshot({ password: 'rotated' }) as {
                    password: string
                }
            ).password,
            settings: { replicas: 1 },
        }
        const current = {
            name: 'new-name',
            password: 'live-secret',
            settings: { replicas: 4, debug: true },
        }

        expect(restoreWithRedaction(stored, current)).toEqual({
            name: 'old-name',
            password: 'live-secret',
            // Rollback is not a merge: a key added later is dropped.
            settings: { replicas: 1 },
        })
    })

    it('names the paths it could not restore', () => {
        const stored = redactSnapshot({
            password: 'x',
            settings: { apiKey: 'y' },
        })

        expect(redactedPaths(stored).sort()).toEqual([
            'password',
            'settings.apiKey',
        ])
    })
})
