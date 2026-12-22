import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    APP_INSTANCE_HEARTBEAT_SCOPE,
    DEFAULT_APP_INSTANCE_TOKEN_CLAIMS,
    type AppInstanceTokenClaims,
} from '@deployer/schema/global/platform/app-instance'

import {
    APP_INSTANCE_TOKEN_TTL_MS,
    AppInstanceService,
    STALE_AFTER_MS,
    evaluateAppInstanceToken,
    type AppInstanceRow,
    type AppInstanceStore,
} from './app-instance.service'

const NOW = new Date('2026-12-16T00:00:00.000Z')
const INSTANCE_ID = '11111111-1111-4111-8111-111111111111'

function makeStore() {
    const rows: AppInstanceRow[] = []
    let sequence = 0
    const store: AppInstanceStore = {
        insert(input) {
            sequence += 1
            const row: AppInstanceRow = {
                id:
                    sequence === 1
                        ? INSTANCE_ID
                        : `22222222-2222-4222-8222-22222222222${String(sequence)}`,
                label: input.label,
                kind: input.kind,
                tokenHash: input.tokenHash,
                status: 'active',
                createdByUserId: input.createdByUserId,
                lastSeenAt: input.now,
                expiresAt: input.expiresAt,
                revokedAt: null,
                tokenGeneration: input.tokenGeneration,
                claims: input.claims,
                createdAt: input.now,
                updatedAt: input.now,
            }
            rows.push(row)
            return Promise.resolve({ ...row })
        },
        findByTokenHash(tokenHash) {
            return Promise.resolve(
                rows.find((row) => row.tokenHash === tokenHash) ?? null
            )
        },
        findById(instanceId) {
            return Promise.resolve(
                rows.find((row) => row.id === instanceId) ?? null
            )
        },
        list() {
            return Promise.resolve(rows.map((row) => ({ ...row })))
        },
        heartbeat(input) {
            const row = rows.find(
                (entry) => entry.tokenHash === input.tokenHash
            )
            if (row === undefined) return Promise.resolve(null)
            if (
                row.revokedAt !== null ||
                row.status === 'revoked' ||
                row.expiresAt.getTime() <= input.now.getTime()
            ) {
                return Promise.resolve(null)
            }
            row.status = 'active'
            row.lastSeenAt = input.now
            row.updatedAt = input.now
            return Promise.resolve(input.now)
        },
        rotate(input) {
            const row = rows.find((entry) => entry.id === input.instanceId)
            if (
                row === undefined ||
                row.status === 'revoked' ||
                row.revokedAt !== null
            ) {
                return Promise.resolve(null)
            }
            row.tokenHash = input.tokenHash
            row.tokenGeneration += 1
            row.expiresAt = input.expiresAt
            row.status = 'active'
            row.updatedAt = input.now
            return Promise.resolve({ ...row })
        },
        revoke(input) {
            const row = rows.find((entry) => entry.id === input.instanceId)
            if (row === undefined || row.status === 'revoked')
                return Promise.resolve(false)
            row.status = 'revoked'
            row.revokedAt = input.now
            row.updatedAt = input.now
            return Promise.resolve(true)
        },
        sweepStale(input) {
            for (const row of rows) {
                if (
                    row.status === 'active' &&
                    row.lastSeenAt.getTime() < input.staleBefore.getTime()
                ) {
                    row.status = 'stale'
                    row.updatedAt = input.now
                }
            }
            for (const row of rows) {
                if (
                    row.status === 'stale' &&
                    row.updatedAt.getTime() < input.autoRevokeBefore.getTime()
                ) {
                    row.status = 'revoked'
                    row.revokedAt = input.now
                    row.updatedAt = input.now
                }
            }
            return Promise.resolve()
        },
        findManaged() {
            return Promise.resolve(
                rows.find(
                    (row) => row.kind === 'managed' && row.status === 'active'
                ) ?? null
            )
        },
    }
    return { store, rows }
}

function makeService(options: { readonly now?: Date } = {}) {
    const fake = makeStore()
    let current = options.now ?? NOW
    const service = new AppInstanceService.live({ db: {} } as never, {
        now: () => current,
        store: fake.store,
    })
    const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
    return {
        service,
        rows: fake.rows,
        setNow: (next: Date) => {
            current = next
        },
        run,
    }
}

describe('AppInstanceService token lifecycle', () => {
    it('creates an active token with 30d expiry, generation 1 and default claims, storing only the hash', async () => {
        const world = makeService()
        const minted = await world.run(
            world.service.create({ label: 'My app', kind: 'external' })
        )
        expect(minted.appToken).toMatch(/^[A-Za-z0-9_-]{43}$/)
        expect(minted.expiresAt).toEqual(
            new Date(NOW.getTime() + APP_INSTANCE_TOKEN_TTL_MS)
        )
        expect(minted.tokenGeneration).toBe(1)
        expect(world.rows).toHaveLength(1)
        const row = world.rows[0]
        expect(row).toMatchObject({
            label: 'My app',
            kind: 'external',
            status: 'active',
            tokenGeneration: 1,
            expiresAt: new Date(NOW.getTime() + APP_INSTANCE_TOKEN_TTL_MS),
            revokedAt: null,
            claims: DEFAULT_APP_INSTANCE_TOKEN_CLAIMS,
        })
        expect(row?.tokenHash).toHaveLength(64)
        expect(row?.tokenHash).not.toBe(minted.appToken)
        expect(JSON.stringify(world.rows)).not.toContain(minted.appToken)

        const verified = await world.service
            .verifyToken(minted.appToken, {
                requiredScope: APP_INSTANCE_HEARTBEAT_SCOPE,
            })
            .pipe(world.run)
        expect(verified).toMatchObject({
            ok: true,
            claims: DEFAULT_APP_INSTANCE_TOKEN_CLAIMS,
            instance: { id: INSTANCE_ID, tokenGeneration: 1 },
        })
        expect(
            await world.service.verifyByToken(minted.appToken).pipe(world.run)
        ).toMatchObject({ id: INSTANCE_ID, status: 'active' })
    })

    it('refuses unknown, expired, revoked, stale, invalid-claims and scope-missing tokens with typed reasons', async () => {
        const world = makeService()
        const minted = await world.run(
            world.service.create({ label: 'App', kind: 'external' })
        )
        const row = world.rows[0]
        if (row === undefined) throw new Error('missing row')

        expect(
            await world.service.verifyToken('unknown-token').pipe(world.run)
        ).toEqual({ ok: false, reason: 'unknown' })

        expect(
            await world.service
                .verifyToken(minted.appToken, {
                    requiredScope: 'app-instance:other',
                })
                .pipe(world.run)
        ).toEqual({ ok: false, reason: 'scope_missing' })

        expect(
            await world.service
                .verifyToken(minted.appToken, {
                    now: new Date(row.expiresAt.getTime()),
                })
                .pipe(world.run)
        ).toEqual({ ok: false, reason: 'expired' })

        row.status = 'stale'
        expect(
            await world.service.verifyToken(minted.appToken).pipe(world.run)
        ).toEqual({ ok: false, reason: 'stale' })
        expect(
            await world.service
                .verifyToken(minted.appToken, {
                    allowStale: true,
                    requiredScope: APP_INSTANCE_HEARTBEAT_SCOPE,
                })
                .pipe(world.run)
        ).toMatchObject({ ok: true })
        row.status = 'active'

        row.claims = {
            kind: 'wrong',
            scopes: ['app-instance:heartbeat'],
        } as unknown as AppInstanceTokenClaims
        expect(
            await world.service.verifyToken(minted.appToken).pipe(world.run)
        ).toEqual({ ok: false, reason: 'invalid_claims' })
        row.claims = DEFAULT_APP_INSTANCE_TOKEN_CLAIMS

        row.revokedAt = NOW
        expect(
            await world.service.verifyToken(minted.appToken).pipe(world.run)
        ).toEqual({ ok: false, reason: 'revoked' })
        expect(
            evaluateAppInstanceToken(
                { ...row, revokedAt: null, status: 'revoked' },
                { now: NOW }
            )
        ).toEqual({ ok: false, reason: 'revoked' })
    })

    it('heartbeats active instances, reactivates stale ones and refuses revoked/expired/unknown tokens', async () => {
        const world = makeService()
        const minted = await world.run(
            world.service.create({ label: 'App', kind: 'external' })
        )
        const row = world.rows[0]
        if (row === undefined) throw new Error('missing row')
        const t1 = new Date(NOW.getTime() + 60_000)
        expect(
            await world.service.heartbeat(minted.appToken, t1).pipe(world.run)
        ).toEqual(t1)
        expect(row.lastSeenAt).toEqual(t1)

        row.status = 'stale'
        const t2 = new Date(NOW.getTime() + 120_000)
        expect(
            await world.service.heartbeat(minted.appToken, t2).pipe(world.run)
        ).toEqual(t2)
        expect(row.status).toBe('active')
        expect(row.lastSeenAt).toEqual(t2)

        row.status = 'revoked'
        row.revokedAt = NOW
        expect(
            await world.service.heartbeat(minted.appToken, t2).pipe(world.run)
        ).toBeNull()
        row.status = 'active'
        row.revokedAt = null
        expect(
            await world.service
                .heartbeat(minted.appToken, new Date(row.expiresAt.getTime()))
                .pipe(world.run)
        ).toBeNull()
        expect(
            await world.service.heartbeat('nope', t2).pipe(world.run)
        ).toBeNull()
    })

    it('rotates to generation+1 with a fresh expiry and invalidates the old token immediately', async () => {
        const world = makeService()
        const first = await world.run(
            world.service.create({ label: 'App', kind: 'managed' })
        )
        const rotatedAt = new Date(NOW.getTime() + 7 * 24 * 60 * 60 * 1000)
        const rotated = await world.run(
            world.service.rotate(first.instanceId, rotatedAt)
        )
        expect(rotated).not.toBeNull()
        if (rotated === null) return
        expect(rotated.appToken).not.toBe(first.appToken)
        expect(rotated.tokenGeneration).toBe(2)
        expect(rotated.expiresAt).toEqual(
            new Date(rotatedAt.getTime() + APP_INSTANCE_TOKEN_TTL_MS)
        )
        expect(
            await world.service.verifyToken(first.appToken).pipe(world.run)
        ).toEqual({ ok: false, reason: 'unknown' })
        expect(
            await world.service
                .verifyToken(rotated.appToken, {
                    now: rotatedAt,
                })
                .pipe(world.run)
        ).toMatchObject({
            ok: true,
            instance: {
                id: first.instanceId,
                tokenGeneration: 2,
                expiresAt: rotated.expiresAt,
            },
        })

        expect(
            await world.service.rotate('missing', rotatedAt).pipe(world.run)
        ).toBeNull()
        world.rows[0]!.status = 'revoked'
        expect(
            await world.service
                .rotate(first.instanceId, rotatedAt)
                .pipe(world.run)
        ).toBeNull()
    })

    it('revokes with revokedAt, sweep marks stale and auto-revokes with revokedAt', async () => {
        const world = makeService()
        const minted = await world.run(
            world.service.create({ label: 'App', kind: 'external' })
        )
        const row = world.rows[0]
        if (row === undefined) throw new Error('missing row')
        const revokedAt = new Date(NOW.getTime() + 1_000)
        expect(
            await world.service
                .revoke(minted.instanceId, revokedAt)
                .pipe(world.run)
        ).toBe(true)
        expect(row.status).toBe('revoked')
        expect(row.revokedAt).toEqual(revokedAt)
        expect(
            await world.service.verifyToken(minted.appToken).pipe(world.run)
        ).toEqual({ ok: false, reason: 'revoked' })
        expect(
            await world.service
                .revoke(minted.instanceId, revokedAt)
                .pipe(world.run)
        ).toBe(false)

        const sweepWorld = makeService()
        const sweptToken = (
            await sweepWorld.run(
                sweepWorld.service.create({ label: 'Old', kind: 'external' })
            )
        ).appToken
        const old = sweepWorld.rows[0]
        if (old === undefined) throw new Error('missing row')
        old.lastSeenAt = new Date(NOW.getTime() - STALE_AFTER_MS - 1_000)
        const sweepAt = new Date(NOW.getTime() + 8 * 24 * 60 * 60 * 1000)
        await sweepWorld.service.sweepStale(sweepAt).pipe(sweepWorld.run)
        expect(old.status).toBe('stale')

        // A second sweep later than the auto-revoke window revokes and stamps revokedAt.
        old.updatedAt = new Date(sweepAt.getTime() - 8 * 24 * 60 * 60 * 1000)
        const later = new Date(sweepAt.getTime() + 1_000)
        await sweepWorld.service.sweepStale(later).pipe(sweepWorld.run)
        expect(old.status).toBe('revoked')
        expect(old.revokedAt).toEqual(later)
        expect(
            await sweepWorld.service
                .verifyToken(sweptToken)
                .pipe(sweepWorld.run)
        ).toEqual({ ok: false, reason: 'revoked' })
    })
})
