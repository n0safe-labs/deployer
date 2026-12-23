#!/usr/bin/env bun
/**
 * Verify runbook links, runbook/manualPath references and the DR recovery alias.
 *
 * Canonical DR manual recovery runbook: docs/feature-wave/B05-dr-runbook.md
 * DR replication manual recovery: docs/feature-wave/I07-integration.md#dr-replication-manual-recovery
 *
 * Checks:
 * 1. Relative markdown links in docs/runbooks/*.md resolve to existing files and anchors.
 * 2. Runbook/manualPath references (`docs/feature-wave/*.md` or `docs/runbooks/*.md`,
 *    with optional `#anchor` or ` §<section>`) in scanned source trees point at
 *    existing files, headings and sections.
 * 3. docs/runbooks/disaster-recovery.md exists and links to B05 and the I07 DR
 *    replication manual recovery anchor.
 *
 * Usage:
 *   bun --bun scripts/check-runbook-links.ts
 */
import { readdirSync, readFileSync } from 'node:fs'
import { posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

export const RUNBOOK_DIR = 'docs/runbooks'
export const ALIAS_PATH = 'docs/runbooks/disaster-recovery.md'
export const B05_PATH = 'docs/feature-wave/B05-dr-runbook.md'
export const I07_PATH = 'docs/feature-wave/I07-integration.md'
export const I07_ANCHOR = 'dr-replication-manual-recovery'

export const SCAN_DIRS = [
    'apps/api/tier/fleet/src/modules',
    'packages/contracts/fleet/modules',
    'apps/dashboard/src/domains/dr',
] as const

export interface RunbookViolation {
    readonly source: string
    readonly target?: string
    readonly message: string
}

export type ReadTextFile = (repoPath: string) => string | undefined

export interface MarkdownLink {
    readonly label: string
    readonly target: string
}

export interface ResolvedTarget {
    readonly path: string
    readonly anchor?: string
}

export interface RunbookReference {
    readonly raw: string
    readonly path: string
    readonly anchor?: string
    readonly section?: string
}

/** Normalize a repo-relative path: forward slashes, no leading `./` or `/`. */
export function normalizeRepoPath(filePath: string): string {
    return filePath
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\.\//, '')
        .replace(/^\/+/, '')
}

/** GitHub-style heading slug: lowercase, strip markdown/punctuation, spaces -> hyphens. */
export function slugifyHeading(text: string): string {
    return text
        .toLowerCase()
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/<[^>]+>/g, '')
        .replace(/[`*_~]/g, '')
        .replace(/[^\p{L}\p{N}\s-]/gu, '')
        .trim()
        .replace(/\s+/g, '-')
}

/** Collect ATX heading anchors; explicit `{#custom-id}` wins and is stripped from the heading. */
export function collectAnchors(markdown: string): Set<string> {
    const anchors = new Set<string>()
    let fence: string | undefined
    for (const line of markdown.split(/\r?\n/)) {
        const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})/)
        if (fenceMatch !== null) {
            const marker = fenceMatch[1] ?? ''
            const char = marker[0] ?? ''
            if (fence === undefined) {
                fence = char
            } else if (fence === char) {
                fence = undefined
            }
            continue
        }
        if (fence !== undefined) continue
        const headingMatch = line.match(/^ {0,3}#{1,6}\s+(.*)$/)
        if (headingMatch === null) continue
        const content = (headingMatch[1] ?? '').replace(/\s+#+\s*$/, '').trim()
        if (content === '') continue
        const explicit = content.match(/\s*\{#([A-Za-z0-9_-]+)\}\s*$/)
        if (explicit !== null) {
            anchors.add(explicit[1] ?? '')
            continue
        }
        const slug = slugifyHeading(content)
        if (slug !== '') anchors.add(slug)
    }
    return anchors
}

/** True when a heading starts with `<section>.` (for example `## 6. Multi-region failover (manual)`). */
export function hasSectionHeading(
    markdown: string,
    section: string | number
): boolean {
    const expected = String(section)
    for (const line of markdown.split(/\r?\n/)) {
        const match = line.match(/^ {0,3}#{1,6}\s+(.*)$/)
        if (match === null) continue
        const content = (match[1] ?? '').replace(/\s+#+\s*$/, '').trim()
        if (content.startsWith(`${expected}.`)) return true
    }
    return false
}

/** Parse markdown links `[label](target)`; images and plain brackets are ignored. */
export function extractMarkdownLinks(markdown: string): MarkdownLink[] {
    const links: MarkdownLink[] = []
    const regex = /(?<!!)\[([^\]]*)\]\(([^)]+)\)/g
    for (const match of markdown.matchAll(regex)) {
        const label = match[1] ?? ''
        const target = (match[2] ?? '').trim()
        if (target === '') continue
        links.push({ label, target })
    }
    return links
}

/** Resolve a relative markdown target against its source file; undefined for external/anchor-only links. */
export function resolveRelativeTarget(
    sourcePath: string,
    target: string
): ResolvedTarget | undefined {
    const trimmed = target.trim().replace(/^<|>$/g, '')
    if (trimmed === '' || trimmed.startsWith('#')) return undefined
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return undefined
    if (trimmed.startsWith('//') || trimmed.startsWith('/')) return undefined

    const hashIndex = trimmed.indexOf('#')
    const filePart = hashIndex === -1 ? trimmed : trimmed.slice(0, hashIndex)
    const anchor =
        hashIndex === -1
            ? undefined
            : trimmed.slice(hashIndex + 1) === ''
              ? undefined
              : trimmed.slice(hashIndex + 1)
    if (filePart === '') return undefined

    const sourceDir = posix.dirname(normalizeRepoPath(sourcePath))
    const resolvedPath = normalizeRepoPath(
        posix.normalize(posix.join(sourceDir, filePart.replace(/\\/g, '/')))
    )
    if (resolvedPath === '' || resolvedPath === '.') return undefined
    return anchor === undefined
        ? { path: resolvedPath }
        : { path: resolvedPath, anchor }
}

/** Verify all relative markdown links in one document against a file reader. */
export function checkMarkdownLinks(
    sourcePath: string,
    markdown: string,
    readFile: ReadTextFile
): RunbookViolation[] {
    const violations: RunbookViolation[] = []
    for (const link of extractMarkdownLinks(markdown)) {
        const resolved = resolveRelativeTarget(sourcePath, link.target)
        if (resolved === undefined) continue
        const targetText = readFile(resolved.path)
        if (targetText === undefined) {
            violations.push({
                source: sourcePath,
                target: link.target,
                message: `missing link target file: ${resolved.path}`,
            })
            continue
        }
        if (resolved.anchor !== undefined) {
            const anchors = collectAnchors(targetText)
            if (!anchors.has(resolved.anchor)) {
                violations.push({
                    source: sourcePath,
                    target: link.target,
                    message: `missing anchor #${resolved.anchor} in ${resolved.path}`,
                })
            }
        }
    }
    return violations
}

const RUNBOOK_REFERENCE_RE =
    /docs\/(?:feature-wave|runbooks)\/[A-Za-z0-9._-]+\.md(?:#[A-Za-z0-9_-]+| § ?\d+)?/g

/** Extract runbook/manualPath references from text (strings, comments or markdown). */
export function extractRunbookReferences(source: string): RunbookReference[] {
    const references: RunbookReference[] = []
    for (const match of source.matchAll(RUNBOOK_REFERENCE_RE)) {
        const raw = match[0]
        const pathPart = raw.match(
            /^docs\/(?:feature-wave|runbooks)\/[A-Za-z0-9._-]+\.md/
        )?.[0]
        if (pathPart === undefined) continue
        const suffix = raw.slice(pathPart.length)
        if (suffix.startsWith('#')) {
            references.push({
                raw,
                path: normalizeRepoPath(pathPart),
                anchor: suffix.slice(1),
            })
        } else if (suffix.startsWith(' §')) {
            const section = suffix.match(/§ ?(\d+)/)?.[1]
            if (section !== undefined) {
                references.push({
                    raw,
                    path: normalizeRepoPath(pathPart),
                    section,
                })
            }
        } else {
            references.push({ raw, path: normalizeRepoPath(pathPart) })
        }
    }
    return references
}

/** Verify one runbook reference's file, optional anchor and optional §section heading. */
export function checkRunbookReference(
    reference: RunbookReference,
    readFile: ReadTextFile
): RunbookViolation[] {
    const content = readFile(reference.path)
    if (content === undefined) {
        return [
            {
                source: reference.path,
                target: reference.raw,
                message: `missing referenced runbook file: ${reference.path}`,
            },
        ]
    }
    const violations: RunbookViolation[] = []
    if (reference.anchor !== undefined) {
        if (!collectAnchors(content).has(reference.anchor)) {
            violations.push({
                source: reference.path,
                target: reference.raw,
                message: `missing anchor #${reference.anchor} in ${reference.path}`,
            })
        }
    }
    if (reference.section !== undefined) {
        if (!hasSectionHeading(content, reference.section)) {
            violations.push({
                source: reference.path,
                target: reference.raw,
                message: `missing section heading "${reference.section}." in ${reference.path}`,
            })
        }
    }
    return violations
}

const B05_SECTION_6_RE = /^##\s+6\.\s+Multi-region failover \(manual\)\s*$/m

/** Verify the disaster-recovery alias page points at B05 and the I07 DR manual recovery anchor. */
export function verifyDisasterRecoveryAlias(
    readFile: ReadTextFile
): RunbookViolation[] {
    const violations: RunbookViolation[] = []
    const alias = readFile(ALIAS_PATH)
    if (alias === undefined) {
        violations.push({
            source: ALIAS_PATH,
            message: 'disaster recovery alias runbook missing or unreadable',
        })
    } else {
        violations.push(...checkMarkdownLinks(ALIAS_PATH, alias, readFile))
        const resolved = extractMarkdownLinks(alias)
            .map((link) => resolveRelativeTarget(ALIAS_PATH, link.target))
            .filter((target): target is ResolvedTarget => target !== undefined)
        if (!resolved.some((target) => target.path === B05_PATH)) {
            violations.push({
                source: ALIAS_PATH,
                message: `missing link to canonical B05 DR runbook (${B05_PATH})`,
            })
        }
        if (
            !resolved.some(
                (target) =>
                    target.path === I07_PATH && target.anchor === I07_ANCHOR
            )
        ) {
            violations.push({
                source: ALIAS_PATH,
                message: `missing link to I07 DR replication manual recovery anchor (${I07_PATH}#${I07_ANCHOR})`,
            })
        }
    }

    const b05 = readFile(B05_PATH)
    if (b05 === undefined) {
        violations.push({
            source: B05_PATH,
            message: 'canonical B05 DR runbook missing or unreadable',
        })
    } else if (!B05_SECTION_6_RE.test(b05)) {
        violations.push({
            source: B05_PATH,
            message: 'missing heading "## 6. Multi-region failover (manual)"',
        })
    }
    return violations
}

function formatError(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function collectTsFiles(
    root: string,
    relDir: string,
    violations: RunbookViolation[]
): string[] {
    let entries
    try {
        entries = readdirSync(resolve(root, relDir), { withFileTypes: true })
    } catch (error) {
        violations.push({
            source: relDir,
            message: `unreadable directory: ${formatError(error)}`,
        })
        return []
    }
    const files: string[] = []
    for (const entry of [...entries].sort((a, b) =>
        a.name.localeCompare(b.name)
    )) {
        const relPath = `${relDir}/${entry.name}`
        if (entry.isDirectory()) {
            files.push(...collectTsFiles(root, relPath, violations))
        } else if (
            entry.isFile() &&
            entry.name.endsWith('.ts') &&
            !/\.(?:spec|test)\.ts$/.test(entry.name)
        ) {
            files.push(relPath)
        }
    }
    return files
}

function sortAndDedupe(
    violations: readonly RunbookViolation[]
): RunbookViolation[] {
    const seen = new Set<string>()
    const unique: RunbookViolation[] = []
    for (const violation of violations) {
        const key = `${violation.source}\u0000${violation.target ?? ''}\u0000${violation.message}`
        if (seen.has(key)) continue
        seen.add(key)
        unique.push(violation)
    }
    return unique.sort((left, right) => {
        const source = left.source.localeCompare(right.source)
        if (source !== 0) return source
        return left.message.localeCompare(right.message)
    })
}

/** Full repository check: scanned source references, runbook markdown links and the DR alias. */
export function checkRunbookLinksInRepo(root: string): RunbookViolation[] {
    const violations: RunbookViolation[] = []
    const readFile: ReadTextFile = (repoPath) => {
        try {
            return readFileSync(
                resolve(root, normalizeRepoPath(repoPath)),
                'utf8'
            )
        } catch {
            return undefined
        }
    }

    for (const dir of SCAN_DIRS) {
        for (const file of collectTsFiles(root, dir, violations)) {
            const source = readFile(file)
            if (source === undefined) {
                violations.push({
                    source: file,
                    message: 'unreadable source file',
                })
                continue
            }
            for (const reference of extractRunbookReferences(source)) {
                violations.push(...checkRunbookReference(reference, readFile))
            }
        }
    }

    let runbookEntries
    try {
        runbookEntries = readdirSync(resolve(root, RUNBOOK_DIR), {
            withFileTypes: true,
        })
    } catch (error) {
        violations.push({
            source: RUNBOOK_DIR,
            message: `unreadable runbook directory: ${formatError(error)}`,
        })
        runbookEntries = undefined
    }
    if (runbookEntries !== undefined) {
        for (const entry of [...runbookEntries].sort((a, b) =>
            a.name.localeCompare(b.name)
        )) {
            if (!entry.isFile() || !entry.name.endsWith('.md')) continue
            const relPath = `${RUNBOOK_DIR}/${entry.name}`
            const markdown = readFile(relPath)
            if (markdown === undefined) {
                violations.push({
                    source: relPath,
                    message: 'unreadable runbook markdown file',
                })
                continue
            }
            violations.push(...checkMarkdownLinks(relPath, markdown, readFile))
        }
    }

    violations.push(...verifyDisasterRecoveryAlias(readFile))
    return sortAndDedupe(violations)
}

function main(argv: readonly string[]): number {
    if (argv.length > 0) {
        console.error('Usage: bun --bun scripts/check-runbook-links.ts')
        return 2
    }
    const violations = checkRunbookLinksInRepo(ROOT)
    if (violations.length > 0) {
        console.error(
            `FAIL: runbook links — ${String(violations.length)} violation(s):`
        )
        for (const violation of violations) {
            const target =
                violation.target === undefined ? '' : ` (${violation.target})`
            console.error(
                `  - ${violation.source}${target}: ${violation.message}`
            )
        }
        return 1
    }
    console.log('PASS: runbook links and DR recovery alias verified.')
    return 0
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
