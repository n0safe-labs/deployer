#!/usr/bin/env bun
/**
 * Turn the runtime SDK into a self-contained publishable package directory.
 *
 * Publishing `packages/runtime-sdk/package.json` directly would make npm try to
 * install private workspace packages (`@deployer/runtime-app-contracts`,
 * `@deployer/orpc-utils`) and require GitHub Packages credentials for
 * `@n0safe-labs/type-guards`. This builds one ESM entry with every private
 * dependency bundled, vendors the declaration files those types reference,
 * and writes a public manifest into `dist/publish`. Only the public `@orpc/*`
 * and `zod` packages stay external, with concrete versions instead of workspace
 * catalog specifiers.
 */
import { spawnSync } from 'node:child_process'
import {
    cpSync,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = resolveFromScript('..')
const repoRoot = resolveFromScript('../../..')
const dist = join(packageRoot, 'dist', 'publish')
const buildDir = join(dist, '.build')
const typesDir = join(dist, 'types')
const vendorDir = join(typesDir, 'vendor')

const ORPC_VERSION = '2.0.0-beta.46'
const ZOD_VERSION = '^4.6.7'

function resolveFromScript(rel: string): string {
    return join(dirname(fileURLToPath(import.meta.url)), rel)
}

type SourceManifest = {
    readonly name: string
    readonly version: string
    readonly description?: string
    readonly keywords?: readonly string[]
    readonly engines?: Readonly<Record<string, string>>
}

const source = JSON.parse(
    readFileSync(join(packageRoot, 'package.json'), 'utf8')
) as SourceManifest

if (source.version === '0.0.0') {
    throw new Error(
        'packages/runtime-sdk/package.json is still 0.0.0; bump it before preparing a release.'
    )
}

rmSync(dist, { recursive: true, force: true })
mkdirSync(buildDir, { recursive: true })

const built = spawnSync(
    'bun',
    [
        'build',
        join(packageRoot, 'src', 'index.ts'),
        '--target=node',
        '--format=esm',
        '--outdir',
        buildDir,
        '--entry-naming',
        'index.mjs',
        '--dts',
        '--external',
        '@orpc/client',
        '--external',
        '@orpc/contract',
        '--external',
        '@orpc/openapi',
        '--external',
        'zod',
    ],
    { cwd: packageRoot, stdio: 'inherit' }
)
if (built.status !== 0) {
    throw new Error('bun build failed while preparing the publish package')
}

const entry = join(buildDir, 'index.mjs')
if (!existsSync(entry)) {
    throw new Error('bun build did not emit index.mjs')
}
cpSync(entry, join(dist, 'index.mjs'))

// Move the emitted declarations into types/ and vendor the declaration trees
// they reference so consumers never need private workspace packages.
mkdirSync(typesDir, { recursive: true })
for (const name of readdirSync(buildDir)) {
    if (name.endsWith('.d.ts')) {
        cpSync(join(buildDir, name), join(typesDir, name))
    }
}
const transportTypes = join(buildDir, 'transport')
if (existsSync(transportTypes)) {
    cpSync(transportTypes, join(typesDir, 'transport'), { recursive: true })
}
rmSync(buildDir, { recursive: true, force: true })

const vendorSources = [
    [
        'runtime-app-contracts',
        join(repoRoot, 'packages/contracts/runtime-app/dist/types'),
    ],
    ['orpc-utils', join(repoRoot, 'packages/transport/orpc/dist/types')],
] as const

for (const [name, sourceDir] of vendorSources) {
    if (!existsSync(sourceDir)) {
        throw new Error(
            `Missing declaration build for ${name} at ${sourceDir}; build that package first.`
        )
    }
    cpSync(sourceDir, join(vendorDir, name), { recursive: true })
}

const declarationFiles = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) return declarationFiles(path)
        return entry.isSymbolicLink() || entry.name.endsWith('.d.ts')
            ? [path]
            : []
    })

const relativeSpecifier = (fromFile: string, target: string): string => {
    const rel = relative(dirname(fromFile), target).split(sep).join('/')
    return rel.startsWith('.') ? rel : `./${rel}`
}

const rewriteSpecifier = (file: string, specifier: string): string => {
    if (specifier === '@deployer/runtime-app-contracts') {
        return relativeSpecifier(
            file,
            join(vendorDir, 'runtime-app-contracts', 'index')
        )
    }
    if (specifier.startsWith('@deployer/runtime-app-contracts/')) {
        const subpath = specifier.slice(
            '@deployer/runtime-app-contracts/'.length
        )
        return relativeSpecifier(
            file,
            join(vendorDir, 'runtime-app-contracts', subpath)
        )
    }
    if (specifier === '@deployer/orpc-utils') {
        return relativeSpecifier(file, join(vendorDir, 'orpc-utils', 'index'))
    }
    if (specifier.startsWith('@deployer/orpc-utils/')) {
        const subpath = specifier.slice('@deployer/orpc-utils/'.length)
        return relativeSpecifier(file, join(vendorDir, 'orpc-utils', subpath))
    }
    return specifier
}

const specifierPattern =
    /((?:from|import)\s*\(\s*)(['"])(@deployer\/(?:runtime-app-contracts|orpc-utils)(?:\/[^'"]*)?)\2/g
const fromPattern =
    /((?:from)\s+)(['"])(@deployer\/(?:runtime-app-contracts|orpc-utils)(?:\/[^'"]*)?)\2/g

for (const file of declarationFiles(typesDir)) {
    const original = readFileSync(file, 'utf8')
    const rewritten = original
        .replace(
            specifierPattern,
            (_match, prefix: string, quote: string, specifier: string) =>
                `${prefix}${quote}${rewriteSpecifier(file, specifier)}${quote}`
        )
        .replace(
            fromPattern,
            (_match, prefix: string, quote: string, specifier: string) =>
                `${prefix}${quote}${rewriteSpecifier(file, specifier)}${quote}`
        )
    if (rewritten !== original) writeFileSync(file, rewritten)
    if (
        /(?:from|import\s*\()\s*['"]@deployer\/(?:runtime-app-contracts|orpc-utils)|@n0safe-labs/.test(
            rewritten
        )
    ) {
        throw new Error(
            `Prepared declaration still references a private package: ${file}`
        )
    }
}

const bundle = readFileSync(join(dist, 'index.mjs'), 'utf8')
if (/from\s+["']@deployer\/|import\s*\(\s*["']@deployer\//.test(bundle)) {
    throw new Error('Prepared bundle still imports a private @deployer package')
}

const publishManifest = {
    name: source.name,
    version: source.version,
    ...(source.description === undefined
        ? {}
        : { description: source.description }),
    type: 'module' as const,
    sideEffects: false,
    main: './index.mjs',
    module: './index.mjs',
    types: './types/index.d.ts',
    exports: {
        '.': {
            types: './types/index.d.ts',
            import: './index.mjs',
            default: './index.mjs',
        },
        './package.json': './package.json',
    },
    files: ['index.mjs', 'types', 'README.md'],
    ...(source.keywords === undefined
        ? {}
        : { keywords: [...source.keywords] }),
    ...(source.engines === undefined ? {} : { engines: source.engines }),
    repository: {
        type: 'git' as const,
        url: 'git+https://github.com/n0safe-labs/deployer.git',
        directory: 'packages/runtime-sdk',
    },
    publishConfig: {
        access: 'public' as const,
        provenance: true,
    },
    dependencies: {
        '@orpc/client': ORPC_VERSION,
        '@orpc/contract': ORPC_VERSION,
        '@orpc/openapi': ORPC_VERSION,
        '@orpc/shared': ORPC_VERSION,
        zod: ZOD_VERSION,
    },
}

writeFileSync(
    join(dist, 'package.json'),
    `${JSON.stringify(publishManifest, null, 4)}\n`
)
cpSync(join(packageRoot, 'README.md'), join(dist, 'README.md'))

process.stdout.write(
    `Prepared ${publishManifest.name}@${publishManifest.version} in ${dist}\n`
)
