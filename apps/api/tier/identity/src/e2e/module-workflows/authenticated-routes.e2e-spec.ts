import { beforeAll, describe, expect, it } from 'vitest'
import z from 'zod/v4'

import {
    createAuthenticatedSession,
    type AuthenticatedSession,
} from '@deployer/shared/e2e-harness/authenticated-session'

import {
    getSharedApiRuntimeContext,
    type SharedApiRuntimeContext,
} from '@/e2e/runtime'

/**
 * A signed-in admin calls the identity service's routes and gets real answers.
 *
 * The anonymous cases elsewhere only prove who is refused. This proves what an allowed caller
 * receives: the status, and that the service's own output validation accepted what it built
 * (a failure there is a `500 Output validation failed`, which is what the first full boot found
 * on every list called without pagination).
 *
 * Response bodies are PARSED, not asserted with `as`: supertest types `response.body` as `any`,
 * so a cast would make every field read untyped (and lint refuses that). A schema here also
 * fails with the offending body when the service changes its shape, which is the point of an
 * end-to-end check.
 */
const userPageSchema = z.object({
    data: z.array(z.object({ id: z.string() })),
    meta: z.object({
        limit: z.number(),
        offset: z.number(),
        total: z.number(),
    }),
})

const userSchema = z.object({ id: z.string(), createdAt: z.string() })

const rolePageSchema = z.object({
    data: z.array(
        z.object({
            id: z.string(),
            name: z.string(),
            scope: z.string(),
            rank: z.number(),
            label: z.string(),
            isSystem: z.boolean(),
            permissions: z.array(z.string()),
        })
    ),
})

const stepUpSchema = z.object({
    steppedUp: z.boolean(),
    critical: z.boolean(),
    method: z.enum(['passkey', 'totp']).nullable(),
    windowSeconds: z.number().int(),
})

const approvalSchema = z.object({
    id: z.string(),
    permission: z.string(),
    requesterId: z.string(),
    actionHash: z.string(),
    status: z.string(),
    requiredApprovals: z.number().int(),
    approvals: z.number().int(),
})

describe('Identity routes e2e: an authenticated admin', () => {
    let context: SharedApiRuntimeContext
    let admin: AuthenticatedSession
    let viewer: AuthenticatedSession

    beforeAll(async () => {
        context = await getSharedApiRuntimeContext()
        admin = await createAuthenticatedSession(context, { role: 'admin' })
        viewer = await createAuthenticatedSession(context, { role: 'viewer' })
    }, 120_000)

    it("lists users with NO query and gets the contract's default pagination", async () => {
        const response = await context.http
            .get('/user')
            .set('cookie', admin.cookie)
            .expect(200)

        const body = userPageSchema.parse(response.body)
        expect(body.meta).toMatchObject({ limit: 20, offset: 0 })
        expect(body.meta.total).toBeGreaterThanOrEqual(1)
        expect(body.data.map((row) => row.id)).toContain(admin.userId)
    })

    it('honours an explicit query', async () => {
        const response = await context.http
            .get('/user')
            .query({ 'query[limit]': 1, 'query[offset]': 0 })
            .set('cookie', admin.cookie)
            .expect(200)

        const body = userPageSchema.parse(response.body)
        expect(body.meta.limit).toBe(1)
        expect(body.data).toHaveLength(1)
    })

    it('reads a user by id, with its dates', async () => {
        const response = await context.http
            .get(`/user/${admin.userId}`)
            .set('cookie', admin.cookie)
            .expect(200)

        const body = userSchema.parse(response.body)
        expect(body.id).toBe(admin.userId)
        expect(Number.isNaN(Date.parse(body.createdAt))).toBe(false)
    })

    it('serves the seeded role catalogue', async () => {
        const response = await context.http
            .get('/roles')
            .set('cookie', admin.cookie)
            .expect(200)

        const body = rolePageSchema.parse(response.body)
        // The seed runs at boot, so the built-ins are rows the API can answer with.
        expect(body.data.map((role) => role.name)).toEqual(
            expect.arrayContaining(['admin', 'superAdmin', 'viewer'])
        )
        expect(body.data.find((role) => role.name === 'admin')?.isSystem).toBe(
            true
        )
    })

    it('answers whether this session stepped up, and it has not', async () => {
        const response = await context.http
            .get('/authz/step-up')
            .set('cookie', admin.cookie)
            .expect(200)

        const body = stepUpSchema.parse(response.body)
        expect(body).toMatchObject({
            steppedUp: false,
            critical: false,
            method: null,
            windowSeconds: 300,
        })
    })

    it("exports the CALLER's own data, scoped to the session", async () => {
        const response = await context.http
            .get('/user/me/export')
            .set('cookie', admin.cookie)
            .expect(200)

        const body = z
            .object({
                exportedAt: z.string(),
                user: z.object({ id: z.string() }),
                sessions: z.array(z.object({ id: z.string() })),
                apiKeys: z.array(z.object({ id: z.string() })),
            })
            .parse(response.body)
        expect(body.user.id).toBe(admin.userId)
        // No id parameter exists on the route: a caller cannot ask for someone else's export.
        expect(body.sessions.length).toBeGreaterThanOrEqual(1)
    })

    it("lists the caller's own sessions, without their tokens", async () => {
        const response = await context.http
            .get(`/user/${admin.userId}/sessions`)
            .set('cookie', admin.cookie)
            .expect(200)

        const body = z
            .object({
                data: z.array(
                    z.object({
                        id: z.string(),
                        createdAt: z.string(),
                        expiresAt: z.string(),
                        ipAddress: z.string().nullable(),
                        userAgent: z.string().nullable(),
                        impersonatedBy: z.string().nullable(),
                    })
                ),
            })
            .parse(response.body)

        expect(body.data.length).toBeGreaterThanOrEqual(1)
        // The row describes the credential; a token in it would be a credential handed to the operator.
        expect(body.data[0]).not.toHaveProperty('token')
    })

    it('files an approval request and lists it, without deciding it', async () => {
        const create = await context.http
            .post('/approvals')
            .set('cookie', admin.cookie)
            .send({
                permission: 'user:delete',
                scope: { userId: admin.userId },
                actionHash: 'b'.repeat(64),
                reason: 'e2e: proving the ledger round-trips',
            })
            .expect(200)

        const created = approvalSchema.parse(create.body)
        expect(created).toMatchObject({
            permission: 'user:delete',
            status: 'pending',
            requesterId: admin.userId,
        })

        const list = await context.http
            .get('/approvals')
            .query({ 'query[status]': 'pending' })
            .set('cookie', admin.cookie)
            .expect(200)

        const page = z
            .object({ data: z.array(approvalSchema) })
            .parse(list.body)
        expect(page.data.map((row) => row.id)).toContain(created.id)

        // Deciding needs a passkey proof this session never gave, so the refusal is the step-up, not a self-approval.
        await context.http
            .post(`/approvals/${created.id}/decide`)
            .set('cookie', admin.cookie)
            .send({ decision: 'approve' })
            .expect(403)
    })

    it('refuses to delete an account without a passkey step-up', async () => {
        const target = await createAuthenticatedSession(context, {
            role: 'viewer',
        })

        const response = await context.http
            .delete(`/user/${target.userId}`)
            .set('cookie', admin.cookie)

        expect(response.status).toBe(403)
        // Parsed, not cast: supertest types the body as `any` and lint refuses an untyped read.
        expect(
            z.object({ message: z.string() }).parse(response.body).message
        ).toContain('step-up')
    })

    it('shows the refusals this session received in the audit log', async () => {
        // The delete and decide attempts above were refused by this admin; the boundary records them.
        // A GET's input is the URL query itself (`?action=…`); the typed client sends `{ query: … }` as JSON.
        const response = await context.http
            .get('/audit')
            .query({ action: 'access-denied' })
            .set('cookie', admin.cookie)
            .expect(200)

        const page = z
            .object({
                data: z.array(
                    z.object({
                        action: z.literal('access-denied'),
                        actorId: z.string().nullable(),
                        detail: z.record(z.string(), z.unknown()),
                    })
                ),
            })
            .parse(response.body)

        expect(page.data.length).toBeGreaterThanOrEqual(1)
        expect(page.data.map((row) => row.actorId)).toContain(admin.userId)
    })

    it('exports those rows as CSV under `audit:export`', async () => {
        const response = await context.http
            .get('/audit/export')
            .set('cookie', admin.cookie)
            .expect(200)

        const body = z
            .object({
                csv: z.string(),
                rows: z.number().int(),
                truncated: z.boolean(),
            })
            .parse(response.body)

        expect(body.csv.split('\n')[0]).toBe(
            'id,createdAt,action,actorId,targetId,result,ip,userAgent,detail'
        )
        expect(body.rows).toBeGreaterThanOrEqual(1)
    })

    it('answers the analytics read with data, not an error', async () => {
        const response = await context.http
            .get('/analytics/metrics/deployments')
            .set('cookie', admin.cookie)
            .expect(200)

        const body = z.object({ dataSource: z.string() }).parse(response.body)
        expect(body.dataSource).toBe('deployments')
    })
})

/**
 * The same routes, as a signed-in `viewer`.
 *
 * `viewer` is a real role with NO permissions, so these assert the authorization gate itself rather
 * than a missing session: a 401 would mean the fixture never signed in, and a 200 would mean the
 * permission check did not run. The identity service is the last line — the BFF delegates every one
 * of these — so a gap here is reachable through the public surface.
 */
describe('Identity routes e2e: a viewer is refused the admin surface', () => {
    let context: SharedApiRuntimeContext
    let viewer: AuthenticatedSession

    beforeAll(async () => {
        context = await getSharedApiRuntimeContext()
        viewer = await createAuthenticatedSession(context, { role: 'viewer' })
    }, 120_000)

    it('refuses the user list (`user:list` is not granted to viewer)', async () => {
        const response = await context.http
            .get('/user')
            .set('cookie', viewer.cookie)
            .expect(403)

        expect(
            z.object({ message: z.string() }).parse(response.body).message
        ).toContain('permission')
    })

    it('refuses user creation (`user:create` is not granted to viewer)', async () => {
        await context.http
            .post('/user')
            .set('cookie', viewer.cookie)
            .send({
                name: 'Viewer Cannot Create',
                email: `viewer-denied-${viewer.userId}@example.test`,
                role: 'viewer',
            })
            .expect(403)
    })

    it('refuses to delete another account', async () => {
        await context.http
            .delete(`/user/${viewer.userId}`)
            .set('cookie', viewer.cookie)
            .expect(403)
    })

    it('refuses report generation (`analytics:read` is not granted to viewer)', async () => {
        await context.http
            .post('/analytics/reports/generate')
            .set('cookie', viewer.cookie)
            .send({
                period: {
                    start: new Date(
                        Date.now() - 24 * 60 * 60 * 1000
                    ).toISOString(),
                    end: new Date().toISOString(),
                },
                includeResourceUsage: false,
                includeApplicationMetrics: false,
                includeDatabaseMetrics: false,
                includeDeploymentAnalytics: false,
                includeServiceHealth: false,
                includeUserActivity: false,
                format: 'json',
            })
            .expect(403)
    })
})
