#!/usr/bin/env bun
/**
 * Offline publishability check for `@deployer/runtime-sdk`.
 *
 * It validates the package manifest and pkg-build config without installing or
 * touching the network. When `dist/` has already been built it also imports
 * the published entrypoints under Bun and checks that private workspace code
 * was bundled out. With `--require-dist` (the release workflow) a missing
 * build is an error instead of a skipped smoke.
 *
 * `packages/runtime-sdk` is owned by G04 in the feature wave; the exact edits
 * this script expects are recorded in docs/feature-wave/G05-integration.md.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export type PublishIssue = {
    readonly code: string
    readonly message: string
}

export type PublishCheckResult = {
    readonly ok: boolean
    readonly packageDir: string
    readonly checks: number
    readonly issues: readonly PublishIssue[]
    readonly pending: readonly string[]
    readonly smoke: {
        readonly distPresent: boolean
        readonly imported: boolean
        readonly exports: readonly string[]
        readonly privateImports: readonly string[]
        readonly testingEntry: boolean
    }
}

const DEFAULT_ROOT = fileURLToPath(new URL('../../', import.meta.url))

function readJson(path: string): Record<string, unknown> {
    return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
}

function externalListFromConfig(source: string): string[] | null {
    const match = /external\s*:\s*\[([\s\S]*?)\]/m.exec(source)
    if (match === null) return null
    const body = match[1] ?? ''
    const entries: string[] = []
    for (const item of body.matchAll(/['"]([^'"]+)['"]/g)) {
        if (item[1] !== undefined) entries.push(item[1])
    }
    return entries
}

function installedOrpcVersion(
    packageDir: string,
    rootDir: string,
    name: string
): string | undefined {
    for (const candidate of [
        join(packageDir, 'node_modules/@orpc', name, 'package.json'),
        join(rootDir, 'node_modules/@orpc', name, 'package.json'),
    ]) {
        if (existsSync(candidate)) {
            const version = readJson(candidate).version
            if (typeof version === 'string') return version
        }
    }
    return undefined
}

async function importSmoke(packageDir: string): Promise<{
    readonly imported: boolean
    readonly exports: readonly string[]
    readonly testingEntry: boolean
    readonly errors: readonly string[]
}> {
    const errors: string[] = []
    const entry = join(packageDir, 'dist/esm/index.mjs')
    if (!existsSync(entry)) {
        return { imported: false, exports: [], testingEntry: false, errors }
    }
    let exports: string[] = []
    let imported = false
    try {
        const mod = (await import(pathToFileURL(entry).href)) as Record<
            string,
            unknown
        >
        exports = Object.keys(mod).sort()
        imported = typeof mod.RuntimeClient === 'function'
        if (!imported)
            errors.push(
                'dist/esm/index.mjs does not export class RuntimeClient'
            )
    } catch (error) {
        errors.push(
            `dist/esm/index.mjs failed to import: ${error instanceof Error ? error.message : String(error)}`
        )
    }
    let testingEntry = false
    const testingPath = join(packageDir, 'dist/esm/testing/index.mjs')
    if (existsSync(testingPath)) {
        try {
            const testing = (await import(
                pathToFileURL(testingPath).href
            )) as Record<string, unknown>
            testingEntry =
                typeof testing.FakeRuntimeAgent === 'function' &&
                typeof testing.startFakeAgent === 'function'
            if (!testingEntry) {
                errors.push(
                    'dist/esm/testing/index.mjs is missing FakeRuntimeAgent/startFakeAgent'
                )
            }
        } catch (error) {
            errors.push(
                `dist/esm/testing/index.mjs failed to import: ${error instanceof Error ? error.message : String(error)}`
            )
        }
    } else {
        errors.push('dist/esm/testing/index.mjs is missing')
    }
    return { imported, exports, testingEntry, errors }
}

function collectDistFiles(dir: string, prefix: string, found: string[]): void {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry)
        const relative = `${prefix}/${entry}`
        if (statSync(full).isDirectory()) {
            collectDistFiles(full, relative, found)
        } else if (entry.endsWith('.mjs') || entry.endsWith('.d.ts')) {
            found.push(relative)
        }
    }
}

function scanPrivateImports(packageDir: string): string[] {
    const files: string[] = []
    collectDistFiles(join(packageDir, 'dist'), 'dist', files)
    const forbidden = [
        '@deployer/orpc-utils',
        '@deployer/runtime-app-contracts',
    ]
    const found: string[] = []
    for (const relative of files.sort()) {
        const path = join(packageDir, relative)
        const text = readFileSync(path, 'utf8')
        for (const specifier of forbidden) {
            if (text.includes(specifier))
                found.push(`${relative}: ${specifier}`)
        }
    }
    return found
}

export async function checkRuntimeSdkPublish(
    options: {
        readonly rootDir?: string
        readonly requireDist?: boolean
    } = {}
): Promise<PublishCheckResult> {
    const rootDir = resolve(options.rootDir ?? DEFAULT_ROOT)
    const packageDir = join(rootDir, 'packages/runtime-sdk')
    const packagePath = join(packageDir, 'package.json')
    const buildConfigPath = join(packageDir, 'pkg-build.config.ts')
    const issues: PublishIssue[] = []
    const pending: string[] = []
    let checks = 0
    const expect = (
        condition: boolean,
        code: string,
        message: string
    ): void => {
        checks += 1
        if (!condition) issues.push({ code, message })
    }

    if (!existsSync(packagePath)) {
        return {
            ok: false,
            packageDir,
            checks: 1,
            issues: [
                {
                    code: 'package-json-missing',
                    message: `packages/runtime-sdk/package.json not found under ${rootDir}`,
                },
            ],
            pending: [],
            smoke: {
                distPresent: false,
                imported: false,
                exports: [],
                privateImports: [],
                testingEntry: false,
            },
        }
    }

    const pkg = readJson(packagePath)
    const buildSource = existsSync(buildConfigPath)
        ? readFileSync(buildConfigPath, 'utf8')
        : ''

    expect(
        pkg.name === '@deployer/runtime-sdk',
        'package-name',
        `name must be @deployer/runtime-sdk, got ${String(pkg.name)}`
    )
    expect(
        typeof pkg.version === 'string' &&
            /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(pkg.version),
        'package-version',
        'version must be a concrete semver (no workspace/catalog spec)'
    )
    expect(
        pkg.private !== true,
        'package-private',
        'package.json must remove "private": true'
    )
    expect(
        typeof pkg.license === 'string' && pkg.license.length > 0,
        'package-license',
        'package.json must declare a license (repo convention: MIT)'
    )
    const publishConfig =
        typeof pkg.publishConfig === 'object' && pkg.publishConfig !== null
            ? (pkg.publishConfig as Record<string, unknown>)
            : {}
    expect(
        publishConfig.access === 'public',
        'publish-config-access',
        'publishConfig.access must be "public"'
    )
    expect(
        publishConfig.provenance === true,
        'publish-config-provenance',
        'publishConfig.provenance must be true'
    )
    const repository =
        typeof pkg.repository === 'object' && pkg.repository !== null
            ? (pkg.repository as Record<string, unknown>)
            : {}
    expect(
        typeof repository.url === 'string' &&
            repository.url.includes('deployer'),
        'package-repository',
        'repository.url must point at the public repository'
    )
    expect(
        repository.directory === 'packages/runtime-sdk',
        'package-repository-directory',
        'repository.directory must be "packages/runtime-sdk"'
    )
    expect(
        Array.isArray(pkg.files) && (pkg.files as unknown[]).includes('dist'),
        'package-files',
        'files must include "dist"'
    )

    const exports =
        typeof pkg.exports === 'object' && pkg.exports !== null
            ? (pkg.exports as Record<string, unknown>)
            : {}
    const rootExport = exports['.']
    const testingExport = exports['./testing']
    expect(
        rootExport !== undefined,
        'package-exports-root',
        'exports["."] is required'
    )
    expect(
        testingExport !== undefined,
        'package-exports-testing',
        'exports["./testing"] is required'
    )

    const dependencies =
        typeof pkg.dependencies === 'object' && pkg.dependencies !== null
            ? (pkg.dependencies as Record<string, unknown>)
            : {}
    const peerDependencies =
        typeof pkg.peerDependencies === 'object' &&
        pkg.peerDependencies !== null
            ? (pkg.peerDependencies as Record<string, unknown>)
            : {}
    const publishDeps = {
        dependencies,
        peerDependencies,
    }
    for (const [section, deps] of Object.entries(publishDeps)) {
        for (const [name, spec] of Object.entries(deps)) {
            expect(
                !name.startsWith('@deployer/'),
                'private-workspace-dependency',
                `${section}.${name} is a private workspace package and cannot be installed by consumers; bundle it and move it to devDependencies`
            )
            expect(
                typeof spec === 'string' &&
                    !spec.startsWith('catalog:') &&
                    !spec.startsWith('workspace:') &&
                    spec !== '*' &&
                    spec !== 'latest',
                'non-publishable-dependency-spec',
                `${section}.${name} uses non-publishable spec ${JSON.stringify(spec)}; pin a concrete semver`
            )
        }
    }
    for (const name of ['client', 'contract', 'openapi']) {
        const expected = installedOrpcVersion(packageDir, rootDir, name)
        const actual = dependencies[`@orpc/${name}`]
        expect(
            expected !== undefined && actual === expected,
            'orpc-dependency-pin',
            `dependencies.@orpc/${name} must be pinned to installed ${expected ?? '<unknown>'}, got ${JSON.stringify(actual)}`
        )
        const peer = peerDependencies[`@orpc/${name}`]
        expect(
            expected !== undefined && peer === expected,
            'orpc-peer-pin',
            `peerDependencies.@orpc/${name} must be pinned to installed ${expected ?? '<unknown>'}, got ${JSON.stringify(peer)}`
        )
    }
    const peerServer = peerDependencies['@orpc/server']
    const expectedServer = installedOrpcVersion(packageDir, rootDir, 'server')
    expect(
        expectedServer !== undefined && peerServer === expectedServer,
        'orpc-server-peer-pin',
        `peerDependencies.@orpc/server must be pinned to installed ${expectedServer ?? '<unknown>'}, got ${JSON.stringify(peerServer)}`
    )

    const external = externalListFromConfig(buildSource)
    expect(
        external !== null,
        'pkg-build-external-list',
        'pkg-build.config.ts must declare an external list'
    )
    for (const forbidden of [
        '@deployer/runtime-app-contracts',
        '@deployer/orpc-utils',
    ]) {
        expect(
            !(external ?? []).includes(forbidden),
            'pkg-build-external-private',
            `pkg-build.config.ts must bundle ${forbidden}; remove it from external`
        )
    }

    const distPresent = existsSync(join(packageDir, 'dist/esm/index.mjs'))
    let imported = false
    let exported: string[] = []
    let testingEntry = false
    let privateImports: string[] = []
    if (distPresent) {
        const smoke = await importSmoke(packageDir)
        imported = smoke.imported
        exported = smoke.exports
        testingEntry = smoke.testingEntry
        privateImports = scanPrivateImports(packageDir)
        for (const message of smoke.errors) {
            issues.push({ code: 'dist-import-smoke', message })
        }
        checks += 1
        for (const entry of privateImports) {
            checks += 1
            issues.push({
                code: 'dist-private-import',
                message: `published bundle/types still reference private workspace code: ${entry}`,
            })
        }
    } else if (options.requireDist === true) {
        checks += 1
        issues.push({
            code: 'dist-missing',
            message:
                'dist/esm/index.mjs is missing; build the package before publishing',
        })
    } else {
        pending.push(
            'dist/ is not built: skipped import smoke and private-import scan (run with --require-dist in release CI)'
        )
    }

    return {
        ok: issues.length === 0,
        packageDir,
        checks,
        issues,
        pending,
        smoke: {
            distPresent,
            imported,
            exports: exported,
            privateImports,
            testingEntry,
        },
    }
}

export async function main(argv: readonly string[]): Promise<number> {
    let rootDir: string | undefined
    let requireDist = false
    let json = false
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index]
        if (arg === '--json') json = true
        else if (arg === '--require-dist') requireDist = true
        else if (arg === '--root') {
            rootDir = argv[index + 1]
            index += 1
        } else if (arg === '--help' || arg === '-h') {
            process.stdout.write(
                'Usage: check-runtime-sdk-publish.ts [--root <dir>] [--require-dist] [--json]\n'
            )
            return 0
        } else {
            process.stderr.write(`Unknown argument: ${String(arg)}\n`)
            return 2
        }
    }
    const result = await checkRuntimeSdkPublish({
        ...(rootDir === undefined ? {} : { rootDir }),
        requireDist,
    })
    if (json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    else {
        if (result.ok) {
            process.stdout.write(
                `@deployer/runtime-sdk publishability: PASS (${String(result.checks)} checks${result.smoke.distPresent ? `, imported ${String(result.smoke.exports.length)} exports` : ', dist not built'})\n`
            )
        } else {
            process.stdout.write(
                `@deployer/runtime-sdk publishability: FAIL (${String(result.issues.length)} issue(s), ${String(result.checks)} checks)\n`
            )
            for (const issue of result.issues) {
                process.stdout.write(`- ${issue.code}: ${issue.message}\n`)
            }
        }
        for (const note of result.pending) {
            process.stdout.write(`pending: ${note}\n`)
        }
    }
    return result.ok ? 0 : 1
}

if (
    process.argv[1] !== undefined &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
    process.exitCode = await main(process.argv.slice(2))
}
