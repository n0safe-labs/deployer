import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type {
    MfaPolicyView,
    OrganizationMfaPolicyView,
} from '@deployer/bff-contracts'

import {
    BffClient,
    type BffClientShape,
    type BffEffectClient,
} from '../../../client/bff-client'
import {
    CredentialStore,
    type CredentialStoreShape,
} from '../../../client/credential-store'

import {
    SecurityCommand,
    SecurityMfaResetCommand,
    SecurityMfaSetCommand,
    SecurityMfaShowCommand,
} from './security.command'
import { SecurityCommandService } from './security.service'

const emptyStore = {} as CredentialStoreShape

function bffWith(client: unknown): BffClientShape {
    return {
        connect: () =>
            Effect.succeed({
                apiUrl: 'http://bff.test',
                profile: null,
                credential: null,
                client: client as BffEffectClient,
            }),
    }
}

function run<A, E>(
    effect: Effect.Effect<
        A,
        E,
        SecurityCommandService | BffClient | CredentialStore
    >,
    client: unknown
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(BffClient, bffWith(client)),
            Effect.provideService(CredentialStore, emptyStore),
            Effect.provideService(
                SecurityCommandService,
                new SecurityCommandService.live() as never
            )
        )
    )
}

const defaultPolicy = {
    enabled: false,
    factor: 'either',
    roles: [],
    projects: [],
    updatedAt: null,
    updatedBy: null,
} satisfies MfaPolicyView

const platformPolicy = {
    enabled: true,
    factor: 'passkey',
    roles: ['admin'],
    projects: ['p1'],
    updatedAt: new Date('2026-12-16T00:00:00.000Z'),
    updatedBy: 'user-1',
} satisfies MfaPolicyView

const organizationPolicy = {
    enabled: true,
    factor: 'totp',
    roles: ['member'],
    projects: [],
    updatedAt: new Date('2026-12-16T01:00:00.000Z'),
    updatedBy: 'user-2',
} satisfies MfaPolicyView

const orgView = {
    organizationId: 'org-1',
    platform: platformPolicy,
    organization: organizationPolicy,
    effective: organizationPolicy,
} satisfies OrganizationMfaPolicyView

describe('security H06 commands', () => {
    it('shows the platform policy with honest disabled defaults', async () => {
        const calls: unknown[] = []
        const client = {
            identitySso: {
                securityPolicy: {
                    get: (input: unknown) => {
                        calls.push(input)
                        return Effect.succeed(defaultPolicy)
                    },
                },
            },
        }
        const result = await run(
            new SecurityMfaShowCommand().execute([], {}),
            client
        )
        expect(calls).toEqual([{}])
        expect(result.data).toBe(defaultPolicy)
        expect(result.human).toContain('Platform MFA policy')
        expect(result.human).toContain('Enabled: no')
        expect(result.human).toContain('Factor: either')
        expect(result.human).toContain('Roles: all roles')
        expect(result.human).toContain('Projects: all projects')
        expect(result.human).toContain('Updated: never')
    })

    it('shows an organization view with null overrides and the effective policy', async () => {
        const calls: unknown[] = []
        const view = {
            organizationId: 'org-1',
            platform: null,
            organization: null,
            effective: defaultPolicy,
        } satisfies OrganizationMfaPolicyView
        const client = {
            identitySso: {
                securityPolicy: {
                    getOrganization: (input: unknown) => {
                        calls.push(input)
                        return Effect.succeed(view)
                    },
                },
            },
        }
        const result = await run(
            new SecurityMfaShowCommand().execute([], {
                organization: 'org-1',
            }),
            client
        )
        expect(calls).toEqual([{ params: { organizationId: 'org-1' } }])
        expect(result.data).toBe(view)
        expect(result.human).toContain('Organization: org-1')
        expect(result.human).toContain('Platform policy: not set')
        expect(result.human).toContain(
            'Organization override: none (inherits platform)'
        )
        expect(result.human).toContain('Effective policy')
        expect(result.human).toContain('Enabled: no')
        expect(result.human).toContain('Updated: never')
    })

    it('sets the platform policy forwarding parsed roles/projects', async () => {
        const calls: unknown[] = []
        const client = {
            identitySso: {
                securityPolicy: {
                    update: (input: unknown) => {
                        calls.push(input)
                        return Effect.succeed(platformPolicy)
                    },
                },
            },
        }
        const result = await run(
            new SecurityMfaSetCommand().execute([], {
                enabled: 'true',
                factor: 'passkey',
                roles: 'admin, member',
                projects: 'p1, p2',
            }),
            client
        )
        expect(calls).toEqual([
            {
                enabled: true,
                factor: 'passkey',
                roles: ['admin', 'member'],
                projects: ['p1', 'p2'],
            },
        ])
        expect(result.data).toBe(platformPolicy)
        expect(result.human).toContain('Updated platform MFA policy.')
        expect(result.human).toContain('Enabled: yes')
        expect(result.human).toContain('Factor: passkey')
        expect(result.human).toContain(
            'Updated: 2026-12-16T00:00:00.000Z by user-1'
        )
    })

    it('sets an organization override with false/empty lists and resets it', async () => {
        const calls: unknown[] = []
        const client = {
            identitySso: {
                securityPolicy: {
                    updateOrganization: (input: unknown) => {
                        calls.push(['updateOrganization', input])
                        return Effect.succeed(orgView)
                    },
                    clearOrganization: (input: unknown) => {
                        calls.push(['clearOrganization', input])
                        return Effect.succeed({
                            organizationId: 'org-1',
                            platform: platformPolicy,
                            organization: null,
                            effective: platformPolicy,
                        })
                    },
                },
            },
        }
        const updated = await run(
            new SecurityMfaSetCommand().execute([], {
                enabled: 'false',
                factor: 'totp',
                organization: 'org-1',
            }),
            client
        )
        const reset = await run(
            new SecurityMfaResetCommand().execute([], {
                organization: 'org-1',
            }),
            client
        )
        expect(calls).toEqual([
            [
                'updateOrganization',
                {
                    params: { organizationId: 'org-1' },
                    body: {
                        enabled: false,
                        factor: 'totp',
                        roles: [],
                        projects: [],
                    },
                },
            ],
            ['clearOrganization', { params: { organizationId: 'org-1' } }],
        ])
        expect(updated.data).toBe(orgView)
        expect(updated.human).toContain(
            'Updated MFA policy for organization org-1.'
        )
        expect(updated.human).toContain('Organization override')
        expect(updated.human).toContain('Effective policy')
        expect(reset.human).toContain(
            'Cleared MFA policy override for organization org-1.'
        )
        expect(reset.human).toContain(
            'Organization override: none (inherits platform)'
        )
        expect(reset.human).toContain('Effective policy')
    })

    it('surfaces a typed refusal unchanged', async () => {
        const refusal = { code: 'FORBIDDEN', message: 'not allowed' }
        const client = {
            identitySso: {
                securityPolicy: {
                    update: () => Effect.fail(refusal),
                },
            },
        }
        await expect(
            run(
                new SecurityMfaSetCommand().execute([], {
                    enabled: 'true',
                    factor: 'either',
                }),
                client
            )
        ).rejects.toBe(refusal)
    })

    it('rejects missing required options through the usage error', async () => {
        const group = await run(new SecurityCommand().execute(), {}).catch(
            (cause: unknown) => cause
        )
        expect(group).toMatchObject({ code: 'USAGE' })

        const missing = await run(
            new SecurityMfaResetCommand().execute([], {}),
            {}
        ).catch((cause: unknown) => cause)
        expect(missing).toMatchObject({ code: 'USAGE' })
    })
})
