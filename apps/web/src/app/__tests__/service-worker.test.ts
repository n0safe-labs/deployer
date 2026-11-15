import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type WorkerListener = (event: { data?: unknown }) => void

const hoisted = vi.hoisted(() => ({
    workerOptions: [] as Record<string, unknown>[],
    addEventListeners: vi.fn(),
}))

vi.mock('serwist', () => ({
    Serwist: class {
        constructor(options: Record<string, unknown>) {
            hoisted.workerOptions.push(options)
        }
        addEventListeners = hoisted.addEventListeners
    },
}))

const MANIFEST = [{ url: '/_next/static/app.js', revision: 'rev-1' }]

/**
 * `src/app/sw.ts` is the whole service worker: a static worker with no module
 * export, so the test imports it as a side-effect module against a stubbed
 * worker global.
 */
async function loadWorker(manifest: { url: string; revision: string }[]) {
    const listeners = new Map<string, WorkerListener>()
    const workerSelf = {
        __SW_MANIFEST: manifest,
        addEventListener: vi.fn((type: string, listener: WorkerListener) => {
            listeners.set(type, listener)
        }),
        skipWaiting: vi.fn().mockResolvedValue(undefined),
    }
    vi.stubGlobal('self', workerSelf)
    await import('../sw')
    return { workerSelf, listeners }
}

beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    hoisted.workerOptions.length = 0
})

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('service worker', () => {
    it('precaches the build manifest and takes over the new clients', async () => {
        const { workerSelf } = await loadWorker(MANIFEST)

        expect(hoisted.workerOptions).toHaveLength(1)
        expect(hoisted.workerOptions[0]).toEqual({
            precacheEntries: workerSelf.__SW_MANIFEST,
            skipWaiting: true,
            clientsClaim: true,
            navigationPreload: true,
        })
        // install/activate/fetch are wired by Serwist, not hand-written here.
        expect(hoisted.addEventListeners).toHaveBeenCalledTimes(1)
    })

    it('activates a waiting worker when the page sends SKIP_WAITING', async () => {
        const { workerSelf, listeners } = await loadWorker(MANIFEST)
        const onMessage = listeners.get('message')

        expect(onMessage).toBeTypeOf('function')
        await onMessage?.({ data: { type: 'SKIP_WAITING' } })

        expect(workerSelf.skipWaiting).toHaveBeenCalledTimes(1)
    })

    it('ignores unrelated messages and malformed payloads', async () => {
        const { workerSelf, listeners } = await loadWorker(MANIFEST)
        const onMessage = listeners.get('message')

        await onMessage?.({ data: { type: 'PING' } })
        await onMessage?.({ data: null })

        expect(workerSelf.skipWaiting).not.toHaveBeenCalled()
    })
})
