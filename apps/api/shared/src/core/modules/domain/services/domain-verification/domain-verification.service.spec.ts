import { Effect, Logger, References } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '../../../database/storage'
import { ProjectDomainNotFoundError } from '../../errors'

import { DomainVerificationService } from './domain-verification.service'

import type { ProjectDomainRepositoryShape } from '../../repositories/project-domain.repository'

const resolveTxt = vi.fn()

vi.mock('dns/promises', () => ({
    resolveTxt: (name: string) => resolveTxt(name),
}))

const verified = {
    id: 'd1',
    projectId: 'p1',
    domain: 'a.test',
    verificationStatus: 'verified',
    verifiedAt: new Date(0),
    verificationToken: 'token',
    metadata: {},
}

function service(domain: unknown, pending: unknown[] = []) {
    const repository = {
        findById: vi.fn((id: string) => {
            const own = (domain as { id?: string }).id
            if (id === own) return Effect.succeed(domain)
            return Effect.succeed(
                pending.find((row) => (row as { id: string }).id === id) ?? null
            )
        }),
        update: vi.fn(() => Effect.succeed(domain)),
        findPending: vi.fn(() => Effect.succeed(pending)),
        findByProjectId: vi.fn(() =>
            Effect.succeed([
                { verificationStatus: 'pending' },
                { verificationStatus: 'verified' },
            ])
        ),
    } as unknown as ProjectDomainRepositoryShape
    return {
        repository,
        service: new DomainVerificationService.live(repository, {} as never),
    }
}

const pending = {
    id: 'd2',
    projectId: 'p1',
    domain: 'b.test',
    verificationStatus: 'pending',
    verifiedAt: null,
    verificationToken: 'token',
    lastVerificationAttempt: null,
    metadata: {},
}

/**
 * Runs an operation with the database port its repository leaves open; the fake repository never
 * touches it, and providing it is what discharges the channel.
 */
const run = <A, E>(effect: Effect.Effect<A, E, DatabasePort>): Promise<A> =>
    Effect.runPromise(Effect.provideService(effect, DatabasePort, {} as never))

function captureLogs() {
    const entries: { level: string; message: string }[] = []
    const layer = Logger.layer([
        Logger.make(({ message, logLevel }) => {
            entries.push({
                level: logLevel,
                message: Array.isArray(message)
                    ? message.map((part) => String(part)).join(' ')
                    : String(message),
            })
        }),
    ])
    const at = (level: string) =>
        entries.filter((entry) => entry.level === level)
    const runWithLogs = <A, E>(
        effect: Effect.Effect<A, E, DatabasePort>
    ): Promise<A> =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(DatabasePort, {} as never),
                Effect.provideService(References.MinimumLogLevel, 'Debug'),
                Effect.provide(layer)
            )
        )
    return { entries, at, runWithLogs }
}

describe('DomainVerificationService', () => {
    beforeEach(() => {
        resolveTxt.mockReset()
    })

    it('fails with ProjectDomainNotFoundError when the domain belongs to another project', async () => {
        const error = await run(
            Effect.flip(
                service(verified).service.verifyProjectDomain('other', 'd1')
            )
        )
        expect(error).toBeInstanceOf(ProjectDomainNotFoundError)
    })

    it('answers an already verified domain without touching DNS or the row', async () => {
        const t = service(verified)
        const result = await run(t.service.verifyProjectDomain('p1', 'd1'))
        expect(result).toMatchObject({ success: true, status: 'verified' })
        expect(t.repository.update).not.toHaveBeenCalled()
        expect(resolveTxt).not.toHaveBeenCalled()
    })

    it('generates the ONE canonical TXT record under _deployer-verify', () => {
        const instructions = service(
            verified
        ).service.getVerificationInstructions('a.test', 'token')
        expect(instructions).toMatchObject({
            method: 'txt_record',
            recordName: '_deployer-verify.a.test',
            recordValue: 'token',
        })
    })

    it('verifies when the TXT record carries the token, and records what it saw', async () => {
        resolveTxt.mockResolvedValueOnce([['token']])
        const t = service(pending)
        const result = await run(t.service.verifyProjectDomain('p1', 'd2'))
        expect(result).toMatchObject({ success: true, status: 'verified' })
        expect(t.repository.update).toHaveBeenCalledWith(
            'd2',
            expect.objectContaining({
                verificationStatus: 'verified',
                metadata: expect.objectContaining({
                    verification: expect.objectContaining({
                        observed: ['token'],
                        status: 'found',
                    }),
                }),
            })
        )
    })

    it('marks a definitively missing record failed', async () => {
        resolveTxt.mockRejectedValueOnce(
            Object.assign(new Error('not found'), { code: 'ENOTFOUND' })
        )
        const t = service(pending)
        const result = await run(t.service.verifyProjectDomain('p1', 'd2'))
        expect(result).toMatchObject({ success: false, status: 'failed' })
        expect(t.repository.update).toHaveBeenCalledWith(
            'd2',
            expect.objectContaining({ verificationStatus: 'failed' })
        )
    })

    it('keeps the domain pending when DNS did not answer', async () => {
        resolveTxt.mockRejectedValueOnce(
            Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })
        )
        const t = service(pending)
        const result = await run(t.service.verifyProjectDomain('p1', 'd2'))
        expect(result).toMatchObject({ success: false, status: 'pending' })
        expect(t.repository.update).toHaveBeenCalledWith(
            'd2',
            expect.objectContaining({ verificationStatus: 'pending' })
        )
    })

    it('counts pending domains', async () => {
        expect(
            await run(service(verified).service.getPendingDomainsCount('p1'))
        ).toBe(1)
    })

    it('retries recent failures only after the backoff', async () => {
        resolveTxt.mockResolvedValue([['other']])
        const justTried = {
            ...pending,
            verificationStatus: 'failed',
            lastVerificationAttempt: new Date(),
        }
        const t = service(verified, [justTried])
        await run(t.service.autoVerifyPendingDomains())
        expect(resolveTxt).not.toHaveBeenCalled()
    })

    it('retries a failed row whose backoff elapsed', async () => {
        resolveTxt.mockResolvedValue([['other']])
        const old = {
            ...pending,
            verificationStatus: 'failed',
            lastVerificationAttempt: new Date(Date.now() - 10 * 60_000),
        }
        const t = service(verified, [old])
        await run(t.service.autoVerifyPendingDomains())
        expect(resolveTxt).toHaveBeenCalledWith('_deployer-verify.b.test')
    })

    it('stops sweeping a domain that already missed the attempt cap', async () => {
        resolveTxt.mockResolvedValue([['other']])
        const capped = {
            ...pending,
            verificationStatus: 'failed',
            lastVerificationAttempt: new Date(Date.now() - 10 * 60_000),
            metadata: { verification: { attempts: 1000 } },
        }
        const t = service(verified, [capped])
        await run(t.service.autoVerifyPendingDomains())
        expect(resolveTxt).not.toHaveBeenCalled()
    })

    it('logs only an idle debug summary when no domain is due', async () => {
        const justTried = {
            ...pending,
            verificationStatus: 'failed',
            lastVerificationAttempt: new Date(),
        }
        const t = service(verified, [justTried])
        const logs = captureLogs()
        await logs.runWithLogs(t.service.autoVerifyPendingDomains())
        expect(logs.at('Info')).toHaveLength(0)
        expect(logs.at('Warn')).toHaveLength(0)
        expect(logs.at('Error')).toHaveLength(0)
        const debug = logs.at('Debug')
        expect(debug).toHaveLength(1)
        expect(debug[0]?.message).toContain('idle')
    })

    it('logs an info work summary and verified domain, and a debug completed summary, for due work', async () => {
        resolveTxt.mockResolvedValue([['token']])
        const t = service(verified, [pending])
        const logs = captureLogs()
        await logs.runWithLogs(t.service.autoVerifyPendingDomains())
        const infos = logs.at('Info').map((entry) => entry.message)
        expect(
            infos.some((message) => message.includes('1 due domains to verify'))
        ).toBe(true)
        expect(infos).toContain('Auto-verified domain: b.test')
        expect(logs.at('Warn')).toHaveLength(0)
        expect(logs.at('Error')).toHaveLength(0)
        const completed = logs
            .at('Debug')
            .find((entry) =>
                entry.message.includes('Auto-verification completed')
            )
        expect(completed?.message).toContain('1 verified')
        expect(completed?.message).toContain('0 failed')
        expect(completed?.message).toContain('0 errors')
    })

    it('re-arms the cap when the operator retries by hand', async () => {
        resolveTxt.mockRejectedValueOnce(
            Object.assign(new Error('not found'), { code: 'ENOTFOUND' })
        )
        const capped = {
            ...pending,
            verificationStatus: 'failed',
            metadata: { verification: { attempts: 1000 } },
        }
        const t = service(capped)
        await run(t.service.retryVerification('p1', 'd2'))
        // A manual retry starts a fresh streak, so the sweep will ask DNS again.
        expect(t.repository.update).toHaveBeenCalledWith(
            'd2',
            expect.objectContaining({
                verificationStatus: 'pending',
                metadata: expect.objectContaining({
                    verification: expect.objectContaining({ attempts: 0 }),
                }),
            })
        )
    })

    it('declares its sweep in the shape, and no onModuleInit', () => {
        const { service: s } = service(verified)
        expect(s.run).toBeTypeOf('function')
        expect((s as { onModuleInit?: unknown }).onModuleInit).toBeUndefined()
    })

    it('builds a verification token carrying the domain', () => {
        expect(
            service(verified).service.generateVerificationToken('a.test')
        ).toMatch(/^deployer-verify-[0-9a-f]{32}-a\.test$/)
    })
})
