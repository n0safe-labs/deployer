import { describe, expect, it } from 'vitest'

import { decideSettingMerge } from './roster-setting-merge'

/**
 * NET-076: the merge rules for replicated settings — monotonic, duplicate-suppressing, skew-bounded and fenced by the
 * newest verified checkpoint.
 */

const record = (
    value: string,
    at: {
        updatedAt: number
        counter?: number
        revision?: number
        writer?: string
    }
) => ({
    value,
    updatedAt: at.updatedAt,
    counter: at.counter ?? 0,
    revision: at.revision ?? 0,
    writer: at.writer ?? 'A',
})

// Far in the past for the local clock, so no case is accidentally refused as skewed.
const NOW = 1_000_000

describe('decideSettingMerge', () => {
    it('applies a newer stamp', () => {
        expect(
            decideSettingMerge({
                incoming: record('new', { updatedAt: 20 }),
                local: record('old', { updatedAt: 10 }),
                now: NOW,
            })
        ).toEqual({ kind: 'apply' })
    })

    it('applies when there is no local row', () => {
        expect(
            decideSettingMerge({
                incoming: record('new', { updatedAt: 20 }),
                now: NOW,
            })
        ).toEqual({ kind: 'apply' })
    })

    it('orders two writes in the same millisecond by the counter, not by arrival', () => {
        expect(
            decideSettingMerge({
                incoming: record('second', { updatedAt: 20, counter: 1 }),
                local: record('first', { updatedAt: 20, counter: 0 }),
                now: NOW,
            })
        ).toEqual({ kind: 'apply' })
        expect(
            decideSettingMerge({
                incoming: record('first', { updatedAt: 20, counter: 0 }),
                local: record('second', { updatedAt: 20, counter: 1 }),
                now: NOW,
            })
        ).toEqual({ kind: 'stale' })
    })

    it('breaks a same-stamp tie by node id, so both members pick the same value', () => {
        const fromA = record('a', { updatedAt: 20, writer: 'A' })
        const fromB = record('b', { updatedAt: 20, writer: 'B' })
        expect(
            decideSettingMerge({ incoming: fromB, local: fromA, now: NOW })
        ).toEqual({ kind: 'apply' })
        expect(
            decideSettingMerge({ incoming: fromA, local: fromB, now: NOW })
        ).toEqual({ kind: 'stale' })
    })

    it('suppresses a duplicate instead of rewriting it', () => {
        expect(
            decideSettingMerge({
                incoming: record('same', { updatedAt: 20 }),
                local: record('same', { updatedAt: 20 }),
                now: NOW,
            })
        ).toEqual({ kind: 'duplicate' })
    })

    it('reports equivocation when the writer signed two values at one stamp', () => {
        expect(
            decideSettingMerge({
                incoming: record('other', { updatedAt: 20 }),
                local: record('same', { updatedAt: 20 }),
                now: NOW,
            })
        ).toEqual({ kind: 'equivocation' })
    })

    it('refuses a stamp from too far in the future (clock skew)', () => {
        const verdict = decideSettingMerge({
            incoming: record('from-the-future', {
                updatedAt: NOW + 60 * 60_000,
            }),
            now: NOW,
        })
        expect(verdict.kind).toBe('skew')
        if (verdict.kind !== 'skew') throw new Error('expected skew')
        expect(verdict.aheadMs).toBe(60 * 60_000)
    })

    it('accepts a stamp inside the skew window', () => {
        expect(
            decideSettingMerge({
                incoming: record('slightly-ahead', {
                    updatedAt: NOW + 60_000,
                }),
                now: NOW,
            })
        ).toEqual({ kind: 'apply' })
    })

    it('refuses a record older than the checkpoint fence, even when it is newer than the local row', () => {
        // The replay case: the local row is old, the checkpoint already attests a newer stamp for the key, and a valid
        // signed but backdated value arrives. It must not win just because the local copy happens to be older.
        const verdict = decideSettingMerge({
            incoming: record('replayed', { updatedAt: 30 }),
            local: record('local-old', { updatedAt: 10 }),
            fence: { wall: 50, counter: 0, nodeId: 'A' },
            now: NOW,
        })
        expect(verdict).toEqual({
            kind: 'replay',
            fence: { wall: 50, counter: 0, nodeId: 'A' },
        })
    })

    it('accepts a record at or after the fence', () => {
        expect(
            decideSettingMerge({
                incoming: record('current', { updatedAt: 50 }),
                local: record('local-old', { updatedAt: 10 }),
                fence: { wall: 50, counter: 0, nodeId: 'A' },
                now: NOW,
            })
        ).toEqual({ kind: 'apply' })
        expect(
            decideSettingMerge({
                incoming: record('newer', { updatedAt: 60 }),
                local: record('local-old', { updatedAt: 10 }),
                fence: { wall: 50, counter: 0, nodeId: 'A' },
                now: NOW,
            })
        ).toEqual({ kind: 'apply' })
    })

    it('lets a signed record replace an unsigned legacy row, whatever its stamp', () => {
        expect(
            decideSettingMerge({
                incoming: record('signed', { updatedAt: 10 }),
                local: { ...record('legacy', { updatedAt: 900 }), writer: '' },
                now: NOW,
            })
        ).toEqual({ kind: 'apply' })
    })

    it('keeps compare-and-set dominant: a higher revision wins over a newer clock', () => {
        // NET-049 writes in revisions; the clock only breaks ties a CAS could not see.
        expect(
            decideSettingMerge({
                incoming: record('rev-2', { updatedAt: 10, revision: 2 }),
                local: record('rev-3', { updatedAt: 30, revision: 3 }),
                now: NOW,
            })
        ).toEqual({ kind: 'stale' })
        expect(
            decideSettingMerge({
                incoming: record('rev-3', { updatedAt: 30, revision: 3 }),
                local: record('rev-2', { updatedAt: 10, revision: 2 }),
                now: NOW,
            })
        ).toEqual({ kind: 'apply' })
    })
})
