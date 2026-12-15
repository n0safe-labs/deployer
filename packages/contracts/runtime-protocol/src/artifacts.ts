import {
    generateJsonSchemaArtifacts,
    generateJsonSchemaManifest,
} from './json-schemas'
import { generateOpenApiDocument } from './openapi'

function canonicalizeValue(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map((item) => canonicalizeValue(item))
    }
    if (typeof value === 'object' && value !== null) {
        const sorted: Record<string, unknown> = {}
        for (const key of Object.keys(value).sort()) {
            sorted[key] = canonicalizeValue(
                (value as Record<string, unknown>)[key]
            )
        }
        return sorted
    }
    return value
}

/** Deterministic JSON formatting: sorted object keys, 2 spaces, trailing LF. */
export function formatProtocolJson(value: unknown): string {
    return `${JSON.stringify(canonicalizeValue(value), null, 2)}\n`
}

export type GeneratedArtifacts = {
    /** Repo-relative protocol path -> file contents. */
    readonly files: ReadonlyMap<string, string>
    readonly schemas: readonly {
        readonly name: string
        readonly file: string
        readonly schema: Record<string, unknown>
    }[]
}

/** Generate every checked-in protocol artifact in memory. */
export async function generateArtifacts(): Promise<GeneratedArtifacts> {
    const openapi = await generateOpenApiDocument()
    const schemaArtifacts = generateJsonSchemaArtifacts()
    const manifest = generateJsonSchemaManifest()

    const files = new Map<string, string>()
    files.set('protocol/openapi.json', formatProtocolJson(openapi))
    for (const artifact of schemaArtifacts) {
        files.set(
            `protocol/schema/${artifact.file}`,
            formatProtocolJson(artifact.schema)
        )
    }
    files.set('protocol/schema/manifest.json', formatProtocolJson(manifest))

    return { files, schemas: schemaArtifacts }
}
