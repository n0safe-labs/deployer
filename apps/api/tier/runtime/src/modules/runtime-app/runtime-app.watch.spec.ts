import { createHash } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import {
    RuntimeAppWatchCursorError,
    SnapshotWatchHub,
    type SnapshotWatchOpenInput,
} from './runtime-app.watch'

type TestEvent = {
    readonly version: string
    readonly data: Record<string, string>
}

const scopeKey = 'config:org:dep:svc:prj:env'
const scopeHash = createHash('sha256')
    .update(scopeKey)
    .digest('hex')
    .slice(0, 16)

function eventDiff(previous: TestEvent, next: TestEvent): string[] {
    const changed: string[] = []
    for (const key of new Set([
        ...Object.keys(previous.data),
        ...Object.keys(next.data),
    ])) {
        if (previous.data[key] !== next.data[key]) changed.push(key)
    }
    return changed
}

function initialKeys(event: TestEvent): string[] {
    return Object.keys(event.data)
}

function setup(options: { historyLimit?: number } = {}) {
    const hub = new SnapshotWatchHub(options)
    let current: {
        revision: string
        etag: string
        event: { version: string; data: Record<string, string> }
    } = {
        revision: 'rev_1',
        etag: 'etag_1',
        event: { version: 'rev_1', data: { a: '1', b: '1' } },
    }
    let notify: (() => void) | null = null
    const closeListener = vi.fn(async () => undefined)
    const listen = vi.fn(
        async (onChange: () => void): Promise<() => Promise<void>> => {
            notify = onChange
            return closeListener
        }
    )
    const load = vi.fn(async () => ({
        revision: current.revision,
        etag: current.etag,
        event: { ...current.event, data: { ...current.event.data } },
    }))
    const input: SnapshotWatchOpenInput<TestEvent> = {
        scopeKey,
        cursorPrefix: 'cfg',
        load,
        diff: eventDiff,
        initialKeys,
        listen,
    }
    const change = (next: {
        revision: string
        etag?: string
        data: Record<string, string>
    }) => {
        current = {
            revision: next.revision,
            etag: next.etag ?? next.revision,
            event: { version: next.revision, data: { ...next.data } },
        }
        notify?.()
    }
    const triggerNotification = () => notify?.()
    return {
        hub,
        input,
        current: () => current,
        change,
        triggerNotification,
        closeListener,
        listen,
        load,
    }
}

async function flush() {
    await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('SnapshotWatchHub', () => {
    it('emits the initial snapshot with an opaque cursor and changed keys', async () => {
        const { hub, input } = setup()
        const iterator = await hub.open(input)
        const first = await iterator.next()
        expect(first.done).toBe(false)
        expect(first.value?.cursor).toBe(`cfg_${scopeHash}_1`)
        expect(first.value?.event).toMatchObject({
            version: 'rev_1',
            data: { a: '1', b: '1' },
            changedKeys: ['a', 'b'],
        })
        await iterator.return()
    })

    it('emits changedKeys and a new cursor on change notifications', async () => {
        const { hub, input, change } = setup()
        const iterator = await hub.open(input)
        const first = await iterator.next()
        expect(first.value?.cursor.endsWith('_1')).toBe(true)

        change({ revision: 'rev_2', data: { a: '1', b: '2' } })
        const second = await iterator.next()
        expect(second.value?.cursor).toBe(`cfg_${scopeHash}_2`)
        expect(second.value?.event).toMatchObject({
            version: 'rev_2',
            changedKeys: ['b'],
        })

        change({ revision: 'rev_3', data: { a: '1', b: '2', c: '3' } })
        const third = await iterator.next()
        expect(third.value?.cursor).toBe(`cfg_${scopeHash}_3`)
        expect(third.value?.event.changedKeys).toEqual(['c'])
        await iterator.return()
    })

    it('ignores duplicate notifications for the same revision/etag', async () => {
        const { hub, input, change, triggerNotification } = setup()
        const iterator = await hub.open(input)
        await iterator.next()

        change({ revision: 'rev_2', data: { a: '1', b: '2' } })
        const second = await iterator.next()
        expect(second.value?.cursor.endsWith('_2')).toBe(true)

        triggerNotification()
        triggerNotification()
        await flush()

        change({ revision: 'rev_3', data: { a: '1', b: '2', c: '3' } })
        const third = await iterator.next()
        expect(third.value?.cursor).toBe(`cfg_${scopeHash}_3`)
        expect(third.value?.event.changedKeys).toEqual(['c'])
        await iterator.return()
    })

    it('resumes after a cursor by replaying retained history then going live', async () => {
        const { hub, input, change, listen, closeListener } = setup()
        const first = await hub.open(input)
        const initial = await first.next()
        const cursor1 = initial.value?.cursor as string

        change({ revision: 'rev_2', data: { a: '1', b: '2' } })
        const secondEvent = await first.next()
        expect(secondEvent.value?.cursor).toBe(`cfg_${scopeHash}_2`)

        const resumed = await hub.open({ ...input, after: cursor1 })
        expect(listen).toHaveBeenCalledTimes(1)
        const replay = await resumed.next()
        expect(replay.value?.cursor).toBe(`cfg_${scopeHash}_2`)
        expect(replay.value?.event).toMatchObject({
            version: 'rev_2',
            changedKeys: ['b'],
        })

        change({ revision: 'rev_3', data: { a: '1', b: '2', c: '3' } })
        const [liveFirst, liveSecond] = await Promise.all([
            first.next(),
            resumed.next(),
        ])
        expect(liveFirst.value?.cursor).toBe(`cfg_${scopeHash}_3`)
        expect(liveSecond.value?.cursor).toBe(`cfg_${scopeHash}_3`)
        expect(liveSecond.value?.event.changedKeys).toEqual(['c'])

        await first.return()
        expect(closeListener).not.toHaveBeenCalled()
        await resumed.return()
        expect(closeListener).toHaveBeenCalledOnce()
    })

    it('resumes at the latest cursor with no replay and continues live', async () => {
        const { hub, input, change } = setup()
        const first = await hub.open(input)
        const initial = await first.next()
        const cursor1 = initial.value?.cursor as string
        await first.return()

        const resumed = await hub.open({ ...input, after: cursor1 })
        change({ revision: 'rev_2', data: { a: '2', b: '1' } })
        const live = await resumed.next()
        expect(live.value?.cursor).toBe(`cfg_${scopeHash}_2`)
        expect(live.value?.event.changedKeys).toEqual(['a'])
        await resumed.return()
    })

    it('refuses malformed, foreign and out-of-range cursors with typed errors', async () => {
        const { hub, input, load, change } = setup({ historyLimit: 2 })

        await expect(
            hub.open({ ...input, after: 'garbage' })
        ).rejects.toMatchObject({
            kind: 'invalid',
        })
        expect(load).not.toHaveBeenCalled()
        await expect(
            hub.open({ ...input, after: `flags_${scopeHash}_1` })
        ).rejects.toMatchObject({ kind: 'invalid' })
        await expect(
            hub.open({ ...input, after: `cfg_${scopeHash}_nope` })
        ).rejects.toMatchObject({ kind: 'invalid' })
        await expect(
            hub.open({
                ...input,
                after: `cfg_${'0'.repeat(16)}_1`,
            })
        ).rejects.toMatchObject({ kind: 'expired' })

        const iterator = await hub.open(input)
        const first = await iterator.next()
        const cursor1 = first.value?.cursor as string

        change({ revision: 'rev_2', data: { a: '1', b: '2' } })
        await iterator.next()
        change({ revision: 'rev_3', data: { a: '1', b: '3' } })
        await iterator.next()

        await expect(
            hub.open({ ...input, after: cursor1 })
        ).rejects.toBeInstanceOf(RuntimeAppWatchCursorError)
        await expect(
            hub.open({ ...input, after: cursor1 })
        ).rejects.toMatchObject({ kind: 'expired' })

        await expect(
            hub.open({
                ...input,
                after: `cfg_${scopeHash}_99`,
            })
        ).rejects.toMatchObject({ kind: 'expired' })
        await iterator.return()
    })

    it('stops delivering and closes the listener when unsubscribed', async () => {
        const { hub, input, change, closeListener, triggerNotification } =
            setup()
        const iterator = await hub.open(input)
        await iterator.next()
        await iterator.return()
        expect(closeListener).toHaveBeenCalledOnce()

        change({ revision: 'rev_2', data: { a: '1', b: '2' } })
        triggerNotification()
        const next = await iterator.next()
        expect(next.done).toBe(true)

        const reopened = await hub.open(input)
        const event = await reopened.next()
        // Reconnect reloads the authoritative snapshot; the missed change
        // becomes the next sequenced history entry.
        expect(event.value?.cursor).toBe(`cfg_${scopeHash}_2`)
        expect(event.value?.event).toMatchObject({
            version: 'rev_2',
            changedKeys: ['b'],
        })
        await reopened.return()
    })

    it('retains history across disconnect and catches up on reconnect', async () => {
        const { hub, input, change } = setup()
        const first = await hub.open(input)
        const initial = await first.next()
        const cursor1 = initial.value?.cursor as string
        change({ revision: 'rev_2', data: { a: '1', b: '2' } })
        const second = await first.next()
        const cursor2 = second.value?.cursor as string
        await first.return()

        const resumed = await hub.open({ ...input, after: cursor1 })
        const replay = await resumed.next()
        expect(replay.value?.cursor).toBe(cursor2)
        expect(replay.value?.event).toMatchObject({
            version: 'rev_2',
            changedKeys: ['b'],
        })
        await resumed.return()

        change({ revision: 'rev_3', data: { a: '1', b: '2', c: '3' } })
        const caughtUp = await hub.open({ ...input, after: cursor2 })
        const catchUpEvent = await caughtUp.next()
        expect(catchUpEvent.value?.cursor).toBe(`cfg_${scopeHash}_3`)
        expect(catchUpEvent.value?.event).toMatchObject({
            version: 'rev_3',
            changedKeys: ['c'],
        })
        await caughtUp.return()
    })

    it('shares one listener and history across subscribers of the same scope', async () => {
        const { hub, input, change, listen, closeListener } = setup()
        const one = await hub.open(input)
        const two = await hub.open(input)
        expect(listen).toHaveBeenCalledTimes(1)
        expect((await one.next()).value?.cursor).toBe(`cfg_${scopeHash}_1`)
        expect((await two.next()).value?.cursor).toBe(`cfg_${scopeHash}_1`)

        change({ revision: 'rev_2', data: { a: '1', b: '2' } })
        expect((await one.next()).value?.cursor).toBe(`cfg_${scopeHash}_2`)
        expect((await two.next()).value?.cursor).toBe(`cfg_${scopeHash}_2`)

        await one.return()
        expect(closeListener).not.toHaveBeenCalled()
        await two.return()
        expect(closeListener).toHaveBeenCalledOnce()
    })

    it('propagates initial load failures and closes the listener', async () => {
        const { hub, input, closeListener } = setup()
        const boom = new Error('snapshot load failed')
        await expect(
            hub.open({
                ...input,
                load: async () => {
                    throw boom
                },
            })
        ).rejects.toBe(boom)
        expect(closeListener).toHaveBeenCalledOnce()
    })

    it('ends the stream when a live reload fails', async () => {
        const { hub, input, change } = setup()
        let fail = false
        const openInput = {
            ...input,
            load: vi.fn(async () => {
                if (fail) throw new Error('reload failed')
                return {
                    revision: 'rev_1',
                    etag: 'etag_1',
                    event: { version: 'rev_1', data: { a: '1' } },
                }
            }),
        }
        const iterator = await hub.open(openInput)
        await iterator.next()
        fail = true
        change({ revision: 'rev_2', data: { a: '2' } })
        await flush()
        const next = await iterator.next()
        expect(next.done).toBe(true)
    })
})
