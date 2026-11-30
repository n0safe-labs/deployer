import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import {
    parseViewState,
    usePersistedViewState,
    VIEW_STATE_VERSION,
    viewStorageKey,
    type ViewState,
} from '../persisted-state'

const DEFAULTS: ViewState = {
    filters: { status: 'all', search: '' },
    columns: [],
    favourites: [],
}

const KEY = 'deployer.view.v1.list-under-test.u1'

beforeEach(() => {
    window.localStorage.clear()
})

describe('view state storage', () => {
    it('returns the defaults when nothing is stored', () => {
        expect(parseViewState(null, DEFAULTS)).toBe(DEFAULTS)
    })

    it('falls back to the defaults on corrupt JSON', () => {
        expect(parseViewState('{not json', DEFAULTS)).toBe(DEFAULTS)
    })

    it('falls back to the defaults on a wrong shape', () => {
        expect(parseViewState('{"filters":[]}', DEFAULTS)).toBe(DEFAULTS)
        expect(
            parseViewState('{"filters":{},"columns":"service"}', DEFAULTS)
        ).toBe(DEFAULTS)
        expect(
            parseViewState(
                '{"filters":[],"columns":[],"favourites":[]}',
                DEFAULTS
            )
        ).toBe(DEFAULTS)
        expect(
            parseViewState(
                '{"filters":{"status":1},"columns":[],"favourites":[]}',
                DEFAULTS
            )
        ).toBe(DEFAULTS)
    })

    it('keeps a valid stored value', () => {
        const stored: ViewState = {
            filters: { status: 'failed' },
            columns: ['service'],
            favourites: ['d1'],
        }
        expect(parseViewState(JSON.stringify(stored), DEFAULTS)).toEqual(stored)
    })

    it('keys the value by version, scope and user', () => {
        expect(viewStorageKey('deployments', 'u1')).toBe(
            'deployer.view.v1.deployments.u1'
        )
        expect(viewStorageKey('deployments', 'u2')).not.toBe(
            viewStorageKey('deployments', 'u1')
        )
        expect(viewStorageKey('services', 'u1')).not.toBe(
            viewStorageKey('deployments', 'u1')
        )
        // Bumping the version must orphan the old payload (defaults again).
        expect(viewStorageKey('deployments', 'u1', 2)).not.toBe(
            'deployer.view.v1.deployments.u1'
        )
        expect(VIEW_STATE_VERSION).toBe(1)
        expect(viewStorageKey('deployments')).toContain('anonymous')
    })
})

describe('usePersistedViewState', () => {
    it('persists a patch and reads it back on a fresh mount', () => {
        const first = renderHook(() =>
            usePersistedViewState({
                scope: 'list-under-test',
                userId: 'u1',
                defaults: DEFAULTS,
            })
        )
        expect(first.result.current.view).toEqual(DEFAULTS)

        act(() => {
            first.result.current.setView({ filters: { status: 'failed' } })
        })
        expect(first.result.current.view.filters.status).toBe('failed')

        const raw = window.localStorage.getItem(KEY)
        expect(raw).not.toBeNull()
        expect(JSON.parse(raw ?? 'null')).toEqual({
            filters: { status: 'failed' },
            columns: [],
            favourites: [],
        })

        first.unmount()
        const second = renderHook(() =>
            usePersistedViewState({
                scope: 'list-under-test',
                userId: 'u1',
                defaults: DEFAULTS,
            })
        )
        expect(second.result.current.view.filters.status).toBe('failed')
    })

    it('does not leak one user’s view into another user’s list', () => {
        window.localStorage.setItem(
            KEY,
            JSON.stringify({ ...DEFAULTS, favourites: ['d1'] })
        )
        const other = renderHook(() =>
            usePersistedViewState({
                scope: 'list-under-test',
                userId: 'u2',
                defaults: DEFAULTS,
            })
        )
        expect(other.result.current.view).toEqual(DEFAULTS)
    })

    it('renders defaults (not a crash) when the stored JSON is corrupt', () => {
        window.localStorage.setItem(KEY, '{broken')
        const { result } = renderHook(() =>
            usePersistedViewState({
                scope: 'list-under-test',
                userId: 'u1',
                defaults: DEFAULTS,
            })
        )
        expect(result.current.view).toEqual(DEFAULTS)
    })

    it('reset clears the stored view', () => {
        const { result } = renderHook(() =>
            usePersistedViewState({
                scope: 'list-under-test',
                userId: 'u1',
                defaults: DEFAULTS,
            })
        )
        act(() => {
            result.current.setView({ columns: ['service'] })
        })
        act(() => {
            result.current.resetView()
        })
        expect(window.localStorage.getItem(KEY)).toBeNull()
        expect(result.current.view).toEqual(DEFAULTS)
    })
})
