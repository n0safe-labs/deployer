import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import {
    BFF_APP_CONTRACT,
    BFF_HTTP_SURFACE_SPEC,
    CONTRACT_SURFACE_PAIRS,
    evaluateContractSurfaceCoverage,
    extractRouterContractValues,
    extractSpecRouterContractValues,
    type ContractSurfacePair,
} from '../check-contract-surface-coverage'

const rootFile = 'packages/contracts/demo/index.ts'
const specFile = 'apps/demo/contract-surface.spec.ts'

const pair: ContractSurfacePair = {
    contractFile: rootFile,
    rootMarker: 'export const demoContract',
    specFile,
}

const validBffSources = (): Record<string, string> => ({
    [BFF_HTTP_SURFACE_SPEC]: `
        const contracted = collectContractRoutes(appContract)
        const served = collectControllerRoutes(controllers)
    `,
    [BFF_APP_CONTRACT]: `export const appContract = bffContract\n`,
})

const rootSource = (
    body = `alpha: alphaContract,\n    beta: betaContract,`
): string => `export const demoContract: {
    alpha: typeof alphaContract
    beta: typeof betaContract
} = oc.router({
    ${body}
})
`

const specSource = (
    body = `alpha: alphaContract,\n    beta: betaContract,`,
    extra = ''
): string => `
import { collectContractRoutes, collectControllerRoutes } from '@deployer/shared/e2e-harness/contract-surface'
const contract = oc.router({
    ${body}
})
${extra}
`

describe('extractRouterContractValues', () => {
    it('handles multiline routers, comments, and type annotation blocks', () => {
        const source = `
// export const demoContract = oc.router({ ignored: ignoredContract })
export const demoContract: {
    // annotation comment with } brace
    alpha: typeof alphaContract
    beta: { nested: typeof betaContract }
} = oc.router({
    // leading comment: alphaContract
    alpha: alphaContract, // trailing comment
    /* block comment with , comma and } brace */
    beta: betaContract,
})
`
        expect(
            extractRouterContractValues(source, 'export const demoContract')
        ).toEqual(['alphaContract', 'betaContract'])
    })

    it('extracts spec router values from the local contract composition', () => {
        const source = specSource(
            `alpha: alphaContract,\n    // omitted: betaContract\n    beta: betaContract,`
        )
        expect(extractSpecRouterContractValues(source)).toEqual([
            'alphaContract',
            'betaContract',
        ])
    })
})

describe('evaluateContractSurfaceCoverage', () => {
    it('passes when every root contract value is composed in the spec', () => {
        const violations = evaluateContractSurfaceCoverage({
            pairs: [pair],
            sources: {
                ...validBffSources(),
                [rootFile]: rootSource(),
                [specFile]: specSource(),
            },
        })
        expect(violations).toEqual([])
    })

    it('fails with sorted missing root values when the spec omits contracts', () => {
        const violations = evaluateContractSurfaceCoverage({
            pairs: [pair],
            sources: {
                ...validBffSources(),
                [rootFile]: rootSource(
                    `zeta: zetaContract,\n    alpha: alphaContract,\n    beta: betaContract,`
                ),
                [specFile]: specSource(`alpha: alphaContract,`),
            },
        })
        expect(violations).toEqual([
            {
                code: 'MISSING_CONTRACT_VALUE',
                file: specFile,
                message: `${rootFile} (export const demoContract) value "betaContract" is missing from ${specFile}`,
            },
            {
                code: 'MISSING_CONTRACT_VALUE',
                file: specFile,
                message: `${rootFile} (export const demoContract) value "zetaContract" is missing from ${specFile}`,
            },
        ])
    })

    it('flags missing files and missing collector evidence', () => {
        const missing = evaluateContractSurfaceCoverage({
            pairs: [pair],
            sources: {},
        })
        expect(missing.map((violation) => violation.code)).toEqual([
            'MISSING_FILE',
            'MISSING_FILE',
            'MISSING_FILE',
            'MISSING_FILE',
        ])

        const noEvidence = evaluateContractSurfaceCoverage({
            pairs: [pair],
            sources: {
                ...validBffSources(),
                [rootFile]: rootSource(),
                [specFile]: `const contract = oc.router({
                    alpha: alphaContract,
                    beta: betaContract,
                })`,
            },
        })
        expect(noEvidence).toEqual([
            {
                code: 'MISSING_SURFACE_EVIDENCE',
                file: specFile,
                message: `${specFile} must contain collectContractRoutes`,
            },
            {
                code: 'MISSING_SURFACE_EVIDENCE',
                file: specFile,
                message: `${specFile} must contain collectControllerRoutes`,
            },
        ])
    })

    it('flags missing or incomplete BFF surface evidence', () => {
        const violations = evaluateContractSurfaceCoverage({
            pairs: [],
            sources: {
                [BFF_HTTP_SURFACE_SPEC]:
                    'const served = collectControllerRoutes(controllers)\n',
                [BFF_APP_CONTRACT]:
                    'export const appContract = otherContract\n',
            },
        })
        expect(violations).toEqual([
            {
                code: 'MISSING_BFF_EVIDENCE',
                file: BFF_HTTP_SURFACE_SPEC,
                message: `${BFF_HTTP_SURFACE_SPEC} must contain collectContractRoutes(appContract)`,
            },
            {
                code: 'MISSING_BFF_EVIDENCE',
                file: BFF_APP_CONTRACT,
                message: `${BFF_APP_CONTRACT} must export appContract = bffContract`,
            },
        ])
    })
})

describe('real repository contract surfaces', () => {
    it('covers every root contract value in runtime, fleet, and project specs', () => {
        const root = resolve(fileURLToPath(new URL('../..', import.meta.url)))
        const files = new Set<string>([
            ...CONTRACT_SURFACE_PAIRS.flatMap((item) => [
                item.contractFile,
                item.specFile,
            ]),
            BFF_HTTP_SURFACE_SPEC,
            BFF_APP_CONTRACT,
        ])
        const sources: Record<string, string> = {}
        for (const file of files) {
            sources[file] = readFileSync(resolve(root, file), 'utf8')
        }

        expect(
            evaluateContractSurfaceCoverage({
                pairs: CONTRACT_SURFACE_PAIRS,
                sources,
            })
        ).toEqual([])
    })
})
