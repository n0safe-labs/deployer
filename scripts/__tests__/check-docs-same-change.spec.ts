import { describe, expect, it } from 'vitest'

import {
    evaluateDocsSameChange,
    globToRegExp,
    matchesGlob,
    normalizeChangedPath,
    parseArgs,
} from '../check-docs-same-change'

const route = 'apps/dashboard/src/app/(app)/connectors/route.info.ts'
const contractModule = 'packages/contracts/bff/modules/connectors/connectors.ts'
const ownership = 'packages/schema/src/ownership/table-ownership.ts'
const schemaMigration =
    'packages/schema/migrations/global/20261216040000_0413_x/migration.sql'
const script = 'scripts/gen-docs-catalogue.ts'

describe('glob matching', () => {
    it('supports **/, *, ? and never lets a single * cross a slash', () => {
        expect(
            matchesGlob(route, 'apps/dashboard/src/app/**/route.info.ts')
        ).toBe(true)
        expect(
            matchesGlob(
                'apps/dashboard/src/app/route.info.ts',
                'apps/dashboard/src/app/**/route.info.ts'
            )
        ).toBe(true)
        expect(matchesGlob(script, 'scripts/**/*.ts')).toBe(true)
        expect(matchesGlob('scripts/a/b/c.ts', 'scripts/**/*.ts')).toBe(true)
        expect(matchesGlob('scripts/a/b/c.ts', 'scripts/*.ts')).toBe(false)
        expect(matchesGlob('scripts/a1.ts', 'scripts/a?.ts')).toBe(true)
        expect(matchesGlob('scripts/a/1.ts', 'scripts/a?.ts')).toBe(false)
    })

    it('escapes regex metacharacters in literal path segments', () => {
        expect(
            matchesGlob(
                'apps/dashboard/src/app/(app)/x/route.info.ts',
                'apps/dashboard/src/app/(app)/**/route.info.ts'
            )
        ).toBe(true)
        expect(globToRegExp('a+b.ts').test('a+b.ts')).toBe(true)
        expect(globToRegExp('a+b.ts').test('aaab.ts')).toBe(false)
    })
})

describe('normalizeChangedPath', () => {
    it('normalizes separators, leading ./ and leading slash', () => {
        expect(normalizeChangedPath(' ./a\\b//c.ts ')).toBe('a/b//c.ts')
        expect(normalizeChangedPath('/abs/file.ts')).toBe('abs/file.ts')
        expect(normalizeChangedPath('')).toBe('')
    })
})

describe('evaluateDocsSameChange', () => {
    it('passes docs-only and unrelated edits', () => {
        const result = evaluateDocsSameChange([
            'docs/architecture/17-console-contracts.md',
            'docs/README.md',
            'apps/dashboard/src/domains/connectors/connectors-panel.tsx',
            'packages/ui/src/button.tsx',
            'package.json',
            'turbo.json',
        ])

        expect(result.violations).toEqual([])
        expect(result.satisfied).toEqual([])
        expect(result.changedFiles).toHaveLength(6)
    })

    it('fails a dashboard route change without docs and passes with architecture or catalogue docs', () => {
        const missing = evaluateDocsSameChange([route])
        expect(missing.violations).toHaveLength(1)
        expect(missing.violations[0]).toMatchObject({
            rule: 'dashboard-route',
            sources: [route],
        })
        expect(missing.violations[0]?.requiredDocs).toContain(
            'docs/feature-catalogue.md'
        )

        expect(
            evaluateDocsSameChange([
                route,
                'docs/architecture/17-console-contracts.md',
            ]).violations
        ).toEqual([])
        expect(
            evaluateDocsSameChange([route, 'docs/feature-catalogue.md'])
                .violations
        ).toEqual([])
        expect(
            evaluateDocsSameChange([
                route,
                'apps/doc/content/docs/guides/x.mdx',
            ]).violations
        ).toEqual([])
    })

    it('maps nav and settings-area changes as dashboard-route sources but ignores route component edits', () => {
        expect(
            evaluateDocsSameChange(['apps/dashboard/src/lib/nav/nav.ts'])
                .violations
        ).toHaveLength(1)
        expect(
            evaluateDocsSameChange([
                'apps/dashboard/src/app/(app)/settings/settings-areas.ts',
            ]).violations.map((item) => item.rule)
        ).toEqual(['dashboard-route'])
        expect(
            evaluateDocsSameChange([
                'apps/dashboard/src/app/(app)/connectors/page.tsx',
            ]).violations
        ).toEqual([])
    })

    it('fails contract changes alone and accepts contract/architecture/reference/published docs', () => {
        expect(
            evaluateDocsSameChange([contractModule]).violations.map(
                (item) => item.rule
            )
        ).toEqual(['contract'])
        expect(
            evaluateDocsSameChange([
                'packages/contracts/bff/index.ts',
            ]).violations.map((item) => item.rule)
        ).toEqual(['contract'])
        expect(
            evaluateDocsSameChange([
                contractModule,
                'docs/ORPC-TYPE-CONTRACTS.md',
            ]).violations
        ).toEqual([])
        expect(
            evaluateDocsSameChange([
                contractModule,
                'docs/architecture/04-services-and-bff.md',
            ]).violations
        ).toEqual([])
        expect(
            evaluateDocsSameChange([
                contractModule,
                'apps/doc/content/docs/reference/api.mdx',
            ]).violations
        ).toEqual([])
        expect(
            evaluateDocsSameChange([
                contractModule,
                'docs/feature-catalogue.md',
            ]).violations
        ).toEqual([])
    })

    it('ignores contract spec files, including when a module also changed', () => {
        expect(
            evaluateDocsSameChange([
                'packages/contracts/bff/modules/access/access.spec.ts',
            ]).violations
        ).toEqual([])
        const result = evaluateDocsSameChange([
            contractModule,
            'packages/contracts/bff/modules/connectors/connectors.spec.ts',
        ])
        expect(result.violations[0]?.sources).toEqual([contractModule])
    })

    it('fails ownership/migration/schema changes without docs and accepts architecture or catalogue docs', () => {
        expect(
            evaluateDocsSameChange([ownership]).violations.map(
                (item) => item.rule
            )
        ).toEqual(['schema-ownership'])
        expect(
            evaluateDocsSameChange([schemaMigration]).violations
        ).toHaveLength(1)
        expect(
            evaluateDocsSameChange([
                'packages/schema/src/global/project/project.ts',
            ]).violations.map((item) => item.rule)
        ).toEqual(['schema-ownership'])
        expect(
            evaluateDocsSameChange([ownership, 'docs/feature-catalogue.md'])
                .violations
        ).toEqual([])
        expect(
            evaluateDocsSameChange([
                ownership,
                'docs/architecture/19-file-structure.md',
            ]).violations
        ).toEqual([])
        expect(
            evaluateDocsSameChange([
                'packages/schema/src/global/project/project.spec.ts',
            ]).violations
        ).toEqual([])
    })

    it('fails script changes without docs and accepts governance/README/AGENTS docs', () => {
        expect(
            evaluateDocsSameChange([script]).violations.map((item) => item.rule)
        ).toEqual(['script'])
        expect(
            evaluateDocsSameChange([script, 'docs/docs-governance.md'])
                .violations
        ).toEqual([])
        expect(
            evaluateDocsSameChange([script, 'docs/README.md']).violations
        ).toEqual([])
        expect(
            evaluateDocsSameChange(['scripts/foo.sh', 'AGENTS.md']).violations
        ).toEqual([])
    })

    it('ignores script specs, vitest config and shared script lib helpers', () => {
        const result = evaluateDocsSameChange([
            'scripts/__tests__/foo.spec.ts',
            'scripts/vitest.config.mts',
            'scripts/lib/firewall.sh',
            'scripts/check-dashboard-polling.spec.ts',
        ])
        expect(result.violations).toEqual([])
    })

    it('fails feature-wave changes alone and accepts catalogue or published docs', () => {
        expect(
            evaluateDocsSameChange([
                'docs/feature-wave/I00-roadmap.md',
            ]).violations.map((item) => item.rule)
        ).toEqual(['feature-wave'])
        expect(
            evaluateDocsSameChange([
                'docs/feature-wave/I01-integration.md',
            ]).violations.map((item) => item.rule)
        ).toEqual(['feature-wave'])
        expect(
            evaluateDocsSameChange([
                'docs/feature-wave/I00-roadmap.md',
                'docs/feature-catalogue.md',
            ]).violations
        ).toEqual([])
        expect(
            evaluateDocsSameChange([
                'docs/feature-wave/I00-roadmap.md',
                'apps/doc/content/docs/guides/x.mdx',
            ]).violations
        ).toEqual([])
    })

    it('groups multiple sources per rule and reports multiple violations deterministically', () => {
        const result = evaluateDocsSameChange([
            script,
            route,
            contractModule,
            'packages/contracts/bff/index.ts',
            './docs/feature-wave/I00-roadmap.md',
        ])

        expect(result.violations.map((item) => item.rule)).toEqual([
            'dashboard-route',
            'contract',
            'script',
            'feature-wave',
        ])
        expect(result.violations[1]?.sources).toEqual([
            'packages/contracts/bff/index.ts',
            contractModule,
        ])
    })

    it('satisfies one rule without hiding another rule violation', () => {
        const result = evaluateDocsSameChange([
            route,
            'docs/feature-catalogue.md',
            script,
        ])

        expect(result.satisfied.map((item) => item.rule)).toEqual([
            'dashboard-route',
        ])
        expect(result.violations.map((item) => item.rule)).toEqual(['script'])
    })

    it('deduplicates and normalizes changed paths', () => {
        const result = evaluateDocsSameChange([
            './scripts/gen-docs-catalogue.ts',
            'scripts\\gen-docs-catalogue.ts',
            'scripts/gen-docs-catalogue.ts',
            '',
        ])
        expect(result.changedFiles).toEqual([script])
        expect(result.violations[0]?.sources).toEqual([script])
    })

    it('carries actionable hints and required docs globs on violations', () => {
        const violation = evaluateDocsSameChange([route]).violations[0]
        expect(violation?.description).toContain('dashboard route')
        expect(violation?.hint).toContain('docs/feature-catalogue.md')
        expect(violation?.requiredDocs.length).toBeGreaterThan(0)
    })
})

describe('parseArgs', () => {
    it('parses --base and repeated/comma-separated --files', () => {
        expect(
            parseArgs([
                '--base',
                'origin/rewrite-v3',
                '--files',
                'a.ts,b.ts',
                '--files=c.ts',
            ])
        ).toEqual({
            base: 'origin/rewrite-v3',
            files: ['a.ts', 'b.ts', 'c.ts'],
        })
    })

    it('supports --base=<ref>', () => {
        expect(parseArgs(['--base=main'])).toEqual({ base: 'main' })
    })

    it('rejects missing values and unknown flags', () => {
        expect(parseArgs(['--base'])).toBeUndefined()
        expect(parseArgs(['--base', '--files', 'a.ts'])).toBeUndefined()
        expect(parseArgs(['--files'])).toBeUndefined()
        expect(parseArgs(['--files='])).toBeUndefined()
        expect(parseArgs(['--wat'])).toBeUndefined()
    })
})
