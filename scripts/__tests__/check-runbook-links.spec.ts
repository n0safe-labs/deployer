import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import {
    ALIAS_PATH,
    B05_PATH,
    I07_PATH,
    checkMarkdownLinks,
    checkRunbookLinksInRepo,
    checkRunbookReference,
    collectAnchors,
    extractMarkdownLinks,
    extractRunbookReferences,
    resolveRelativeTarget,
    verifyDisasterRecoveryAlias,
} from '../check-runbook-links'
import type { ReadTextFile } from '../check-runbook-links'

function reader(files: Readonly<Record<string, string>>): ReadTextFile {
    return (path) => files[path]
}

describe('collectAnchors', () => {
    it('generates GitHub-style anchors with punctuation and backticks stripped', () => {
        const anchors = collectAnchors(
            [
                '# Hello, World!',
                '## Use `foo_bar` & Baz (v2)',
                '## Safe-fault Game Day drills',
                '```md',
                '## Not a real heading',
                '```',
            ].join('\n')
        )

        expect(anchors.has('hello-world')).toBe(true)
        expect(anchors.has('use-foobar-baz-v2')).toBe(true)
        expect(anchors.has('safe-fault-game-day-drills')).toBe(true)
        expect(anchors.has('not-a-real-heading')).toBe(false)
    })

    it('supports explicit custom ids and removes the marker from the heading', () => {
        const anchors = collectAnchors(
            '## DR replication manual recovery path {#dr-replication-manual-recovery}\n'
        )

        expect(anchors.has('dr-replication-manual-recovery')).toBe(true)
        expect(
            anchors.has(
                'dr-replication-manual-recovery-path-{dr-replication-manual-recovery}'
            )
        ).toBe(false)
        expect(anchors.has('dr-replication-manual-recovery-path')).toBe(false)
    })
})

describe('markdown relative links', () => {
    const files = {
        'docs/runbooks/b.md':
            '# Target\n\n## Section One\n\n## Custom {#custom-anchor}\n',
    }

    it('parses links and resolves relative targets', () => {
        const links = extractMarkdownLinks(
            '[ok](b.md) [explicit](b.md#custom-anchor) ![img](x.png)'
        )
        expect(links).toEqual([
            { label: 'ok', target: 'b.md' },
            { label: 'explicit', target: 'b.md#custom-anchor' },
        ])
        expect(
            resolveRelativeTarget(
                'docs/runbooks/a.md',
                '../feature-wave/B05.md#six'
            )
        ).toEqual({ path: 'docs/feature-wave/B05.md', anchor: 'six' })
        expect(
            resolveRelativeTarget('docs/runbooks/a.md', 'https://example.com/x')
        ).toBeUndefined()
        expect(
            resolveRelativeTarget('docs/runbooks/a.md', '#local')
        ).toBeUndefined()
        expect(
            resolveRelativeTarget('docs/runbooks/a.md', 'mailto:a@b.example')
        ).toBeUndefined()
    })

    it('passes valid links and ignores external/anchor-only links', () => {
        const markdown = [
            '[file](b.md)',
            '[slug](b.md#section-one)',
            '[explicit](b.md#custom-anchor)',
            '[external](https://example.com/x)',
            '[mail](mailto:a@b.example)',
            '[local](#top)',
        ].join('\n')

        expect(
            checkMarkdownLinks('docs/runbooks/a.md', markdown, reader(files))
        ).toEqual([])
    })

    it('fails missing target files and missing anchors', () => {
        const markdown = [
            '[missing](nope.md)',
            '[bad-anchor](b.md#nope)',
            '[ok](b.md#section-one)',
        ].join('\n')

        const violations = checkMarkdownLinks(
            'docs/runbooks/a.md',
            markdown,
            reader(files)
        )
        expect(violations).toHaveLength(2)
        expect(violations.map((violation) => violation.message)).toEqual([
            'missing link target file: docs/runbooks/nope.md',
            'missing anchor #nope in docs/runbooks/b.md',
        ])
    })
})

describe('runbook references', () => {
    it('extracts path-only, anchor and §section references', () => {
        const source = [
            "export const A = 'docs/feature-wave/B05-dr-runbook.md §6 Multi-region failover (manual)'",
            "export const B = 'docs/feature-wave/I07-integration.md#dr-replication-manual-recovery'",
            '// docs/feature-wave/I06-integration.md',
            "const other = 'docs/runbooks/backup-restore.md'",
        ].join('\n')

        expect(extractRunbookReferences(source)).toEqual([
            {
                raw: 'docs/feature-wave/B05-dr-runbook.md §6',
                path: 'docs/feature-wave/B05-dr-runbook.md',
                section: '6',
            },
            {
                raw: 'docs/feature-wave/I07-integration.md#dr-replication-manual-recovery',
                path: 'docs/feature-wave/I07-integration.md',
                anchor: 'dr-replication-manual-recovery',
            },
            {
                raw: 'docs/feature-wave/I06-integration.md',
                path: 'docs/feature-wave/I06-integration.md',
            },
            {
                raw: 'docs/runbooks/backup-restore.md',
                path: 'docs/runbooks/backup-restore.md',
            },
        ])
    })

    it('verifies references and fails missing files, anchors or sections', () => {
        const validFiles = {
            [B05_PATH]: '# B05\n\n## 6. Multi-region failover (manual)\n',
            [I07_PATH]:
                '# I07\n\n## DR replication manual recovery path {#dr-replication-manual-recovery}\n',
        }
        const refs = extractRunbookReferences(
            "'docs/feature-wave/B05-dr-runbook.md §6 Multi-region failover (manual)' " +
                "'docs/feature-wave/I07-integration.md#dr-replication-manual-recovery'"
        )
        expect(refs).toHaveLength(2)
        for (const ref of refs) {
            expect(checkRunbookReference(ref, reader(validFiles))).toEqual([])
        }

        const missingFile = checkRunbookReference(
            {
                raw: 'docs/feature-wave/missing.md',
                path: 'docs/feature-wave/missing.md',
            },
            reader(validFiles)
        )
        expect(missingFile[0]?.message).toContain('missing referenced runbook')

        const missingSection = checkRunbookReference(
            {
                raw: 'docs/feature-wave/B05-dr-runbook.md §6',
                path: B05_PATH,
                section: '6',
            },
            reader({ [B05_PATH]: '# B05\n\n## 7. Other\n' })
        )
        expect(missingSection[0]?.message).toContain('missing section heading')

        const missingAnchor = checkRunbookReference(
            {
                raw: 'docs/feature-wave/I07-integration.md#nope',
                path: I07_PATH,
                anchor: 'nope',
            },
            reader(validFiles)
        )
        expect(missingAnchor[0]?.message).toContain('missing anchor #nope')
    })
})

describe('disaster recovery alias', () => {
    const validFiles: Record<string, string> = {
        [ALIAS_PATH]: [
            '# Runbook — disaster recovery (alias)',
            '[B05](../feature-wave/B05-dr-runbook.md)',
            '[backup](backup-restore.md)',
            '[DR replication](../feature-wave/I07-integration.md#dr-replication-manual-recovery)',
        ].join('\n'),
        [B05_PATH]: '# B05\n\n## 6. Multi-region failover (manual)\n',
        [I07_PATH]:
            '# I07\n\n## DR replication manual recovery path {#dr-replication-manual-recovery}\n',
        'docs/runbooks/backup-restore.md': '# Backup and restore\n',
    }

    it('passes a complete alias', () => {
        expect(verifyDisasterRecoveryAlias(reader(validFiles))).toEqual([])
    })

    it('fails when the alias is missing', () => {
        const withoutAlias = { ...validFiles }
        delete withoutAlias[ALIAS_PATH]
        const violations = verifyDisasterRecoveryAlias(reader(withoutAlias))
        expect(
            violations.some((violation) =>
                violation.message.includes('alias runbook missing')
            )
        ).toBe(true)
    })

    it('fails when alias links omit B05 or the I07 anchor', () => {
        const withoutI07Anchor = {
            ...validFiles,
            [ALIAS_PATH]: [
                '[B05](../feature-wave/B05-dr-runbook.md)',
                '[I07](../feature-wave/I07-integration.md)',
            ].join('\n'),
        }
        const anchorViolations = verifyDisasterRecoveryAlias(
            reader(withoutI07Anchor)
        )
        expect(
            anchorViolations.some((violation) =>
                violation.message.includes(
                    'I07 DR replication manual recovery anchor'
                )
            )
        ).toBe(true)

        const withoutB05 = {
            ...validFiles,
            [ALIAS_PATH]:
                '[I07](../feature-wave/I07-integration.md#dr-replication-manual-recovery)\n',
        }
        const b05Violations = verifyDisasterRecoveryAlias(reader(withoutB05))
        expect(
            b05Violations.some((violation) =>
                violation.message.includes('canonical B05 DR runbook')
            )
        ).toBe(true)
    })

    it('fails when B05 lacks the §6 manual failover heading', () => {
        const violations = verifyDisasterRecoveryAlias(
            reader({
                ...validFiles,
                [B05_PATH]: '# B05\n\n## 7. Other\n',
            })
        )
        expect(
            violations.some((violation) =>
                violation.message.includes('Multi-region failover (manual)')
            )
        ).toBe(true)
    })
})

describe('repository check', () => {
    it('passes on the real repository', () => {
        const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
        expect(checkRunbookLinksInRepo(repoRoot)).toEqual([])
    })
})
