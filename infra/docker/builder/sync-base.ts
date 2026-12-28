#!/usr/bin/env bun
/**
 * Keeps the shared stages of every builder Dockerfile byte-identical to `Dockerfile.base`.
 *
 * A Dockerfile cannot include another, and BuildKit keys a layer on the instruction text. So the way to make the
 * images share their base layers (apk, node, turbo, bun download cache) AND the dev workspace (one full install,
 * one source tree, one package bake) is for that text to be identical: `Dockerfile.base` is the single source, and
 * the block between the `shared-*` markers in each Dockerfile is a verbatim copy of it.
 *
 *   bun sync-base.ts          rewrite the blocks
 *   bun sync-base.ts --check  fail when one has drifted (CI / pre-push)
 *
 * `app/Dockerfile.app.dev` carries TWO dev blocks: the base and the workspace. The workspace is inherited by every
 * application image and by the dependency-builder target, which is what makes their rootfs layers shared instead of
 * one install per application.
 *
 * Production Dockerfiles carry the shared prod build stages (build base + build tools, shared workspace + builder) so
 * their toolchain, install, source and non-app bake layers are shared; compiled `FROM scratch` runners also carry
 * `shared-prod-runtime-rootfs`.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = import.meta.dirname
const BEGIN = (stage: string) =>
    `# >>> ${stage} (generated from ../Dockerfile.base by sync-base.ts; do not edit here)`
const END = (stage: string) => `# <<< ${stage}`

const source = readFileSync(join(dir, 'Dockerfile.base'), 'utf8')
const block = (stage: string): string => {
    const match = new RegExp(
        `# >>> ${stage}\\n([\\s\\S]*?)# <<< ${stage}`
    ).exec(source)
    if (match?.[1] === undefined)
        throw new Error(`Dockerfile.base has no ${stage} block`)
    return match[1].trimEnd()
}

/** Blocks each Dockerfile must carry, in the order `Dockerfile.base` declares them. */
const TARGETS: Record<string, readonly string[]> = {
    'api/Dockerfile.api.prod': [
        'shared-prod-build-base',
        'shared-prod-runtime-rootfs',
        'shared-prod-build-tools',
        'shared-prod-workspace',
        'shared-prod-builder',
    ],
    'setup/Dockerfile.setup.prod': [
        'shared-prod-build-base',
        'shared-prod-runtime-rootfs',
        'shared-prod-build-tools',
        'shared-prod-workspace',
        'shared-prod-builder',
    ],
    'doc/Dockerfile.doc.build-time.prod': [
        'shared-prod-build-base',
        'shared-prod-runtime-rootfs',
        'shared-prod-build-tools',
        'shared-prod-workspace',
        'shared-prod-builder',
    ],
    'doc/Dockerfile.doc.runtime.prod': [
        'shared-prod-build-base',
        'shared-prod-runtime-rootfs',
        'shared-prod-build-tools',
        'shared-prod-workspace',
        'shared-prod-builder',
    ],
    'dashboard/Dockerfile.dashboard.prod': [
        'shared-prod-build-base',
        'shared-prod-runtime-rootfs',
        'shared-prod-build-tools',
        'shared-prod-workspace',
        'shared-prod-builder',
    ],
    'node-agent/Dockerfile.svc-node-agent': [
        'shared-prod-build-base',
        'shared-prod-build-tools',
        'shared-prod-workspace',
        'shared-prod-builder',
    ],
    'relay/Dockerfile.relay': [
        'shared-prod-build-base',
        'shared-prod-runtime-rootfs',
        'shared-prod-build-tools',
        'shared-prod-workspace',
        'shared-prod-builder',
    ],
    'app/Dockerfile.app.dev': ['shared-dev-base', 'shared-dev-workspace'],
}

const check = process.argv.includes('--check')
let drifted = 0
for (const [file, stages] of Object.entries(TARGETS)) {
    const path = join(dir, file)
    let text = readFileSync(path, 'utf8')
    const before = text

    for (const stage of stages) {
        const escaped = BEGIN(stage).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const end = END(stage).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const re = new RegExp(`${escaped}\\n[\\s\\S]*?${end}`)
        if (!re.test(text)) throw new Error(`${file}: no ${stage} markers`)
        text = text.replace(
            re,
            () => `${BEGIN(stage)}\n${block(stage)}\n${END(stage)}`
        )
    }

    if (text === before) continue
    drifted += 1
    if (check) console.error(`drifted: ${file}`)
    else writeFileSync(path, text)
}
if (check && drifted > 0) process.exit(1)
