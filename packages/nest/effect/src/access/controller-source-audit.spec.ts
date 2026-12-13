import { describe, expect, it } from 'vitest'

import {
    blankNonCode,
    inspectControllerSource,
    inspectControllerSources,
    type ControllerSourceFile,
} from './controller-source-audit'

const CONTROLLER = 'apps/api/tier/demo/src/modules/demo/demo.controller.ts'

/** A controller file, with the header a real one has: the imports are irrelevant to the analysis. */
const source = (
    body: string
): string => `import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import {
    accessDelegated,
    accessDeferred,
    accessPublic,
    accessRequired,
    accessSelf,
    anyOf,
    procedure,
} from '@deployer/nest-effect'

@Controller()
export class DemoController {
${body}
}
`

const file = (text: string, path = CONTROLLER): ControllerSourceFile => ({
    path,
    text: source(text),
})

describe('inspectControllerSources', () => {
    it('a method with one access call is declared', () => {
        const text = source(`
    @Implement(demoContract.list)
    list() {
        return procedure(demoContract.list)
            .use(requireAuth())
            .use(accessRequired(Demo.can('read')))
            .effect(function* () {
                return 1
            })
    }`)
        const audit = inspectControllerSources([{ path: CONTROLLER, text }])
        expect(audit.findings).toEqual([
            {
                file: CONTROLLER,
                method: 'list',
                contract: 'demoContract.list',
                line: text
                    .slice(0, text.indexOf('@Implement(demoContract.list)'))
                    .split('\n').length,
                declarations: ['accessRequired'],
                status: 'declared',
            },
        ])
        expect(audit.declared).toHaveLength(1)
        expect(audit.missing).toEqual([])
        expect(audit.ambiguous).toEqual([])
    })

    it('a served procedure with no access middleware is missing', () => {
        const audit = inspectControllerSources([
            file(`
    @Implement(demoContract.list)
    list() {
        return procedure(demoContract.list)
            .use(requireAuth())
            .effect(function* () {
                return 1
            })
    }`),
        ])
        expect(audit.missing).toHaveLength(1)
        expect(audit.missing[0]).toMatchObject({
            method: 'list',
            declarations: [],
            status: 'missing',
        })
    })

    it('two access calls are ambiguous, and both are named', () => {
        const audit = inspectControllerSources([
            file(`
    @Implement(demoContract.update)
    update() {
        return procedure(demoContract.update)
            .use(accessRequired(Demo.can('update')))
            .use(accessPublic('also open'))
            .effect(function* () {
                return 1
            })
    }`),
        ])
        expect(audit.ambiguous).toHaveLength(1)
        expect(audit.ambiguous[0]?.declarations).toEqual([
            'accessRequired',
            'accessPublic',
        ])
    })

    it('anyOf counts as ONE declaration, however many alternatives it lists', () => {
        const audit = inspectControllerSources([
            file(`
    @Implement(demoContract.deploy)
    deploy() {
        return procedure(demoContract.deploy)
            .use(requireAuth())
            .use(
                anyOf(
                    Service.can('deploy').as('deployer'),
                    Service.can('update').as('editor')
                )
            )
            .effect(function* () {
                return 1
            })
    }`),
        ])
        expect(audit.findings[0]?.declarations).toEqual(['anyOf'])
        expect(audit.declared).toHaveLength(1)
    })

    it('recognises every access middleware, including the self, public, delegated and deferred forms', () => {
        const audit = inspectControllerSources([
            file(`
    @Implement(demoContract.a)
    a() {
        return procedure(demoContract.a).use(accessSelf('own record', ({ context }) => context.auth.user.id)).effect(function* () { return 1 })
    }

    @Implement(demoContract.b)
    b() {
        return procedure(demoContract.b).use(accessPublic('probe')).effect(function* () { return 1 })
    }

    @Implement(demoContract.c)
    c() {
        return procedure(demoContract.c).use(accessDelegated('callee decides')).effect(function* () { return 1 })
    }

    @Implement(demoContract.d)
    d() {
        return procedure(demoContract.d).use(accessDeferred('decided after load')).effect(function* () { return 1 })
    }`),
        ])
        expect(audit.findings.map((finding) => finding.declarations)).toEqual([
            ['accessSelf'],
            ['accessPublic'],
            ['accessDelegated'],
            ['accessDeferred'],
        ])
        expect(audit.declared).toHaveLength(4)
    })

    it('resolves a guard stored in a module const and reused by several methods', () => {
        const text = `const viewerRead = accessRequired(User.can('read'))
${source(`
    @Implement(demoContract.list)
    list() {
        return procedure(demoContract.list).use(viewerRead).effect(function* () { return 1 })
    }

    @Implement(demoContract.get)
    get() {
        return procedure(demoContract.get).use(requireAuth()).use(viewerRead).effect(function* () { return 1 })
    }`)}`
        const audit = inspectControllerSources([{ path: CONTROLLER, text }])
        expect(audit.findings.map((finding) => finding.method)).toEqual([
            'list',
            'get',
        ])
        expect(audit.findings.map((finding) => finding.declarations)).toEqual([
            ['accessRequired'],
            ['accessRequired'],
        ])
        expect(audit.declared).toHaveLength(2)
        expect(audit.missing).toEqual([])
        expect(audit.ambiguous).toEqual([])
    })

    it('does not count a local const twice: the call is the declaration, the reference is not a second one', () => {
        const audit = inspectControllerSources([
            file(`
    @Implement(demoContract.list)
    list() {
        const guard = accessRequired(Demo.can('read'))
        return procedure(demoContract.list).use(guard).effect(function* () {
            return 1
        })
    }`),
        ])
        expect(audit.findings[0]).toMatchObject({
            declarations: ['accessRequired'],
            status: 'declared',
        })
    })

    it('ignores a method that does not return a procedure', () => {
        const audit = inspectControllerSources([
            file(`
    @Implement(demoContract.router)
    router() {
        return implement(demoContract.router)
    }

    helper() {
        return 42
    }`),
        ])
        expect(audit.findings).toEqual([])
    })

    it('ignores comments and strings: only code counts', () => {
        const audit = inspectControllerSources([
            file(`
    @Implement(demoContract.list)
    list() {
        // .use(accessRequired(Demo.can('read')))
        /* .use(accessPublic('commented out')) */
        return procedure(demoContract.list)
            .use(requireAuth())
            .effect(function* () {
                return 'accessRequired(not a call)'
            })
    }`),
        ])
        expect(audit.missing).toHaveLength(1)
    })

    it('skips spec files', () => {
        const audit = inspectControllerSources([
            file(
                `
    @Implement(demoContract.list)
    list() {
        return procedure(demoContract.list).effect(function* () { return 1 })
    }`,
                'apps/api/tier/demo/src/modules/demo/demo.controller.spec.ts'
            ),
        ])
        expect(audit.findings).toEqual([])
    })

    it('sorts findings by file and line', () => {
        const other = 'apps/api/tier/alpha/src/a.controller.ts'
        const audit = inspectControllerSources([
            file(
                `
    @Implement(demoContract.b)
    b() {
        return procedure(demoContract.b).use(accessPublic('x')).effect(function* () { return 1 })
    }`
            ),
            file(
                `
    @Implement(demoContract.a)
    a() {
        return procedure(demoContract.a).use(accessPublic('y')).effect(function* () { return 1 })
    }`,
                other
            ),
        ])
        expect(audit.findings.map((finding) => finding.file)).toEqual([
            other,
            CONTROLLER,
        ])
    })
})

describe('blankNonCode', () => {
    it('preserves offsets and newlines while blanking comments and strings', () => {
        const text = `const a = 'brace }'\n// comment (\n/* block */ const b = 1`
        const blanked = blankNonCode(text)
        expect(blanked).toHaveLength(text.length)
        expect(blanked.split('\n')).toHaveLength(text.split('\n').length)
        expect(blanked).not.toContain('brace')
        expect(blanked).not.toContain('comment')
        expect(blanked).toContain('const b = 1')
    })
})

describe('inspectControllerSource', () => {
    it('reads the decorator argument as the contract, across lines', () => {
        const text = source(`
    @Implement(
        demoContract.list
    )
    list() {
        return procedure(demoContract.list).use(accessPublic('x')).effect(function* () { return 1 })
    }`)
        expect(
            inspectControllerSource({ path: CONTROLLER, text })[0]?.contract
        ).toBe('demoContract.list')
    })
})
