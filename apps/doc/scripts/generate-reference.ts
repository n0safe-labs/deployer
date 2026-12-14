import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { bffContract } from '../../../packages/contracts/bff/index'
import {
    collectOperations,
    type ApiOperation,
} from '../../../packages/sdk/src/api-reference/api-reference'

/**
 * Regenerate the per-namespace API reference pages from `bffContract`.
 *
 * Source, in order: the same walker the SDK uses for `api.mdx`
 * (`collectOperations` from `packages/sdk/src/api-reference.ts`, read-only).
 * No Worker-A OpenAPI snapshot was present when this was written (checked
 * `apps/api/tier/bff/src/orpc/openapi/**`; the BFF's own generator currently
 * errors on `organizations.switch`/`memberLeave`), so parameters and
 * responses are read from the procedures' zod input/output schemas instead.
 *
 * Prerequisites mirror `packages/sdk` `docs:api`: workspace dependencies must
 * be installable importable (e.g. `@deployer/orpc-utils` built). Run
 * `bun --cwd packages/sdk run docs:api` first; this script then refreshes the
 * namespace pages, `api/meta.json`, `reference/meta.json` and the namespace
 * link block in `api.mdx` (between the BEGIN/END markers).
 *
 * `--check` compares instead of writing, like the SDK script.
 */

const here = dirname(fileURLToPath(import.meta.url))
const docRoot = join(here, '..')
const referenceDir = join(docRoot, 'content', 'docs', 'reference')
const apiDir = join(referenceDir, 'api')
const repoRoot = join(docRoot, '..', '..')

// No snapshot is used today; if one appears, say so (walker stays primary so
// `--check` output cannot silently change shape with an unrelated landing).
const snapshotCandidates = [
    'apps/api/tier/bff/src/orpc/openapi/openapi.json',
    'apps/api/tier/bff/src/orpc/openapi.json',
    'apps/api/tier/bff/openapi.json',
]
for (const candidate of snapshotCandidates) {
    if (existsSync(join(repoRoot, candidate))) {
        process.stderr.write(
            `generate-reference: OpenAPI snapshot present at ${candidate} (not used; walker is primary).\n`
        )
    }
}

// BFF controllers are the only place public access is declared
// (`accessPublic(...)`); contract meta carries no security field. Verified
// against the controllers named in the accessPublic call sites — everything
// not listed here is documented as authenticated, never guessed public.
const PUBLIC_OPERATIONS = new Set([
    'platform.health',
    'system.info',
    'mesh.describe',
    'identitySso.publicProviders',
    'organizations.invitationPreview',
    'statusPage.get',
    'statusPage.subscribe',
    'statusPage.confirmSubscription',
    'statusPage.unsubscribe',
    'access.invitations.preview',
    'access.invitations.accept',
    'workloadIdentity.exchange',
])

const LINKS_BEGIN =
    '{/* BEGIN generated namespace links (apps/doc/scripts/generate-reference.ts) — do not edit by hand */}'
const LINKS_END = '{/* END generated namespace links */}'

type ZodLike = {
    readonly _zod?: { readonly def?: Record<string, unknown> }
    readonly def?: Record<string, unknown>
    readonly shape?: Record<string, ZodLike>
    readonly options?: readonly unknown[]
    readonly enum?: Record<string, unknown>
    readonly unwrap?: () => ZodLike
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}

function zodDef(schema: ZodLike): Record<string, unknown> {
    return schema._zod?.def ?? schema.def ?? {}
}

function zodType(schema: ZodLike): string {
    const def = zodDef(schema)
    if (typeof def.type === 'string') return def.type
    return schema.constructor.name.replace(/^Zod/u, '').toLowerCase()
}

const WRAPPERS = new Set([
    'optional',
    'prefault',
    'default',
    'nullable',
    'nonoptional',
    'readonly',
])
const OPTIONAL_WRAPPERS = new Set(['optional', 'prefault', 'default'])

function unwrap(schema: ZodLike): { inner: ZodLike; optional: boolean } {
    let current = schema
    let optional = false
    for (;;) {
        const type = zodType(current)
        if (!WRAPPERS.has(type)) return { inner: current, optional }
        if (OPTIONAL_WRAPPERS.has(type)) optional = true
        const def = zodDef(current)
        const inner = def.innerType
        const unwrapped =
            isRecord(inner) || typeof inner === 'object'
                ? (inner as ZodLike)
                : typeof current.unwrap === 'function'
                  ? current.unwrap()
                  : undefined
        if (unwrapped === undefined || unwrapped === current) {
            return { inner: current, optional }
        }
        current = unwrapped
    }
}

function shapeOf(schema: ZodLike): Record<string, ZodLike> | undefined {
    const { inner } = unwrap(schema)
    if (isRecord(inner.shape)) return inner.shape
    const defShape = zodDef(inner).shape
    return isRecord(defShape)
        ? (defShape as Record<string, ZodLike>)
        : undefined
}

function enumValues(schema: ZodLike): readonly string[] {
    const def = zodDef(schema)
    const collected: string[] = []
    const push = (value: unknown): void => {
        if (typeof value === 'string' || typeof value === 'number') {
            collected.push(String(value))
        }
    }
    if (Array.isArray(def.values)) def.values.forEach(push)
    else if (def.values instanceof Set) [...def.values].forEach(push)
    if (isRecord(def.entries)) Object.values(def.entries).forEach(push)
    if (Array.isArray(def.options)) {
        for (const option of def.options) {
            if (isRecord(option) && 'value' in option) push(option.value)
            else if (Array.isArray(option)) option.forEach(push)
        }
    }
    if (isRecord(schema.enum)) Object.values(schema.enum).forEach(push)
    return [...new Set(collected)]
}

function typeLabel(schema: ZodLike): string {
    const { inner } = unwrap(schema)
    const type = zodType(inner)
    if (type === 'enum') {
        const values = enumValues(inner)
        return values.length > 0 ? `enum (${values.join(' | ')})` : 'enum'
    }
    if (type === 'literal') {
        const def = zodDef(inner)
        const values = Array.isArray(def.values) ? def.values : [def.value]
        return `literal ${values.map((v) => JSON.stringify(v)).join(' | ')}`
    }
    if (type === 'union' || type === 'discriminatedUnion') return 'union'
    return type
}

function placeholder(field: FieldInfo): string {
    const { inner } = unwrap(field.schema)
    const type = zodType(inner)
    if (type === 'number' || type === 'bigint') return '0'
    if (type === 'boolean') return 'true'
    if (type === 'array') return '[]'
    if (type === 'object' || type === 'record' || type === 'tuple') return '{}'
    if (type === 'enum') {
        const values = enumValues(inner)
        return values[0] !== undefined ? `'${values[0]}'` : `'${field.name}'`
    }
    if (type === 'literal') {
        const def = zodDef(inner)
        const values = Array.isArray(def.values) ? def.values : [def.value]
        return JSON.stringify(values[0] ?? null)
    }
    if (type === 'null') return 'null'
    if (type === 'union') return '{}'
    return `'<${field.name}>'`
}

function jsonPlaceholder(field: FieldInfo): string {
    const quoted = placeholder(field)
    return quoted.startsWith("'") ? `"${quoted.slice(1, -1)}"` : quoted
}

type FieldInfo = {
    readonly name: string
    readonly required: boolean
    readonly schema: ZodLike
    readonly label: string
}

function fieldsOf(schema: ZodLike): FieldInfo[] {
    const shape = shapeOf(schema)
    if (shape === undefined) return []
    return Object.entries(shape).map(([name, fieldSchema]) => ({
        name,
        required: !unwrap(fieldSchema).optional,
        schema: fieldSchema,
        label: typeLabel(fieldSchema),
    }))
}

type Section = {
    readonly location: 'params' | 'query' | 'headers' | 'body'
    readonly fields: readonly FieldInfo[]
    /** False for a flat input schema: the client passes its fields directly, with no section key. */
    readonly wrapped: boolean
}

function inputSections(operation: ApiOperation): Section[] {
    const procedure = lookupProcedure(operation.name)
    const orpc = procedure?.['~orpc'] as
        | {
              readonly meta?: {
                  readonly '~openapi'?: { readonly inputStructure?: string }
              }
              readonly inputSchemas?: readonly ZodLike[]
          }
        | undefined
    const schema = orpc?.inputSchemas?.[0]
    const sections: Section[] = []
    if (schema !== undefined) {
        const shape = shapeOf(schema)
        if (shape !== undefined) {
            const keys = Object.keys(shape)
            const sectionNames = ['params', 'query', 'headers', 'body'] as const
            const isSections =
                keys.length > 0 &&
                keys.every((key) =>
                    (sectionNames as readonly string[]).includes(key)
                )
            if (
                orpc?.meta?.['~openapi']?.inputStructure === 'detailed' ||
                isSections
            ) {
                for (const location of sectionNames) {
                    const sectionSchema = shape[location]
                    if (sectionSchema !== undefined) {
                        sections.push({
                            location,
                            fields: fieldsOf(sectionSchema),
                            wrapped: true,
                        })
                    }
                }
            } else if (keys.length > 0) {
                sections.push({
                    location:
                        operation.method === 'GET' ||
                        operation.method === 'DELETE'
                            ? 'query'
                            : 'body',
                    fields: fieldsOf(schema),
                    wrapped: false,
                })
            }
        }
    }
    // Path placeholders are always parameters, whatever the schema said.
    const pathParams = [...operation.path.matchAll(/\{([^}]+)\}/gu)].map(
        (match) => match[1] as string
    )
    if (pathParams.length > 0) {
        const paramsIndex = sections.findIndex((s) => s.location === 'params')
        const existing =
            paramsIndex === -1 ? [] : [...(sections[paramsIndex]?.fields ?? [])]
        for (const name of pathParams) {
            if (!existing.some((field) => field.name === name)) {
                existing.push({
                    name,
                    required: true,
                    schema: {},
                    label: 'string',
                })
            }
        }
        const merged: Section = {
            location: 'params',
            fields: existing,
            wrapped: true,
        }
        if (paramsIndex === -1) sections.unshift(merged)
        else sections[paramsIndex] = merged
    }
    return sections
}

function lookupProcedure(name: string): Record<string, unknown> | undefined {
    let node: unknown = bffContract
    for (const segment of name.split('.')) {
        if (!isRecord(node)) return undefined
        node = node[segment]
    }
    return isRecord(node) ? node : undefined
}

function responseSummary(operation: ApiOperation): string {
    const procedure = lookupProcedure(operation.name)
    const orpc = procedure?.['~orpc'] as
        { readonly outputSchemas?: readonly ZodLike[] } | undefined
    const schema = orpc?.outputSchemas?.[0]
    if (schema === undefined)
        return 'Success response as declared by the contract.'
    const shape = shapeOf(schema)
    if (shape !== undefined) {
        const names = Object.keys(shape)
        const shown = names.slice(0, 12)
        const extra =
            names.length > shown.length
                ? `, … (+${String(names.length - shown.length)} more)`
                : ''
        return `Success fields: ${shown.map((n) => `\`${n}\``).join(', ')}${extra}.`
    }
    return `Success response: ${typeLabel(schema)}.`
}

function escapeCell(value: string): string {
    return value
        .replace(/\\/gu, '\\\\')
        .replace(/\|/gu, '\\|')
        .replace(/\n+/gu, ' ')
        .trim()
}

function parametersTable(sections: readonly Section[]): string {
    const rows: string[] = []
    for (const section of sections) {
        if (section.fields.length === 0) {
            rows.push(`| ${section.location} | — | — | (none) |`)
        } else {
            for (const field of section.fields) {
                rows.push(
                    `| ${section.location} | \`${escapeCell(field.name)}\` | ${field.required ? 'yes' : 'no'} | ${escapeCell(field.label)} |`
                )
            }
        }
    }
    if (rows.length === 0) {
        return 'No input fields beyond the path; the procedure takes no required arguments.'
    }
    return [
        '| Location | Name | Required | Type |',
        '| --- | --- | --- | --- |',
        ...rows,
    ].join('\n')
}

function tsExample(
    clientName: string,
    operation: ApiOperation,
    sections: readonly Section[]
): string {
    const call = `${clientName}.${operation.name}`
    const present = sections.filter((s) => s.fields.length > 0)
    if (present.length === 0) return `const result = await ${call}({})`
    const parts = present.map((section) => {
        const fields = section.fields
            .map((field) => `${field.name}: ${placeholder(field)}`)
            .join(', ')
        return section.wrapped ? `${section.location}: { ${fields} }` : fields
    })
    return `const result = await ${call}({ ${parts.join(', ')} })`
}

function curlExample(
    operation: ApiOperation,
    sections: readonly Section[],
    isPublic: boolean
): string {
    const path = operation.path.replace(/\{([^}]+)\}/gu, '<$1>')
    let url = `https://api.example.test${path}`
    const query = sections.find((s) => s.location === 'query')
    if (query !== undefined && query.fields.length > 0) {
        const qs = query.fields
            .map(
                (field) =>
                    `${field.name}=${jsonPlaceholder(field).replaceAll('"', '')}`
            )
            .join('&')
        url = `${url}?${qs}`
    }
    const lines = [`curl -X ${operation.method} '${url}' \\`]
    if (!isPublic) {
        lines.push(`  -H "Authorization: Bearer $DEPLOYER_API_KEY" \\`)
    }
    const body = sections.find((s) => s.location === 'body')
    if (body !== undefined && body.fields.length > 0) {
        const fields = body.fields
            .map((field) => `"${field.name}": ${jsonPlaceholder(field)}`)
            .join(', ')
        lines.push(`  -H 'Content-Type: application/json' \\`)
        lines.push(`  -d '{ ${fields} }'`)
    } else {
        lines[lines.length - 1] = (lines[lines.length - 1] as string).replace(
            / \\$/u,
            ''
        )
    }
    return lines.join('\n')
}

function renderNamespacePage(
    namespace: string,
    operations: readonly ApiOperation[],
    order: number
): string {
    const isPublicNote =
        'Auth: session cookie, or an API key sent as `Authorization: Bearer dk_…` or `x-api-key`. A few procedures (marked public below) need no credential.'
    const lines = [
        '---',
        `title: ${namespace} API`,
        `description: "Operations in the ${namespace} namespace of the Deployer BFF API."`,
        `order: ${String(order)}`,
        '---',
        '',
        '{/* This file is generated by `bun apps/doc/scripts/generate-reference.ts`. Do not edit it by hand. */}',
        '',
        `The \`${namespace}\` namespace: **${String(operations.length)} operations.** Generated from \`bffContract\` by the same walker as the [API reference](/docs/reference/api).`,
        '',
        isPublicNote,
        '',
        'Errors use the shared domain-error contract (`400`, `401`, `403`, `404`, `409`, `429`, `500`). Examples use placeholder values; the parameters table lists the real fields.',
        '',
        '```ts',
        "import { DeployerClient } from '@deployer/sdk'",
        '',
        'const deployer = new DeployerClient({',
        "    baseUrl: 'https://api.example.test',",
        '    token: process.env.DEPLOYER_TOKEN!,',
        '})',
        '```',
        '',
    ]
    for (const operation of operations) {
        const sections = inputSections(operation)
        const isPublic = PUBLIC_OPERATIONS.has(operation.name)
        const lastSegment = operation.name.split('.').at(-1) ?? ''
        lines.push(`## \`${operation.name}\``, '')
        if (operation.description !== '') lines.push(operation.description, '')
        lines.push(`- Endpoint: \`${operation.method} ${operation.path}\``)
        lines.push(
            `- Auth: ${isPublic ? '**public** (no credential needed)' : 'session cookie or API key (`Authorization: Bearer dk_…` / `x-api-key`)'}`
        )
        if (operation.tags.length > 0) {
            lines.push(`- Tags: ${operation.tags.join(', ')}`)
        }
        lines.push('')
        lines.push('### Parameters', '', parametersTable(sections), '')
        lines.push('### Response', '', responseSummary(operation), '')
        lines.push(
            '### curl',
            '',
            // Shiki has no 'curl' grammar; the example is a shell command, so bash.
            '```bash',
            curlExample(operation, sections, isPublic),
            '```',
            ''
        )
        lines.push(
            '### TypeScript',
            '',
            '```ts',
            tsExample('deployer', operation, sections),
            '```',
            ''
        )
        if (lastSegment.endsWith('Stream')) {
            lines.push(
                'This procedure streams; iterate the result instead of awaiting a single value.',
                ''
            )
        }
    }
    return `${lines.join('\n').trimEnd()}\n`
}

function withNamespaceLinks(
    apiMdx: string,
    namespaces: readonly (readonly [string, number])[]
): string {
    const block = [
        LINKS_BEGIN,
        '',
        '## Namespace pages',
        '',
        ...namespaces.map(
            ([namespace, count]) =>
                `- [\`${namespace}\`](/docs/reference/api/${namespace}) — ${String(count)} operations`
        ),
        '',
        LINKS_END,
        '',
    ].join('\n')
    const begin = apiMdx.indexOf(LINKS_BEGIN)
    if (begin !== -1) {
        const end = apiMdx.indexOf(LINKS_END, begin)
        if (end !== -1) {
            const afterEnd = apiMdx.indexOf('\n', end)
            const tail = afterEnd === -1 ? '' : apiMdx.slice(afterEnd + 1)
            return `${apiMdx.slice(0, begin)}${block}${tail}`
        }
    }
    const firstHeading = apiMdx.indexOf('\n## ')
    if (firstHeading === -1) {
        return `${apiMdx.trimEnd()}\n\n${block}`
    }
    return `${apiMdx.slice(0, firstHeading + 1)}${block}${apiMdx.slice(firstHeading + 1)}`
}

const operations = collectOperations(bffContract)
const namespaces = new Map<string, ApiOperation[]>()
for (const operation of operations) {
    const namespace = operation.name.split('.')[0] as string
    const bucket = namespaces.get(namespace)
    if (bucket === undefined) namespaces.set(namespace, [operation])
    else bucket.push(operation)
}
const sortedNamespaces = [...namespaces.entries()].sort(([a], [b]) =>
    a.localeCompare(b)
)

const files: { readonly path: string; readonly content: string }[] = []
sortedNamespaces.forEach(([namespace, items], index) => {
    files.push({
        path: join(apiDir, `${namespace}.mdx`),
        content: renderNamespacePage(namespace, items, index + 1),
    })
})
files.push({
    path: join(apiDir, 'meta.json'),
    content: `${JSON.stringify(
        {
            title: 'API namespaces',
            pages: sortedNamespaces.map(([namespace]) => namespace),
        },
        null,
        4
    )}\n`,
})

const referenceMetaPath = join(referenceDir, 'meta.json')
let referenceMeta: { title?: string; pages?: string[] } = {}
try {
    referenceMeta = JSON.parse(await readFile(referenceMetaPath, 'utf8')) as {
        title?: string
        pages?: string[]
    }
} catch {
    referenceMeta = {}
}
const referencePages = referenceMeta.pages ?? []
if (!referencePages.includes('api')) referencePages.unshift('api')
files.push({
    path: referenceMetaPath,
    content: `${JSON.stringify(
        { title: referenceMeta.title ?? 'Reference', pages: referencePages },
        null,
        4
    )}\n`,
})

const apiMdxPath = join(referenceDir, 'api.mdx')
let apiMdx: string
try {
    apiMdx = await readFile(apiMdxPath, 'utf8')
} catch {
    process.stderr.write(
        'generate-reference: apps/doc/content/docs/reference/api.mdx is missing; run `bun --cwd packages/sdk run docs:api` first.\n'
    )
    process.exit(1)
}
const linkedApiMdx = withNamespaceLinks(
    apiMdx,
    sortedNamespaces.map(
        ([namespace, items]) => [namespace, items.length] as const
    )
)
files.push({ path: apiMdxPath, content: linkedApiMdx })

const expectedPages = new Set(
    sortedNamespaces.map(([namespace]) => `${namespace}.mdx`)
)
const stalePages: string[] = []
if (existsSync(apiDir)) {
    for (const entry of await readdir(apiDir)) {
        if (entry.endsWith('.mdx') && !expectedPages.has(entry)) {
            stalePages.push(join(apiDir, entry))
        }
    }
}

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
                `generate-reference: ${file.path} is out of date; run \`bun apps/doc/scripts/generate-reference.ts\`.\n`
            )
        }
        continue
    }
    await mkdir(dirname(file.path), { recursive: true })
    await writeFile(file.path, file.content, 'utf8')
    process.stdout.write(`Wrote ${file.path}\n`)
}
for (const stalePage of stalePages) {
    if (check) {
        stale = true
        process.stderr.write(
            `generate-reference: ${stalePage} is no longer a namespace page; re-running the generator removes it.\n`
        )
    } else {
        await rm(stalePage)
        process.stdout.write(`Removed ${stalePage}\n`)
    }
}

if (check && stale) {
    process.exitCode = 1
} else if (!check) {
    process.stdout.write(
        `generate-reference: source=walker(bffContract via collectOperations), ${String(operations.length)} operations, ${String(sortedNamespaces.length)} namespaces.\n`
    )
}
