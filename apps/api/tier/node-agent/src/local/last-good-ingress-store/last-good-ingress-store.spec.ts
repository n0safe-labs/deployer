import {
    chmodSync,
    closeSync,
    fsyncSync,
    mkdtempSync,
    openSync,
    readFileSync,
    readdirSync,
    renameSync,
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
    type LastGoodIngressFsOps,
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
const fail = <A, E>(effect: Effect.Effect<A, E>): Promise<E> =>
    Effect.runPromise(Effect.flip(effect))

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

    it('fsyncs the temp file before close, renames, then fsyncs the parent directory with no temp leftovers', async () => {
        const dir = freshDir()
        const events: string[] = []
        let dirFd: number | null = null
        let fileFd: number | null = null
        const ops: Partial<LastGoodIngressFsOps> = {
            openSync: (path, flags, mode) => {
                const fd = openSync(
                    path,
                    flags as Parameters<typeof openSync>[1],
                    mode
                )
                if (path === dir) {
                    dirFd = fd
                    events.push('open-dir')
                } else {
                    fileFd = fd
                    events.push(`open-temp:${String(flags)}`)
                }
                return fd
            },
            writeFileSync: (fd, data, options) => {
                events.push('write-temp')
                writeFileSync(fd, data, options)
            },
            chmodSync: (path, mode) => {
                events.push(path === dir ? 'chmod-dir' : 'chmod-temp')
                chmodSync(path, mode)
            },
            fsyncSync: (fd) => {
                if (dirFd === fd) events.push('fsync-dir')
                else if (fileFd === fd) events.push('fsync-file')
                else events.push('fsync-unknown')
                fsyncSync(fd)
            },
            closeSync: (fd) => {
                if (dirFd === fd) events.push('close-dir')
                else if (fileFd === fd) events.push('close-file')
                closeSync(fd)
            },
            renameSync: (from, to) => {
                events.push('rename')
                renameSync(from, to)
            },
        }
        const store = new LastGoodIngressStore.live(dir, ops)
        await run(store.save({ content: CONTENT, savedAt: NOW }))

        expect(events).toEqual([
            'chmod-dir',
            'open-temp:wx',
            'write-temp',
            'chmod-temp',
            'fsync-file',
            'close-file',
            'rename',
            'open-dir',
            'fsync-dir',
            'close-dir',
        ])
        expect(readdirSync(dir)).toEqual(['default.json'])
        expect(statSync(join(dir, 'default.json')).mode & 0o777).toBe(0o600)
    })

    it('keeps the previous file intact and removes the temp file when file fsync fails', async () => {
        const dir = freshDir()
        const store = new LastGoodIngressStore.live(dir)
        const saved = await run(store.save({ content: CONTENT, savedAt: NOW }))
        const path = join(dir, 'default.json')
        const before = readFileSync(path, 'utf8')
        const events: string[] = []
        const failing = new LastGoodIngressStore.live(dir, {
            fsyncSync: () => {
                events.push('fsync')
                throw new Error('fsync boom')
            },
            closeSync: (fd) => {
                events.push('close')
                closeSync(fd)
            },
            rmSync: (target, options) => {
                events.push('rm')
                rmSync(target, options)
            },
        })

        const error = await fail(
            failing.save({ content: { routes: [] }, savedAt: NOW + 1 })
        )
        expect(error).toBeInstanceOf(LastGoodIngressStoreError)
        expect(error).toMatchObject({
            operation: 'save',
            lane: 'default',
            detailKind: 'io',
        })
        expect(error.reason).toContain('fsync boom')
        expect(events).toEqual(['fsync', 'close', 'rm'])
        expect(readFileSync(path, 'utf8')).toBe(before)
        expect(readdirSync(dir)).toEqual(['default.json'])
        expect(await run(store.read())).toEqual(saved)
    })

    it('keeps the previous file intact and removes the temp file when rename fails', async () => {
        const dir = freshDir()
        const store = new LastGoodIngressStore.live(dir)
        const saved = await run(store.save({ content: CONTENT, savedAt: NOW }))
        const path = join(dir, 'default.json')
        const before = readFileSync(path, 'utf8')
        let renameCalls = 0
        const failing = new LastGoodIngressStore.live(dir, {
            renameSync: () => {
                renameCalls += 1
                throw new Error('rename boom')
            },
        })

        const error = await fail(
            failing.save({ content: { routes: [] }, savedAt: NOW + 1 })
        )
        expect(error).toBeInstanceOf(LastGoodIngressStoreError)
        expect(error).toMatchObject({ detailKind: 'io' })
        expect(error.reason).toContain('rename boom')
        expect(renameCalls).toBe(1)
        expect(readFileSync(path, 'utf8')).toBe(before)
        expect(readdirSync(dir)).toEqual(['default.json'])
        expect(await run(store.read())).toEqual(saved)
    })

    it('ignores an unsupported parent-directory fsync error but persists the new file', async () => {
        const dir = freshDir()
        let tempFd: number | null = null
        const store = new LastGoodIngressStore.live(dir, {
            openSync: (path, flags, mode) => {
                const fd = openSync(
                    path,
                    flags as Parameters<typeof openSync>[1],
                    mode
                )
                if (path !== dir) tempFd = fd
                return fd
            },
            fsyncSync: (fd) => {
                if (fd === tempFd) {
                    fsyncSync(fd)
                    return
                }
                throw Object.assign(new Error('dir fsync unsupported'), {
                    code: 'EINVAL',
                })
            },
        })

        await expect(
            run(store.save({ content: CONTENT, savedAt: NOW }))
        ).resolves.toMatchObject({ lane: 'default' })
        expect(readdirSync(dir)).toEqual(['default.json'])
        expect(statSync(join(dir, 'default.json')).mode & 0o777).toBe(0o600)
    })
})
