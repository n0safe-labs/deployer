import {
    SERVICE_DOOR_PROCEDURE_METADATA,
    type ServiceDoorProcedureMetadata,
} from './service-door'

/**
 * A boot-time security refusal for the service door. It is a plain Error (not a domain error): it is thrown while the
 * agent is starting, before a socket accepts a call, so the process exits with the reason instead of serving.
 */
export class ServiceDoorSecurityError extends Error {
    readonly code = 'SERVICE_DOOR_SECURITY_REFUSED'
    constructor(readonly reason: string) {
        super(reason)
        this.name = 'ServiceDoorSecurityError'
    }
}

/** The exact public projection `node.statePublic` is allowed to expose. */
export const NODE_STATE_PUBLIC_FIELDS = Object.freeze([
    'agentId',
    'configured',
    'nodeId',
    'setupState',
    'strategy',
] as const)

const SECRET_EXACT_KEYS = new Set([
    'platformsecret',
    'platformsecretprevious',
    'platformsecretupdatedat',
    'databaseurl',
    'peerservicetoken',
    'peerservicetokenexpiresat',
    'jointoken',
    'swarmconfig',
    'privatekey',
    'apikey',
    'accesskey',
    'secretkey',
    'clientsecret',
    'encryptionkey',
    'signingsecret',
])

const SECRET_WORDS = new Set([
    'secret',
    'token',
    'password',
    'passwd',
    'credential',
    'credentials',
])

type UnknownRecord = Record<string, unknown>

const isRecord = (value: unknown): value is UnknownRecord =>
    typeof value === 'object' && value !== null

function wordsOf(key: string): string[] {
    return key
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((word) => word.length > 0)
}

function normalizedKey(key: string): string {
    return key.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/** Whether one output-schema field path names a secret-bearing (or control-policy) field. */
export function secretFieldViolation(path: readonly string[]): string | null {
    for (const segment of path) {
        const lower = segment.toLowerCase()
        if (
            lower === 'edge' ||
            lower.startsWith('edge.') ||
            lower === 'sealed-secret' ||
            lower.startsWith('sealed-secret.') ||
            lower.includes('sealed-secret') ||
            lower.includes('sealed_secret')
        ) {
            return segment
        }
        const compact = normalizedKey(segment)
        if (SECRET_EXACT_KEYS.has(compact)) return segment
        if (wordsOf(segment).some((word) => SECRET_WORDS.has(word))) {
            return segment
        }
    }
    return null
}

function schemaDef(schema: unknown): UnknownRecord | null {
    if (!isRecord(schema)) return null
    const zod = Reflect.get(schema, '_zod')
    if (isRecord(zod) && isRecord(zod.def)) return zod.def
    const legacy = Reflect.get(schema, '_def')
    if (isRecord(legacy)) return legacy
    return null
}

function collectSchemaFields(
    schema: unknown,
    prefix: readonly string[],
    out: string[][],
    seen: Set<unknown>
): void {
    if (!isRecord(schema) || seen.has(schema)) return
    seen.add(schema)
    const def = schemaDef(schema)
    if (def === null) return
    const type = typeof def.type === 'string' ? def.type : ''
    const typeName =
        typeof def.typeName === 'string' ? def.typeName.toLowerCase() : ''
    const kind = type !== '' ? type.toLowerCase() : typeName

    const recurse = (child: unknown, path: readonly string[] = prefix) => {
        collectSchemaFields(child, path, out, seen)
    }

    if (kind === 'object') {
        const shape = def.shape
        const resolved =
            typeof shape === 'function'
                ? (() => {
                      try {
                          return (shape as () => unknown)()
                      } catch {
                          return undefined
                      }
                  })()
                : shape
        if (isRecord(resolved)) {
            for (const [key, child] of Object.entries(resolved)) {
                const path = [...prefix, key]
                out.push(path)
                recurse(child, path)
            }
        }
        return
    }
    if (kind === 'array') {
        recurse(def.element ?? def.type)
        return
    }
    if (kind === 'record' || kind === 'map' || kind === 'set') {
        recurse(def.valueType ?? def.value)
        return
    }
    if (kind === 'tuple') {
        const items = def.items
        if (Array.isArray(items)) for (const item of items) recurse(item)
        return
    }
    if (kind === 'union' || kind === 'discriminatedunion') {
        const options = def.options
        if (Array.isArray(options))
            for (const option of options) recurse(option)
        if (kind === 'discriminatedunion') {
            const mapping = def.options
            if (isRecord(mapping)) {
                for (const option of Object.values(mapping)) recurse(option)
            }
        }
        return
    }
    if (kind === 'intersection') {
        recurse(def.left)
        recurse(def.right)
        return
    }
    if (kind === 'pipe' || kind === 'transform') {
        recurse(def.in ?? def.input)
        recurse(def.out ?? def.output)
        return
    }
    if (kind === 'lazy') {
        const getter = def.getter
        if (typeof getter === 'function') {
            try {
                recurse((getter as () => unknown)())
            } catch {
                // A lazy schema that cannot be resolved is not introspectable; the metadata declaration still gates it.
            }
        }
        return
    }
    // Wrappers: optional, nullable, default, prefault, readonly, catch, nonoptional, promise, brand.
    if ('innerType' in def) {
        recurse(def.innerType)
        return
    }
    if ('type' in def && isRecord(def.type)) recurse(def.type)
}

function outputSchemasOf(node: unknown, depth = 0): unknown[] {
    if (!isRecord(node) || depth > 6) return []
    const orpc = Reflect.get(node, '~orpc')
    if (isRecord(orpc)) {
        const schemas: unknown[] = []
        const outputSchemas = Reflect.get(orpc, 'outputSchemas')
        if (Array.isArray(outputSchemas)) {
            for (const schema of outputSchemas) {
                if (schema !== undefined) schemas.push(schema)
            }
        }
        const output = Reflect.get(orpc, 'output')
        if (output !== undefined) schemas.push(output)
        return schemas
    }
    const schemas: unknown[] = []
    for (const [key, child] of Object.entries(node)) {
        if (key.startsWith('~')) continue
        if (isRecord(child)) schemas.push(...outputSchemasOf(child, depth + 1))
    }
    return schemas
}

export function contractOutputFields(
    contract: unknown,
    id: string
): readonly (readonly string[])[] {
    if (!isRecord(contract)) return []
    const separator = id.indexOf('.')
    if (separator === -1) return []
    const group = contract[id.slice(0, separator)]
    const proc = isRecord(group) ? group[id.slice(separator + 1)] : undefined
    if (proc === undefined) return []
    const paths: string[][] = []
    for (const schema of outputSchemasOf(proc)) {
        collectSchemaFields(schema, [], paths, new Set())
    }
    return paths
}

/**
 * Structural P0-1 gate: every service-door id must be declared `secretFree: true`, its contract output schemas must not
 * expose secret-like fields, and the public node projection must contain exactly its five public fields.
 *
 * Throws `ServiceDoorSecurityError`; called before the transport resolves/binds its routers.
 */
export function assertServiceDoorSecretFree(options: {
    readonly contract: unknown
    readonly serviceProcedures: readonly string[] | undefined
    readonly metadata?: Readonly<Record<string, ServiceDoorProcedureMetadata>>
}): void {
    const metadata = options.metadata ?? SERVICE_DOOR_PROCEDURE_METADATA
    if (options.serviceProcedures === undefined) {
        throw new ServiceDoorSecurityError(
            'The service door must declare an explicit serviceProcedures allowlist: an omitted allowlist serves the full local router to every service'
        )
    }
    const seen = new Set<string>()
    for (const id of options.serviceProcedures) {
        if (seen.has(id)) {
            throw new ServiceDoorSecurityError(
                `The service door allowlist declares ${id} twice`
            )
        }
        seen.add(id)
        if (metadata[id]?.secretFree !== true) {
            throw new ServiceDoorSecurityError(
                `Service-door procedure ${id} has no frozen secretFree: true classification`
            )
        }
        const separator = id.indexOf('.')
        if (separator === -1) {
            throw new ServiceDoorSecurityError(
                `Service-door procedure id ${id} is not a group.key id`
            )
        }
        const contract = options.contract
        if (!isRecord(contract)) {
            throw new ServiceDoorSecurityError(
                'The transport contract is not introspectable for the service-door security assertion'
            )
        }
        const group = contract[id.slice(0, separator)]
        const proc = isRecord(group)
            ? group[id.slice(separator + 1)]
            : undefined
        if (proc === undefined) {
            throw new ServiceDoorSecurityError(
                `Service-door procedure ${id} is not declared by the transport contract`
            )
        }
        const fields = contractOutputFields(options.contract, id)
        for (const path of fields) {
            const violation = secretFieldViolation(path)
            if (violation !== null) {
                throw new ServiceDoorSecurityError(
                    `Service-door procedure ${id} exposes secret-like output field ${path.join('.')} (${violation})`
                )
            }
        }
        if (id === 'node.statePublic') {
            const topLevel = new Set(
                fields
                    .filter((path) => path.length === 1)
                    .map((path) => path[0] ?? '')
            )
            const expected = new Set<string>(NODE_STATE_PUBLIC_FIELDS)
            const extra = [...topLevel].filter((key) => !expected.has(key))
            const missing = [...expected].filter((key) => !topLevel.has(key))
            if (extra.length > 0 || missing.length > 0) {
                throw new ServiceDoorSecurityError(
                    `node.statePublic must expose exactly ${[...expected].join(', ')}: extra=[${extra.join(', ')}] missing=[${missing.join(', ')}]`
                )
            }
        }
    }
}
