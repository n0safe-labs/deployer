#!/usr/bin/env bun
/**
 * Generate (or verify) the versioned OpenAPI snapshot artifact.
 *
 * ── WHY THIS SCRIPT EXISTS ───────────────────────────────────────────────────
 * The BFF serves its OpenAPI document from the composed contract at runtime;
 * that is necessary but not sufficient. Tooling, clients, and reviewers need
 * a pinned, hashable copy of exactly what was promised at publication
 * version `v1` — and a way to prove the checked-in copy still matches the
 * contract without booting anything. This script is that writer/verifier:
 * it runs the BFF's own generator (`apps/api/tier/bff/src/orpc/openapi`)
 * fully offline and writes a self-describing artifact (document + version +
 * generator identity + canonical content hash + exclusions) that the BFF's
 * spec asserts against the live generator output. The same snapshot builder
 * produces the `openapi_snapshots` database row (migration slot 0182), so
 * artifact and table can never disagree about identity.
 *
 * ── USAGE ────────────────────────────────────────────────────────────────────
 *   bun scripts/generate-openapi.ts            regenerate snapshot-v1.json
 *   bun scripts/generate-openapi.ts --check    fail (exit 1) if the artifact
 *                                              differs from fresh generation
 *   bun scripts/generate-openapi.ts --stdout   print the document only
 *
 * No network, no database. Exits non-zero when generation fails its
 * completeness check (a contract procedure neither described nor excluded),
 * so CI catches surface drift at regeneration time.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

import {
    buildSnapshotArtifact,
    contentHashOf,
    generateOpenApiSpec,
    OPENAPI_SNAPSHOT_VERSION,
    type OpenApiSnapshotArtifact,
} from '../apps/api/tier/bff/src/orpc/openapi/index'

const ROOT = resolve(import.meta.dir, '..')
const ARTIFACT_PATH = join(
    ROOT,
    'apps/api/tier/bff/src/orpc/openapi/snapshot-v1.json'
)

async function main(): Promise<void> {
    const args = new Set(process.argv.slice(2))
    const document = await generateOpenApiSpec()

    if (args.has('--stdout')) {
        process.stdout.write(`${JSON.stringify(document, null, 2)}\n`)
        return
    }

    const artifact = buildSnapshotArtifact(document)

    if (args.has('--check')) {
        const result = checkArtifact(ARTIFACT_PATH, artifact)
        if (result === 'ok') {
            console.log(
                `openapi snapshot ${artifact.version}: OK (${artifact.operationCount} operations, ${artifact.contentHash})`
            )
            return
        }
        console.error(
            `openapi snapshot ${artifact.version}: MISMATCH — ${result}\n` +
                'Regenerate with `bun scripts/generate-openapi.ts` and review the surface change.'
        )
        process.exitCode = 1
        return
    }

    writeFileSync(ARTIFACT_PATH, `${JSON.stringify(artifact, null, 2)}\n`)
    console.log(
        `OpenAPI ${artifact.openapiVersion} snapshot ${artifact.version}`
    )
    console.log(`generator: ${artifact.generatorVersion}`)
    console.log(`operations: ${artifact.operationCount}`)
    console.log(
        `excluded: ${artifact.excludedProcedures.length} (${artifact.excludedProcedures
            .map((entry) => `${entry.procedurePath} [${entry.reason}]`)
            .join(', ')})`
    )
    console.log(`contentHash: ${artifact.contentHash}`)
    console.log(`wrote ${relative(ROOT, ARTIFACT_PATH)}`)
}

function checkArtifact(
    artifactPath: string,
    fresh: OpenApiSnapshotArtifact
): string {
    if (!existsSync(artifactPath)) {
        return `${relative(ROOT, artifactPath)} does not exist`
    }
    let parsed: OpenApiSnapshotArtifact
    try {
        parsed = JSON.parse(
            readFileSync(artifactPath, 'utf8')
        ) as OpenApiSnapshotArtifact
    } catch (error) {
        return `artifact is not valid JSON (${error instanceof Error ? error.message : String(error)})`
    }
    if (parsed.version !== OPENAPI_SNAPSHOT_VERSION) {
        return `artifact version is ${String(parsed.version)}, expected ${OPENAPI_SNAPSHOT_VERSION}`
    }
    const recomputed = contentHashOf(parsed.document)
    if (recomputed !== parsed.contentHash) {
        return `artifact contentHash ${parsed.contentHash} does not match its own document (${recomputed})`
    }
    if (parsed.contentHash !== fresh.contentHash) {
        return `artifact hash ${parsed.contentHash} differs from freshly generated ${fresh.contentHash}`
    }
    return 'ok'
}

await main()
