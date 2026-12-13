import '@orpc/effect/extensions/effect'

import { createHmac } from 'node:crypto'

import { Cause, Context, Effect, Exit } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { type GithubWebhookInput } from '@deployer/fleet-contracts'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { FleetUnauthorized } from '@/core/fleet.errors'
import {
    guardGithubWebhook,
    type GithubWebhookContext,
} from '@/modules/providers/middleware/github-webhook-auth.middleware'

import {
    GithubAppsStore,
    type GithubAppsStoreShape,
} from '../repositories/github-apps.repository'
import {
    DeploymentTriggerGateway,
    type DeploymentTriggerGatewayShape,
    type TriggerRelayResult,
} from '../services/deployment-trigger/deployment-trigger.gateway'
import {
    GithubDeploymentRuleService,
    type GithubDeploymentRuleServiceShape,
    type GithubRuleEvaluationResult,
} from '../services/github-deployment-rule/github-deployment-rule.service'
import {
    GithubPreviewReporter,
    type GithubPreviewReporterShape,
} from '../services/github-preview-reporter.service'
import {
    GithubWebhookDispatchService,
    type GithubWebhookDispatchServiceShape,
} from '../services/github-webhook-dispatch/github-webhook-dispatch.service'
import {
    WebhookIdempotencyService,
    type WebhookIdempotencyServiceShape,
} from '../services/webhook-idempotency/webhook-idempotency.service'

import { GithubWebhooksController } from './github.webhooks.controller'

const SECRET = 'my-secret'

// ─── Fakes: plain objects of `vi.fn()` answering Effects ───────────────────

const makeDispatch = () => ({
    dispatchPrEvent: vi.fn(() =>
        Effect.succeed({
            action: 'created',
            reason: 'pr_opened',
            previewName: 'pr-1',
            resolvedUrl: 'pr-1.preview.local',
        })
    ),
})

const makeIdempotency = () => ({
    isDuplicate: vi.fn((_deliveryId: string) => Effect.succeed(false)),
    markSeen: vi.fn((_deliveryId: string) => Effect.void),
    claim: vi.fn((_deliveryId: string, _event: string, _payload: unknown) =>
        Effect.succeed(true)
    ),
})

const makeStore = () => ({
    setInstallation: vi.fn((_appId: string, _installationId: string | null) =>
        Effect.succeed(true)
    ),
    getWebhookSecret: vi.fn((): Effect.Effect<string | null> =>
        Effect.succeed(SECRET)
    ),
    findServicesBySourceUrl: vi.fn(
        (_url: string): Effect.Effect<{ id: string; projectId: string }[]> =>
            Effect.succeed([{ id: 'svc-1', projectId: 'proj-1' }])
    ),
})

const makeRules = () => ({
    resolveAction: vi.fn((): Effect.Effect<GithubRuleEvaluationResult> =>
        Effect.succeed({ action: 'deploy', reason: 'no_rule_matched' })
    ),
})

const makeReporter = () => ({
    report: vi.fn(() => Effect.succeed({ reported: true })),
})

const makeGateway = () => ({
    relay: vi.fn((): Effect.Effect<TriggerRelayResult> =>
        Effect.succeed({
            dispatched: false,
            sourceId: null,
            deploymentId: null,
            reason: 'no_trigger_source:github/push',
        })
    ),
})

const prPayload = {
    action: 'opened',
    pull_request: {
        number: 1,
        head: { ref: 'feat/preview', sha: 'abc1234' },
        merged: false,
    },
    repository: {
        full_name: 'org/repo',
        html_url: 'https://github.com/org/repo',
    },
}

const reportablePrPayload = {
    ...prPayload,
    pull_request: { ...prPayload.pull_request, title: 'feat: add preview' },
    repository: {
        full_name: 'org/repo',
        name: 'repo',
        owner: { login: 'org' },
        html_url: 'https://github.com/org/repo',
    },
}

const pushPayload = (message: string) => ({
    ref: 'refs/heads/main',
    head_commit: { message },
    commits: [{ added: ['src/a.ts'], modified: [], removed: [] }],
    repository: {
        full_name: 'org/repo',
        html_url: 'https://github.com/org/repo',
    },
})

const sign = (body: unknown, secret = SECRET) =>
    `sha256=${createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex')}`

/** The DETAILED webhook input the contract produces: `{ body, headers }`, signed over the body like GitHub does. */
const delivery = (event: string, deliveryId: string, body: unknown) => ({
    body,
    headers: {
        'x-github-event': event,
        'x-github-delivery': deliveryId,
        'x-hub-signature-256': sign(body),
    },
})

// ─── Controller ────────────────────────────────────────────────────────────

describe('GithubWebhooksController', () => {
    let dispatch: ReturnType<typeof makeDispatch>
    let idempotency: ReturnType<typeof makeIdempotency>
    let store: ReturnType<typeof makeStore>
    let gateway: ReturnType<typeof makeGateway>
    let rules: ReturnType<typeof makeRules>
    let reporter: ReturnType<typeof makeReporter>
    let call: <
        T = {
            received: true
            deliveryId: string
            action?: string
            reason?: string
        },
    >(
        input: unknown
    ) => Promise<T>

    beforeEach(() => {
        dispatch = makeDispatch()
        idempotency = makeIdempotency()
        store = makeStore()
        gateway = makeGateway()
        rules = makeRules()
        reporter = makeReporter()
        const context = {
            ...effectContext(
                Context.make(
                    GithubAppsStore,
                    store as unknown as GithubAppsStoreShape
                ).pipe(
                    Context.add(
                        WebhookIdempotencyService,
                        idempotency as unknown as WebhookIdempotencyServiceShape
                    ),
                    Context.add(
                        GithubWebhookDispatchService,
                        dispatch as unknown as GithubWebhookDispatchServiceShape
                    ),
                    Context.add(
                        DeploymentTriggerGateway,
                        gateway as unknown as DeploymentTriggerGatewayShape
                    ),
                    Context.add(
                        GithubDeploymentRuleService,
                        rules as unknown as GithubDeploymentRuleServiceShape
                    ),
                    Context.add(
                        GithubPreviewReporter,
                        reporter as unknown as GithubPreviewReporterShape
                    )
                )
            ),
            request: { headers: { 'x-correlation-id': 'c-1' } },
        }
        const controller = new GithubWebhooksController()
        call = <T>(input: unknown) =>
            callProcedure<T>(controller.receive(), input, {
                ...context,
                request: {
                    headers: { 'x-correlation-id': 'c-1' },
                    // The bytes GitHub signed: the compact JSON the delivery
                    // helper built, NOT a re-serialization of the decoded input.
                    rawBody: Buffer.from(
                        JSON.stringify(
                            (input as { body?: unknown } | undefined)?.body
                        )
                    ),
                },
            })
    })

    it('returns received=true for a valid pull_request event', async () => {
        const result = await call(
            delivery('pull_request', 'delivery-1', prPayload)
        )
        expect(result.received).toBe(true)
        expect(result.deliveryId).toBe('delivery-1')
        expect(result.action).toBe('created')
        expect(idempotency.claim).toHaveBeenCalledWith(
            'delivery-1',
            'pull_request',
            prPayload
        )
    })

    it('skips duplicate deliveries (guard short-circuit) without re-dispatching', async () => {
        idempotency.claim.mockReturnValue(Effect.succeed(false))
        const result = await call(
            delivery('pull_request', 'delivery-dupe', prPayload)
        )
        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('duplicate_delivery')
        expect(dispatch.dispatchPrEvent).not.toHaveBeenCalled()
    })

    it('dispatches a pull_request with the service the repository is linked to, not its name', async () => {
        await call(delivery('pull_request', 'delivery-pr', prPayload))
        expect(store.findServicesBySourceUrl).toHaveBeenCalledWith(
            'https://github.com/org/repo'
        )
        expect(dispatch.dispatchPrEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                serviceId: 'svc-1',
                // DEPLOY-094: the link's project reaches rule evaluation.
                projectId: 'proj-1',
            })
        )
    })

    it('dispatches ONE pull_request per linked service, each scoped to its project', async () => {
        store.findServicesBySourceUrl.mockReturnValue(
            Effect.succeed([
                { id: 'svc-api', projectId: 'proj-1' },
                { id: 'svc-web', projectId: 'proj-1' },
            ])
        )

        const result = await call(
            delivery('pull_request', 'delivery-multi', prPayload)
        )

        expect(dispatch.dispatchPrEvent).toHaveBeenCalledTimes(2)
        expect(dispatch.dispatchPrEvent).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                serviceId: 'svc-web',
                projectId: 'proj-1',
            })
        )
        expect(result.reason).toContain('pr_opened')
    })

    it('ignores a pull_request on a repository no service is linked to', async () => {
        store.findServicesBySourceUrl.mockReturnValue(Effect.succeed([]))
        const result = await call(
            delivery('pull_request', 'delivery-pr-2', prPayload)
        )
        expect(result.reason).toBe('pull_request:no_linked_service')
        expect(dispatch.dispatchPrEvent).not.toHaveBeenCalled()
    })

    it('returns skipped when no trigger source claims the event', async () => {
        const result = await call(delivery('issues', 'delivery-3', {}))
        expect(gateway.relay).toHaveBeenCalledWith(
            expect.objectContaining({
                provider: 'github',
                eventName: 'issues',
                deliveryId: 'delivery-3',
            })
        )
        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('no_trigger_source:github/push')
    })

    it('reports a deployment the registry queued for a push', async () => {
        gateway.relay.mockReturnValue(
            Effect.succeed({
                dispatched: true,
                sourceId: 'github-push',
                deploymentId: 'dep-1',
                reason: null,
            })
        )
        const result = await call(
            delivery('push', 'delivery-4', { ref: 'refs/heads/main' })
        )
        expect(result.action).toBe('deployed')
        expect(result.reason).toBe('trigger:github-push:dep-1')
    })

    it('answers BAD_REQUEST for a malformed pull_request payload', async () => {
        await expect(
            call(delivery('pull_request', 'delivery-4', { action: 'opened' }))
        ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            message: 'Malformed pull_request webhook payload',
        })
    })

    it('answers BAD_REQUEST when the PR is missing head.sha (the type guard rejects it)', async () => {
        const body = {
            action: 'opened',
            pull_request: { number: 2, head: { ref: 'feat/x' }, merged: false },
        }
        await expect(
            call(delivery('pull_request', 'delivery-5', body))
        ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            message: 'Malformed pull_request webhook payload',
        })
    })

    it('acknowledges non-dispatchable pull_request actions without dispatching', async () => {
        const body = {
            action: 'edited',
            pull_request: {
                number: 2,
                head: { ref: 'feat/x', sha: 'abc' },
                merged: false,
            },
        }
        const result = await call(delivery('pull_request', 'delivery-6', body))
        expect(result.action).toBe('edited')
        expect(result.reason).toBe('pull_request:edited')
        expect(dispatch.dispatchPrEvent).not.toHaveBeenCalled()
    })

    it('answers BAD_REQUEST for a malformed installation payload', async () => {
        await expect(
            call(
                delivery('installation', 'delivery-7', {
                    action: 'created',
                    installation: { id: 1 },
                })
            )
        ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            message: 'Malformed installation webhook payload',
        })
    })

    it('records the installation id on the matching app', async () => {
        const body = { action: 'created', installation: { id: 42, app_id: 7 } }
        const result = await call(delivery('installation', 'delivery-8', body))
        expect(store.setInstallation).toHaveBeenCalledWith('7', '42')
        expect(result.reason).toBe('installation:created')
    })

    it('clears the installation id when the app is uninstalled', async () => {
        const body = { action: 'deleted', installation: { id: 42, app_id: 7 } }
        const result = await call(delivery('installation', 'delivery-9', body))
        expect(store.setInstallation).toHaveBeenCalledWith('7', null)
        expect(result.reason).toBe('installation:deleted')
    })

    it('says so when the installation belongs to an app the fleet does not know', async () => {
        store.setInstallation.mockReturnValue(Effect.succeed(false))
        const body = { action: 'created', installation: { id: 42, app_id: 7 } }
        const result = await call(delivery('installation', 'delivery-10', body))
        expect(result.reason).toBe('installation:app_not_found')
    })

    it('DEPLOY-098: a [skip deploy] PR title skips the preview and says why', async () => {
        const body = {
            ...reportablePrPayload,
            pull_request: {
                ...reportablePrPayload.pull_request,
                title: 'docs: tweak [skip deploy]',
            },
        }

        const result = await call(
            delivery('pull_request', 'delivery-marker', body)
        )

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('marker:[skip deploy]')
        expect(dispatch.dispatchPrEvent).not.toHaveBeenCalled()
        expect(reporter.report).toHaveBeenCalledWith(
            expect.objectContaining({
                state: 'success',
                description: 'Skipped: [skip deploy]',
            })
        )
    })

    it('DEPLOY-099: reports the preview URL and gate result on the PR', async () => {
        await call(
            delivery('pull_request', 'delivery-report', reportablePrPayload)
        )

        expect(reporter.report).toHaveBeenCalledWith(
            expect.objectContaining({
                owner: 'org',
                repo: 'repo',
                commitSha: 'abc1234',
                prNumber: 1,
                state: 'pending',
                previewUrl: 'https://pr-1.preview.local',
            })
        )
    })

    it('DEPLOY-098: a [skip ci] commit message gates a push before the registry', async () => {
        const result = await call(
            delivery(
                'push',
                'delivery-push-skip',
                pushPayload('chore: bump [skip ci]')
            )
        )

        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('marker:[skip ci]')
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('DEPLOY-097: a project rule gates a push with its changed files', async () => {
        rules.resolveAction.mockReturnValue(
            Effect.succeed<GithubRuleEvaluationResult>({
                action: 'skip',
                reason: 'rule:docs only',
            })
        )

        const result = await call(
            delivery('push', 'delivery-push-rule', pushPayload('docs: update'))
        )

        expect(rules.resolveAction).toHaveBeenCalledWith(
            expect.objectContaining({
                projectId: 'proj-1',
                event: 'push',
                branch: 'main',
                changedFiles: ['src/a.ts'],
            })
        )
        expect(result.action).toBe('skipped')
        expect(result.reason).toBe('rule:docs only')
        expect(gateway.relay).not.toHaveBeenCalled()
    })

    it('refuses an unsigned delivery with UNAUTHORIZED, before anything is dispatched', async () => {
        await expect(
            call({
                body: prPayload,
                headers: {
                    'x-github-event': 'pull_request',
                    'x-github-delivery': 'd-unsigned',
                },
            })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(dispatch.dispatchPrEvent).not.toHaveBeenCalled()
    })
})

// ─── Route guard (guardGithubWebhook) ──────────────────────────────────────

describe('guardGithubWebhook', () => {
    let idempotency: ReturnType<typeof makeIdempotency>
    let store: ReturnType<typeof makeStore>

    beforeEach(() => {
        idempotency = makeIdempotency()
        store = makeStore()
    })

    const guard = (input: unknown, rawBody?: Buffer) =>
        guardGithubWebhook(input as GithubWebhookInput, rawBody).pipe(
            Effect.provideService(
                GithubAppsStore,
                store as unknown as GithubAppsStoreShape
            ),
            Effect.provideService(
                WebhookIdempotencyService,
                idempotency as unknown as WebhookIdempotencyServiceShape
            )
            // The fakes need nothing from the context beyond what is provided here.
        ) as Effect.Effect<GithubWebhookContext, unknown>

    /** Run the guard and reject with the ORIGINAL failure, so a test can assert on the tagged error. */
    const run = async (input: unknown, rawBody?: Buffer) => {
        const exit = await Effect.runPromiseExit(
            guard(
                input,
                rawBody ??
                    Buffer.from(
                        JSON.stringify((input as { body?: unknown }).body)
                    )
            )
        )
        if (Exit.isSuccess(exit)) return exit.value
        throw Cause.squash(exit.cause)
    }

    it('answers the webhook context with eventType + deliveryId', async () => {
        const input = delivery('pull_request', 'd-1', prPayload)
        expect(await run(input)).toEqual({
            eventType: 'pull_request',
            deliveryId: 'd-1',
        })
        expect(idempotency.claim).toHaveBeenCalledWith(
            'd-1',
            'pull_request',
            prPayload
        )
    })

    it('short-circuits a duplicate the database already holds', async () => {
        idempotency.claim.mockReturnValue(Effect.succeed(false))
        expect(await run(delivery('pull_request', 'd-2', prPayload))).toEqual({
            eventType: 'pull_request',
            deliveryId: 'd-2',
            skippedReason: 'duplicate_delivery',
        })
        expect(idempotency.claim).toHaveBeenCalledTimes(1)
    })

    it('rejects when the signature is missing but a secret is configured', async () => {
        const input = {
            body: prPayload,
            headers: {
                'x-github-event': 'pull_request',
                'x-github-delivery': 'd-3',
            },
        }
        await expect(run(input)).rejects.toBeInstanceOf(FleetUnauthorized)
        expect(idempotency.claim).not.toHaveBeenCalled()
    })

    it('rejects when signature verification fails', async () => {
        const input = {
            body: prPayload,
            headers: {
                'x-github-event': 'pull_request',
                'x-github-delivery': 'd-4',
                'x-hub-signature-256': 'sha256=invalid',
            },
        }
        await expect(run(input)).rejects.toBeInstanceOf(FleetUnauthorized)
        expect(idempotency.claim).not.toHaveBeenCalled()
    })

    it('rejects a signature made with another secret', async () => {
        const input = {
            body: prPayload,
            headers: {
                'x-github-event': 'pull_request',
                'x-github-delivery': 'd-6',
                'x-hub-signature-256': sign(prPayload, 'other-secret'),
            },
        }
        await expect(run(input)).rejects.toBeInstanceOf(FleetUnauthorized)
    })

    it('fails closed when no webhook secret is configured, even for a signed delivery', async () => {
        store.getWebhookSecret.mockReturnValue(Effect.succeed(null))
        await expect(
            run(delivery('pull_request', 'd-7', prPayload))
        ).rejects.toMatchObject({
            reason: 'Webhook secret is not configured',
        })
        expect(idempotency.claim).not.toHaveBeenCalled()
    })

    it('accepts a valid signature', async () => {
        expect(await run(delivery('pull_request', 'd-5', prPayload))).toEqual({
            eventType: 'pull_request',
            deliveryId: 'd-5',
        })
    })

    it('selects the per-app secret by the installation target id', async () => {
        const base = delivery('pull_request', 'd-app', prPayload)
        const input = {
            ...base,
            headers: {
                ...base.headers,
                'x-github-hook-installation-target-id': '42',
            },
        }

        await expect(run(input)).resolves.toEqual({
            eventType: 'pull_request',
            deliveryId: 'd-app',
        })
        expect(store.getWebhookSecret).toHaveBeenCalledWith('42')
    })

    it('verifies the HMAC over the raw bytes, not a re-serialization of the body', async () => {
        // GitHub signs whatever bytes it sends; pretty-printed JSON is legal and
        // JSON.stringify(JSON.parse(raw)) does not reproduce it.
        const raw = `{\n  "action": "opened",\n  "pull_request": ${JSON.stringify(
            prPayload.pull_request
        )},\n  "repository": ${JSON.stringify(prPayload.repository)}\n}`
        const body = JSON.parse(raw) as typeof prPayload
        const input = {
            body,
            headers: {
                'x-github-event': 'pull_request',
                'x-github-delivery': 'd-raw',
                'x-hub-signature-256': `sha256=${createHmac('sha256', SECRET)
                    .update(raw)
                    .digest('hex')}`,
            },
        }

        await expect(run(input, Buffer.from(raw))).resolves.toEqual({
            eventType: 'pull_request',
            deliveryId: 'd-raw',
        })
        // The decoded body re-serialized by JSON.stringify is a different byte
        // string, so it must NOT verify against GitHub's signature.
        await expect(
            run(input, Buffer.from(JSON.stringify(body)))
        ).rejects.toBeInstanceOf(FleetUnauthorized)
    })

    it('fails closed when the raw body was not captured', async () => {
        await expect(
            Effect.runPromise(
                guard(delivery('pull_request', 'd-noraw', prPayload), undefined)
            )
        ).rejects.toBeInstanceOf(FleetUnauthorized)
    })
})
