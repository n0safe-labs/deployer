import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const captured = vi.hoisted(() => ({
    entries: [] as Array<{
        level: string
        message: string
        args: unknown[]
    }>,
}))

vi.mock('@/lib/system/logger', () => {
    const make = (level: string) => (message: string, ...args: unknown[]) => {
        captured.entries.push({ level, message, args })
    }
    const log = {
        debug: make('debug'),
        info: make('info'),
        warn: make('warn'),
        error: make('error'),
        child: () => log,
        scope: () => log,
    }
    return { createLogger: () => log, logger: log }
})

type HealthRoute = typeof import('./route')

async function loadRoute(): Promise<HealthRoute> {
    vi.resetModules()
    return await import('./route')
}

function entriesNamed(message: string, level?: string) {
    return captured.entries.filter(
        (entry) =>
            entry.message === message &&
            (level === undefined || entry.level === level)
    )
}

describe('health route', () => {
    beforeEach(() => {
        captured.entries.length = 0
        vi.stubEnv('API_URL', 'http://bff:3007')
    })

    afterEach(() => {
        vi.unstubAllGlobals()
        vi.unstubAllEnvs()
        vi.resetModules()
    })

    it('stays 200 when the API is up and logs the one-time state transition', async () => {
        const fetchMock = vi.fn(
            async () =>
                new Response(JSON.stringify({ state: 'healthy' }), {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                })
        )
        vi.stubGlobal('fetch', fetchMock)
        const { GET } = await loadRoute()

        const first = await GET()
        expect(first.status).toBe(200)
        expect(first.headers.get('cache-control')).toBe('no-store')
        await expect(first.json()).resolves.toMatchObject({
            ok: true,
            api: 'up',
        })

        const second = await GET()
        expect(second.status).toBe(200)

        const changes = entriesNamed('health api state changed', 'info')
        expect(changes).toHaveLength(1)
        expect(changes[0]?.args[0]).toMatchObject({
            apiState: 'up',
            previousState: null,
        })
        expect(fetchMock).toHaveBeenCalledWith(
            'http://bff:3007/health/platform',
            expect.objectContaining({ cache: 'no-store' })
        )
    })

    it('still returns 200 when the API is down, warns once and keeps repeated failures at debug', async () => {
        const fetchMock = vi.fn(async () => {
            throw new TypeError('connect ECONNREFUSED 172.18.0.8:3007')
        })
        vi.stubGlobal('fetch', fetchMock)
        const { GET } = await loadRoute()

        for (let i = 0; i < 3; i += 1) {
            const res = await GET()
            expect(res.status).toBe(200)
            await expect(res.json()).resolves.toMatchObject({
                ok: true,
                api: 'down',
            })
        }

        const warnings = entriesNamed('health api state changed', 'warn')
        expect(warnings).toHaveLength(1)
        expect(warnings[0]?.args[0]).toMatchObject({
            apiState: 'down',
            previousState: null,
            errorName: 'TypeError',
        })
        const debugFailures = entriesNamed('health api probe failed', 'debug')
        expect(debugFailures).toHaveLength(2)
        expect(debugFailures[0]?.args[0]).toMatchObject({
            apiState: 'down',
            errorName: 'TypeError',
        })
        const serialized = JSON.stringify(captured.entries)
        expect(serialized).not.toContain('stack')
        expect(serialized).not.toContain('ECONNREFUSED')
        expect(serialized).not.toContain('172.18.0.8')
    })

    it('logs recovery at info only when the API comes back up', async () => {
        const fetchMock = vi
            .fn()
            .mockRejectedValueOnce(new TypeError('down'))
            .mockRejectedValueOnce(new TypeError('down'))
            .mockResolvedValue(new Response('{}', { status: 200 }))
        vi.stubGlobal('fetch', fetchMock)
        const { GET } = await loadRoute()

        expect((await GET()).status).toBe(200)
        expect((await GET()).status).toBe(200)
        expect((await GET()).status).toBe(200)

        const stateChanges = captured.entries.filter(
            (entry) => entry.message === 'health api state changed'
        )
        expect(stateChanges).toHaveLength(2)
        expect(stateChanges[0]).toMatchObject({ level: 'warn' })
        expect(stateChanges[0]?.args[0]).toMatchObject({
            apiState: 'down',
        })
        expect(stateChanges[1]).toMatchObject({ level: 'info' })
        expect(stateChanges[1]?.args[0]).toMatchObject({
            apiState: 'up',
            previousState: 'down',
        })
    })

    it('reports unknown and logs once when API_URL is missing', async () => {
        vi.stubEnv('API_URL', '')
        const fetchMock = vi.fn()
        vi.stubGlobal('fetch', fetchMock)
        const { GET } = await loadRoute()

        const first = await GET()
        const second = await GET()
        await expect(first.json()).resolves.toMatchObject({ api: 'unknown' })
        await expect(second.json()).resolves.toMatchObject({ api: 'unknown' })
        expect(fetchMock).not.toHaveBeenCalled()
        const warnings = entriesNamed('health api state changed', 'warn')
        expect(warnings).toHaveLength(1)
        expect(warnings[0]?.args[0]).toMatchObject({
            apiState: 'unknown',
            errorName: 'MissingApiUrl',
        })
    })
})
