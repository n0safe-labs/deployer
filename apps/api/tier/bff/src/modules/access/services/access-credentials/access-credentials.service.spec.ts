import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import {
    IdentityReadsPort,
    ProjectReadsPort,
} from '@/clients/service-clients.clients.port'

import {
    AccessCredentialsService,
    INVITATION_ACCEPTED_REDIRECT,
} from './access-credentials.service'

/**
 * The two PUBLIC invitation procedures: what the accept page reads and the call that spends the token.
 *
 * The BFF reshapes; identity decides. These cases pin the reshaping and that the spend is delegated
 * untouched, so the BFF never reimplements the single-use rule.
 */
function makeService(
    overrides: {
        preview?: ReturnType<typeof vi.fn>
        accept?: ReturnType<typeof vi.fn>
        apiKeyCreate?: ReturnType<typeof vi.fn>
        apiKeyRotate?: ReturnType<typeof vi.fn>
    } = {}
) {
    const preview =
        overrides.preview ??
        vi.fn(() =>
            Effect.succeed({
                email: 'new@example.com',
                role: 'operator',
                invitedBy: 'Ada',
                expiresAt: new Date('2026-11-25T12:00:00Z'),
                state: 'pending' as const,
            })
        )
    const accept =
        overrides.accept ??
        vi.fn(() =>
            Effect.succeed({
                userId: 'u-new',
                email: 'new@example.com',
                role: 'operator',
            })
        )
    const apiKeyCreate = overrides.apiKeyCreate ?? vi.fn()
    const apiKeyRotate = overrides.apiKeyRotate ?? vi.fn()
    const service = provideTo(new AccessCredentialsService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(IdentityReadsPort, {
                effect: {
                    invitation: { preview, accept },
                    apiKey: { create: apiKeyCreate, rotate: apiKeyRotate },
                },
            } as unknown as IdentityReadsPort['Service']),
            // The service class also composes API-key scope names through this port; the
            // invitation procedures never reach it, but the class's context names it.
            Effect.provideService(
                ProjectReadsPort,
                {} as ProjectReadsPort['Service']
            )
        )
    )
    return { service, preview, accept, apiKeyCreate, apiKeyRotate }
}

describe('previewInvitation', () => {
    it('asks identity by token and answers only what the page greets with', async () => {
        const { service, preview } = makeService()

        const answer = await Effect.runPromise(
            service.previewInvitation('t'.repeat(43))
        )

        expect(preview).toHaveBeenCalledWith({
            query: { token: 't'.repeat(43) },
        })
        expect(answer).toEqual({
            email: 'new@example.com',
            role: 'operator',
            roleLabel: 'operator',
            invitedBy: 'Ada',
            expiresAt: '2026-11-25T12:00:00.000Z',
            state: 'pending',
        })
    })

    it('passes a lapsed state through so the page can say why the link no longer works', async () => {
        const { service } = makeService({
            preview: vi.fn(() =>
                Effect.succeed({
                    email: 'x@example.com',
                    role: 'viewer',
                    invitedBy: null,
                    expiresAt: new Date('2026-11-01T00:00:00Z'),
                    state: 'expired' as const,
                })
            ),
        })

        const answer = await Effect.runPromise(
            service.previewInvitation('t'.repeat(43))
        )

        expect(answer.state).toBe('expired')
        expect(answer.invitedBy).toBeNull()
    })

    it('fails when identity does not know the token, never inventing a state', async () => {
        const { service } = makeService({
            preview: vi.fn(() => Effect.fail(new Error('not valid'))),
        })

        await expect(
            Effect.runPromise(service.previewInvitation('t'.repeat(43)))
        ).rejects.toThrow()
    })
})

describe('acceptInvitation', () => {
    it('delegates the spend to identity and sends the new account to sign in', async () => {
        const { service, accept } = makeService()

        const answer = await Effect.runPromise(
            service.acceptInvitation('t'.repeat(43), 'Ada', 'correct horse')
        )

        expect(accept).toHaveBeenCalledWith({
            token: 't'.repeat(43),
            name: 'Ada',
            password: 'correct horse',
        })
        expect(answer).toEqual({
            ok: true,
            redirectTo: INVITATION_ACCEPTED_REDIRECT,
        })
    })

    it('does not answer ok when identity refuses the token', async () => {
        const { service } = makeService({
            accept: vi.fn(() => Effect.fail(new Error('spent'))),
        })

        await expect(
            Effect.runPromise(
                service.acceptInvitation('t'.repeat(43), 'Ada', 'correct horse')
            )
        ).rejects.toThrow()
    })
})

describe('API key allowlists', () => {
    const storedKey = {
        id: 'k-1',
        name: 'ci-deploy',
        start: 'dk_abc',
        role: 'viewer',
        permissions: ['service:deploy'],
        scope: { type: 'platform' as const },
        ipAllowlist: ['203.0.113.0/24'],
        rotatedFromId: null,
        rotatedToId: null,
        rotationEndsAt: null,
        expiresAt: new Date('2027-01-01T00:00:00Z'),
        createdAt: new Date('2026-12-01T00:00:00Z'),
        lastUsedAt: null,
        enabled: true,
        revokedAt: null,
    }

    it('forwards the create allowlist to identity and carries it on the mapped key', async () => {
        const apiKeyCreate = vi.fn((_input: unknown) =>
            Effect.succeed({ apiKey: storedKey, key: 'dk_secret' })
        )
        const { service } = makeService({ apiKeyCreate })

        const answer = await Effect.runPromise(
            service.mintKey('ci-deploy', 'viewer', 30, { type: 'platform' }, [
                '203.0.113.0/24',
            ])
        )

        expect(apiKeyCreate).toHaveBeenCalledWith({
            name: 'ci-deploy',
            role: 'viewer',
            expiresInDays: 30,
            scope: { type: 'platform' },
            ipAllowlist: ['203.0.113.0/24'],
        })
        expect(answer.apiKey.ipAllowlist).toEqual(['203.0.113.0/24'])
        expect(answer.key).toBe('dk_secret')
    })

    it('omits the create allowlist when the caller did not send one', async () => {
        const apiKeyCreate = vi.fn((_input: unknown) =>
            Effect.succeed({ apiKey: storedKey, key: 'dk_secret' })
        )
        const { service } = makeService({ apiKeyCreate })

        await Effect.runPromise(
            service.mintKey('ci-deploy', 'viewer', 30, { type: 'platform' })
        )

        expect(apiKeyCreate.mock.calls[0]?.[0]).not.toHaveProperty(
            'ipAllowlist'
        )
    })

    it('forwards a rotate allowlist override, including an empty clear list', async () => {
        const apiKeyRotate = vi.fn(() =>
            Effect.succeed({
                apiKey: { ...storedKey, ipAllowlist: [] },
                key: 'dk_new',
                rotated: storedKey,
            })
        )
        const { service } = makeService({ apiKeyRotate })

        const answer = await Effect.runPromise(
            service.rotateKey('k-1', { overlapHours: 24, ipAllowlist: [] })
        )

        expect(apiKeyRotate).toHaveBeenCalledWith({
            params: { id: 'k-1' },
            body: { overlapHours: 24, ipAllowlist: [] },
        })
        expect(answer.apiKey.ipAllowlist).toEqual([])
        expect(answer.key).toBe('dk_new')
    })

    it('preserves the stored allowlist when rotate sends no override', async () => {
        const apiKeyRotate = vi.fn(() =>
            Effect.succeed({
                apiKey: { ...storedKey, id: 'k-2' },
                key: 'dk_new',
                rotated: storedKey,
            })
        )
        const { service } = makeService({ apiKeyRotate })

        const answer = await Effect.runPromise(
            service.rotateKey('k-1', { overlapHours: 24 })
        )

        expect(apiKeyRotate).toHaveBeenCalledWith({
            params: { id: 'k-1' },
            body: { overlapHours: 24 },
        })
        expect(answer.apiKey.ipAllowlist).toEqual(['203.0.113.0/24'])
    })
})
