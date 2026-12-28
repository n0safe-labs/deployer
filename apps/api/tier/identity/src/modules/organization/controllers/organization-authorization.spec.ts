import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { AccessPolicy, auditController } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import {
    OrganizationForbidden,
    OrganizationInvitationInvalid,
} from '../organization.errors'
import { OrganizationInvitationService } from '../services/organization-invitation.service'
import { OrganizationService } from '../services/organization.service'

import { OrganizationInvitationController } from './organization-invitation.controller'
import { OrganizationMemberController } from './organization-member.controller'
import { OrganizationController } from './organization.controller'

const NOW = new Date('2026-12-01T12:00:00.000Z')
const TOKEN = 'organization-invitation-token-1234567890'

const ORGANIZATION = {
    id: 'org-1',
    name: 'Acme',
    slug: 'acme',
    logo: null,
    role: 'owner',
    memberCount: 2,
    createdAt: NOW,
    updatedAt: NOW,
}

const MEMBER = {
    userId: 'u2',
    email: 'member@example.com',
    name: 'Member',
    role: 'member',
    joinedAt: NOW,
}

const INVITATION = {
    id: 'inv-1',
    email: 'invitee@example.com',
    role: 'member',
    status: 'pending',
    expiresAt: NOW,
    invitedByEmail: 'owner@example.com',
    createdAt: NOW,
}

const PREVIEW_ROW = {
    organizationId: 'org-1',
    organizationName: 'Acme',
    organizationSlug: 'acme',
    email: 'invitee@example.com',
    role: 'member',
    status: 'pending',
    expiresAt: NOW,
}

const INVITATION_PREVIEW = {
    organizationName: 'Acme',
    organizationSlug: 'acme',
    email: 'invitee@example.com',
    role: 'member',
    status: 'pending',
    expiresAt: NOW,
}

const organizationController = new OrganizationController()
const memberController = new OrganizationMemberController()
const invitationController = new OrganizationInvitationController()

const audits = [
    auditController(new OrganizationController(), 'organization'),
    auditController(new OrganizationMemberController(), 'organization.members'),
    auditController(
        new OrganizationInvitationController(),
        'organization.invitations'
    ),
]

type ServiceKind = 'organization' | 'invitation'

type Route = {
    readonly path: string
    readonly build: () => unknown
    readonly input: unknown
    readonly service: ServiceKind
    readonly method: string
    readonly args: readonly unknown[]
    readonly serviceResult: unknown
    readonly output: unknown
    readonly denyError:
        | OrganizationForbidden
        | OrganizationInvitationInvalid
    readonly denyCode: 'FORBIDDEN' | 'BAD_REQUEST'
}

const routes: readonly Route[] = [
    {
        path: 'organization.list',
        build: () => organizationController.list(),
        input: {},
        service: 'organization',
        method: 'list',
        args: [],
        serviceResult: {
            organizations: [ORGANIZATION],
            activeOrganizationId: 'org-1',
        },
        output: { data: [ORGANIZATION], activeOrganizationId: 'org-1' },
        denyError: new OrganizationForbidden({
            reason: 'you must be a member of this organization',
        }),
        denyCode: 'FORBIDDEN',
    },
    {
        path: 'organization.create',
        build: () => organizationController.create(),
        input: { name: 'Acme', slug: 'acme' },
        service: 'organization',
        method: 'create',
        args: [{ name: 'Acme', slug: 'acme' }],
        serviceResult: ORGANIZATION,
        output: ORGANIZATION,
        denyError: new OrganizationForbidden({
            reason: 'creating an organization needs a user session',
        }),
        denyCode: 'FORBIDDEN',
    },
    {
        path: 'organization.get',
        build: () => organizationController.get(),
        input: { params: { organizationId: 'org-1' } },
        service: 'organization',
        method: 'get',
        args: ['org-1'],
        serviceResult: ORGANIZATION,
        output: ORGANIZATION,
        denyError: new OrganizationForbidden({
            reason: 'you must be a member of this organization',
        }),
        denyCode: 'FORBIDDEN',
    },
    {
        path: 'organization.update',
        build: () => organizationController.update(),
        input: {
            params: { organizationId: 'org-1' },
            body: { name: 'Acme Corp' },
        },
        service: 'organization',
        method: 'update',
        args: ['org-1', { name: 'Acme Corp' }],
        serviceResult: ORGANIZATION,
        output: ORGANIZATION,
        denyError: new OrganizationForbidden({
            reason: 'this operation requires the admin role or higher',
        }),
        denyCode: 'FORBIDDEN',
    },
    {
        path: 'organization.remove',
        build: () => organizationController.remove(),
        input: { params: { organizationId: 'org-1' } },
        service: 'organization',
        method: 'remove',
        args: ['org-1'],
        serviceResult: undefined,
        output: { deleted: true },
        denyError: new OrganizationForbidden({
            reason: 'only an owner may delete this organization',
        }),
        denyCode: 'FORBIDDEN',
    },
    {
        path: 'organization.switchContext',
        build: () => organizationController.switchContext(),
        input: { params: { organizationId: 'org-1' } },
        service: 'organization',
        method: 'switchContext',
        args: ['org-1'],
        serviceResult: { organization: ORGANIZATION, role: 'owner' },
        output: { organization: ORGANIZATION, role: 'owner' },
        denyError: new OrganizationForbidden({
            reason: 'you must be a member of this organization',
        }),
        denyCode: 'FORBIDDEN',
    },
    {
        path: 'organization.members.list',
        build: () => memberController.list(),
        input: { params: { organizationId: 'org-1' } },
        service: 'organization',
        method: 'listMembers',
        args: ['org-1'],
        serviceResult: [MEMBER],
        output: { data: [MEMBER] },
        denyError: new OrganizationForbidden({
            reason: 'you must be a member of this organization',
        }),
        denyCode: 'FORBIDDEN',
    },
    {
        path: 'organization.members.setRole',
        build: () => memberController.setRole(),
        input: {
            params: { organizationId: 'org-1', userId: 'u2' },
            body: { role: 'member' },
        },
        service: 'organization',
        method: 'setMemberRole',
        args: ['org-1', 'u2', 'member'],
        serviceResult: MEMBER,
        output: MEMBER,
        denyError: new OrganizationForbidden({
            reason: 'a member may not grant the admin role',
        }),
        denyCode: 'FORBIDDEN',
    },
    {
        path: 'organization.members.remove',
        build: () => memberController.remove(),
        input: { params: { organizationId: 'org-1', userId: 'u2' } },
        service: 'organization',
        method: 'removeMember',
        args: ['org-1', 'u2'],
        serviceResult: undefined,
        output: { removed: true },
        denyError: new OrganizationForbidden({
            reason: 'a member may not remove a viewer',
        }),
        denyCode: 'FORBIDDEN',
    },
    {
        path: 'organization.members.leave',
        build: () => memberController.leave(),
        input: { params: { organizationId: 'org-1' } },
        service: 'organization',
        method: 'leave',
        args: ['org-1'],
        serviceResult: undefined,
        output: { left: true },
        denyError: new OrganizationForbidden({
            reason: 'you are not a member of this organization',
        }),
        denyCode: 'FORBIDDEN',
    },
    {
        path: 'organization.members.transferOwnership',
        build: () => memberController.transferOwnership(),
        input: {
            params: { organizationId: 'org-1' },
            body: { userId: 'u2' },
        },
        service: 'organization',
        method: 'transferOwnership',
        args: ['org-1', 'u2'],
        serviceResult: undefined,
        output: { transferred: true },
        denyError: new OrganizationForbidden({
            reason: 'only an owner may transfer ownership',
        }),
        denyCode: 'FORBIDDEN',
    },
    {
        path: 'organization.invitations.list',
        build: () => invitationController.list(),
        input: {
            params: { organizationId: 'org-1' },
            query: { status: 'pending' },
        },
        service: 'invitation',
        method: 'list',
        args: ['org-1', 'pending'],
        serviceResult: [INVITATION],
        output: { data: [INVITATION] },
        denyError: new OrganizationForbidden({
            reason: 'you must be a member of this organization',
        }),
        denyCode: 'FORBIDDEN',
    },
    {
        path: 'organization.invitations.create',
        build: () => invitationController.create(),
        input: {
            params: { organizationId: 'org-1' },
            body: { email: 'invitee@example.com', role: 'member' },
        },
        service: 'invitation',
        method: 'create',
        args: [
            'org-1',
            { email: 'invitee@example.com', role: 'member' },
        ],
        serviceResult: {
            invitation: INVITATION,
            token: TOKEN,
            emailDelivered: true,
            emailReason: null,
        },
        output: {
            invitation: INVITATION,
            token: TOKEN,
            emailDelivered: true,
            emailReason: null,
        },
        denyError: new OrganizationForbidden({
            reason: 'this operation requires the admin role or higher',
        }),
        denyCode: 'FORBIDDEN',
    },
    {
        path: 'organization.invitations.revoke',
        build: () => invitationController.revoke(),
        input: {
            params: { organizationId: 'org-1', invitationId: 'inv-1' },
        },
        service: 'invitation',
        method: 'revoke',
        args: ['org-1', 'inv-1'],
        serviceResult: undefined,
        output: { revoked: true },
        denyError: new OrganizationForbidden({
            reason: 'this operation requires the admin role or higher',
        }),
        denyCode: 'FORBIDDEN',
    },
    {
        path: 'organization.invitations.accept',
        build: () => invitationController.accept(),
        input: { token: TOKEN },
        service: 'invitation',
        method: 'accept',
        args: [TOKEN],
        serviceResult: { organizationId: 'org-1', role: 'member' },
        output: { organizationId: 'org-1', role: 'member' },
        denyError: new OrganizationInvitationInvalid({
            reason: 'this invitation is invalid, expired or already used',
        }),
        denyCode: 'BAD_REQUEST',
    },
    {
        path: 'organization.invitations.decline',
        build: () => invitationController.decline(),
        input: { token: TOKEN },
        service: 'invitation',
        method: 'decline',
        args: [TOKEN],
        serviceResult: undefined,
        output: { declined: true },
        denyError: new OrganizationForbidden({
            reason: 'this invitation was issued to a different email address',
        }),
        denyCode: 'FORBIDDEN',
    },
]

const ORGANIZATION_METHODS = [
    'list',
    'create',
    'get',
    'update',
    'remove',
    'switchContext',
    'listMembers',
    'setMemberRole',
    'removeMember',
    'leave',
    'transferOwnership',
] as const

const INVITATION_METHODS = [
    'list',
    'create',
    'revoke',
    'preview',
    'accept',
    'decline',
] as const

type Spy = ReturnType<typeof vi.fn>

function makeSpies(methods: readonly string[]): Record<string, Spy> {
    return Object.fromEntries(
        methods.map((method) => [method, vi.fn()])
    ) as Record<string, Spy>
}

function spyFor(
    fakes: {
        readonly organization: Record<string, Spy>
        readonly invitation: Record<string, Spy>
    },
    route: Route
): Spy {
    const spy = fakes[route.service][route.method]
    if (spy === undefined) {
        throw new Error(`unknown fake method ${route.service}.${route.method}`)
    }
    return spy
}

function arrange(
    route: Route,
    outcome: Effect.Effect<unknown, unknown>
): {
    readonly organization: Record<string, Spy>
    readonly invitation: Record<string, Spy>
    readonly context: unknown
} {
    const organization = makeSpies(ORGANIZATION_METHODS)
    const invitation = makeSpies(INVITATION_METHODS)
    spyFor({ organization, invitation }, route).mockReturnValue(outcome)
    const context = Context.make(AccessPolicy, {
        store: {
            capabilities: () =>
                Effect.succeed({ permissions: [], sources: [] }),
        },
        mode: 'enforce' as const,
    }).pipe(
        Context.add(OrganizationService, organization as never),
        Context.add(OrganizationInvitationService, invitation as never)
    )
    return {
        organization,
        invitation,
        context: {
            ...effectContext(context),
            auth: {
                isLoggedIn: true,
                session: { id: 's1' },
                user: { id: 'u1', role: 'user' },
            },
        },
    }
}

describe('organization request authorization', () => {
    it('declares all 16 service-enforced procedures plus the public preview', () => {
        for (const audit of audits) {
            expect(audit.undeclared).toEqual([])
            expect(audit.deferred).toEqual([])
            expect(audit.ambiguous).toEqual([])
            expect(audit.delegated).toEqual([])
        }
        const declared = audits.flatMap((audit) => audit.declared).sort()
        expect(declared).toEqual(
            [
                ...routes.map((route) => route.path),
                'organization.invitations.preview',
            ].sort()
        )
        expect(
            audits.flatMap((audit) => audit.publicSurface.map((e) => e.path))
        ).toEqual(['organization.invitations.preview'])
    })

    it.each(routes)(
        'refuses $path to an anonymous caller (401)',
        async (route) => {
            await expect(
                callProcedure(route.build(), route.input, {})
            ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        }
    )

    it.each(routes)(
        'allows $path to an authenticated caller under enforce with an empty capability store',
        async (route) => {
            const fakes = arrange(route, Effect.succeed(route.serviceResult))
            await expect(
                callProcedure(route.build(), route.input, fakes.context)
            ).resolves.toEqual(route.output)
            const spy = spyFor(fakes, route)
            expect(spy).toHaveBeenCalledTimes(1)
            expect(spy).toHaveBeenCalledWith(...route.args)
        }
    )

    it.each(routes)(
        'maps a typed domain refusal on $path under enforce without an internal error',
        async (route) => {
            const fakes = arrange(route, Effect.fail(route.denyError))
            await expect(
                callProcedure(route.build(), route.input, fakes.context)
            ).rejects.toMatchObject({ code: route.denyCode })
            expect(spyFor(fakes, route)).toHaveBeenCalledTimes(1)
        }
    )

    it('keeps organization.invitations.preview public with the token as credential', async () => {
        const invitation = makeSpies(INVITATION_METHODS)
        const preview = invitation.preview
        if (preview === undefined) throw new Error('missing preview spy')
        preview.mockReturnValue(Effect.succeed(PREVIEW_ROW))
        const context = effectContext(
            Context.make(OrganizationInvitationService, invitation as never)
        )

        await expect(
            callProcedure(
                invitationController.preview(),
                { query: { token: TOKEN } },
                context
            )
        ).resolves.toEqual(INVITATION_PREVIEW)
        expect(preview).toHaveBeenCalledWith(TOKEN)
    })
})
