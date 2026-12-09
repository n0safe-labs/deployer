import {
    MIDDLEWARE_KINDS,
    isServiceMiddleware,
    renderMiddleware,
    renderServiceTransport,
    validateMiddleware,
    type MiddlewareIssue,
    type MiddlewareKindId,
} from './middleware'
import {
    resolveMiddlewareValue,
    type MiddlewareValueView,
} from './middleware-values'

/**
 * Definitions + values → the config every consumer renders.
 *
 * The preview the console shows and the document the compiler publishes must be the same
 * computation, so this is the one function both call. It answers three questions per definition:
 * what is the effective config, where did each key come from, and why is it refused (if it is).
 *
 * Scope rule: a definition is resolved at ITS OWN scope. A global definition reads only global
 * values; a group definition reads global + its own group; a service definition reads global + the
 * service's group (when the caller knows it) + the service. A value more specific than its
 * definition therefore never silently applies to a shared middleware: create a scoped definition
 * instead, and the list shows two rows rather than one row with invisible behaviour.
 */
export type ScopedMiddlewareDefinitionView = {
    readonly id: string
    readonly name: string
    readonly kind: string
    readonly config: Record<string, unknown>
    readonly enabled: boolean
    readonly scopeKind: 'global' | 'group' | 'service'
    readonly groupId?: string | null
    readonly serviceId?: string | null
}

export type MiddlewarePreviewScope = {
    /** The group of the service being previewed, when the caller knows it. */
    readonly groupId?: string | null
    readonly serviceId?: string | null
    readonly envKind: string
}

export type MiddlewarePreviewItem = {
    readonly definitionId: string
    readonly name: string
    readonly kind: MiddlewareKindId
    readonly enabled: boolean
    readonly config: Record<string, unknown>
    readonly sources: Record<string, string>
    readonly enforced: readonly string[]
    readonly suppressed: readonly {
        readonly key: string
        readonly valueId: string
        readonly by: string
    }[]
    /** The Traefik object, or null when the config is refused. */
    readonly rendered: Record<string, unknown> | null
    readonly issues: readonly MiddlewareIssue[]
}

export type MiddlewarePreviewIssue = {
    readonly definitionId: string
    readonly name: string
    readonly code: 'unknown-kind' | 'disabled' | 'invalid'
    readonly message: string
}

export type MiddlewarePreview = {
    readonly items: readonly MiddlewarePreviewItem[]
    readonly issues: readonly MiddlewarePreviewIssue[]
}

export function isMiddlewareKind(kind: string): kind is MiddlewareKindId {
    return Object.prototype.hasOwnProperty.call(MIDDLEWARE_KINDS, kind)
}

/** The value scope a definition resolves against: its own level, never a more specific one. */
function definitionScope(
    definition: ScopedMiddlewareDefinitionView,
    scope: MiddlewarePreviewScope
): { groupId?: string | null; serviceId?: string | null; envKind: string } {
    return {
        // A global definition reads global values only; that is what "shared" means.
        groupId:
            definition.scopeKind === 'group'
                ? definition.groupId
                : definition.scopeKind === 'service'
                  ? scope.groupId
                  : null,
        serviceId:
            definition.scopeKind === 'service' ? definition.serviceId : null,
        envKind: scope.envKind,
    }
}

export function previewMiddleware(
    definitions: readonly ScopedMiddlewareDefinitionView[],
    values: readonly MiddlewareValueView[],
    scope: MiddlewarePreviewScope
): MiddlewarePreview {
    const items: MiddlewarePreviewItem[] = []
    const issues: MiddlewarePreviewIssue[] = []

    for (const definition of definitions) {
        if (!definition.enabled) {
            issues.push({
                definitionId: definition.id,
                name: definition.name,
                code: 'disabled',
                message: `Middleware '${definition.name}' is disabled.`,
            })
            continue
        }
        if (!isMiddlewareKind(definition.kind)) {
            issues.push({
                definitionId: definition.id,
                name: definition.name,
                code: 'unknown-kind',
                message: `Middleware '${definition.name}' has unknown kind '${definition.kind}'.`,
            })
            continue
        }

        const resolved = resolveMiddlewareValue(
            definition.id,
            definition.config,
            values,
            definitionScope(definition, scope)
        )
        const itemIssues = validateMiddleware(definition.kind, resolved.config)
        if (itemIssues.length > 0) {
            issues.push({
                definitionId: definition.id,
                name: definition.name,
                code: 'invalid',
                message: `Middleware '${definition.name}' is invalid.`,
            })
        }

        items.push({
            definitionId: definition.id,
            name: definition.name,
            kind: definition.kind,
            enabled: true,
            config: resolved.config,
            sources: resolved.sources,
            enforced: resolved.enforced,
            suppressed: resolved.suppressed,
            rendered:
                itemIssues.length > 0
                    ? null
                    : isServiceMiddleware(definition.kind)
                      ? renderServiceTransport(
                            definition.kind,
                            resolved.config
                        )
                      : renderMiddleware(definition.kind, resolved.config),
            issues: itemIssues,
        })
    }

    return { items, issues }
}
