import { Badge } from '@deployer/ui/dashboard'

/**
 * The `projectVariable.secretReference` shape (BFF contracts,
 * `projectVariableSchema.secretReference`): a whole-value `${{secrets.NAME}}`
 * pointer on a fixed row, what it resolves to in the project's declarative
 * secret registry, and the rule governing who may read the reference.
 * `canRead` is optional: the BFF read does not thread a caller identity into
 * the variables read, so it is absent there rather than invented.
 */
export interface SecretReference {
    name: string
    resolvesTo: {
        environmentId: string
        environmentName: string | null
        variableKey: string
    } | null
    readRule: 'project-read'
    canRead?: boolean
}

/**
 * One secret-reference variable, shown as a reference — never as the bound
 * value, which no read returns. The stored row holds only the pointer; the
 * plaintext is substituted at deploy time on the runtime side.
 *
 * Mounted by the variables view on rows whose `secretReference` is present,
 * e.g. in the value cell:
 *
 *     row.secretReference ? (
 *         <SecretReferenceBadge reference={row.secretReference} />
 *     ) : ( ...existing value rendering... )
 */
export function SecretReferenceBadge({
    reference,
}: {
    reference: SecretReference
}) {
    const target =
        reference.resolvesTo === null
            ? 'secret not found'
            : `resolves to ${
                  reference.resolvesTo.environmentName ??
                  reference.resolvesTo.environmentId
              } / ${reference.resolvesTo.variableKey}`
    const readRule = 'Anyone with read access to this project'
    return (
        <span
            className="flex flex-wrap items-center gap-2"
            title={`${target} · ${readRule} may read this reference. The value itself is never shown.`}
        >
            <code className="font-mono text-sm">
                {'${{secrets.' + reference.name + '}}'}
            </code>
            <Badge>Secret reference</Badge>
            <span className="text-muted-foreground text-xs">
                {target} · {readRule}
            </span>
        </span>
    )
}
