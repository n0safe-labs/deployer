import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { bffContract } from '@deployer/bff-contracts'

import {
    collectOperations,
    renderApiManifest,
    renderApiReference,
} from '../src/api-reference/api-reference'

/**
 * Regenerate the docs site's API reference from the BFF contract.
 *
 * `--check` compares the committed files instead of writing them, which is what
 * CI runs: a contract change that is not reflected in the docs fails the gate
 * instead of publishing a stale reference.
 */
const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(here, '..', '..', '..')
const referenceDir = join(
    repoRoot,
    'apps',
    'doc',
    'content',
    'docs',
    'reference'
)

const files = [
    {
        path: join(referenceDir, 'api.mdx'),
        content: renderApiReference(collectOperations(bffContract), {
            openApiUrl: '/openapi.json',
        }),
    },
    {
        path: join(referenceDir, 'api-manifest.json'),
        content: renderApiManifest(collectOperations(bffContract)),
    },
] as const

const check = process.argv.includes('--check')
let stale = false

for (const file of files) {
    if (check) {
        let existing: string | null = null
        try {
            existing = await readFile(file.path, 'utf8')
        } catch {
            existing = null
        }
        if (existing !== file.content) {
            stale = true
            process.stderr.write(
                `docs:api: ${file.path} is out of date; run \`bun run docs:api\`.\n`
            )
        }
        continue
    }

    await mkdir(dirname(file.path), { recursive: true })
    await writeFile(file.path, file.content, 'utf8')
    process.stdout.write(`Wrote ${file.path}\n`)
}

if (check && stale) {
    process.exitCode = 1
}
