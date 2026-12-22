import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import {
    LastGoodIngressStore,
    LastGoodIngressStoreError,
} from '../../local/last-good-ingress-store/last-good-ingress-store'
import { MeshClock } from '../mesh/services/mesh-clock.service'

import {
    IngressLastGood,
    LAST_GOOD_INGRESS_MANUAL_PATH,
} from './ingress-last-good.service'

const dirs: string[] = []
const freshDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'ingress-last-good-service-'))
    dirs.push(dir)
    return dir
}
afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const NOW = 1_700_000_000_000
const CONTENT = { routes: [{ host: 'app.example.test', port: 8080 }] }

function makeWorld() {
    const dir = freshDir()
    const store = new LastGoodIngressStore.live(dir)
    const service = new IngressLastGood.live()
    let nowMs = NOW
    const provide = <A, E>(effect: Effect.Effect<A, E, any>) =>
        effect.pipe(
            Effect.provideService(LastGoodIngressStore, store),
            Effect.provideService(MeshClock, { now: () => nowMs })
        ) as Effect.Effect<A, E, never>
    const run = <A, E>(effect: Effect.Effect<A, E, any>) =>
        Effect.runPromise(provide(effect))
    const fail = <A, E>(effect: Effect.Effect<A, E, any>) =>
        Effect.runPromise(Effect.flip(provide(effect))) as Promise<E>
    return {
        dir,
        store,
        service,
        setNow: (value: number) => {
            nowMs = value
        },
        run,
        fail,
    }
}

describe('IngressLastGood service', () => {
    it('caches a valid document with the agent clock and serves it during a partition', async () => {
        const { dir, store, service, run, setNow } = makeWorld()
        const entry = await run(
            service.cacheIfValid({
                content: CONTENT,
                source: 'runtime-ingress',
                generation: 2,
            })
        )
        expect(entry).toMatchObject({
            lane: 'default',
            schemaVersion: 1,
            content: CONTENT,
            savedAt: NOW,
            source: 'runtime-ingress',
            generation: 2,
        })
        expect(await run(store.read())).toEqual(entry)

        const served = await run(service.serveDuringPartition())
        expect(served).toMatchObject({
            entry,
            status: {
                lane: 'default',
                presence: 'present',
                contentHash: entry.contentHash,
                savedAt: NOW,
                source: 'runtime-ingress',
                generation: 2,
                reason: null,
            },
            servedFromCache: true,
            ageMs: 0,
        })

        setNow(NOW + 15_000)
        const later = await run(service.serveDuringPartition())
        expect(later.ageMs).toBe(15_000)
        expect(dir).toContain('ingress-last-good-service-')
    })

    it('increments generation when omitted and supports custom lanes', async () => {
        const { service, run } = makeWorld()
        const first = await run(service.cacheIfValid({ content: CONTENT }))
        expect(first.generation).toBe(1)
        const second = await run(service.cacheIfValid({ content: CONTENT }))
        expect(second.generation).toBe(2)
        const edge = await run(
            service.cacheIfValid({ lane: 'edge', content: 'app=10.0.0.2:8080' })
        )
        expect(edge).toMatchObject({ lane: 'edge', generation: 1 })
        expect(await run(service.lastGood('edge'))).toEqual(edge)
    })

    it('refuses invalid documents and keeps the previous valid cache intact', async () => {
        const { dir, service, run, fail } = makeWorld()
        const good = await run(service.cacheIfValid({ content: CONTENT }))
        const invalidInputs = [
            { content: {} },
            { content: '   ' },
            { content: { routes: [], apiKey: 'raw' } },
            { content: CONTENT, contentHash: 'b'.repeat(64) },
            { content: CONTENT, schemaVersion: 0 },
            { content: CONTENT, source: '' },
        ]
        for (const input of invalidInputs) {
            const error = await fail(service.cacheIfValid(input))
            expect(error).toBeInstanceOf(LastGoodIngressStoreError)
            expect(error.detailKind).toBe('invalid')
            expect(error.manualPath).toBe(LAST_GOOD_INGRESS_MANUAL_PATH)
        }
        expect(await run(service.lastGood())).toEqual(good)
        expect(dir).toContain('ingress-last-good-service-')
    })

    it('fails with typed missing and corrupt refusals naming the manual path', async () => {
        const { dir, service, run, fail } = makeWorld()
        const missing = await fail(service.lastGood())
        expect(missing).toBeInstanceOf(LastGoodIngressStoreError)
        expect(missing).toMatchObject({
            detailKind: 'missing',
            operation: 'lastGood',
        })
        expect(missing.manualPath).toBe(LAST_GOOD_INGRESS_MANUAL_PATH)
        expect(missing.publicMessage()).toContain('fleet snapshot')
        expect(missing.publicMessage()).toContain('ingress snapshots')

        const partitionMissing = await fail(service.serveDuringPartition())
        expect(partitionMissing).toMatchObject({
            detailKind: 'missing',
            operation: 'serveDuringPartition',
        })
        expect(partitionMissing.manualPath).toBe(LAST_GOOD_INGRESS_MANUAL_PATH)

        await run(service.cacheIfValid({ content: CONTENT }))
        writeFileSync(join(dir, 'default.json'), '{broken', {
            encoding: 'utf8',
            mode: 0o600,
        })
        const corrupt = await fail(service.lastGood())
        expect(corrupt).toMatchObject({
            detailKind: 'corrupt',
            operation: 'lastGood',
        })
        expect(corrupt.manualPath).toBe(LAST_GOOD_INGRESS_MANUAL_PATH)

        const corruptServe = await fail(service.serveDuringPartition())
        expect(corruptServe).toMatchObject({
            detailKind: 'corrupt',
            operation: 'serveDuringPartition',
        })

        const corruptStatus = await run(service.status())
        expect(corruptStatus).toMatchObject({
            lane: 'default',
            presence: 'corrupt',
            schemaVersion: null,
            contentHash: null,
            savedAt: null,
            source: null,
            generation: null,
        })
    })

    it('reports absent status without throwing and validates lanes', async () => {
        const { service, run, fail } = makeWorld()
        const absent = await run(service.status('edge'))
        expect(absent).toMatchObject({
            lane: 'edge',
            presence: 'absent',
            schemaVersion: null,
            contentHash: null,
            savedAt: null,
            source: null,
            generation: null,
        })
        const invalidLane = await fail(service.lastGood('../escape'))
        expect(invalidLane).toBeInstanceOf(LastGoodIngressStoreError)
        expect(invalidLane).toMatchObject({ detailKind: 'invalid' })
        const invalidLaneStatus = await fail(service.status('UPPER'))
        expect(invalidLaneStatus).toMatchObject({ detailKind: 'invalid' })
    })
})
