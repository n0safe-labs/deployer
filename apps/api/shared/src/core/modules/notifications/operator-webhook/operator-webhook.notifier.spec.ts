import { describe, expect, it, vi } from 'vitest'

import { signWebhookPayload } from '../channels/adapters/adapters'

import {
    OPERATOR_WEBHOOK_TIMEOUT_MS,
    OperatorWebhookNotifier,
} from './operator-webhook.notifier'

const URL = 'https://chat.example.test/hooks/secret-token'
const SECRET = 'shh-this-is-the-signing-secret'
const NOW = new Date('2026-01-01T00:00:00.000Z')

type Call = { readonly url: string; readonly init: RequestInit }

function recordingFetch(
    responder: (call: Call, index: number) => Response = () =>
        new Response('ok', { status: 200 })
) {
    const calls: Call[] = []
    const fetchImpl = vi.fn((url: string, init: RequestInit) => {
        const call = { url, init }
        calls.push(call)
        return Promise.resolve(responder(call, calls.length - 1))
    })
    return { calls, fetchImpl }
}

const deploymentNotice = {
    event: 'deployment.failed' as const,
    serviceId: 'service-1',
    environment: 'production',
    deploymentId: 'deployment-1',
    status: 'failed' as const,
    message: 'Deployment failed',
    url: 'https://app.example.test',
}

describe('OperatorWebhookNotifier', () => {
    it('posts the notice and signs the exact body', async () => {
        const { calls, fetchImpl } = recordingFetch()
        const notifier = new OperatorWebhookNotifier.live(URL, SECRET, {
            fetch: fetchImpl,
            now: () => NOW,
            warn: vi.fn(),
        })

        await notifier.notify(deploymentNotice)

        expect(calls).toHaveLength(1)
        const [call] = calls
        expect(call?.url).toBe(URL)
        expect(call?.init.method).toBe('POST')
        expect(call?.init.redirect).toBe('manual')
        expect(call?.init.signal).toBeInstanceOf(AbortSignal)

        const body = call?.init.body as string
        expect(JSON.parse(body)).toEqual({
            event: 'deployment.failed',
            serviceId: 'service-1',
            environment: 'production',
            deploymentId: 'deployment-1',
            status: 'failed',
            message: 'Deployment failed',
            url: 'https://app.example.test',
        })

        const timestamp = NOW.toISOString()
        expect(call?.init.headers).toMatchObject({
            'content-type': 'application/json',
            'x-deployer-event': 'deployment.failed',
            'x-deployer-timestamp': timestamp,
            'x-deployer-signature': `sha256=${signWebhookPayload(
                SECRET,
                timestamp,
                body
            )}`,
        })
    })

    it('retries a 5xx exactly once', async () => {
        const { calls, fetchImpl } = recordingFetch((_call, index) =>
            index === 0
                ? new Response('unavailable', { status: 503 })
                : new Response('ok', { status: 200 })
        )
        const warn = vi.fn()
        const notifier = new OperatorWebhookNotifier.live(URL, SECRET, {
            fetch: fetchImpl,
            now: () => NOW,
            warn,
        })

        await notifier.notify(deploymentNotice)

        expect(calls).toHaveLength(2)
        expect(warn).not.toHaveBeenCalled()
    })

    it('gives up after the retry and warns with the host only', async () => {
        const { calls, fetchImpl } = recordingFetch(
            () => new Response('unavailable', { status: 500 })
        )
        const warn = vi.fn()
        const notifier = new OperatorWebhookNotifier.live(URL, SECRET, {
            fetch: fetchImpl,
            now: () => NOW,
            warn,
        })

        await notifier.notify(deploymentNotice)

        expect(calls).toHaveLength(2)
        expect(warn).toHaveBeenCalledTimes(1)
        const message = warn.mock.calls[0]?.[0] as string
        expect(message).toContain('chat.example.test')
        expect(message).not.toContain('secret-token')
        expect(message).not.toContain(SECRET)
        expect(message).not.toContain('Deployment failed')
    })

    it('swallows a network error and a timeout without retrying', async () => {
        const fetchImpl = vi.fn(() => {
            throw new DOMException('The operation timed out', 'TimeoutError')
        })
        const warn = vi.fn()
        const notifier = new OperatorWebhookNotifier.live(URL, SECRET, {
            fetch: fetchImpl,
            now: () => NOW,
            warn,
        })

        await expect(notifier.notify(deploymentNotice)).resolves.toBeUndefined()

        expect(fetchImpl).toHaveBeenCalledTimes(1)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(OPERATOR_WEBHOOK_TIMEOUT_MS).toBe(5_000)
    })

    it('is a no-op without a URL', async () => {
        const { calls, fetchImpl } = recordingFetch()
        const warn = vi.fn()
        const notifier = new OperatorWebhookNotifier.live(null, SECRET, {
            fetch: fetchImpl,
            now: () => NOW,
            warn,
        })

        await notifier.notify(deploymentNotice)

        expect(calls).toHaveLength(0)
        expect(warn).not.toHaveBeenCalled()
    })

    it('does not repeat a notice for the same run', async () => {
        const { calls, fetchImpl } = recordingFetch()
        const notifier = new OperatorWebhookNotifier.live(URL, null, {
            fetch: fetchImpl,
            now: () => NOW,
            warn: vi.fn(),
        })

        await notifier.notify(deploymentNotice)
        await notifier.notify(deploymentNotice)

        expect(calls).toHaveLength(1)
    })

    it('sends a schedule id and never a deployment id for a run failure', async () => {
        const { calls, fetchImpl } = recordingFetch()
        const notifier = new OperatorWebhookNotifier.live(URL, null, {
            fetch: fetchImpl,
            now: () => NOW,
            warn: vi.fn(),
        })

        await notifier.notify({
            event: 'schedule.failed',
            serviceId: 'service-1',
            environment: 'production',
            scheduleId: 'run-1',
            status: 'failed',
            message: 'step failed',
        })

        const payload = JSON.parse(calls[0]?.init.body as string) as Record<
            string,
            unknown
        >
        expect(payload).toMatchObject({
            event: 'schedule.failed',
            scheduleId: 'run-1',
            status: 'failed',
            message: 'step failed',
        })
        expect(payload).not.toHaveProperty('deploymentId')
        expect(payload).not.toHaveProperty('url')
    })
})
