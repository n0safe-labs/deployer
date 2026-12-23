import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

function readRepo(relativePath: string): string {
    return readFileSync(resolve(ROOT, relativePath), 'utf8')
}

function normalizeDoc(text: string): string {
    return text.toLowerCase().replace(/[`*]/g, '').replace(/\s+/g, ' ').trim()
}

function slugifyHeading(heading: string): string {
    return heading
        .trim()
        .toLowerCase()
        .replace(/[^\w\s-]/g, '')
        .replace(/\s+/g, '-')
}

function expectOrdered(haystack: string, needles: readonly string[]): void {
    let previous = -1
    for (const needle of needles) {
        const index = haystack.indexOf(needle)
        expect(index).toBeGreaterThan(previous)
        previous = index
    }
}

const runbook = readRepo('docs/runbooks/upgrade.md')
const gateHeading = '## Schema compatibility gate'
const failuresHeading = '## When it fails'
const gateStart = runbook.indexOf(gateHeading)
const failuresStart = runbook.indexOf(failuresHeading)
const gateSection =
    gateStart === -1 || failuresStart === -1
        ? ''
        : runbook.slice(gateStart, failuresStart)
const gateText = normalizeDoc(gateSection)
const manualPath =
    'docs/feature-wave/I06-integration.md#migration-compatibility'

describe('upgrade runbook schema compatibility gate truth', () => {
    it('has the gate section before "When it fails" and names every input', () => {
        expect(gateStart).toBeGreaterThanOrEqual(0)
        expect(failuresStart).toBeGreaterThan(gateStart)
        expect(gateText).toContain('| variable | purpose |')
        for (const variable of [
            'DEPLOYER_RELEASE_MANIFEST_FILE',
            'DEPLOYER_INSTALLED_VERSION',
            'DEPLOYER_INSTALLED_SCHEMA_GLOBAL',
            'DEPLOYER_CLUSTER_SCHEMA_GLOBAL',
        ]) {
            expect(gateText).toContain(variable.toLowerCase())
        }
    })

    it('documents early silent return and warning skip without claiming enforcement', () => {
        expect(gateText).toMatch(/returns early silently/)
        expect(gateText).toContain('manifest-resolved')
        expect(gateText).toContain(
            'deployer_release_manifest_file (read from the process environment or .env), deployer_installed_version, or deployer_installed_schema_global is missing'
        )
        expect(gateText).toContain('skips with a warning')
        expect(gateText).toContain('without enforcement')
        expect(gateText).toContain('existing .env upgrades are unchanged')
        expect(gateText).toMatch(/not checked by this gate/)
    })

    it('documents the pre-pull point in dry-run and real flows plus the bun requirement', () => {
        expect(gateText).toContain('schema_compatibility_gate()')
        expect(gateText).toContain('--dry-run')
        expect(gateText).toContain('take_verified_backup')
        expect(gateText).toContain('report_pending_migrations')
        expect(gateText).toContain('pull_compose_images')
        expect(gateText).toMatch(
            /before pull_compose_images|before\s+pull_compose_images/
        )
        expect(gateText).toContain('no image pulled')
        expect(gateText).toContain('needs bun on path')
        expect(gateText).toContain('dies naming it before any pull')
    })

    it('documents the checker command, manifest shape, overrides and refusal codes', () => {
        expect(gateText).toContain('scripts/check-schema-compatibility.ts')
        for (const flag of [
            '--current-version',
            '--current-schema',
            '--manifest',
            '--cluster-schema',
        ]) {
            expect(gateText).toContain(flag)
        }
        expect(gateText).toContain(
            '{release:{version,schema:{global,minappversion}}}'
        )
        expect(gateText).toContain('release.version')
        expect(gateText).toContain('release.schema.global')
        expect(gateText).toContain('release.schema.minappversion')
        expect(gateText).toContain('flags override manifest fields')
        expect(gateText).toMatch(/unreadable[^.]*manifest/)
        expect(gateText).toContain('schema_state_unknown')
        for (const code of [
            'schema_behind',
            'schema_incompatible',
            'schema_state_unknown',
        ]) {
            expect(gateText).toContain(code)
        }
        expect(gateText).toMatch(
            /schema_ahead is a fleet service verdict and is not emitted by this gate/
        )
        expect(gateText).toContain('typed json on stderr')
        expect(gateText).toContain('exits 1')
        expect(gateText).toContain(manualPath.toLowerCase())
    })

    it('points manualPath at an existing file and heading anchor', () => {
        const [manualFile, manualAnchor] = manualPath.split('#')
        expect(manualFile).toBe('docs/feature-wave/I06-integration.md')
        expect(manualAnchor).toBe('migration-compatibility')
        const docPath = resolve(ROOT, manualFile ?? '')
        expect(existsSync(docPath)).toBe(true)
        const doc = readFileSync(docPath, 'utf8')
        const anchors = [...doc.matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)].map(
            (match) => slugifyHeading(match[1] ?? '')
        )
        expect(anchors).toContain(manualAnchor)
    })
})

describe('scripts/upgrade.sh schema gate placement', () => {
    const script = readRepo('scripts/upgrade.sh')

    it('calls schema_compatibility_gate before pull_compose_images in dry-run and real flows', () => {
        const upgradeStart = script.indexOf('upgrade() {')
        expect(upgradeStart).toBeGreaterThan(-1)
        const upgradeBody = script.slice(upgradeStart)

        const dryStart = upgradeBody.indexOf('if [ "$DRY_RUN" -eq 1 ]; then')
        expect(dryStart).toBeGreaterThan(-1)
        const drySlice = upgradeBody.slice(dryStart)
        const dryReturnMatch = /^\s*return\s*$/m.exec(drySlice)
        expect(dryReturnMatch).not.toBeNull()
        const dryEnd =
            dryStart + (dryReturnMatch === null ? 0 : dryReturnMatch.index)
        const dryFlow = upgradeBody.slice(dryStart, dryEnd)

        expect(dryFlow).toMatch(/^\s*take_verified_backup\s*$/m)
        expect(dryFlow).toMatch(/^\s*report_pending_migrations\s*$/m)
        expect(dryFlow).toMatch(/^\s*schema_compatibility_gate\s*$/m)
        expect(dryFlow).toMatch(/^\s*pull_compose_images\s*$/m)
        expectOrdered(dryFlow, [
            'take_verified_backup',
            'report_pending_migrations',
            'schema_compatibility_gate',
            'pull_compose_images',
        ])
        expect(dryFlow.indexOf('schema_compatibility_gate')).toBeLessThan(
            dryFlow.indexOf('pull_compose_images')
        )

        const confirmIndex = upgradeBody.indexOf('confirm', dryEnd)
        expect(confirmIndex).toBeGreaterThan(dryEnd)
        const realFlow = upgradeBody.slice(confirmIndex)

        expect(realFlow).toMatch(/^\s*take_verified_backup\s*$/m)
        expect(realFlow).toMatch(/^\s*report_pending_migrations\s*$/m)
        expect(realFlow).toMatch(/^\s*schema_compatibility_gate\s*$/m)
        expect(realFlow).toMatch(/^\s*pull_compose_images\s*$/m)
        expectOrdered(realFlow, [
            'take_verified_backup',
            'report_pending_migrations',
            'schema_compatibility_gate',
            'pull_compose_images',
        ])
        expect(realFlow.indexOf('schema_compatibility_gate')).toBeLessThan(
            realFlow.indexOf('pull_compose_images')
        )
        expect(realFlow.indexOf('pull_compose_images')).toBeLessThan(
            realFlow.indexOf('apply_compose_targets')
        )
    })

    it('implements silent return, warning skip, bun guard and no-pull refusal', () => {
        const gateStartScript = script.indexOf('schema_compatibility_gate() {')
        expect(gateStartScript).toBeGreaterThan(-1)
        const pullStart = script.indexOf(
            'pull_compose_images() {',
            gateStartScript
        )
        expect(pullStart).toBeGreaterThan(gateStartScript)
        const gateBody = script.slice(gateStartScript, pullStart)

        expect(gateBody).toContain('DEPLOYER_RESOLVED_RELEASE')
        expect(gateBody).toMatch(/return 0/)
        expect(gateBody).toContain('schema compatibility gate skipped')
        expect(gateBody).toContain('DEPLOYER_RELEASE_MANIFEST_FILE')
        expect(gateBody).toContain('DEPLOYER_INSTALLED_VERSION')
        expect(gateBody).toContain('DEPLOYER_INSTALLED_SCHEMA_GLOBAL')
        expect(gateBody).toContain('DEPLOYER_CLUSTER_SCHEMA_GLOBAL')
        expect(gateBody).toContain('command -v bun')
        expect(gateBody).toContain('check-schema-compatibility.ts')
        expect(gateBody).toContain('--current-version')
        expect(gateBody).toContain('--current-schema')
        expect(gateBody).toContain('--manifest')
        expect(gateBody).toContain('--cluster-schema')
        expect(gateBody).toContain('no image was pulled')
    })

    it('checker source emits only the runbook-listed gate codes and manualPath', () => {
        const checker = readRepo('scripts/check-schema-compatibility.ts')
        expect(checker).toContain(manualPath)
        expect(checker).toMatch(/refuse\(\s*'SCHEMA_BEHIND'/)
        expect(checker).toMatch(/refuse\(\s*'SCHEMA_INCOMPATIBLE'/)
        expect(checker).toMatch(/refuse\(\s*'SCHEMA_STATE_UNKNOWN'/)
        expect(checker).not.toMatch(/refuse\(\s*'SCHEMA_AHEAD'/)
        for (const flag of [
            '--current-version',
            '--current-schema',
            '--manifest',
            '--cluster-schema',
        ]) {
            expect(checker).toContain(flag)
        }
    })
})
