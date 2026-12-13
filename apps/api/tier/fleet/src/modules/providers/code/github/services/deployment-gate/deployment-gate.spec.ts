import { describe, expect, it } from 'vitest'

import { changedFilesFromPush } from '@deployer/contracts-entities'

import { shortRef, SKIP_MARKERS, skipMarker } from './deployment-gate'

describe('skipMarker', () => {
    it('finds every known marker, case-insensitively', () => {
        for (const marker of SKIP_MARKERS) {
            expect(skipMarker(`chore: bump deps ${marker}`)).toBe(marker)
            expect(skipMarker(marker.toUpperCase())).toBe(marker)
        }
    })

    it('answers null for text without a marker and for missing text', () => {
        expect(skipMarker('feat: add checkout')).toBeNull()
        expect(skipMarker(null, undefined, '')).toBeNull()
        expect(
            skipMarker(undefined, 'fix: [ci skip] is not a marker')
        ).toBeNull()
    })

    it('scans every text it is given', () => {
        expect(skipMarker('PR title', 'body [skip ci]')).toBe('[skip ci]')
    })
})

describe('shortRef', () => {
    it('strips the ref kind, and leaves an already-short ref alone', () => {
        expect(shortRef('refs/heads/feat/x')).toBe('feat/x')
        expect(shortRef('refs/tags/v1.2.0')).toBe('v1.2.0')
        expect(shortRef('main')).toBe('main')
    })
})

describe('changedFilesFromPush', () => {
    it('unions added, modified and removed across commits, without duplicates', () => {
        expect(
            changedFilesFromPush({
                commits: [
                    { added: ['docs/a.md'], modified: ['src/a.ts'] },
                    { modified: ['src/a.ts', 'src/b.ts'], removed: ['old/x'] },
                ],
            })
        ).toEqual(['docs/a.md', 'src/a.ts', 'src/b.ts', 'old/x'])
    })

    it('answers an empty list for a push with no commit diffs', () => {
        expect(changedFilesFromPush({})).toEqual([])
    })
})
