import {
    chmodSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import {
    LastGoodIngressStore,
    LastGoodIngressStoreError,
    lastGoodIngressContentHash,
} from './last-good-ingress-store'

const dirs: string[] = []
const freshDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'last-good-ingress-store-'))
    dirs.push(dir)
    return join(dir, 'cache')
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
const fail = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.runPromise(Effect.flip(effect)) as Promise<E>

const NOW = 1_700_000_000_000
const CONTENT = { routes: [{ host: 'app.example.test', port: 8080 }] }

describe('LastGoodIngressStore', () => {
    it('persists entries across reopen with owner-only permissions', async () => {
        const dir = freshDir()
        const store = new LastGoodIngressStore.live(dir)
        const entry = await run(
            store.save({
                content: CONTENT,
                savedAt: NOW,
                source: 'runtime-ingress',
                generation: 3,
            })
        )
        expect(entry).toEqual({
            lane: 'default',
            schemaVersion: 1,
            content: CONTENT,
            contentHash: lastGoodIngressContentHash(CONTENT),
            savedAt: NOW,
            source: 'runtime-ingress',
            generation: 3,
        })
        expect(statSync(dir).mode & 0o777).toBe(0o700)
        expect(statSync(join(dir, 'default.json')).mode & 0o777).toBe(0o600)

        const reopened = new LastGoodIngressStore.live(dir)
        expect(await run(reopened.read())).toEqual(entry)
        expect(await run(reopened.status())).toMatchObject({
            lane: 'default',
            presence: 'present',
            schemaVersion: 1,
            contentHash: entry.contentHash,
            savedAt: NOW,
            source: 'runtime-ingress',
            generation: 3,
            reason: null,
        })
        expect(await run(reopened.list())).toEqual([entry])
    })

    it('supports string content, multiple lanes and sequential generations', async () => {
        const dir = freshDir()
        const store = new LastGoodIngressStore.live(dir)
        const first = await run(
            store.save({ content: 'upstream app=10.0.0.2:8080', savedAt: NOW })
        )
        const second = await run(
            store.save({ content: CONTENT, savedAt: NOW + 1 })
        )
        expect(first.generation).toBe(1)
        expect(second.generation).toBe(2)
        expect(first.content).toBe('upstream app=10.0.0.2:8080')

        const edge = await run(
            store.save({
                lane: 'edge',
                content: { routes: [] },
                savedAt: NOW + 2,
                generation: 7,
            })
        )
        expect(edge.lane).toBe('edge')
        expect(edge.generation).toBe(7)
        expect((await run(store.list())).map((item) => item.lane)).toEqual([
            'default',
            'edge',
        ])
    })

    it('keeps the previous valid file when a save is invalid or fails validation', async () => {
        const dir = freshDir()
        const store = new LastGoodIngressStore.live(dir)
        const saved = await run(store.save({ content: CONTENT, savedAt: NOW }))
        const path = join(dir, 'default.json')
        const before = readFileSync(path, 'utf8')

        const empty = await fail(store.save({ content: {}, savedAt: NOW + 1 }))
        expect(empty).toBeInstanceOf(LastGoodIngressStoreError)
        expect(empty).toMatchObject({
            operation: 'save',
            lane: 'default',
            detailKind: 'invalid',
        })
        const blank = await fail(store.save({ content: '   ' }))
        expect(blank).toMatchObject({ detailKind: 'invalid' })
        const secret = await fail(
            store.save({ content: { routes: [], password: 'raw' } })
        )
        expect(secret).toMatchObject({ detailKind: 'invalid' })
        const badHash = await fail(
            store.save({ content: CONTENT, contentHash: 'b'.repeat(64) })
        )
        expect(badHash).toMatchObject({ detailKind: 'invalid' })
        const invalidLane = await fail(
            store.save({ lane: '../escape', content: CONTENT })
        )
        expect(invalidLane).toMatchObject({ detailKind: 'invalid' })

        expect(readFileSync(path, 'utf8')).toBe(before)
        expect(await run(store.read())).toEqual(saved)
    })

    it('returns typed missing and corrupt refusals instead of a fake empty entry', async () => {
        const dir = freshDir()
        const store = new LastGoodIngressStore.live(dir)
        expect(await fail(store.read())).toMatchObject({
            detailKind: 'missing',
            lane: 'default',
        })
        expect(await fail(store.read('edge'))).toMatchObject({
            detailKind: 'missing',
            lane: 'edge',
        })
        expect(await run(store.status('edge'))).toMatchObject({
            lane: 'edge',
            presence: 'absent',
            schemaVersion: null,
            contentHash: null,
            savedAt: null,
            source: null,
            generation: null,
        })

        await run(store.save({ content: CONTENT, savedAt: NOW }))
        const path = join(dir, 'default.json')
        writeFileSync(path, '{broken', { encoding: 'utf8', mode: 0o600 })
        const corrupt = await fail(store.read())
        expect(corrupt).toBeInstanceOf(LastGoodIngressStoreError)
        expect(corrupt).toMatchObject({
            detailKind: 'corrupt',
            lane: 'default',
        })
        expect(await run(store.status())).toMatchObject({
            lane: 'default',
            presence: 'corrupt',
            schemaVersion: null,
            contentHash: null,
            savedAt: null,
            source: null,
            generation: null,
        })
        expect(await run(store.status())).toMatchObject({
            reason: expect.stringContaining('not valid JSON'),
        })
        const listError = await fail(store.list())
        expect(listError).toBeInstanceOf(LastGoodIngressStoreError)
        expect(listError).toMatchObject({
            operation: 'list',
            detailKind: 'corrupt',
        })
    })

    it('detects content tampering against the stored content hash', async () => {
        const dir = freshDir()
        const store = new LastGoodIngressStore.live(dir)
        await run(store.save({ content: CONTENT, savedAt: NOW }))
        const path = join(dir, 'default.json')
        const raw = JSON.parse(readFileSync(path, 'utf8')) as {
            content: unknown
            lane: string
        }
        raw.content = { routes: [{ host: 'evil.example.test' }] }
        writeFileSync(path, JSON.stringify(raw), {
            encoding: 'utf8',
            mode: 0o600,
        })

        const corrupt = await fail(store.read())
        expect(corrupt).toMatchObject({
            detailKind: 'corrupt',
            lane: 'default',
        })
        expect(corrupt.reason).toContain('hash')
        expect(await run(store.status())).toMatchObject({
            presence: 'corrupt',
            contentHash: null,
        })
        await expect(
            run(store.save({ content: CONTENT, savedAt: NOW + 1 }))
        ).resolves.toMatchObject({ lane: 'default' })
        chmodSync(path, 0o600)
    })

    it('validates content hashing deterministically', () => {
        expect(lastGoodIngressContentHash({ b: 2, a: 1 })).toBe(
            lastGoodIngressContentHash({ a: 1, b: 2 })
        )
        expect(lastGoodIngressContentHash(CONTENT)).toMatch(/^[0-9a-f]{64}$/)
    })
})
