#!/usr/bin/env bun
/**
 * Turn the build output into a publishable package directory.
 *
 * `bun build` bundles every workspace package and every runtime dependency into
 * `dist/main.js` (the four `--external` entries in the build script are the
 * optional Nest peers the CLI never loads). Publishing `apps/cli/package.json`
 * directly would therefore make npm try to install private `@deployer/*`
 * workspace packages that do not exist on the registry. The publish step runs
 * from `dist` with this generated manifest instead: one bin, no dependencies,
 * the same version the source manifest declares.
 *
 * The generated manifest is deliberately small. `npm publish` adds the rest
 * (integrity, tarball contents); anything else here would be a claim the
 * artifact does not make.
 */
import {
    chmodSync,
    copyFileSync,
    existsSync,
    readFileSync,
    writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(packageRoot, 'dist')
const manifestPath = join(packageRoot, 'package.json')

type SourceManifest = {
    readonly name: string
    readonly version: string
    readonly description?: string
    readonly engines?: Readonly<Record<string, string>>
}

const source = JSON.parse(readFileSync(manifestPath, 'utf8')) as SourceManifest

const entry = join(dist, 'main.js')
if (!existsSync(entry)) {
    throw new Error(
        `dist/main.js is missing; run \`bun run build\` before \`bun run pack:prepare\`.`
    )
}

const publishManifest = {
    name: source.name,
    version: source.version,
    ...(source.description === undefined
        ? {}
        : { description: source.description }),
    type: 'module' as const,
    bin: { deployer: './main.js' },
    ...(source.engines === undefined ? {} : { engines: source.engines }),
    // Provenance attestations name the public source repository. Keep this in
    // step with the git remote; npm refuses `--provenance` without it.
    repository: {
        type: 'git' as const,
        url: 'git+https://github.com/n0safe-labs/deployer.git',
        directory: 'apps/cli',
    },
    publishConfig: {
        access: 'public' as const,
        provenance: true,
    },
}

writeFileSync(
    join(dist, 'package.json'),
    `${JSON.stringify(publishManifest, null, 4)}\n`
)
copyFileSync(join(packageRoot, 'README.md'), join(dist, 'README.md'))
chmodSync(entry, 0o755)

process.stdout.write(
    `Prepared ${publishManifest.name}@${publishManifest.version} in ${dist}\n`
)
