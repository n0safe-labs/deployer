/**
 * Verifies the workspace build standard (docs/architecture/standardization.md §3).
 *
 * - `apps/api/shared` and every `apps/api/tier/*` are real pkg-build workspaces:
 *   `pkg-build.config.ts`, a `build` script that runs `pkg-build`, the builder devDependency,
 *   and the config listed in the workspace tsconfig.
 * - Every workspace that ships a `pkg-build.config.ts` declares the builder devDependency,
 *   includes the config in its tsconfig, and uses pkg-build in at least one build script.
 * - No manifest keeps a legacy `pkgBuild` block.
 * - Language SDKs are not JS workspaces: no `pkg-build.config.ts`; they carry their native
 *   build manifests (`go.mod`, `pyproject.toml` + `py.typed`).
 *
 * Usage: `bun --bun scripts/check-build-standard.ts [--root <dir>]`
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const SKIP = new Set([
    'node_modules',
    'dist',
    '.turbo',
    '.next',
    '.git',
    'archive',
    'graphify-out',
    '.tmp-pkg-build',
])

const API_APP_RE = /^apps\/(?:api\/(?:shared|tier\/[^/]+)|workers\/[^/]+)$/

export type BuildStandardIssue = {
    file: string
    message: string
}

type Manifest = {
    name?: string
    scripts?: Record<string, string>
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
    pkgBuild?: unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringRecord(value: unknown): value is Record<string, string> {
    return isRecord(value) && Object.values(value).every((entry) => typeof entry === 'string')
}

function parseManifest(text: string): Manifest | null {
    let raw: unknown
    try {
        raw = JSON.parse(text)
    } catch {
        return null
    }
    if (!isRecord(raw)) return null
    const manifest: Manifest = {}
    if (typeof raw.name === 'string') manifest.name = raw.name
    if (isStringRecord(raw.scripts)) manifest.scripts = raw.scripts
    if (isStringRecord(raw.dependencies)) manifest.dependencies = raw.dependencies
    if (isStringRecord(raw.devDependencies)) manifest.devDependencies = raw.devDependencies
    if ('pkgBuild' in raw) manifest.pkgBuild = raw.pkgBuild
    return manifest
}

function walk(dir: string, out: string[] = []): string[] {
    if (!existsSync(dir)) return out
    for (const entry of readdirSync(dir)) {
        if (SKIP.has(entry)) continue
        const path = join(dir, entry)
        const stat = statSync(path)
        if (stat.isDirectory()) walk(path, out)
        else if (entry === 'package.json') out.push(path)
    }
    return out
}

function readManifest(file: string): Manifest | null {
    try {
        return parseManifest(readFileSync(file, 'utf8'))
    } catch {
        return null
    }
}

function includesConfig(tsconfigFile: string): boolean {
    if (!existsSync(tsconfigFile)) return false
    return readFileSync(tsconfigFile, 'utf8').includes('pkg-build.config.ts')
}

function usesPkgBuild(script: string): boolean {
    return (
        /(?:^|\s)bun\s+(?:--bun\s+)?pkg-build(?:\s|$)/.test(script) ||
        /bin-pkg-build\//.test(script)
    )
}

export function checkBuildStandard(root: string): BuildStandardIssue[] {
    const issues: BuildStandardIssue[] = []
    const manifestPaths = walk(resolve(root, 'apps'))
        .concat(walk(resolve(root, 'packages')))
        .concat(walk(resolve(root, 'tooling')))
        .concat(walk(resolve(root, 'vendor/packages')))
        .concat(walk(resolve(root, 'vendor/tooling')))

    for (const manifestPath of manifestPaths) {
        const dir = resolve(manifestPath, '..')
        const rel = relative(root, dir).replace(/\\/g, '/')
        const manifest = readManifest(manifestPath)
        if (manifest === null) {
            issues.push({
                file: relative(root, manifestPath),
                message: 'manifest is not valid JSON',
            })
            continue
        }
        if (manifest.pkgBuild !== undefined) {
            issues.push({
                file: relative(root, manifestPath),
                message:
                    'legacy pkgBuild block; move it to pkg-build.config.ts',
            })
        }
        if (rel === 'apps/live') continue
        // pkg-build builds itself through its config entry point and cannot depend on itself.
        if (rel === 'vendor/tooling/bin-pkg-build') continue
        if (
            rel.startsWith('packages/e2e-') ||
            rel.startsWith('apps/e2e-') ||
            rel === 'tooling/check-product' ||
            rel === 'tooling/bin-compose' ||
            rel === 'tooling/bin-progress' ||
            rel === 'tooling/bin-runthenkill' ||
            rel === 'tooling/tailwind' ||
            rel === 'tooling/typescript'
        ) {
            // Tooling packages without their own pkg-build manifest are consumed as source/config.
            if (!existsSync(join(dir, 'pkg-build.config.ts'))) continue
        }

        const configPath = join(dir, 'pkg-build.config.ts')
        const hasConfig = existsSync(configPath)
        const scripts = manifest.scripts ?? {}
        const pkgBuildScripts = Object.entries(scripts)
            .filter(([, script]) => usesPkgBuild(script))
            .map(([name]) => name)
        const isApiApp = API_APP_RE.test(rel)

        if (isApiApp) {
            if (!hasConfig) {
                issues.push({
                    file: relative(root, manifestPath),
                    message: `missing pkg-build.config.ts in ${rel}`,
                })
            }
            if (!usesPkgBuild(scripts.build ?? '')) {
                issues.push({
                    file: relative(root, manifestPath),
                    message:
                        'build script must run pkg-build (see docs/architecture/standardization.md)',
                })
            }
        } else if (hasConfig && pkgBuildScripts.length === 0) {
            issues.push({
                file: relative(root, manifestPath),
                message:
                    'pkg-build.config.ts exists but no build script runs pkg-build',
            })
        } else if (!hasConfig && pkgBuildScripts.length > 0) {
            issues.push({
                file: relative(root, manifestPath),
                message: `scripts ${pkgBuildScripts.join(', ')} run pkg-build but pkg-build.config.ts is missing`,
            })
        }

        if (hasConfig || pkgBuildScripts.length > 0) {
            if (!manifest.devDependencies?.['@n0safe-labs/pkg-build']) {
                issues.push({
                    file: relative(root, manifestPath),
                    message:
                        'missing @n0safe-labs/pkg-build in devDependencies',
                })
            }
            if (!includesConfig(join(dir, 'tsconfig.json'))) {
                issues.push({
                    file: relative(root, manifestPath),
                    message: 'tsconfig.json must include pkg-build.config.ts',
                })
            }
        }
    }

    const sdkRoot = resolve(root, 'sdks')
    const sdkDirs = [
        { dir: join(sdkRoot, 'go'), manifest: 'go.mod' },
        { dir: join(sdkRoot, 'python'), manifest: 'pyproject.toml' },
    ]
    for (const sdk of sdkDirs) {
        if (!existsSync(sdk.dir)) continue
        if (existsSync(join(sdk.dir, 'pkg-build.config.ts'))) {
            issues.push({
                file: relative(root, join(sdk.dir, 'pkg-build.config.ts')),
                message:
                    'language SDK must not carry a TypeScript pkg-build config',
            })
        }
        if (!existsSync(join(sdk.dir, sdk.manifest))) {
            issues.push({
                file: relative(root, sdk.dir),
                message: `language SDK missing ${sdk.manifest}`,
            })
        }
    }
    if (existsSync(join(sdkRoot, 'python'))) {
        if (!existsSync(join(sdkRoot, 'python/deployer_runtime/py.typed'))) {
            issues.push({
                file: relative(root, join(sdkRoot, 'python/deployer_runtime')),
                message: 'Python SDK should ship py.typed (PEP 561)',
            })
        }
    }

    return issues
}

function main(): void {
    const args = process.argv.slice(2)
    const rootIndex = args.indexOf('--root')
    const root =
        rootIndex === -1
            ? resolve(import.meta.dir, '..')
            : resolve(args[rootIndex + 1] ?? '.')
    const issues = checkBuildStandard(root)
    if (issues.length === 0) {
        console.log('check-build-standard: ok')
        return
    }
    for (const issue of issues) {
        console.error(`x ${issue.file}: ${issue.message}`)
    }
    console.error(`\ncheck-build-standard: ${String(issues.length)} issue(s)`)
    process.exit(1)
}

if (import.meta.main) main()
