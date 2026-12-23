import { describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'

import {
    checkWorkflowDocsAtRoot,
    evaluateCiWorkflowDocs,
    parseBunRunReferences,
    parseWorkflowScriptEntries,
    type CiWorkflowDocsInput,
} from '../check-ci-workflow-docs'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))

const VALID_RUNBOOK = `# Runbook — multi-worktree PR wave

Integration branch \`jwave\`. Docs: docs/feature-wave/J00-roadmap.md and
docs/feature-wave/J00-integration-ledger.md, helper scripts/pr-conflict-triage.ts.
Links: [roadmap](../feature-wave/J00-roadmap.md),
[ledger](../feature-wave/J00-integration-ledger.md),
[triage](../../scripts/pr-conflict-triage.ts), [governance](../docs-governance.md).

Roles: worktree-manager, pr-watcher-manager, pr-conflict-fixer.
Managers open PRs with \`gh pr create --base jwave --head <branch>\`.
CI runs checks.scripts entries.
`

const VALID_CI_YAML = `jobs:
    checks:
        with:
            scripts: |
                check:one
                check:two
    tests:
        with:
            scripts: |
                format:check
    build:
        steps:
            - run: bun run build:thing
            - run: bun run check:docs -- --base origin/rewrite-v3
`

function validInput(
    overrides: Partial<CiWorkflowDocsInput> = {}
): CiWorkflowDocsInput {
    return {
        ciYaml: VALID_CI_YAML,
        packageScripts: {
            'check:one': 'bun scripts/one.ts',
            'check:two': 'bun scripts/two.ts',
            'format:check': 'bun fmt --check',
            'build:thing': 'bun scripts/build.ts',
            'check:docs': 'bun scripts/docs.ts',
        },
        docs: {
            'docs/runbooks/multi-worktree-pr-wave.md': VALID_RUNBOOK,
            'docs/feature-wave/J00-roadmap.md': '# Roadmap\n',
            'docs/feature-wave/J00-integration-ledger.md': '# Ledger\n',
            'docs/README.md':
                '| Runbooks | [runbooks](./runbooks/multi-worktree-pr-wave.md) |\n',
        },
        ...overrides,
    }
}

describe('parseWorkflowScriptEntries', () => {
    it('collects entries from indented literal blocks across jobs', () => {
        expect(parseWorkflowScriptEntries(VALID_CI_YAML)).toEqual([
            'check:one',
            'check:two',
            'format:check',
        ])
    })

    it('skips blank lines and comments and stops at dedent', () => {
        const yaml = [
            '    checks:',
            '        with:',
            '            scripts: |',
            '                # a comment',
            '                check:alpha',
            '',
            '                check:beta',
            '            timeout-minutes: 30',
            '            not-a-script: should-not-appear',
            '    other:',
            '        scripts: |-',
            '            check:gamma',
        ].join('\n')
        expect(parseWorkflowScriptEntries(yaml)).toEqual([
            'check:alpha',
            'check:beta',
            'check:gamma',
        ])
    })

    it('handles sequence-item script blocks and CRLF', () => {
        const yaml = [
            '    - with:',
            '        scripts: |',
            '            check:delta',
            '      other: 1',
        ].join('\r\n')
        expect(parseWorkflowScriptEntries(yaml)).toEqual(['check:delta'])
    })
})

describe('parseBunRunReferences', () => {
    it('extracts, dedupes and sorts bun run tokens', () => {
        const yaml = [
            'run: bun run zeta',
            'run: bun run alpha --flag',
            'run: bun run zeta',
            'run: bun --bun scripts/not-a-bun-run.ts',
            'run: bun run --silent ignored',
            'run: bun run check:colon:name',
        ].join('\n')
        expect(parseBunRunReferences(yaml)).toEqual([
            'alpha',
            'check:colon:name',
            'zeta',
        ])
    })
})

describe('evaluateCiWorkflowDocs', () => {
    it('passes a valid fixture', () => {
        const result = evaluateCiWorkflowDocs(validInput())
        expect(result.violations).toEqual([])
        expect(result.scriptEntries).toEqual([
            'check:one',
            'check:two',
            'format:check',
        ])
        expect(result.runReferences).toEqual(['build:thing', 'check:docs'])
    })

    it('flags workflow script entries missing from package scripts', () => {
        const input = validInput({
            packageScripts: {
                'check:one': 'x',
                'format:check': 'x',
                'build:thing': 'x',
                'check:docs': 'x',
            },
        })
        const result = evaluateCiWorkflowDocs(input)
        expect(result.violations).toContain(
            'workflow script "check:two" is missing from root package.json scripts'
        )
        expect(result.violations).toHaveLength(1)
    })

    it('flags unknown bun run references', () => {
        const input = validInput({
            packageScripts: {
                'check:one': 'x',
                'check:two': 'x',
                'format:check': 'x',
                'check:docs': 'x',
            },
        })
        const result = evaluateCiWorkflowDocs(input)
        expect(result.violations).toContain(
            'workflow bun run reference "build:thing" is missing from root package.json scripts'
        )
        expect(result.violations).toHaveLength(1)
    })

    it('flags missing or empty docs', () => {
        const input = validInput({
            docs: {
                'docs/runbooks/multi-worktree-pr-wave.md': VALID_RUNBOOK,
                'docs/feature-wave/J00-roadmap.md': '   ',
                'docs/README.md':
                    '[runbooks](./runbooks/multi-worktree-pr-wave.md)',
            },
        })
        const result = evaluateCiWorkflowDocs(input)
        expect(result.violations).toContain(
            'missing required doc: docs/feature-wave/J00-integration-ledger.md'
        )
        expect(result.violations).toContain(
            'required doc is empty: docs/feature-wave/J00-roadmap.md'
        )
    })

    it('flags missing runbook tokens and README link', () => {
        const input = validInput({
            docs: {
                'docs/runbooks/multi-worktree-pr-wave.md':
                    '# Runbook — multi-worktree PR wave\n\njwave only.\n',
                'docs/feature-wave/J00-roadmap.md': '# Roadmap\n',
                'docs/feature-wave/J00-integration-ledger.md': '# Ledger\n',
                'docs/README.md': '# Docs\n',
            },
        })
        const result = evaluateCiWorkflowDocs(input)
        expect(result.violations).toContain(
            'docs/runbooks/multi-worktree-pr-wave.md is missing required token: worktree-manager'
        )
        expect(result.violations).toContain(
            'docs/runbooks/multi-worktree-pr-wave.md is missing required token: checks.scripts'
        )
        expect(result.violations).toContain(
            'docs/README.md does not link runbooks/multi-worktree-pr-wave.md'
        )
    })
})

describe('repository check', () => {
    it('passes against the real repository', () => {
        const result = checkWorkflowDocsAtRoot(ROOT)
        expect(result.violations).toEqual([])
        expect(result.scriptEntries.length).toBeGreaterThan(0)
        expect(result.runReferences.length).toBeGreaterThan(0)
    })
})
