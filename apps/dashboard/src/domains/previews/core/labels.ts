import type { Access, EnvironmentKind, EnvRef, NamespaceBy } from './types'

/** Plain words for the model's enums. */

export const ACCESSES: readonly Access[] = [
    'read-only',
    'read-write',
    'namespaced',
]

export const NAMESPACE_LABEL: Record<NamespaceBy, string> = {
    schema: 'A schema',
    database: 'A database',
    prefix: 'A key prefix',
    topic: 'A topic',
    'bucket-prefix': 'A bucket prefix',
    tenant: 'A tenant',
}

export const NAMESPACES: readonly NamespaceBy[] = [
    'schema',
    'database',
    'prefix',
    'topic',
    'bucket-prefix',
    'tenant',
]

export const KIND_LABEL: Record<EnvironmentKind, string> = {
    production: 'Production',
    staging: 'Staging',
    development: 'Development',
    custom: 'Custom',
}

export const SHARED_KINDS: readonly EnvironmentKind[] = [
    'production',
    'staging',
    'development',
]

export function envName(environments: readonly EnvRef[], id: string): string {
    return environments.find((env) => env.id === id)?.name ?? id
}
