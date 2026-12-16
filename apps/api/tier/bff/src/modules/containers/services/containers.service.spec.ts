import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ContainersClientsPort } from '../containers.clients.port'

import { ContainersService } from './containers.service'

function makeService(docker: Record<string, unknown>) {
    const effectFor = vi.fn(() => docker)
    const service = new ContainersService.live()
    const run = async <A>(
        effect: Effect.Effect<A, unknown, ContainersClientsPort>
    ): Promise<A> =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(ContainersClientsPort, {
                    effectFor,
                } as never)
            )
        )
    return { service, effectFor, run }
}

describe('BFF containers service G10 passthrough', () => {
    it('forwards file-write encoding (base64) unchanged to the runtime', async () => {
        const write = vi.fn(() => Effect.succeed({ body: { ok: true } }))
        const { service, run } = makeService({
            containers: { filesystem: { write } },
        })
        await expect(
            run(
                service.writeFile({
                    containerId: 'c1',
                    path: '/a.bin',
                    content: 'AA==',
                    encoding: 'base64',
                    createParents: true,
                })
            )
        ).resolves.toEqual({ ok: true })
        expect(write).toHaveBeenCalledWith({
            containerId: 'c1',
            path: '/a.bin',
            content: 'AA==',
            encoding: 'base64',
            createParents: true,
        })
    })

    it('forwards a process signal and maps its ack', async () => {
        const signal = vi.fn(() => Effect.succeed({ body: { ok: true } }))
        const { service, run } = makeService({
            containers: { processes: { signal } },
        })
        await expect(
            run(
                service.processSignal({
                    containerId: 'c1',
                    pid: 42,
                    signal: 'SIGTERM',
                })
            )
        ).resolves.toEqual({ ok: true })
        expect(signal).toHaveBeenCalledWith({
            containerId: 'c1',
            pid: 42,
            signal: 'SIGTERM',
        })
    })

    it('forwards terminal resize and preserves a typed capability refusal', async () => {
        const resize = vi.fn(() => Effect.succeed({ body: { ok: true } }))
        const working = makeService({
            containers: { terminal: { resize } },
        })
        await expect(
            working.run(
                working.service.terminalResize({
                    sessionId: 's1',
                    cols: 100,
                    rows: 30,
                })
            )
        ).resolves.toEqual({ ok: true })

        const refusal = Object.assign(new Error('docker-exec-resize missing'), {
            code: 'VALIDATION',
        })
        const refused = makeService({
            containers: {
                terminal: { resize: vi.fn(() => Effect.fail(refusal)) },
            },
        })
        await expect(
            refused.run(
                refused.service.terminalResize({
                    sessionId: 's1',
                    cols: 100,
                    rows: 30,
                })
            )
        ).rejects.toBe(refusal)
    })

    it('maps persisted metric history and terminal history/replay through the runtime contracts', async () => {
        const metricHistory = vi.fn(() =>
            Effect.succeed({
                containerId: 'c1',
                generatedAt: new Date('2026-01-01T00:00:02.000Z'),
                samples: [
                    {
                        at: new Date('2026-01-01T00:00:01.000Z'),
                        cpu: 10,
                        memory: 20,
                        networkRxKb: 1,
                        networkTxKb: 2,
                        ioReadKb: 3,
                        ioWriteKb: 4,
                    },
                ],
            })
        )
        const sessions = vi.fn(() =>
            Effect.succeed({
                containerId: 'c1',
                generatedAt: new Date('2026-01-01T00:00:02.000Z'),
                sessions: [
                    {
                        sessionId: 's1',
                        containerId: 'c1',
                        nodeId: null,
                        shell: 'sh',
                        user: 'root',
                        workingDir: '/',
                        openedByUserId: 'u1',
                        openedAt: new Date('2026-01-01T00:00:00.000Z'),
                        closedAt: null,
                        closeReason: null,
                        status: 'open' as const,
                        latestSequence: 2,
                    },
                ],
            })
        )
        const history = vi.fn(() =>
            Effect.succeed({
                sessionId: 's1',
                generatedAt: new Date('2026-01-01T00:00:02.000Z'),
                closed: false,
                latestSequence: 2,
                events: [
                    {
                        sequence: 1,
                        sessionId: 's1',
                        timestamp: new Date('2026-01-01T00:00:01.000Z'),
                        type: 'input' as const,
                        data: '[REDACTED]',
                        truncated: false,
                        exitCode: null,
                        redacted: true,
                    },
                ],
            })
        )
        const { service, run } = makeService({
            containers: {
                metricsHistory: metricHistory,
                terminal: { sessions, history },
            },
        })
        const metricResult = await run(
            service.metricHistory('c1', {
                since: '2026-01-01T00:00:00.000Z',
                limit: 100,
            })
        )
        expect(metricHistory).toHaveBeenCalledWith({
            query: {
                containerId: 'c1',
                since: new Date('2026-01-01T00:00:00.000Z'),
                limit: 100,
            },
        })
        expect(metricResult.samples[0]).toMatchObject({
            at: '2026-01-01T00:00:01.000Z',
            cpu: 10,
        })
        expect(metricResult.generatedAt).toBe('2026-01-01T00:00:02.000Z')

        const sessionResult = await run(service.terminalSessions('c1', 10))
        expect(sessions).toHaveBeenCalledWith({
            query: { containerId: 'c1', limit: 10 },
        })
        expect(sessionResult.sessions[0]).toMatchObject({
            sessionId: 's1',
            openedAt: '2026-01-01T00:00:00.000Z',
        })

        const historyResult = await run(
            service.terminalHistory('s1', { afterSequence: 0, limit: 200 })
        )
        expect(history).toHaveBeenCalledWith({
            query: { sessionId: 's1', afterSequence: 0, limit: 200 },
        })
        expect(historyResult.events[0]).toMatchObject({
            at: '2026-01-01T00:00:01.000Z',
            redacted: true,
        })
    })
})
