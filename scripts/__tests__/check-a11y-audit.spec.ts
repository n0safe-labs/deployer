import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import {
    auditHtmlSources,
    auditSourceSources,
    baselineFromFindings,
    compareFindings,
    parseBaseline,
    planBaselineUpdate,
    readSourceSources,
    type A11yFinding,
    type A11yRule,
    type A11ySource,
} from '../check-a11y-audit'

const source = (file: string, content: string): A11ySource => ({
    file,
    content,
})

const html = (body: string, attrs = 'lang="en"'): string =>
    `<!doctype html>\n<html ${attrs}>\n<body>\n${body}\n</body>\n</html>\n`

const finding = (
    file: string,
    rule: A11yRule,
    match: string,
    line = 1,
    column = 1
): A11yFinding => ({ file, line, column, rule, match, mode: 'source' })

const rulesOf = (findings: readonly A11yFinding[]): A11yRule[] =>
    findings.map((item) => item.rule)

const PAGE = 'apps/dashboard/src/app/(app)/thing/page.tsx'

describe('auditHtmlSources (built pages, exact-ish)', () => {
    it('passes a well-formed page', () => {
        const findings = auditHtmlSources([
            source(
                'out/index.html',
                html(
                    '<header><nav aria-label="Main"><a href="/">Home</a></nav></header><main><h1>Board</h1><h2>Rolling out</h2><img src="x.png" alt=""><form><label for="n">Name</label><input id="n"></form><button type="submit">Save</button></main>'
                )
            ),
        ])

        expect(findings).toEqual([])
    })

    it('flags a document without lang and counts role="main" as the landmark', () => {
        const missing = auditHtmlSources([
            source('out/a.html', html('<main><h1>A</h1></main>', '')),
        ])
        const roleMain = auditHtmlSources([
            source('out/b.html', html('<div role="main"><h1>B</h1></div>')),
        ])

        expect(rulesOf(missing)).toEqual(['html-lang-missing'])
        expect(roleMain).toEqual([])
    })

    it('flags missing main, missing h1 and multiple h1 per page', () => {
        const noMain = auditHtmlSources([
            source('out/a.html', html('<h1>A</h1>')),
        ])
        const noH1 = auditHtmlSources([
            source('out/b.html', html('<main><p>A</p></main>')),
        ])
        const twoH1 = auditHtmlSources([
            source('out/c.html', html('<main><h1>A</h1><h1>B</h1></main>')),
        ])

        expect(rulesOf(noMain)).toContain('main-landmark-missing')
        expect(rulesOf(noH1)).toContain('missing-h1')
        expect(rulesOf(twoH1)).toEqual(['multiple-h1'])
    })

    it('flags skipped heading levels and empty headings, with the transition as the match', () => {
        const findings = auditHtmlSources([
            source(
                'out/a.html',
                html('<main><h1>A</h1><h3>Deep</h3><h2> </h2></main>')
            ),
        ])

        expect(findings.map((item) => [item.rule, item.match])).toEqual([
            ['heading-level-skipped', 'h1->h3'],
            ['heading-empty', '<h2>'],
        ])
    })

    it('requires alt that is present (empty alt is decorative and passes)', () => {
        const findings = auditHtmlSources([
            source(
                'out/a.html',
                html(
                    '<main><h1>A</h1><img src="a.png"><img src="b.png" alt=""><img src="c.png" alt="Chart"></main>'
                )
            ),
        ])

        expect(rulesOf(findings)).toEqual(['img-missing-alt'])
        expect(findings[0]?.match).toBe('<img src="a.png">')
    })

    it('labels native form controls by for/id, wrapping label, or aria-label — never placeholder', () => {
        const findings = auditHtmlSources([
            source(
                'out/a.html',
                html(
                    [
                        '<main><h1>A</h1><form>',
                        '<label for="a">A</label><input id="a">',
                        '<label>B <input></label>',
                        '<input aria-label="C">',
                        '<select aria-labelledby="x"><option>1</option></select>',
                        '<input type="hidden" name="token">',
                        '<input type="submit" value="Send">',
                        '<input placeholder="Only a placeholder">',
                        '<textarea></textarea>',
                        '</form></main>',
                    ].join('')
                )
            ),
        ])

        expect(rulesOf(findings)).toEqual([
            'form-control-missing-name',
            'form-control-missing-name',
        ])
        expect(findings.map((item) => item.match)).toEqual([
            '<input placeholder="Only a placeholder">',
            '<textarea>',
        ])
    })

    it('names buttons and links by text, img alt, or aria-label', () => {
        const findings = auditHtmlSources([
            source(
                'out/a.html',
                html(
                    '<main><h1>A</h1><button type="button"><svg aria-hidden="true"></svg></button><a href="/x"><svg></svg></a><a href="/y" aria-label="Why"><svg></svg></a><button>Save</button></main>'
                )
            ),
        ])

        expect(rulesOf(findings)).toEqual([
            'button-missing-name',
            'anchor-missing-name',
        ])
    })

    it('requires iframe titles, unique ids, and forbids positive tabindex / autofocus', () => {
        const findings = auditHtmlSources([
            source(
                'out/a.html',
                html(
                    '<main><h1>A</h1><iframe src="/x"></iframe><iframe src="/y" title="Map"></iframe><p id="dup">a</p><p id="dup">b</p><span tabindex="2">x</span><span tabindex="0">y</span><input aria-label="q" autofocus></main>'
                )
            ),
        ])

        expect(rulesOf(findings)).toEqual([
            'iframe-missing-title',
            'duplicate-id',
            'positive-tabindex',
            'autofocus',
        ])
        expect(findings[1]?.match).toBe('dup')
    })

    it('flags an inline onkeydown that blocks Tab, but not an Escape handler', () => {
        const trapped = auditHtmlSources([
            source(
                'out/a.html',
                html(
                    `<main><h1>A</h1><div onkeydown="if(event.key==='Tab'){event.preventDefault()}">x</div></main>`
                )
            ),
        ])
        const escape = auditHtmlSources([
            source(
                'out/b.html',
                html(
                    `<main><h1>A</h1><div onkeydown="if(event.key==='Escape'){event.preventDefault()}">x</div></main>`
                )
            ),
        ])

        expect(rulesOf(trapped)).toEqual(['keyboard-tab-blocked'])
        expect(escape).toEqual([])
    })
})

describe('auditSourceSources (TSX heuristic)', () => {
    it('flags <img> and <Image> without alt, and accepts alt=""', () => {
        const findings = auditSourceSources([
            source(
                PAGE,
                `<img src={x} />\n<Image src={y} />\n<img src={z} alt="" />\n`
            ),
            source('apps/dashboard/src/app/layout.tsx', '<main />\n'),
        ])

        expect(rulesOf(findings)).toEqual([
            'img-missing-alt',
            'img-missing-alt',
        ])
    })

    it('flags a root layout <html> without lang', () => {
        const findings = auditSourceSources([
            source(
                'apps/dashboard/src/app/layout.tsx',
                `<html>\n<body><main>{children}</main></body>\n</html>\n`
            ),
        ])

        expect(rulesOf(findings)).toEqual(['html-lang-missing'])
    })

    it('proves a <main> exists somewhere in the sources, sets-wide only', () => {
        const none = auditSourceSources([
            source(
                'apps/dashboard/src/app/layout.tsx',
                `<html lang="en">\n<body>{children}</body>\n</html>\n`
            ),
        ])
        const shellProvides = auditSourceSources([
            source(
                'apps/dashboard/src/app/layout.tsx',
                `<html lang="en">\n<body><AppShell>{children}</AppShell></body>\n</html>\n`
            ),
            source(
                'apps/dashboard/src/components/shell/app-shell.tsx',
                `<main id="main">{children}</main>\n`
            ),
        ])

        expect(none).toHaveLength(1)
        expect(none[0]?.rule).toBe('main-landmark-missing')
        expect(none[0]?.file).toBe('apps/dashboard/src/app/layout.tsx')
        expect(shellProvides).toEqual([])
    })

    it('flags skipped heading levels and empty headings in source order, and reads {LABEL[group]} as content', () => {
        const findings = auditSourceSources([
            source(
                PAGE,
                `<h1>Title</h1>\n<h3>Deep</h3>\n<h2>{LABELS[group]}</h2>\n<h3><Icon aria-hidden /></h3>\n<main />\n`
            ),
        ])

        expect(findings.map((item) => [item.rule, item.match])).toEqual([
            ['heading-level-skipped', 'h1->h3'],
            ['heading-empty', '<h3>'],
        ])
    })

    it('pairs native controls with htmlFor by static id and by expression, and with wrapping labels', () => {
        const findings = auditSourceSources([
            source(
                PAGE,
                [
                    `<label htmlFor="name">Name</label><input id="name" />`,
                    `<label htmlFor={id}>Locale</label><select id={id} name="locale" />`,
                    `<label>On <input type="checkbox" checked={on} /></label>`,
                    `<input aria-label="Search groups" />`,
                    `<input type="hidden" name="returnTo" />`,
                    `<input placeholder="Search…" />`,
                    `<main />`,
                ].join('\n')
            ),
        ])

        expect(rulesOf(findings)).toEqual(['form-control-missing-name'])
        expect(findings[0]?.match).toBe('<input placeholder="Search…">')
    })

    it('does not guess at component-wrapped controls or spread props', () => {
        const findings = auditSourceSources([
            source(
                PAGE,
                `<Select value={v} options={opts} />\n<Input {...props} />\n<input {...rest} />\n<main />\n`
            ),
        ])

        expect(findings).toEqual([])
    })

    it('names buttons by expression content and by an asChild parent aria-label, not by an icon', () => {
        const findings = auditSourceSources([
            source(
                PAGE,
                [
                    `<button type="button">{label}</button>`,
                    `<button type="button"><span>{t('save')}</span></button>`,
                    `<IconButton aria-label="Open docs" asChild><a href={url}><ExternalLink aria-hidden /></a></IconButton>`,
                    `<button type="button"><TrashIcon aria-hidden /></button>`,
                    `<main />`,
                ].join('\n')
            ),
        ])

        expect(rulesOf(findings)).toEqual(['button-missing-name'])
    })

    it('forbids positive literal tabIndex and any autoFocus prop, but not autoFocusRetry or dynamic values', () => {
        const findings = auditSourceSources([
            source(
                PAGE,
                [
                    `<div tabIndex={2} />`,
                    `<div tabIndex={0} />`,
                    `<div tabIndex={active ? 0 : -1} />`,
                    `<Button autoFocus>Retry</Button>`,
                    `<ErrorState autoFocusRetry={false} />`,
                    `<input autoFocus aria-label="Code" />`,
                    `<main />`,
                ].join('\n')
            ),
        ])

        expect(rulesOf(findings)).toEqual([
            'positive-tabindex',
            'autofocus',
            'autofocus',
        ])
    })

    it('flags inline onKeyDown Tab-blocking in JSX, but not the global focus-trap listener pattern', () => {
        const inline = auditSourceSources([
            source(
                PAGE,
                `<div onKeyDown={(event) => { if (event.key === 'Tab') event.preventDefault() }} />\n<main />\n`
            ),
        ])
        const trap = auditSourceSources([
            source(
                'apps/dashboard/src/components/shell/focus-trap.tsx',
                `node.addEventListener('keydown', (event) => { if (event.key !== 'Tab') return; event.preventDefault() })\n<main />\n`
            ),
        ])

        expect(rulesOf(inline)).toEqual(['keyboard-tab-blocked'])
        expect(trap).toEqual([])
    })

    it('detects duplicate static ids in source and ignores dynamic ones', () => {
        const findings = auditSourceSources([
            source(
                PAGE,
                `<p id="dup" />\n<p id="dup" />\n<p id={dynamicId} />\n<main />\n`
            ),
        ])

        expect(rulesOf(findings)).toEqual(['duplicate-id'])
        expect(findings[0]?.match).toBe('dup')
    })

    it('ignores comments', () => {
        const findings = auditSourceSources([
            source(
                PAGE,
                `// <img src={x} /> and autoFocus are debt examples.\n/* <input /> */\n<main />\n`
            ),
        ])

        expect(findings).toEqual([])
    })
})

describe('backlog ratchet', () => {
    it('records counts per file, rule and snippet-key', () => {
        const baseline = baselineFromFindings([
            finding('a.tsx', 'autofocus', 'autoFocus', 3),
            finding('a.tsx', 'autofocus', 'autoFocus', 9),
            finding('a.tsx', 'img-missing-alt', '<img src={x} />'),
            finding('b.tsx', 'positive-tabindex', '<div tabIndex={2} />'),
        ])

        expect(baseline.counts['a.tsx']).toEqual({
            autofocus: { autoFocus: 2 },
            'img-missing-alt': { '<img src={x} />': 1 },
        })
        expect(baseline.counts['b.tsx']).toEqual({
            'positive-tabindex': { '<div tabIndex={2} />': 1 },
        })
    })

    it('passes when the counts are equal and ignores line movement', () => {
        const findings = [finding('a.tsx', 'autofocus', 'autoFocus', 2)]
        const baseline = baselineFromFindings(findings)

        expect(compareFindings(findings, baseline)).toEqual({
            added: [],
            shrunk: [],
        })
        expect(
            compareFindings(
                [finding('a.tsx', 'autofocus', 'autoFocus', 40)],
                baseline
            ).added
        ).toEqual([])
    })

    it('fails a new site and a swapped snippet-key', () => {
        const baseline = baselineFromFindings([
            finding('a.tsx', 'img-missing-alt', '<img src={x} />', 2),
        ])
        const extra = compareFindings(
            [
                finding('a.tsx', 'img-missing-alt', '<img src={x} />', 2),
                finding('a.tsx', 'img-missing-alt', '<img src={x} />', 8),
            ],
            baseline
        )
        const swapped = compareFindings(
            [finding('a.tsx', 'img-missing-alt', '<img src={y} />', 2)],
            baseline
        )

        expect(extra.added).toHaveLength(1)
        expect(extra.added[0]?.line).toBe(8)
        expect(swapped.added.map((item) => item.match)).toEqual([
            '<img src={y} />',
        ])
        expect(swapped.shrunk.map((item) => item.match)).toEqual([
            '<img src={x} />',
        ])
    })

    it('reports a smaller tree — including a fully stale entry — as a shrink, not a failure', () => {
        const baseline = baselineFromFindings([
            finding('a.tsx', 'autofocus', 'autoFocus', 3),
            finding('gone.tsx', 'img-missing-alt', '<img src={x} />'),
        ])
        const drift = compareFindings(
            [finding('a.tsx', 'autofocus', 'autoFocus', 3)],
            baseline
        )

        expect(drift.added).toEqual([])
        expect(drift.shrunk).toEqual([
            {
                file: 'gone.tsx',
                rule: 'img-missing-alt',
                match: '<img src={x} />',
                allowed: 1,
                actual: 0,
            },
        ])
    })

    it('refuses --update growth, allows shrink/equal, and needs --accept-growth for new sites', () => {
        const baseline = baselineFromFindings([
            finding('a.tsx', 'autofocus', 'autoFocus'),
        ])
        const grown = [
            finding('a.tsx', 'autofocus', 'autoFocus'),
            finding('a.tsx', 'img-missing-alt', '<img src={x} />'),
        ]

        expect(planBaselineUpdate(grown, baseline, false).action).toBe('refuse')
        expect(planBaselineUpdate(grown, baseline, false).added).toHaveLength(1)
        expect(planBaselineUpdate(grown, baseline, true).action).toBe('write')
        expect(
            planBaselineUpdate(
                [finding('a.tsx', 'autofocus', 'autoFocus')],
                baseline,
                false
            ).action
        ).toBe('write')
        expect(planBaselineUpdate([], baseline, false).action).toBe('write')
        expect(planBaselineUpdate(grown, undefined, false).action).toBe(
            'refuse'
        )
        expect(planBaselineUpdate(grown, undefined, true).action).toBe('write')
        expect(planBaselineUpdate([], undefined, false).action).toBe('write')
    })

    it('rejects a malformed backlog instead of ignoring it', () => {
        expect(() => parseBaseline('{ "version": 2, "counts": {} }')).toThrow(
            /version-1/
        )
        expect(() =>
            parseBaseline(
                '{ "version": 1, "counts": { "a.tsx": { "autofocus": { "autoFocus": -1 } } } }'
            )
        ).toThrow(/non-negative integer/)
        expect(() =>
            parseBaseline(
                '{ "version": 1, "counts": { "a.tsx": { "rainbow": {} } } }'
            )
        ).toThrow(/unknown rule/)
    })

    it('keeps the real source trees on the committed backlog', () => {
        // The guard must pass on this tree in source mode (which is also the
        // mode CI runs, before any build): a new violation, a new snippet, or
        // a stale count shows up here before CI sees it.
        const baseline = parseBaseline(
            readFileSync(
                fileURLToPath(
                    new URL('../a11y-audit-backlog.json', import.meta.url)
                ),
                'utf8'
            )
        )
        const drift = compareFindings(
            auditSourceSources(readSourceSources()),
            baseline
        )

        expect(drift.added).toEqual([])
    })
})
