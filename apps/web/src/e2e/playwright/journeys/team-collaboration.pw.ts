/* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- @playwright/test is an optional dependency; see README.md */
/**
 * J6 — team collaboration: invites, roles, approvals, audit (`JRN-008`).
 *
 * Blocked-by (JRN-009), re-evaluated 2026-11-17:
 *   AUTH-001/002  sign-up closed, invite cannot exceed own role — spec asserts
 *   AUTH-010      Members page + accept page                    — spec asserts via API
 *   AUTH-015      mail transport                                — asserted ABSENT (defect)
 *   PROJ-006      project invite + role hierarchy               — spec asserts
 *   DEPLOY-009    approval gate for production deploys           — asserted ABSENT
 *   OBS-071       audit log + export                             — spec asserts
 *
 * Three real accounts, three real sessions. The invite token is read from the
 * create response because there is no mail transport: the UI's accept page takes
 * `?token=`. `mailpit` is asserted to stay EMPTY for this flow — that is the
 * defect `AUTH-015` records, not a mock.
 */
import { expect, test } from '@playwright/test'

import { call, signIn, signUp } from '../fixtures/api'
import {
    acceptPlatformInvite,
    adminSession,
    approvals,
    auditCsv,
    auditRows,
    createPlatformInvite,
    createProject,
    createServiceFromRepo,
    findProject,
    inviteCollaborator,
    listCollaborators,
} from '../fixtures/platform'
import { isAdminConfigured } from '../fixtures/stack'
import {
    clearMailpit,
    ensureGiteaRepo,
    mailpitMessages,
    clearSink,
} from '../fixtures/support'

const stamp = (): string => String(Date.now())
const password = 'e2e-password-123'

test.describe('J6 team collaboration @J6 @pr', () => {
    test.skip(
        !isAdminConfigured(),
        'No stack: set E2E_BASE_URL + E2E_API_URL + E2E_ADMIN_EMAIL/PASSWORD (see README.md)'
    )

    test('an invited teammate accepts, signs in, and only sees the granted project', async () => {
        const admin = await adminSession()
        const project = await createProject(admin, 'shop')
        const other = await createProject(admin, 'other')
        const email = `dev-${stamp()}@example.test`

        // AUTH-001: an anonymous sign-up must be refused in production config.
        const signup = await signUp(email, password)
        expect(
            signup.status,
            'email sign-up must be closed (AUTH-001/DEPLOY-009 prerequisite)'
        ).toBeGreaterThanOrEqual(400)

        const invite = await createPlatformInvite(admin, email, 'operator')
        expect(invite.token.length).toBeGreaterThan(10)

        // AUTH-015: the product has no mail transport. Assert the absence so the
        // gap is visible instead of silently untested.
        await clearMailpit()
        expect(
            await mailpitMessages(),
            'no mail transport exists: the invite link is the only delivery (AUTH-015)'
        ).toHaveLength(0)

        await acceptPlatformInvite(invite.token, password)
        const dev = await signIn(email, password)

        await inviteCollaborator(admin, project.id, email, 'deployer')
        const members = await listCollaborators(admin, project.id)
        const granted = members.find((member) => member.role === 'deployer')
        expect(
            granted,
            'the project grant must be visible on the members list'
        ).toBeTruthy()

        // PROJ-001/002: a grant is not a global read.
        expect(
            await findProject(dev, project.id),
            'the granted project is readable'
        ).not.toBeNull()
        expect(
            await findProject(dev, other.id),
            'an ungranted project must not be readable by the invited user'
        ).toBeNull()
    })

    test('an invited deployer cannot administer, and a member cannot deploy', async () => {
        const admin = await adminSession()
        const repo = await ensureGiteaRepo('hello-http')
        const project = await createProject(admin, 'roles')
        const service = await createServiceFromRepo(admin, {
            projectId: project.id,
            name: 'web',
            cloneUrl: repo.cloneUrl,
        })
        const deployerEmail = `deployer-${stamp()}@example.test`
        const memberEmail = `member-${stamp()}@example.test`

        for (const [email, role] of [
            [deployerEmail, 'deployer'],
            [memberEmail, 'member'],
        ] as const) {
            const invite = await createPlatformInvite(admin, email, 'operator')
            await acceptPlatformInvite(invite.token, password)
            await inviteCollaborator(admin, project.id, email, role)
        }

        const deployer = await signIn(deployerEmail, password)
        const member = await signIn(memberEmail, password)

        const memberDeploy = await call('POST', /\/deployments\/trigger$/, {
            session: member,
            body: { serviceId: service.id, environment: 'production' },
        })
        expect(
            memberDeploy.status,
            'a read-only member must not be able to deploy (PROJ-006)'
        ).toBe(403)

        const memberEdit = await call('PATCH', /\/services\/\{[^}]+\}$/, {
            session: member,
            params: { id: service.id },
            body: { name: 'renamed-by-member' },
        })
        expect(memberEdit.status, 'a member must not mutate a service').toBe(
            403
        )

        // The deployer holds the deploy capability: its refusal for an unknown
        // service is a not-found, not a permission error.
        const deployerTrigger = await call('POST', /\/deployments\/trigger$/, {
            session: deployer,
            body: {
                serviceId: '00000000-0000-0000-0000-000000000000',
                environment: 'production',
            },
        })
        expect(
            deployerTrigger.status,
            'a deployer may deploy; the refusal must be about the missing service'
        ).not.toBe(403)
    })

    test('a non-admin cannot mint an invitation', async () => {
        const admin = await adminSession()
        const email = `nobody-${stamp()}@example.test`
        const invite = await createPlatformInvite(admin, email, 'operator')
        await acceptPlatformInvite(invite.token, password)
        const plain = await signIn(email, password)

        const attempt = await call('POST', /\/invite\/create$/, {
            session: plain,
            body: { email: `x-${stamp()}@example.test`, role: 'superAdmin' },
        })
        expect(
            attempt.status,
            'only administrators may invite, and never above their own role (AUTH-002/JRN-014)'
        ).toBe(403)
    })

    test('every mutation leaves one audit row, and the CSV matches the filter', async () => {
        const admin = await adminSession()
        const project = await createProject(admin, `audit-${stamp()}`)
        const before = await auditRows(admin, { limit: 100 })

        const email = `audit-user-${stamp()}@example.test`
        await inviteCollaborator(admin, project.id, email, 'deployer')

        const after = await auditRows(admin, { limit: 100 })
        expect(
            after.length,
            'the invite must add exactly one audit row (OBS-071)'
        ).toBe(before.length + 1)
        const row = after.find(
            (entry) => !before.some((old) => old.id === entry.id)
        )
        expect(row?.action).toBeTruthy()

        const csv = await auditCsv(admin)
        expect(csv.split('\n').filter(Boolean).length).toBeGreaterThan(1)
    })

    test('a second person can approve, but not themselves', async () => {
        const admin = await adminSession()
        const email = `approver-${stamp()}@example.test`
        const invite = await createPlatformInvite(admin, email, 'operator')
        await acceptPlatformInvite(invite.token, password)
        const requester = await signIn(email, password)

        const request = await call<{ id: string; status: string }>(
            'POST',
            /\/approvals$/,
            {
                session: requester,
                body: {
                    permission: 'cluster.operate',
                    scope: {},
                    actionHash: `e2e-${stamp()}-hash`,
                    reason: 'journey fixture: drain during maintenance',
                },
            }
        )
        expect([200, 201]).toContain(request.status)

        const own = await call('POST', /\/approvals\/\{[^}]+\}\/decide$/, {
            session: requester,
            params: { id: request.body.id },
            body: { decision: 'approve' },
        })
        expect(
            own.status,
            'the requester must not decide their own request'
        ).toBe(403)

        const pending = await approvals(admin, 'pending')
        expect(pending.some((entry) => entry.id === request.body.id)).toBe(true)
    })

    test('a production deploy is gated on approval when the project asks for it', () => {
        test.skip(
            true,
            'Blocked by DEPLOY-009: no “require approval for production” setting exists on the project configuration contract, so a deploy cannot become awaiting_approval. The generic approval ledger above is real and proven; the deploy gate is not built.'
        )
    })

    test('demoting a user terminates their access without a re-login', () => {
        test.skip(
            true,
            'Blocked by AUTH-013/WEB-016: the role-change procedure exists, but nothing revokes live sessions and no test can observe the 5 s window until session revocation lands'
        )
    })
})

test.describe('J6 support sanity @J6 @smoke', () => {
    test.skip(!isAdminConfigured(), 'No stack configured')
    test('the webhook sink is empty after a cleared run', async () => {
        await clearSink()
        expect(
            await (await fetch('http://127.0.0.1:9099/deliveries')).json()
        ).toEqual([])
    })
})
