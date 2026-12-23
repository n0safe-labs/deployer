import { describe, expect, it } from 'vitest'

import {
    formatTriageReport,
    main,
    normalizePrList,
    parseArgs,
    parsePrInput,
    triagePrConflicts,
    usage,
    type TriagePr,
} from '../pr-conflict-triage'

const basePr = {
    number: 12,
    title: 'feat(a): first',
    headRefName: 'wave/a',
    mergeable: 'MERGEABLE',
} as const

function pr(overrides: Partial<TriagePr> & { number: number }): TriagePr {
    return {
        title: `PR ${String(overrides.number)}`,
        headRefName: `branch-${String(overrides.number)}`,
        files: [],
        ...overrides,
    }
}

describe('normalizePrList', () => {
    it('accepts valid raw gh JSON, dedupes/normalizes files and sorts by number', () => {
        const result = normalizePrList([
            {
                number: 20,
                title: 'two',
                headRefName: 'b/two',
                baseRefName: 'main',
                mergeable: 'CONFLICTING',
                updatedAt: '2026-01-01T00:00:00Z',
                files: [
                    { path: './src/b.ts' },
                    'src\\a.ts',
                    'src/a.ts',
                    { path: 'src/b.ts' },
                ],
            },
            { ...basePr, files: ['src/a.ts'] },
            {
                number: 5,
                title: 'five',
                headRefName: 'b/five',
                files: [],
            },
        ])

        expect(result.map((item) => item.number)).toEqual([5, 12, 20])
        expect(result[2]?.files).toEqual(['src/a.ts', 'src/b.ts'])
        expect(result[0]?.files).toEqual([])
        expect(result[2]?.baseRefName).toBe('main')
        expect(result[0]?.baseRefName).toBeUndefined()
    })

    it('accepts { prs: [...] } wrapper via parsePrInput', () => {
        const result = parsePrInput(
            JSON.stringify({ prs: [{ ...basePr, files: ['a.ts'] }] })
        )
        expect(result).toHaveLength(1)
        expect(result[0]?.number).toBe(12)
    })

    it.each([
        ['not an array', { nope: true }, 'array'],
        ['non-object item', [42], 'prs[0]'],
        ['bad number', [{ ...basePr, number: 0, files: [] }], 'number'],
        [
            'fractional number',
            [{ ...basePr, number: 1.5, files: [] }],
            'number',
        ],
        [
            'duplicate number',
            [
                { ...basePr, files: [] },
                { ...basePr, files: [] },
            ],
            'number',
        ],
        ['empty title', [{ ...basePr, title: '  ', files: [] }], 'title'],
        [
            'missing headRefName',
            [{ number: 1, title: 'x', files: [] }],
            'headRefName',
        ],
        [
            'missing files',
            [{ number: 1, title: 'x', headRefName: 'b' }],
            'files',
        ],
        ['non-string file', [{ ...basePr, files: [3] }], 'files[0]'],
        ['empty string file', [{ ...basePr, files: [' '] }], 'files[0]'],
        ['bad object file', [{ ...basePr, files: [{ path: '' }] }], 'files[0]'],
        [
            'non-string mergeable',
            [{ ...basePr, mergeable: 1, files: [] }],
            'mergeable',
        ],
    ])('rejects %s naming the field', (_label, input, field) => {
        expect(() => normalizePrList(input)).toThrow(field)
    })

    it('throws explicit error on invalid JSON', () => {
        expect(() => parsePrInput('{')).toThrow(/Invalid PR JSON/)
    })
})

describe('triagePrConflicts', () => {
    it('detects disjoint PRs with no pairs, hot files or overlaps', () => {
        const result = triagePrConflicts([
            pr({ number: 1, files: ['a.ts'] }),
            pr({ number: 2, files: ['b.ts'] }),
        ])
        expect(result.pairs).toEqual([])
        expect(result.hotFiles).toEqual([])
        expect(result.conflicting).toEqual([])
        expect(result.summary).toMatchObject({
            prs: 2,
            overlappingPairs: 0,
            hotFiles: 0,
        })
    })

    it('normalizes paths and computes shared files and severity thresholds', () => {
        const result = triagePrConflicts([
            pr({
                number: 2,
                files: [
                    './src\\one.ts',
                    'src/two.ts',
                    'src/three.ts',
                    'unique-2.ts',
                ],
            }),
            pr({
                number: 1,
                files: [
                    'src/one.ts',
                    'src/two.ts',
                    'src/three.ts',
                    'unique-1.ts',
                ],
            }),
            pr({ number: 3, files: ['src/one.ts'] }),
            pr({ number: 4, files: ['src/two.ts'] }),
        ])

        const pair12 = result.pairs.find((p) => p.left === 1 && p.right === 2)
        expect(pair12?.sharedCount).toBe(3)
        expect(pair12?.severity).toBe('high')
        expect(pair12?.sharedFiles).toEqual([
            'src/one.ts',
            'src/three.ts',
            'src/two.ts',
        ])

        // 1 & 3 share 1, 1 & 2 share 3, 2 & 3 share 1; 4 shares 1 with 1 and 2 (severity low)
        const pair14 = result.pairs.find((p) => p.left === 1 && p.right === 4)
        expect(pair14?.severity).toBe('low')
        expect(pair14?.sharedCount).toBe(1)

        const twoShared = triagePrConflicts([
            pr({ number: 1, files: ['a.ts', 'b.ts'] }),
            pr({ number: 2, files: ['a.ts', 'b.ts'] }),
        ])
        expect(twoShared.pairs[0]?.severity).toBe('medium')
        expect(twoShared.pairs[0]?.sharedCount).toBe(2)
    })

    it('sorts pairs deterministically by shared count desc then PR numbers asc', () => {
        const result = triagePrConflicts([
            pr({ number: 5, files: ['x.ts', 'y.ts'] }),
            pr({ number: 3, files: ['x.ts', 'y.ts'] }),
            pr({ number: 4, files: ['x.ts', 'z.ts'] }),
            pr({ number: 1, files: ['x.ts', 'y.ts', 'z.ts'] }),
        ])

        const order = result.pairs.map((p) => [p.left, p.right, p.sharedCount])
        expect(order).toEqual([
            [1, 3, 2],
            [1, 4, 2],
            [1, 5, 2],
            [3, 5, 2],
            [3, 4, 1],
            [4, 5, 1],
        ])
        // Re-running with shuffled input produces identical order.
        const shuffled = triagePrConflicts([
            pr({ number: 4, files: ['x.ts', 'z.ts'] }),
            pr({ number: 1, files: ['x.ts', 'y.ts', 'z.ts'] }),
            pr({ number: 5, files: ['x.ts', 'y.ts'] }),
            pr({ number: 3, files: ['x.ts', 'y.ts'] }),
        ])
        expect(shuffled.pairs).toEqual(result.pairs)
    })

    it('sorts hot files by count desc then path asc with sorted PR numbers', () => {
        const result = triagePrConflicts([
            pr({
                number: 10,
                files: ['shared/two.ts', 'shared/one.ts', 'only.ts'],
            }),
            pr({ number: 2, files: ['shared/two.ts', 'shared/one.ts'] }),
            pr({ number: 7, files: ['shared/two.ts'] }),
        ])

        expect(result.hotFiles).toEqual([
            { file: 'shared/two.ts', count: 3, prs: [2, 7, 10] },
            { file: 'shared/one.ts', count: 2, prs: [2, 10] },
        ])
    })

    it('reports conflicting PRs from mergeable flag only, sorted', () => {
        const result = triagePrConflicts([
            pr({ number: 8, mergeable: 'CONFLICTING', files: [] }),
            pr({ number: 2, mergeable: 'MERGEABLE', files: [] }),
            pr({ number: 4, mergeable: 'UNKNOWN', files: [] }),
            pr({ number: 1, mergeable: 'CONFLICTING', files: [] }),
        ])
        expect(result.conflicting).toEqual([1, 8])
        expect(result.summary.conflicting).toBe(2)
        expect(result.pairs).toEqual([])
    })
})

describe('formatTriageReport', () => {
    it('renders deterministic summary, pair table, hot files and conflicting list', () => {
        const result = triagePrConflicts([
            pr({
                number: 1,
                title: 'first PR',
                headRefName: 'wave/one',
                mergeable: 'CONFLICTING',
                files: ['a.ts', 'b.ts', 'c.ts'],
            }),
            pr({
                number: 2,
                title: 'second PR',
                headRefName: 'wave/two',
                files: ['a.ts', 'b.ts', 'c.ts'],
            }),
        ])
        const report = formatTriageReport(result)

        expect(report).toContain('# PR conflict triage')
        expect(report).toContain('- PRs: 2')
        expect(report).toContain('- Conflicting (mergeable=CONFLICTING): 1')
        expect(report).toContain('- Overlapping pairs: 1')
        expect(report).toContain('- Severity: high 1, medium 0, low 0')
        expect(report).toContain(
            '| #1 | `wave/one` | #2 | `wave/two` | 3 | high | `a.ts`, `b.ts`, `c.ts` |'
        )
        expect(report).toContain('| `a.ts` | #1, #2 | 2 |')
        expect(report).toContain('- #1 `wave/one` — first PR')
        expect(report.endsWith('\n')).toBe(true)
        expect(formatTriageReport(result)).toBe(report)
    })

    it('renders empty states without pairs, hot files or conflicts', () => {
        const report = formatTriageReport(
            triagePrConflicts([pr({ number: 1, files: ['only.ts'] })])
        )
        expect(report).toContain('No overlapping pairs.')
        expect(report).toContain('No hot files.')
        expect(report).toContain('None.')
    })

    it('escapes pipes in table cells', () => {
        const result = triagePrConflicts([
            pr({ number: 1, files: ['a|b.ts'] }),
            pr({ number: 2, files: ['a|b.ts'] }),
        ])
        expect(formatTriageReport(result)).toContain('`a\\|b.ts`')
    })
})

describe('parseArgs', () => {
    it('parses defaults and all options, including = forms', () => {
        expect(parseArgs([])).toEqual({ json: false })
        expect(
            parseArgs(['--input', 'prs.json', '--json', '--base', 'main'])
        ).toEqual({ input: 'prs.json', json: true, base: 'main' })
        expect(
            parseArgs(['--input=prs.json', '--json', '--base=wave'])
        ).toEqual({ input: 'prs.json', json: true, base: 'wave' })
    })

    it('returns undefined on unknown flags or missing values', () => {
        expect(parseArgs(['--nope'])).toBeUndefined()
        expect(parseArgs(['--input'])).toBeUndefined()
        expect(parseArgs(['--input', '--json'])).toBeUndefined()
        expect(parseArgs(['--base='])).toBeUndefined()
        expect(parseArgs(['positional'])).toBeUndefined()
    })
})

describe('main CLI behavior', () => {
    it('returns 2 with usage on bad flags', () => {
        const err: string[] = []
        const code = main(['--unknown'], {
            stdout: () => {
                throw new Error('should not print stdout')
            },
            stderr: (text) => err.push(text),
        })
        expect(code).toBe(2)
        expect(err).toEqual([usage()])
    })

    it('returns 0 and prints markdown from --input via injected reader', () => {
        const out: string[] = []
        let requested = ''
        const code = main(['--input', 'fake.json', '--json'], {
            readFile: (path) => {
                requested = path
                return JSON.stringify({ prs: [{ ...basePr, files: ['a.ts'] }] })
            },
            stdout: (text) => out.push(text),
            stderr: () => {
                throw new Error('unexpected stderr')
            },
        })
        expect(code).toBe(0)
        expect(requested).toBe('fake.json')
        const parsed = JSON.parse(out[0] ?? '') as { summary: { prs: number } }
        expect(parsed.summary.prs).toBe(1)
    })

    it('returns 1 on missing input file', () => {
        const err: string[] = []
        const code = main(['--input', '/no/such/file.json'], {
            readFile: () => {
                throw new Error('ENOENT')
            },
            stdout: () => {
                throw new Error('should not print stdout')
            },
            stderr: (text) => err.push(text),
        })
        expect(code).toBe(1)
        expect(err[0]).toContain('Cannot read --input /no/such/file.json')
    })

    it('returns 1 when gh fails instead of empty success', () => {
        const err: string[] = []
        let ghArgs: readonly string[] = []
        const code = main(['--base', 'integration'], {
            runGh: (args) => {
                ghArgs = args
                return { ok: false, stdout: '', error: 'gh exited 1' }
            },
            stdout: () => {
                throw new Error('should not print stdout')
            },
            stderr: (text) => err.push(text),
        })
        expect(code).toBe(1)
        expect(ghArgs).toContain('--base')
        expect(ghArgs).toContain('integration')
        expect(err[0]).toContain('gh pr list failed')
    })

    it('returns 1 on malformed JSON from input', () => {
        const err: string[] = []
        const code = main(['--input', 'bad.json'], {
            readFile: () => '{not json',
            stdout: () => {
                throw new Error('should not print stdout')
            },
            stderr: (text) => err.push(text),
        })
        expect(code).toBe(1)
        expect(err[0]).toContain('Invalid PR JSON')
    })
})
