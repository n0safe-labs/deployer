import { describe, expect, it } from 'vitest'

import type {
    SharedTable,
    TableOwner,
} from '../../packages/schema/src/ownership/table-ownership'
import {
    buildCatalogueModel,
    deriveOwnershipGroups,
    findOwnershipLines,
    formatCatalogue,
    parseContractExports,
    parseIntegrationDoc,
    parseRoadmapFile,
    parseRouteInfo,
    routePathFromFile,
    sourceLink,
    type CatalogueModel,
    type ContractPackage,
    type OwnershipGroup,
} from '../gen-docs-catalogue'

const ROADMAP = `# C-wave — demo wave

Intro text.

| Bundle | Features | Migrations |
| --- | --- | --- |
| C02 | Second feature | 0152–0153 |
| C01 | First feature \\| left; right | 0149–0151 |

| Owner | Value |
| --- | --- |
| C99 | not a bundle row |

| Bundle | Manager | Features | Slots |
| --- | --- | --- | --- |
| C03 | Some manager | Third feature | 0155 |
`

const ROUTE = `import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'Connectors',
    params: z.object({}),
    search: z.looseObject({}),
}
`

describe('routes', () => {
    it('derives route paths by stripping Next route groups', () => {
        expect(
            routePathFromFile(
                'apps/dashboard/src/app/(app)/metrics/traces/route.info.ts'
            )
        ).toBe('/metrics/traces')
        expect(
            routePathFromFile(
                'apps/dashboard/src/app/(app)/(nested)/access/users/[userId]/route.info.ts'
            )
        ).toBe('/access/users/[userId]')
        expect(routePathFromFile('apps/dashboard/src/app/route.info.ts')).toBe(
            '/'
        )
        expect(
            routePathFromFile('apps/dashboard/src/app/(app)/route.info.ts')
        ).toBe('/')
    })

    it('parses name, flags, path and the Route declaration line', () => {
        const parsed = parseRouteInfo(
            ROUTE,
            'apps/dashboard/src/app/(app)/connectors/route.info.ts'
        )

        expect(parsed).toEqual({
            path: '/connectors',
            name: 'Connectors',
            page: true,
            layout: false,
            source: 'apps/dashboard/src/app/(app)/connectors/route.info.ts',
            line: 7,
        })
    })

    it('parses compact one-line route.info.ts files and defaults unknown flags to false', () => {
        const parsed = parseRouteInfo(
            "export const page = false\nexport const Route = { name: 'ApiPath' }",
            'apps/dashboard/src/app/api/[...path]/route.info.ts'
        )

        expect(parsed.path).toBe('/api/[...path]')
        expect(parsed.name).toBe('ApiPath')
        expect(parsed.page).toBe(false)
        expect(parsed.layout).toBe(false)
    })
})

describe('feature waves', () => {
    it('parses every Bundle table, keeps feature/slot columns and source lines', () => {
        const parsed = parseRoadmapFile(
            ROADMAP,
            'docs/feature-wave/C00-roadmap.md'
        )

        expect(parsed.wave).toBe('C')
        expect(parsed.title).toBe('C-wave — demo wave')
        expect(parsed.source).toBe('docs/feature-wave/C00-roadmap.md')
        expect(parsed.bundles).toEqual([
            {
                bundle: 'C01',
                features: 'First feature | left; right',
                slots: '0149–0151',
                source: 'docs/feature-wave/C00-roadmap.md',
                line: 8,
            },
            {
                bundle: 'C02',
                features: 'Second feature',
                slots: '0152–0153',
                source: 'docs/feature-wave/C00-roadmap.md',
                line: 7,
            },
            {
                bundle: 'C03',
                features: 'Third feature',
                slots: '0155',
                source: 'docs/feature-wave/C00-roadmap.md',
                line: 16,
            },
        ])
    })

    it('ignores non-bundle tables and rows with malformed bundle ids', () => {
        const parsed = parseRoadmapFile(
            `# X-wave\n\n| Bundle | Features |\n| --- | --- |\n| bad | Nope |\n| X01 | Real |\n`,
            'docs/feature-wave/X00-roadmap.md'
        )

        expect(parsed.bundles.map((item) => item.bundle)).toEqual(['X01'])
    })

    it('parses integration record titles and bundle ids', () => {
        const parsed = parseIntegrationDoc(
            '# C01 integration — access demo\n\nBody',
            'docs/feature-wave/C01-integration.md'
        )

        expect(parsed).toEqual({
            bundle: 'C01',
            title: 'C01 integration — access demo',
            source: 'docs/feature-wave/C01-integration.md',
            line: 1,
        })
    })
})

describe('contract barrels', () => {
    it('extracts relative export specifiers with line numbers and ignores imports', () => {
        const source = `import { alphaContract } from './modules/alpha'
export * from './modules/alpha'
export {
    betaContract,
    type BetaContract,
} from './modules/beta'
export * from './src/shared'
export type LocalOnly = string
`
        const exports = parseContractExports(source)

        expect(exports).toEqual([
            { specifier: './modules/alpha', line: 2 },
            { specifier: './modules/beta', line: 3 },
            { specifier: './src/shared', line: 7 },
        ])
    })

    it('deduplicates repeated specifiers by sorting deterministically', () => {
        const source = `export * from './z'
export * from './a'
export * from './a'
`
        expect(
            parseContractExports(source).map((item) => item.specifier)
        ).toEqual(['./a', './a', './z'])
    })
})

describe('table ownership', () => {
    const ownership: Readonly<Record<string, TableOwner>> = {
        alpha: 'runtime',
        beta: 'project',
        infra_one: 'platform',
        zeta: 'runtime',
    }
    const shared: readonly SharedTable[] = [
        {
            table: 'shared_only',
            writer: 'project',
            readers: ['runtime', 'identity'],
            reason: 'test',
        },
        {
            table: 'alpha',
            writer: 'runtime',
            readers: ['bff'],
            reason: 'test',
        },
    ]
    const infrastructure = [
        { table: 'infra_one', reason: 'test' },
        { table: 'infra_only', reason: 'test' },
    ]

    it('groups sorted tables by writer/owner and records shared and infrastructure access', () => {
        const groups = deriveOwnershipGroups(
            ownership,
            shared,
            infrastructure,
            'source/ownership.ts',
            new Map([
                ['alpha', 10],
                ['shared_only', 20],
            ])
        )

        expect(groups.map((group) => group.owner)).toEqual([
            'platform',
            'project',
            'runtime',
        ])
        expect(groups[0]?.tables).toEqual([
            {
                table: 'infra_one',
                owner: 'platform',
                access: 'infrastructure — any owner may read/write',
                source: 'source/ownership.ts',
                line: 1,
            },
            {
                table: 'infra_only',
                owner: 'platform',
                access: 'infrastructure — any owner may read/write',
                source: 'source/ownership.ts',
                line: 1,
            },
        ])
        expect(groups[1]?.tables).toEqual([
            {
                table: 'beta',
                owner: 'project',
                access: 'owner',
                source: 'source/ownership.ts',
                line: 1,
            },
            {
                table: 'shared_only',
                owner: 'project',
                access: 'shared — writer project; readers identity, runtime',
                source: 'source/ownership.ts',
                line: 20,
            },
        ])
        expect(groups[2]?.tables).toEqual([
            {
                table: 'alpha',
                owner: 'runtime',
                access: 'shared — writer runtime; readers bff',
                source: 'source/ownership.ts',
                line: 10,
            },
            {
                table: 'zeta',
                owner: 'runtime',
                access: 'owner',
                source: 'source/ownership.ts',
                line: 1,
            },
        ])
    })

    it('records empty readers as none and finds source line numbers', () => {
        const source = `export const TABLE_OWNERSHIP = {
    foo: 'runtime',
}

export const SHARED_TABLES = [
    {
        table: 'bar',
        writer: 'fleet',
        readers: [],
    },
]
`
        const lines = findOwnershipLines(source, ['foo', 'bar'])
        expect(lines.get('foo')).toBe(2)
        expect(lines.get('bar')).toBe(7)

        const groups = deriveOwnershipGroups(
            { foo: 'runtime' },
            [
                {
                    table: 'bar',
                    writer: 'fleet',
                    readers: [],
                    reason: 'test',
                },
            ],
            [],
            'ownership.ts',
            lines
        )
        expect(groups.map((group) => group.owner)).toEqual(['fleet', 'runtime'])
        expect(groups[0]?.tables[0]?.access).toBe(
            'shared — writer fleet; readers none'
        )
        expect(groups[0]?.tables[0]?.line).toBe(7)
    })
})

describe('catalogue formatting', () => {
    const model: CatalogueModel = {
        roadmaps: [
            {
                wave: 'C',
                title: 'C-wave',
                source: 'docs/feature-wave/C00-roadmap.md',
                line: 1,
                bundles: [
                    {
                        bundle: 'C01',
                        features: 'A | B',
                        slots: '0149',
                        source: 'docs/feature-wave/C00-roadmap.md',
                        line: 7,
                    },
                ],
            },
        ],
        integrations: [
            {
                bundle: 'C01',
                title: 'C01 record',
                source: 'docs/feature-wave/C01-integration.md',
                line: 1,
            },
        ],
        routes: [
            {
                path: '/z',
                name: 'Zed',
                page: true,
                layout: true,
                source: 'apps/dashboard/src/app/(app)/z/route.info.ts',
                line: 8,
            },
            {
                path: '/a',
                name: 'Alpha',
                page: true,
                layout: false,
                source: 'apps/dashboard/src/app/(app)/a/route.info.ts',
                line: 8,
            },
        ],
        contracts: [
            {
                name: '@deployer/bff-contracts',
                directory: 'packages/contracts/bff',
                barrel: 'packages/contracts/bff/index.ts',
                modules: [
                    {
                        specifier: './modules/zeta',
                        source: 'packages/contracts/bff/modules/zeta.ts',
                        line: 1,
                    },
                    {
                        specifier: './modules/alpha',
                        source: 'packages/contracts/bff/modules/alpha.ts',
                        line: 1,
                    },
                ],
            },
        ],
        ownership: [
            {
                owner: 'runtime',
                tables: [
                    {
                        table: 'deployments',
                        owner: 'runtime',
                        access: 'shared — writer runtime; readers bff',
                        source: 'packages/schema/src/ownership/table-ownership.ts',
                        line: 230,
                    },
                ],
            },
        ],
    }

    it('builds relative source links safely even with parentheses and brackets', () => {
        expect(
            sourceLink(
                'docs/feature-catalogue.md',
                'apps/dashboard/src/app/(app)/access/users/[userId]/route.info.ts',
                8
            )
        ).toBe(
            '[apps/dashboard/src/app/(app)/access/users/[userId]/route.info.ts:8](<../apps/dashboard/src/app/(app)/access/users/[userId]/route.info.ts#L8>)'
        )
        expect(
            sourceLink(
                'docs/feature-catalogue.md',
                'docs/feature-wave/C00-roadmap.md'
            )
        ).toBe(
            '[docs/feature-wave/C00-roadmap.md](<feature-wave/C00-roadmap.md>)'
        )
    })

    it('sorts inputs deterministically in the model', () => {
        const sorted = buildCatalogueModel({
            roadmaps: [
                { ...model.roadmaps[0], wave: 'I' },
                { ...model.roadmaps[0], wave: 'C' },
            ],
            integrations: model.integrations,
            routes: [...model.routes].reverse(),
            contracts: model.contracts,
            ownership: model.ownership,
        })

        expect(sorted.roadmaps.map((item) => item.wave)).toEqual(['C', 'I'])
        expect(sorted.routes.map((item) => item.path)).toEqual(['/a', '/z'])
        expect(
            sorted.contracts[0]?.modules.map((module) => module.specifier)
        ).toEqual(['./modules/alpha', './modules/zeta'])

        const ownership: readonly OwnershipGroup[] = [
            {
                owner: 'project',
                tables: [
                    {
                        table: 'beta',
                        owner: 'project',
                        access: 'owner',
                        source: 'x',
                        line: 1,
                    },
                ],
            },
        ]
        expect(
            buildCatalogueModel({
                ...model,
                ownership,
            }).ownership.map((group) => group.owner)
        ).toEqual(['project'])
    })

    it('renders the generated header, all sections, escaped cells and source links', () => {
        const first = formatCatalogue(model)
        const second = formatCatalogue(model)

        expect(first).toBe(second)
        expect(first.endsWith('\n')).toBe(true)
        expect(first).toContain(
            'GENERATED by `bun --bun scripts/gen-docs-catalogue.ts`'
        )
        expect(first).toContain('## Feature waves')
        expect(first).toContain('## Integration records')
        expect(first).toContain('## Dashboard routes')
        expect(first).toContain('## Contract packages and modules')
        expect(first).toContain('## Table ownership')
        expect(first).toContain('| `C01` | A \\| B |')
        expect(first).toContain(
            '[docs/feature-wave/C00-roadmap.md:7](<feature-wave/C00-roadmap.md#L7>)'
        )
        expect(first).toContain(
            '[docs/feature-wave/C01-integration.md](<feature-wave/C01-integration.md>)'
        )
        expect(first).toContain(
            '[packages/schema/src/ownership/table-ownership.ts:230](<../packages/schema/src/ownership/table-ownership.ts#L230>)'
        )
        expect(first.indexOf('/a') < first.indexOf('/z')).toBe(true)
    })

    it('preserves the exact contract package shape through formatting', () => {
        const contracts: readonly ContractPackage[] = model.contracts
        const sorted = buildCatalogueModel({
            ...model,
            contracts,
        })
        expect(sorted.contracts[0]?.name).toBe('@deployer/bff-contracts')
        expect(formatCatalogue(sorted)).toContain(
            '| `@deployer/bff-contracts` | `./modules/alpha` |'
        )
    })
})
