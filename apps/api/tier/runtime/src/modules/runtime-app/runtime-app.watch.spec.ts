import { describe, expect, it, vi } from 'vitest'

import {
    RuntimeAppWatchCursorError,
    SnapshotWatchHub,
    type SnapshotWatchCommit,
    type SnapshotWatchOpenInput,
} from './runtime-app.watch'

type TestEvent = {
    readonly version: string
    readonly data: Record<string, string>
}

const scopeKey = 'config:org:dep:svc:prj:env'

type StoredEvent = {
    readonly sequence: number
    readonly event: TestEvent
}

function setup() {
    const hub = new SnapshotWatchHub()
    let revision = 'rev_1'
    let data: Record<string, string> = { a: '1', b: '1' }
    const events: StoredEvent[] = []
    let cursorCounter = 0
    let notify: (() => void) | null = null
    const closeListener = vi.fn(() => Promise.resolve())
    const listen = vi.fn(
        (onChange: () => void): Promise<() => Promise<void>> => {
            notify = onChange
            return Promise.resolve(closeListener)
        }
    )
    const currentEvent = (): TestEvent => ({
        version: revision,
        data: { ...data },
    })
    const commit = vi.fn(
        (): Promise<SnapshotWatchCommit<TestEvent>> => {
            const latest = events.at(-1)
            if (latest?.event.version === revision) {
                return Promise.resolve({
                    headSequence: latest.sequence,
                    event: null,
                })
            }
            const sequence = (latest?.sequence ?? 0) + 1
            const event = currentEvent()
            events.push({ sequence, event })
            return Promise.resolve({
                headSequence: sequence,
                event: { sequence, event },
            })
        }
    )
    const latestEvent = vi.fn(
        (): Promise<StoredEvent | null> =>
            Promise.resolve(events.at(-1) ?? null)
    )
    const listEventsAfter = vi.fn(
        (
            afterSequence: number,
            limit: number
        ): Promise<StoredEvent[]> =>
            Promise.resolve(
                events
                    .filter((entry) => entry.sequence > afterSequence)
                    .slice(0, limit)
            )
    )
    const issueCursor = vi.fn(
        (lastSequence: number): Promise<string> => {
            cursorCounter += 1
            return Promise.resolve(
                `wcur_${String(cursorCounter).padStart(12, '0')}_${String(lastSequence)}`
            )
        }
    )
    const input: SnapshotWatchOpenInput<TestEvent> = {
        scopeKey,
        commit,
        latestEvent,
        listEventsAfter,
        issueCursor,
        listen,
    }
    const change = (next: {
        revision: string
        data: Record<string, string>
    }) => {
        revision = next.revision
        data = { ...next.data }
        notify?.()
    }
    const triggerNotification = () => notify?.()
    const loadFailure = (error: Error) => {
        commit.mockRejectedValueOnce(error)
    }
    return {
        hub,
        input,
        change,
        triggerNotification,
        closeListener,
        listen,
        commit,
        issueCursor,
        loadFailure,
        events: () => events,
        current: () => ({ revision, data: { ...data } }),
    }
}

async function flush() {
    await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('SnapshotWatchHub', () => {
    it('emits the latest persisted event with an opaque server cursor', async () => {
        const { hub, input } = setup()
        const iterator = await hub.open(input)
        const first = await iterator.next()
        expect(first.done).toBe(false)
        expect(first.value?.cursor).toMatch(/^wcur_/)
        expect(first.value?.event).toMatchObject({
            version: 'rev_1',
            data: { a: '1', b: '1' },
        })
        await iterator.return()
    })

    it('broadcasts committed changes and ignores duplicate notifications', async () => {
        const { hub, input, change, triggerNotification } = setup()
        const iterator = await hub.open(input)
        await iterator.next()

        change({ revision: 'rev_2', data: { a: '1', b: '2' } })
        const second = await iterator.next()
        expect(second.value?.cursor).toMatch(/^wcur_/)
        expect(second.value?.event).toMatchObject({ version: 'rev_2' })

        triggerNotification()
        triggerNotification()
        await flush()

        change({ revision: 'rev_3', data: { a: '1', b: '2', c: '3' } })
        const third = await iterator.next()
        expect(third.value?.event).toMatchObject({ version: 'rev_3' })
        expect(third.value?.cursor).not.toBe(second.value?.cursor)
        await iterator.return()
    })

    it('replays persisted events after a sequence then goes live', async () => {
        const { hub, input, change, listen, closeListener } = setup()
        const first = await hub.open(input)
        await first.next()

        change({ revision: 'rev_2', data: { a: '1', b: '2' } })
        await first.next()

        const resumed = await hub.open({ ...input, afterSequence: 1 })
        expect(listen).toHaveBeenCalledTimes(1)
        const replay = await resumed.next()
        expect(replay.value?.event).toMatchObject({ version: 'rev_2' })

        change({ revision: 'rev_3', data: { a: '1', b: '2', c: '3' } })
        const [liveFirst, liveSecond] = await Promise.all([
            first.next(),
            resumed.next(),
        ])
        expect(liveFirst.value?.event).toMatchObject({ version: 'rev_3' })
        expect(liveSecond.value?.event).toMatchObject({ version: 'rev_3' })

        await first.return()
        expect(closeListener).not.toHaveBeenCalled()
        await resumed.return()
        expect(closeListener).toHaveBeenCalledOnce()
    })

    it('resumes at the latest sequence with no replay and continues live', async () => {
        const { hub, input, change } = setup()
        const first = await hub.open(input)
        await first.next()
        await first.return()

        const resumed = await hub.open({ ...input, afterSequence: 1 })
        change({ revision: 'rev_2', data: { a: '2', b: '1' } })
        const live = await resumed.next()
        expect(live.value?.event).toMatchObject({ version: 'rev_2' })
        await resumed.return()
    })

    it('propagates cursor errors from the durable open path', async () => {
        const { hub, input, commit } = setup()
        commit.mockRejectedValueOnce(new RuntimeAppWatchCursorError('expired'))
        await expect(hub.open(input)).rejects.toBeInstanceOf(
            RuntimeAppWatchCursorError
        )
    })

    it('stops delivering and closes the listener when unsubscribed', async () => {
        const { hub, input, change, closeListener } = setup()
        const iterator = await hub.open(input)
        await iterator.next()
        await iterator.return()
        expect(closeListener).toHaveBeenCalledOnce()

        change({ revision: 'rev_2', data: { a: '1', b: '2' } })
        const next = await iterator.next()
        expect(next.done).toBe(true)

        const reopened = await hub.open(input)
        const event = await reopened.next()
        expect(event.value?.event).toMatchObject({
            version: 'rev_2',
        })
        await reopened.return()
    })

    it('shares one listener across subscribers of the same scope', async () => {
        const { hub, input, change, listen, closeListener } = setup()
        const one = await hub.open(input)
        const two = await hub.open(input)
        expect(listen).toHaveBeenCalledTimes(1)
        await one.next()
        await two.next()

        change({ revision: 'rev_2', data: { a: '1', b: '2' } })
        expect((await one.next()).value?.event.version).toBe('rev_2')
        expect((await two.next()).value?.event.version).toBe('rev_2')

        await one.return()
        expect(closeListener).not.toHaveBeenCalled()
        await two.return()
        expect(closeListener).toHaveBeenCalledOnce()
    })

    it('propagates initial commit failures and closes the listener', async () => {
        const { hub, input, closeListener, loadFailure } = setup()
        const boom = new Error('snapshot load failed')
        loadFailure(boom)
        await expect(hub.open(input)).rejects.toBe(boom)
        expect(closeListener).toHaveBeenCalledOnce()
    })

    it('ends the stream when a live reload fails', async () => {
        const { hub, input, change, commit } = setup()
        const iterator = await hub.open(input)
        await iterator.next()
        commit.mockRejectedValueOnce(new Error('reload failed'))
        change({ revision: 'rev_2', data: { a: '2' } })
        await flush()
        const next = await iterator.next()
        expect(next.done).toBe(true)
    })
})
