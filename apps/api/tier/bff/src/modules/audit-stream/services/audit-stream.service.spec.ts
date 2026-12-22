import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    AuditSiemSinkAuthFailedError,
    AuditSiemSinkForbiddenError,
    AuditSiemSinkInvalidError,
    AuditSiemSinkNameTakenError,
    AuditSiemSinkNotFoundError,
    AuditSiemSinkStaleError,
    AuditSiemSinkTestFailedError,
    AuditSiemSinkUnreachableError,
} from '../audit-stream.errors'
import { makeAuditSiemWorld, makeEvent } from '../testing/audit-stream.fake'

import {
    AuditSiemService,
    type AuditSiemServiceOptions,
    type AuditSiemServiceShape,
} from './audit-stream.service'

import type { AuditSiemActor } from '../audit-stream.rules'

const ADMIN_A: AuditSiemActor = {
    userId: 'admin-a',
    label: 'Admin A',
    role: 'admin',
    organizationIds: ['org-a'],
}
const ADMIN_B: AuditSiemActor = {
    userId: 'admin-b',
    label: 'Admin B',
    role: 'admin',
    organizationIds: ['org-b'],
}
const SUPER: AuditSiemActor = {
    userId: 'super-1',
    label: 'Super',
    role: 'superAdmin',
}
const OPERATOR: AuditSiemActor = {
    userId: 'op-1',
    label: 'Operator',
    role: 'operator',
    organizationIds: ['org-a'],
}

function serviceFor(
    options: AuditSiemServiceOptions = {}
): AuditSiemServiceShape {
    return new AuditSiemService.live(options)
}

function run(
    world: ReturnType<typeof makeAuditSiemWorld>,
    effect: unknown
): Promise<unknown> {
    return Effect.runPromise(world.provide(effect as never) as never)
}

async function failureOf(
    world: ReturnType<typeof makeAuditSiemWorld>,
    effect: unknown
): Promise<unknown> {
    const exit = await Effect.runPromiseExit(
        world.provide(effect as never) as never
    )
    if (Exit.isSuccess(exit)) throw new Error('expected effect failure')
    return Cause.squash(exit.cause)
}

function publicMessageOf(error: unknown): string {
    const candidate = error as { publicMessage?: () => string }
    return candidate.publicMessage?.() ?? String(error)
}

function publicDataOf(error: unknown): Record<string, unknown> {
    const candidate = error as { publicData?: () => Record<string, unknown> }
    return candidate.publicData?.() ?? {}
}

type CreateInput = Parameters<AuditSiemServiceShape['create']>[0]

function createInput(overrides: Partial<CreateInput> = {}): CreateInput {
    return {
        name: 'Splunk HEC',
        kind: 'splunk_hec',
        endpoint: 'https://93.184.216.34:8088',
        config: { tls: false },
        filter: {
            sources: ['platform_audit'],
            actionPrefixes: [],
            resourceTypePrefixes: [],
        },
        retryPolicy: {
            maxAttempts: 5,
            backoffBaseMs: 1000,
            backoffMaxMs: 60_000,
            timeoutMs: 10_000,
        },
        batchSize: 100,
        credential: 'hec-token-secret-1',
        ...overrides,
    }
}

describe('AuditSiemService sink configuration', () => {
    it('creates a sink with one-time credential, checkpoints and safe audit row', async () => {
        const world = makeAuditSiemWorld()
        const service = serviceFor({ now: () => world.now })
        const created = (await run(
            world,
            service.create(createInput(), SUPER)
        )) as {
            sink: { id: string } & Record<string, unknown>
            credential: string
            credentialShownOnce: boolean
        }
        expect(created.credential).toBe('hec-token-secret-1')
        expect(created.credentialShownOnce).toBe(true)
        expect(created.sink).toMatchObject({
            scope: 'platform',
            organizationId: null,
            hasCredential: true,
            rowVersion: 1,
            enabled: true,
            batchSize: 100,
        })
        expect(JSON.stringify(created.sink)).not.toContain('hec-token-secret-1')
        expect(Object.keys(created.sink)).not.toContain('credential')
        expect(world.credentials.get(created.sink.id)).toBe(
            'hec-token-secret-1'
        )
        expect(
            world.checkpoint(created.sink.id, 'platform_audit')
        ).not.toBeNull()
        const listed = await run(world, service.list({}, SUPER))
        expect(JSON.stringify(listed)).not.toContain('hec-token-secret-1')
        const read = await run(world, service.get(created.sink.id, SUPER))
        expect(JSON.stringify(read)).not.toContain('hec-token-secret-1')

        const audit = world.auditCalls[0]
        expect(audit).toBeDefined()
        if (audit === undefined) throw new Error('missing audit call')
        expect(audit.action).toBe('audit-siem.sink.created')
        expect(audit.resourceType).toBe('audit_siem_sink')
        expect(audit.summary).not.toContain('hec-token-secret-1')
        expect(JSON.stringify(audit)).not.toContain('93.184.216.34')
        expect(JSON.stringify(audit.metadata)).not.toContain(
            'hec-token-secret-1'
        )
        expect(
            (audit.metadata as { changedKeys: string[] }).changedKeys
        ).toContain('endpoint')
    })

    it('generates a webhook signing secret and never returns it on reads', async () => {
        const world = makeAuditSiemWorld()
        const service = serviceFor({ now: () => world.now })
        const created = (await run(
            world,
            service.create(
                createInput({
                    kind: 'webhook',
                    endpoint: 'https://93.184.216.34/hook',
                    credential: undefined,
                }),
                SUPER
            )
        )) as { sink: { id: string }; credential: string }
        expect(created.credential).toMatch(/^[0-9a-f]{64}$/)
        expect(world.credentials.get(created.sink.id)).toBe(created.credential)
        const rotated = (await run(
            world,
            service.rotateCredential(created.sink.id, {}, SUPER)
        )) as { sink: { rowVersion: number }; credential: string }
        expect(rotated.credential).not.toBe(created.credential)
        expect(rotated.sink.rowVersion).toBe(2)
        expect(world.auditCalls.map((call) => call.action)).toEqual([
            'audit-siem.sink.created',
            'audit-siem.sink.credential.rotated',
        ])
        const view = await run(world, service.get(created.sink.id, SUPER))
        expect(JSON.stringify(view)).not.toContain(rotated.credential)
    })

    it('validates endpoints, credentials, filters and retry bounds', async () => {
        const world = makeAuditSiemWorld()
        const service = serviceFor({ now: () => world.now })
        const cases: [Partial<CreateInput>, string][] = [
            [
                { endpoint: 'https://93.184.216.34/hook?token=secret' },
                'sink_endpoint_invalid',
            ],
            [
                { endpoint: 'https://user:pass@93.184.216.34/hook' },
                'sink_endpoint_invalid',
            ],
            [{ endpoint: 'https://10.0.0.5/hook' }, 'sink_endpoint_invalid'],
            [
                {
                    kind: 'syslog_tcp',
                    endpoint: '93.184.216.34:6514',
                    credential: 'not-allowed',
                },
                'sink_credential_not_applicable',
            ],
            [{ credential: 'short' }, 'sink_credential_invalid'],
            [
                {
                    retryPolicy: {
                        maxAttempts: 0,
                        backoffBaseMs: 1000,
                        backoffMaxMs: 1000,
                        timeoutMs: 1000,
                    },
                },
                'sink_retry_invalid',
            ],
            [
                {
                    filter: {
                        sources: [],
                        actionPrefixes: [],
                        resourceTypePrefixes: [],
                    },
                },
                'sink_filter_invalid',
            ],
        ]
        for (const [overrides, code] of cases) {
            const error = await failureOf(
                world,
                service.create(createInput(overrides), SUPER)
            )
            expect(error).toBeInstanceOf(AuditSiemSinkInvalidError)
            expect((error as AuditSiemSinkInvalidError).code).toBe(code)
        }
        const syslog = (await run(
            world,
            service.create(
                createInput({
                    name: 'Syslog',
                    kind: 'syslog_tcp',
                    endpoint: '93.184.216.34:6514',
                    credential: undefined,
                    config: { tls: true },
                }),
                SUPER
            )
        )) as {
            sink: {
                id: string
                hasCredential: boolean
                config: { tls: boolean }
            }
            credential: null
        }
        expect(syslog.credential).toBeNull()
        expect(syslog.sink.hasCredential).toBe(false)
        expect(syslog.sink.config.tls).toBe(true)
        const rotateError = await failureOf(
            world,
            service.rotateCredential(syslog.sink.id, {}, SUPER)
        )
        expect((rotateError as AuditSiemSinkInvalidError).code).toBe(
            'sink_credential_not_applicable'
        )
    })

    it('records name conflicts and optimistic stale conflicts', async () => {
        const world = makeAuditSiemWorld()
        const service = serviceFor({ now: () => world.now })
        const created = (await run(
            world,
            service.create(createInput(), SUPER)
        )) as { sink: { id: string; rowVersion: number } }
        const duplicate = await failureOf(
            world,
            service.create(createInput(), SUPER)
        )
        expect(duplicate).toBeInstanceOf(AuditSiemSinkNameTakenError)
        const updated = (await run(
            world,
            service.update(
                created.sink.id,
                { rowVersion: 1, name: 'Renamed' },
                SUPER
            )
        )) as { name: string; rowVersion: number }
        expect(updated).toMatchObject({ name: 'Renamed', rowVersion: 2 })
        const stale = await failureOf(
            world,
            service.update(
                created.sink.id,
                { rowVersion: 1, name: 'Again' },
                SUPER
            )
        )
        expect(stale).toBeInstanceOf(AuditSiemSinkStaleError)
        expect(world.auditCalls.map((call) => call.action)).toContain(
            'audit-siem.sink.updated'
        )
    })

    it('resets test status when the endpoint changes and preserves checkpoints on disable/enable', async () => {
        const world = makeAuditSiemWorld()
        const service = serviceFor({ now: () => world.now })
        const created = (await run(
            world,
            service.create(createInput(), SUPER)
        )) as { sink: { id: string } }
        await run(
            world,
            service.test(created.sink.id, { message: 'ping' }, SUPER)
        )
        const withTest = (await run(
            world,
            service.get(created.sink.id, SUPER)
        )) as { lastTestStatus: string; rowVersion: number }
        expect(withTest.lastTestStatus).toBe('ok')
        expect(withTest.rowVersion).toBe(2)

        const row = world.checkpoints.get(`${created.sink.id}:platform_audit`)
        expect(row).toBeDefined()
        if (row === undefined) throw new Error('missing checkpoint')
        world.putCheckpoint({
            ...row,
            lastDeliveredId: 42,
            lastDeliveredAt: new Date('2026-12-16T11:00:00.000Z'),
            lastAttemptStatus: 'delivered',
            consecutiveFailures: 2,
            lastError: 'old error',
        })
        const disabled = (await run(
            world,
            service.disable(created.sink.id, 2, SUPER)
        )) as { enabled: boolean; rowVersion: number }
        expect(disabled.enabled).toBe(false)
        expect(
            world.checkpoint(created.sink.id, 'platform_audit')
        ).toMatchObject({
            lastDeliveredId: 42,
            consecutiveFailures: 2,
        })
        const enabled = (await run(
            world,
            service.enable(created.sink.id, 3, SUPER)
        )) as { enabled: boolean; rowVersion: number }
        expect(enabled.enabled).toBe(true)
        expect(
            world.checkpoint(created.sink.id, 'platform_audit')?.lastDeliveredId
        ).toBe(42)
        expect(world.auditCalls.map((call) => call.action)).toEqual([
            'audit-siem.sink.created',
            'audit-siem.sink.tested',
            'audit-siem.sink.disabled',
            'audit-siem.sink.enabled',
        ])
        const updated = (await run(
            world,
            service.update(
                created.sink.id,
                {
                    rowVersion: 4,
                    endpoint: 'https://93.184.216.34/hook2',
                    name: 'Renamed endpoint',
                },
                SUPER
            )
        )) as { lastTestStatus: string | null; rowVersion: number }
        expect(updated.lastTestStatus).toBeNull()
        expect(updated.rowVersion).toBe(5)

        const deleted = await run(
            world,
            service.remove(created.sink.id, 5, SUPER)
        )
        expect(deleted).toEqual({ deleted: true })
        expect(world.sinks.size).toBe(0)
        expect(world.checkpoints.size).toBe(0)
        expect(world.deliveries).toHaveLength(0)
        expect(world.auditCalls.at(-1)?.action).toBe('audit-siem.sink.deleted')
        expect(world.auditCalls.at(-1)?.summary).toContain('Deleted')
        expect(
            world.auditCalls.find(
                (call) => call.action === 'audit-siem.sink.disabled'
            )?.summary
        ).toContain('Disabled')
        const missing = await failureOf(
            world,
            service.get(created.sink.id, SUPER)
        )
        expect(missing).toBeInstanceOf(AuditSiemSinkNotFoundError)
    })
})

describe('AuditSiemService tenant scoping and authz ceiling', () => {
    it('requires superAdmin for platform sinks, enforces membership for org sinks and hides others', async () => {
        const world = makeAuditSiemWorld()
        const service = serviceFor({ now: () => world.now })
        const platformError = await failureOf(
            world,
            service.create(
                createInput({
                    name: 'Platform attempted',
                    organizationId: undefined,
                }),
                ADMIN_A
            )
        )
        expect(platformError).toBeInstanceOf(AuditSiemSinkForbiddenError)

        const crossError = await failureOf(
            world,
            service.create(
                createInput({
                    name: 'Org B attempted',
                    organizationId: 'org-b',
                }),
                ADMIN_A
            )
        )
        expect(crossError).toBeInstanceOf(AuditSiemSinkForbiddenError)

        const operatorError = await failureOf(
            world,
            service.create(
                createInput({
                    name: 'Operator attempted',
                    organizationId: 'org-a',
                }),
                OPERATOR
            )
        )
        expect(operatorError).toBeInstanceOf(AuditSiemSinkForbiddenError)

        const platform = (await run(
            world,
            service.create(
                createInput({
                    name: 'Platform sink',
                    organizationId: undefined,
                }),
                SUPER
            )
        )) as { sink: { id: string } }
        const orgA = (await run(
            world,
            service.create(
                createInput({ name: 'Org A sink', organizationId: 'org-a' }),
                ADMIN_A
            )
        )) as { sink: { id: string } }
        const orgB = (await run(
            world,
            service.create(
                createInput({ name: 'Org B sink', organizationId: 'org-b' }),
                ADMIN_B
            )
        )) as { sink: { id: string } }

        const listA = (await run(world, service.list({}, ADMIN_A))) as {
            items: { id: string; organizationId: string | null }[]
        }
        expect(listA.items.map((row) => row.id)).toEqual(
            expect.arrayContaining([platform.sink.id, orgA.sink.id])
        )
        expect(listA.items.map((row) => row.id)).not.toContain(orgB.sink.id)
        expect(
            listA.items.filter((row) => row.organizationId === 'org-b')
        ).toHaveLength(0)

        const listB = (await run(world, service.list({}, ADMIN_B))) as {
            items: { id: string }[]
        }
        expect(listB.items.map((row) => row.id)).toContain(orgB.sink.id)
        expect(listB.items.map((row) => row.id)).not.toContain(orgA.sink.id)

        const superList = (await run(world, service.list({}, SUPER))) as {
            items: { id: string }[]
        }
        expect(superList.items).toHaveLength(3)

        const hiddenGet = await failureOf(
            world,
            service.get(orgB.sink.id, ADMIN_A)
        )
        expect(hiddenGet).toBeInstanceOf(AuditSiemSinkNotFoundError)
        const hiddenUpdate = await failureOf(
            world,
            service.update(
                orgB.sink.id,
                { rowVersion: 1, name: 'stolen' },
                ADMIN_A
            )
        )
        expect(hiddenUpdate).toBeInstanceOf(AuditSiemSinkNotFoundError)
        const hiddenDelete = await failureOf(
            world,
            service.remove(orgB.sink.id, 1, ADMIN_A)
        )
        expect(hiddenDelete).toBeInstanceOf(AuditSiemSinkNotFoundError)
        const hiddenTest = await failureOf(
            world,
            service.test(orgB.sink.id, {}, ADMIN_A)
        )
        expect(hiddenTest).toBeInstanceOf(AuditSiemSinkNotFoundError)

        const platformMutate = await failureOf(
            world,
            service.update(
                platform.sink.id,
                { rowVersion: 1, name: 'admin edit' },
                ADMIN_A
            )
        )
        expect(platformMutate).toBeInstanceOf(AuditSiemSinkForbiddenError)
        const platformDelete = await failureOf(
            world,
            service.remove(platform.sink.id, 1, ADMIN_A)
        )
        expect(platformDelete).toBeInstanceOf(AuditSiemSinkForbiddenError)
        const platformTest = await failureOf(
            world,
            service.test(platform.sink.id, {}, ADMIN_A)
        )
        expect(platformTest).toBeInstanceOf(AuditSiemSinkForbiddenError)

        const platformRead = await run(
            world,
            service.get(platform.sink.id, ADMIN_A)
        )
        expect(platformRead).toMatchObject({ id: platform.sink.id })
        const orgBMutateBySuper = await run(
            world,
            service.update(
                orgB.sink.id,
                { rowVersion: 1, name: 'Super edit' },
                SUPER
            )
        )
        expect(orgBMutateBySuper).toMatchObject({ name: 'Super edit' })
    })

    it('scopes status/deliveries reads and reports lag/errors without credentials', async () => {
        const world = makeAuditSiemWorld({
            events: [
                makeEvent({
                    id: 10,
                    source: 'platform_audit',
                    attributionOrganizationId: 'org-b',
                }),
                makeEvent({
                    id: 11,
                    source: 'platform_audit',
                    attributionOrganizationId: 'org-a',
                }),
            ],
        })
        const service = serviceFor({ now: () => world.now })
        const orgA = (await run(
            world,
            service.create(
                createInput({ name: 'Org A', organizationId: 'org-a' }),
                ADMIN_A
            )
        )) as { sink: { id: string } }
        await run(world, service.processDue())
        const checkpoint = world.checkpoint(orgA.sink.id, 'platform_audit')
        expect(checkpoint?.lastDeliveredId).toBe(11)
        const status = (await run(
            world,
            service.status(orgA.sink.id, ADMIN_A)
        )) as {
            checkpoints: {
                latestEventId: number | null
                lagEvents: number | null
                lastError: string | null
            }[]
        }
        expect(status.checkpoints[0]).toMatchObject({
            latestEventId: 11,
            lagEvents: 0,
            lastError: null,
        })
        const deliveries = (await run(
            world,
            service.deliveries(orgA.sink.id, { limit: 10 }, ADMIN_A)
        )) as { items: { eventCount: number; status: string }[] }
        expect(deliveries.items[0]).toMatchObject({
            eventCount: 1,
            status: 'delivered',
        })
        expect(JSON.stringify(deliveries)).not.toContain('hec-token-secret-1')
        const statusHidden = await failureOf(
            world,
            service.status(orgA.sink.id, ADMIN_B)
        )
        expect(statusHidden).toBeInstanceOf(AuditSiemSinkNotFoundError)
        const deliveriesHidden = await failureOf(
            world,
            service.deliveries(orgA.sink.id, { limit: 10 }, ADMIN_B)
        )
        expect(deliveriesHidden).toBeInstanceOf(AuditSiemSinkNotFoundError)
    })
})

describe('AuditSiemService connection test', () => {
    it('persists a real success and never returns a credential', async () => {
        const world = makeAuditSiemWorld()
        const service = serviceFor({ now: () => world.now })
        const created = (await run(
            world,
            service.create(createInput(), SUPER)
        )) as { sink: { id: string } }
        const result = (await run(
            world,
            service.test(created.sink.id, { message: 'hello' }, SUPER)
        )) as {
            sink: { lastTestStatus: string; lastTestError: null }
            result: { status: string; reason: null; testedAt: string }
        }
        expect(result.result.status).toBe('ok')
        expect(result.sink).toMatchObject({
            lastTestStatus: 'ok',
            lastTestError: null,
        })
        expect(world.transportCalls).toHaveLength(1)
        const request = world.transportCalls[0] as {
            kind: string
            headers: Record<string, string>
            body: string
        }
        expect(request.kind).toBe('http')
        expect(request.headers.Authorization).toBe('Splunk hec-token-secret-1')
        expect(request.body).toContain('hello')
        expect(JSON.stringify(result)).not.toContain('hec-token-secret-1')
    })

    it('maps unreachable, auth failure and bad HEC response to typed refusals', async () => {
        const world = makeAuditSiemWorld()
        const service = serviceFor({ now: () => world.now })
        const created = (await run(
            world,
            service.create(createInput(), SUPER)
        )) as { sink: { id: string } }

        world.setTransportResult(() => ({
            ok: false,
            kind: 'unreachable',
            reason: 'connect ECONNREFUSED Authorization: Splunk hec-token-secret-1',
        }))
        const unreachable = await failureOf(
            world,
            service.test(created.sink.id, {}, SUPER)
        )
        expect(unreachable).toBeInstanceOf(AuditSiemSinkUnreachableError)
        expect(publicMessageOf(unreachable)).toContain('sink_unreachable')
        expect(publicMessageOf(unreachable)).toContain('outbound_network')
        expect(publicMessageOf(unreachable)).toContain('Manual path')
        expect(publicMessageOf(unreachable)).not.toContain('hec-token-secret-1')
        expect(publicDataOf(unreachable)).toMatchObject({
            code: 'sink_unreachable',
            dependency: 'outbound_network',
        })
        const afterUnreachable = (await run(
            world,
            service.get(created.sink.id, SUPER)
        )) as { lastTestStatus: string; lastTestError: string }
        expect(afterUnreachable.lastTestStatus).toBe('failed')
        expect(afterUnreachable.lastTestError).toContain('ECONNREFUSED')
        expect(afterUnreachable.lastTestError).not.toContain(
            'hec-token-secret-1'
        )

        world.setTransportResult(() => ({
            ok: true,
            statusCode: 401,
            body: 'unauthorized',
        }))
        const authFailed = await failureOf(
            world,
            service.test(created.sink.id, {}, SUPER)
        )
        expect(authFailed).toBeInstanceOf(AuditSiemSinkAuthFailedError)
        expect(publicMessageOf(authFailed)).toContain('sink_auth_failed')
        expect(publicMessageOf(authFailed)).toContain('HTTP 401')
        expect(publicDataOf(authFailed)).toMatchObject({
            code: 'sink_auth_failed',
            httpStatus: 401,
        })

        world.setTransportResult(() => ({
            ok: true,
            statusCode: 200,
            body: '{"text":"Invalid token","code":3}',
        }))
        const testFailed = await failureOf(
            world,
            service.test(created.sink.id, {}, SUPER)
        )
        expect(testFailed).toBeInstanceOf(AuditSiemSinkTestFailedError)
        expect(publicDataOf(testFailed)).toMatchObject({
            code: 'sink_test_failed',
        })

        world.setTransportResult(() => ({
            ok: true,
            statusCode: 200,
            body: '{"text":"Success","code":0}',
        }))
        const ok = await run(world, service.test(created.sink.id, {}, SUPER))
        expect(ok).toMatchObject({ result: { status: 'ok' } })
        expect(JSON.stringify(world.auditCalls)).not.toContain(
            'hec-token-secret-1'
        )
        expect(JSON.stringify(world.auditCalls)).not.toContain(
            'https://93.184.216.34'
        )
    })
})
