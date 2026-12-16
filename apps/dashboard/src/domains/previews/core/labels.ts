import type {
    Access,
    EnvironmentKind,
    EnvRef,
    NamespaceBy,
    SecretClassification,
    SecretInheritancePolicy,
} from './types'

/** Plain words for the model's enums. */

export const SECRET_CLASSIFICATIONS: readonly SecretClassification[] = [
    'secret',
    'non-secret',
    'sealed',
]

export const SECRET_CLASSIFICATION_LABEL: Record<SecretClassification, string> =
    {
        secret: 'Secret',
        'non-secret': 'Non-secret',
        sealed: 'Sealed reference',
    }

export function secretInheritanceLabel(
    inheritance: SecretInheritancePolicy
): string {
    switch (inheritance.mode) {
        case 'none':
            return 'No baseline inheritance'
        case 'allow-list':
            return inheritance.allowKeys.length === 0
                ? 'Allow-list (no keys yet)'
                : `Allow-list: ${inheritance.allowKeys.join(', ')}`
        case 'all':
            return 'Inherit all baseline values'
    }
}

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
