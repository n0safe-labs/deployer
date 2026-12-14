import { describe, expect, it } from 'vitest'

import { ADMIN, DEEP_LINKS, INBOX, WORK } from '@/lib/nav/nav'

import {
    findUsedMessageKeys,
    readLiteralScanSources,
    readUsageSources,
    scanLiterals,
} from '../literal-scan'
import { de } from './de'
import { en } from './en'
import { LITERAL_ALLOWLIST } from './literal-allowlist'

const NAV_ITEMS = [...WORK, ...ADMIN, INBOX]
const KEYS = Object.keys(en)

const placeholdersOf = (value: string): readonly string[] =>
    [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '').sort()

// The two tree scans are the slow part; each runs once for the whole file.
let usedKeysCache: ReadonlySet<string> | undefined
const usedKeys = (): ReadonlySet<string> =>
    (usedKeysCache ??= findUsedMessageKeys(readUsageSources(), KEYS))

let findingsCache: ReturnType<typeof scanLiterals> | undefined
const findings = (): ReturnType<typeof scanLiterals> =>
    (findingsCache ??= scanLiterals(readLiteralScanSources()))

describe('catalog coverage', () => {
    it('covers every nav label and description in both catalogs', () => {
        for (const item of NAV_ITEMS) {
            expect(en[item.labelKey], `${item.href} label (en)`).toBeTruthy()
            expect(de[item.labelKey], `${item.href} label (de)`).toBeTruthy()
            if (item.descriptionKey !== undefined) {
                expect(
                    en[item.descriptionKey],
                    `${item.href} description (en)`
                ).toBeTruthy()
                expect(
                    de[item.descriptionKey],
                    `${item.href} description (de)`
                ).toBeTruthy()
            }
        }
    })

    it('covers every deep-link label, description and group', () => {
        for (const link of DEEP_LINKS) {
            expect(en[link.labelKey], `${link.href} label (en)`).toBeTruthy()
            expect(de[link.labelKey], `${link.href} label (de)`).toBeTruthy()
            expect(en[link.groupKey], `${link.href} group (en)`).toBeTruthy()
            expect(de[link.groupKey], `${link.href} group (de)`).toBeTruthy()
            if (link.descriptionKey !== undefined) {
                expect(
                    en[link.descriptionKey],
                    `${link.href} description (en)`
                ).toBeTruthy()
                expect(
                    de[link.descriptionKey],
                    `${link.href} description (de)`
                ).toBeTruthy()
            }
        }
    })

    it('keeps the en and de catalogs at parity, placeholders included', () => {
        expect(Object.keys(de).sort()).toEqual([...KEYS].sort())
        for (const key of KEYS) {
            const typed = key as keyof typeof en
            expect(en[typed].trim(), `${key} (en)`).not.toBe('')
            expect(de[typed].trim(), `${key} (de)`).not.toBe('')
            expect(placeholdersOf(de[typed]), key).toEqual(
                placeholdersOf(en[typed])
            )
        }
    })

    it('uses every catalog key somewhere in dashboard or setup code', () => {
        const used = usedKeys()
        const unused = KEYS.filter((key) => !used.has(key)).sort()
        expect(
            unused,
            unused.length === 0
                ? 'unused catalog keys'
                : `Unused catalog keys (delete the key from en+de, or render it):\n${unused.join('\n')}`
        ).toEqual([])
    }, 60_000)

    it('renders no unlisted literal copy in dashboard or setup screens', () => {
        const allowed = new Set(
            LITERAL_ALLOWLIST.map(
                (entry) => `${entry.file}\u0000${entry.literal}`
            )
        )
        const unlisted = findings().filter(
            (finding) => !allowed.has(`${finding.file}\u0000${finding.literal}`)
        )
        const lines = unlisted
            .slice(0, 50)
            .map(
                (finding) =>
                    `${finding.file}:${String(finding.line)} ${finding.kind} ${JSON.stringify(finding.literal)}`
            )
        expect(
            unlisted,
            unlisted.length === 0
                ? 'unlisted literal copy'
                : `Unlisted literal copy — extract it to a catalog key (en+de) or, only with a reason, allowlist it in literal-allowlist.ts:\n${lines.join('\n')}${unlisted.length > 50 ? `\n…and ${String(unlisted.length - 50)} more` : ''}`
        ).toEqual([])
    }, 60_000)

    it('keeps the literal allowlist exact: no stale or duplicate entries', () => {
        const allowed = new Set(
            LITERAL_ALLOWLIST.map(
                (entry) => `${entry.file}\u0000${entry.literal}`
            )
        )
        expect(allowed.size, 'duplicate allowlist entries').toBe(
            LITERAL_ALLOWLIST.length
        )
        for (const entry of LITERAL_ALLOWLIST) {
            expect(
                entry.reason.trim(),
                `${entry.file} ${entry.literal}`
            ).not.toBe('')
        }
        const present = new Set(
            findings().map(
                (finding) => `${finding.file}\u0000${finding.literal}`
            )
        )
        const stale = LITERAL_ALLOWLIST.filter(
            (entry) => !present.has(`${entry.file}\u0000${entry.literal}`)
        )
        const lines = stale
            .slice(0, 50)
            .map((entry) => `${entry.file} ${JSON.stringify(entry.literal)}`)
        expect(
            stale,
            stale.length === 0
                ? 'stale allowlist entries'
                : `Stale allowlist entries — the literal is gone (extracted or renamed); delete the entry:\n${lines.join('\n')}${stale.length > 50 ? `\n…and ${String(stale.length - 50)} more` : ''}`
        ).toEqual([])
    }, 60_000)
})
