import { describe, expect, it } from 'vitest'

import {
    changedFilesFromPush,
    githubProviderConfigSchema,
    matchesWatchPath,
    watchPathGlobSchema,
    watchPathsMatch,
    watchPathsSchema,
    watchPathSyntaxIssue,
} from '@/entities/service.schema'

/**
 * PROJ-046 / DEPLOY-041: a watch path the matcher cannot evaluate must be refused
 * at the write boundary, and the matcher must only ever treat `*` / `**` specially.
 */
describe('watch path syntax', () => {
    it('accepts the globs the matcher supports', () => {
        for (const pattern of [
            'apps/api/**',
            'apps/*/src/*.ts',
            'docs/**/*.md',
            'package.json',
            '**',
        ]) {
            expect(watchPathSyntaxIssue(pattern)).toBeNull()
            expect(watchPathGlobSchema.safeParse(pattern).success).toBe(true)
        }
    })

    it('refuses a pattern that would never match or could escape the checkout', () => {
        const invalid = [
            '',
            '/apps/api/**',
            'apps\\api',
            'apps//api',
            'apps/../secrets',
            './apps',
            'apps/api**',
            '**/x**',
            'apps/[a]pi',
            'apps/{api,web}',
            'apps/api?',
            'x'.repeat(257),
        ]
        for (const pattern of invalid) {
            expect(watchPathGlobSchema.safeParse(pattern).success).toBe(false)
        }
    })

    it('bounds the list so one service cannot turn a webhook into a glob sweep', () => {
        expect(
            watchPathsSchema.safeParse(
                Array.from({ length: 50 }, (_, i) => `app${String(i)}/**`)
            ).success
        ).toBe(true)
        expect(
            watchPathsSchema.safeParse(
                Array.from({ length: 51 }, (_, i) => `app${String(i)}/**`)
            ).success
        ).toBe(false)
    })
})

describe('watch path matching', () => {
    it('keeps * inside one segment and lets ** span segments', () => {
        expect(matchesWatchPath('apps/*/index.ts', 'apps/api/index.ts')).toBe(
            true
        )
        expect(matchesWatchPath('apps/*/index.ts', 'apps/api/x/index.ts')).toBe(
            false
        )
        expect(matchesWatchPath('apps/**', 'apps/api/x/index.ts')).toBe(true)
        expect(matchesWatchPath('apps/**', 'web/index.ts')).toBe(false)
        expect(matchesWatchPath('**/*.md', 'docs/a/b.md')).toBe(true)
        expect(matchesWatchPath('package.json', 'package.json')).toBe(true)
    })

    it('treats every other glob character literally', () => {
        expect(matchesWatchPath('a?b', 'a?b')).toBe(true)
        expect(matchesWatchPath('a?b', 'axb')).toBe(false)
    })

    it('deploys when no watch list is configured, or the push names no file', () => {
        expect(watchPathsMatch(undefined, ['apps/web/x.ts'])).toBe(true)
        expect(watchPathsMatch([], ['apps/web/x.ts'])).toBe(true)
        expect(watchPathsMatch(['apps/api/**'], [])).toBe(true)
        expect(watchPathsMatch(['apps/api/**'], ['apps/api/x.ts'])).toBe(true)
        expect(watchPathsMatch(['apps/api/**'], ['apps/web/x.ts'])).toBe(false)
    })

    it('reads the file lists a push payload carries', () => {
        expect(
            changedFilesFromPush({
                commits: [
                    { added: ['a.ts'], modified: ['b.ts'] },
                    { removed: ['c.ts'], modified: ['b.ts'] },
                ],
            })
        ).toEqual(['a.ts', 'b.ts', 'c.ts'])
        expect(changedFilesFromPush({})).toEqual([])
    })
})

describe('provider config watch paths', () => {
    it('is a typed, optional field carried by repository providers', () => {
        const config = {
            sourceUrl: 'https://github.com/acme/app',
            branch: 'main',
            rootPath: '/',
            buildContext: '.',
            autoSyncEnabled: true,
            webhookEnabled: true,
            authSecretRef: 'secret://github/token',
            watchPaths: ['apps/api/**'],
        }

        expect(githubProviderConfigSchema.safeParse(config).success).toBe(true)
        expect(
            githubProviderConfigSchema.safeParse({
                ...config,
                watchPaths: ['/apps/api/**'],
            }).success
        ).toBe(false)
    })
})
