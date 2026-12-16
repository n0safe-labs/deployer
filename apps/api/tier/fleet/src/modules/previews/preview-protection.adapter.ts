/**
 * G09 — persisted preview protection binding adapter.
 *
 * Resolves a real persisted `preview_protection_bindings` row together with its
 * enabled Traefik middleware definition, validates the middleware config with the
 * capabilities catalog, and attaches the middleware name to the preview route in
 * `traefik_domain_routes.middleware`. A route that cannot carry the auth
 * middleware is a refusal, never a fake "protected" state.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

import { and, eq } from 'drizzle-orm'

import {
    isMiddlewareKind,
    renderMiddleware,
    validateMiddleware,
} from '@deployer/capabilities'
import {
    previewAccessStates,
    previewProtectionBindings,
    pullRequestPreviews,
    type PreviewProtectionBindingMode,
    type PreviewProtectionBindingRow,
    type PullRequestPreviewRow,
} from '@deployer/schema/global/platform/preview-environment'
import { services } from '@deployer/schema/global/project/deployment'
import { groups } from '@deployer/schema/global/project/group'
import {
    middlewareDefinitions,
    type MiddlewareDefinitionRow,
} from '@deployer/schema/global/traefik/ingress'
import {
    traefikDomainRoutes,
    traefikServiceConfigs,
} from '@deployer/schema/service/fleet/index'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'

export type PreviewProtectionEnforcement =
    | {
          readonly decision: 'allow'
          readonly status: 'active'
          readonly enforced: true
          readonly reason: null
          readonly authProviderRef: string | null
          readonly middlewareRef: string
          readonly routerRef: string
          readonly tokenHash: string | null
      }
    | {
          readonly decision: 'allow'
          readonly status: 'pending'
          readonly enforced: false
          readonly reason: null
          readonly authProviderRef: string | null
          readonly middlewareRef: string
          readonly routerRef: string
          readonly tokenHash: string | null
      }
    | {
          readonly decision: 'refuse'
          readonly status: 'refused'
          readonly enforced: false
          readonly reason: string
          readonly authProviderRef: string | null
          readonly middlewareRef: string | null
          readonly routerRef: null
          readonly tokenHash: null
      }

type PreviewProtectionRefusal = Extract<
    PreviewProtectionEnforcement,
    { readonly decision: 'refuse' }
>

export type PreviewMiddlewareValidation =
    | {
          readonly ok: true
          readonly name: string
          readonly config: Record<string, unknown>
      }
    | { readonly ok: false; readonly code: string; readonly reason: string }

export const PREVIEW_PROTECTION_TOKEN_BYTES = 32

/** Only the SHA-256 hash of a preview token is ever persisted or compared. */
export function hashPreviewProtectionToken(token: string): string {
    return createHash('sha256').update(token).digest('hex')
}

/** Generate a random token and return only its hash (plaintext is discarded). */
export function generatePreviewProtectionTokenHash(): string {
    return hashPreviewProtectionToken(
        randomBytes(PREVIEW_PROTECTION_TOKEN_BYTES).toString('base64url')
    )
}

export function verifyPreviewProtectionToken(
    token: string,
    storedHash: string
): boolean {
    if (storedHash.length === 0) return false
    const actual = Buffer.from(hashPreviewProtectionToken(token), 'hex')
    const expected = Buffer.from(storedHash, 'hex')
    return (
        actual.length === expected.length && timingSafeEqual(actual, expected)
    )
}

/** Typed refusal reason naming both missing dependencies (auth provider + Traefik). */
export function previewProtectionRefusalReason(
    mode: PreviewProtectionBindingMode | 'none'
): string | null {
    switch (mode) {
        case 'none':
            return null
        case 'sign-in':
            return "preview protection 'sign-in' requires an auth-provider binding and preview route auth middleware (Traefik); not available, so the preview was refused"
        case 'token':
            return "preview protection 'token' requires an auth-provider token binding (token hash) and preview route auth middleware (Traefik); not available, so the preview was refused"
    }
}

function refusal(
    mode: PreviewProtectionBindingMode,
    code: string,
    detail: string,
    binding?: PreviewProtectionBindingRow | null,
    middlewareName?: string | null
): PreviewProtectionRefusal {
    return {
        decision: 'refuse',
        status: 'refused',
        enforced: false,
        reason: `preview protection '${mode}' refused (${code}): ${detail}; requires a persisted auth-provider binding and Traefik preview-route auth middleware`,
        authProviderRef: binding?.authProviderRef ?? null,
        middlewareRef: middlewareName ?? binding?.middlewareName ?? null,
        routerRef: null,
        tokenHash: null,
    }
}

/** Validate a middleware definition for a protection mode (pure). */
export function validatePreviewProtectionMiddleware(
    definition: Pick<
        MiddlewareDefinitionRow,
        'name' | 'kind' | 'config' | 'enabled'
    >,
    mode: PreviewProtectionBindingMode
): PreviewMiddlewareValidation {
    if (!definition.enabled) {
        return {
            ok: false,
            code: 'middleware_disabled',
            reason: `Traefik middleware '${definition.name}' is disabled`,
        }
    }
    if (!isMiddlewareKind(definition.kind)) {
        return {
            ok: false,
            code: 'middleware_unknown_kind',
            reason: `Traefik middleware '${definition.name}' has unknown kind '${definition.kind}'`,
        }
    }
    const allowedKinds: readonly string[] =
        mode === 'sign-in' ? ['forwardAuth'] : ['basicAuth', 'forwardAuth']
    if (!allowedKinds.includes(definition.kind)) {
        return {
            ok: false,
            code: 'middleware_wrong_provider',
            reason: `Traefik middleware '${definition.name}' has kind '${definition.kind}', but '${mode}' requires ${allowedKinds.join(' or ')}`,
        }
    }
    const issues = validateMiddleware(definition.kind, definition.config)
    if (issues.length > 0) {
        return {
            ok: false,
            code: 'middleware_invalid',
            reason: `Traefik middleware '${definition.name}' is invalid: ${issues
                .map((issue) => `${issue.path || '<root>'}: ${issue.message}`)
                .join('; ')}`,
        }
    }
    const rendered = renderMiddleware(definition.kind, definition.config)
    if (rendered === null) {
        return {
            ok: false,
            code: 'middleware_unrenderable',
            reason: `Traefik middleware '${definition.name}' could not be rendered`,
        }
    }
    const config =
        rendered[definition.kind] !== undefined &&
        typeof rendered[definition.kind] === 'object' &&
        rendered[definition.kind] !== null
            ? (rendered[definition.kind] as Record<string, unknown>)
            : definition.config
    return { ok: true, name: definition.name, config }
}

/** True when `definition` is scoped to the service or one of its ancestor groups. */
export async function middlewareDefinitionBelongsToService(
    db: GlobalDatabase,
    definition: Pick<
        MiddlewareDefinitionRow,
        'scopeKind' | 'groupId' | 'serviceId'
    >,
    service: {
        readonly id: string
        readonly projectId: string
        readonly groupId: string | null
    }
): Promise<boolean> {
    if (definition.scopeKind === 'global') return true
    if (definition.scopeKind === 'service') {
        return definition.serviceId === service.id
    }
    if (definition.scopeKind !== 'group' || definition.groupId === null) {
        return false
    }
    let current: string | null = service.groupId
    const seen = new Set<string>()
    while (current !== null && !seen.has(current) && seen.size < 32) {
        seen.add(current)
        if (current === definition.groupId) return true
        const [row] = await db
            .select({
                id: groups.id,
                parentId: groups.parentId,
                projectId: groups.projectId,
            })
            .from(groups)
            .where(eq(groups.id, current))
            .limit(1)
        if (row === undefined) break
        current = row.parentId
    }
    return false
}

export async function findServiceForProtectionBinding(
    db: GlobalDatabase,
    serviceId: string
): Promise<{
    id: string
    projectId: string
    groupId: string | null
} | null> {
    const [row] = await db
        .select({
            id: services.id,
            projectId: services.projectId,
            groupId: services.groupId,
        })
        .from(services)
        .where(eq(services.id, serviceId))
        .limit(1)
    return row ?? null
}

function hostFromPreview(
    preview: Pick<PullRequestPreviewRow, 'previewDomain' | 'previewUrl'>
): string | null {
    const direct = preview.previewDomain?.trim()
    if (direct !== undefined && direct.length > 0) {
        const hostRule = /^Host\(`([^`]+)`\)$/.exec(direct)
        if (hostRule !== null) return hostRule[1] ?? null
        if (direct.includes('://')) {
            try {
                return new URL(direct).hostname
            } catch {
                return null
            }
        }
        return direct.split('/')[0]?.split(':')[0] ?? null
    }
    if (preview.previewUrl !== null) {
        try {
            return new URL(preview.previewUrl).hostname
        } catch {
            return null
        }
    }
    return null
}

function routeHost(hostRule: string): string | null {
    const trimmed = hostRule.trim()
    const match = /^Host\(`(.+)`\)$/.exec(trimmed)
    if (match?.[1] !== undefined) return match[1].toLowerCase()
    const alt = /^Host\("(.+)"\)$/.exec(trimmed)
    return alt?.[1]?.toLowerCase() ?? null
}

/** Merge the auth middleware name into an existing route middleware JSON value. */
export function attachMiddlewareToRouteValue(
    existing: unknown,
    middlewareName: string
): string[] {
    const current: string[] = Array.isArray(existing)
        ? existing.filter((entry): entry is string => typeof entry === 'string')
        : typeof existing === 'string' && existing.length > 0
          ? [existing]
          : []
    return [...new Set([...current, middlewareName])]
}

type UsableBindingResolution =
    | {
          readonly ok: true
          readonly binding: PreviewProtectionBindingRow
          readonly definition: MiddlewareDefinitionRow
      }
    | { readonly ok: false; readonly refusal: PreviewProtectionRefusal }

async function resolveUsableProtectionBinding(
    db: GlobalDatabase,
    input: {
        readonly mode: PreviewProtectionBindingMode
        readonly serviceId: string
        readonly projectId: string
    }
): Promise<UsableBindingResolution> {
    const { mode, serviceId, projectId } = input
    const [binding] = await db
        .select()
        .from(previewProtectionBindings)
        .where(
            and(
                eq(previewProtectionBindings.serviceId, serviceId),
                eq(previewProtectionBindings.mode, mode)
            )
        )
        .limit(1)
    if (binding === undefined) {
        return {
            ok: false,
            refusal: refusal(
                mode,
                'binding_missing',
                `no persisted '${mode}' protection binding exists for service '${serviceId}'`
            ),
        }
    }
    if (binding.projectId !== projectId) {
        return {
            ok: false,
            refusal: refusal(
                mode,
                'binding_cross_tenant',
                'the persisted binding belongs to another project and cannot be used for this preview',
                binding
            ),
        }
    }
    if (!binding.enabled) {
        return {
            ok: false,
            refusal: refusal(
                mode,
                'binding_disabled',
                `the persisted '${mode}' binding '${binding.id}' is disabled`,
                binding
            ),
        }
    }
    if (mode === 'sign-in' && (binding.authProviderRef ?? '').trim() === '') {
        return {
            ok: false,
            refusal: refusal(
                mode,
                'auth_provider_missing',
                'the binding has no auth-provider reference',
                binding
            ),
        }
    }
    if (mode === 'token') {
        if (binding.tokenHash === null || binding.tokenHash.length === 0) {
            return {
                ok: false,
                refusal: refusal(
                    mode,
                    'token_hash_missing',
                    'the token binding has no stored token hash',
                    binding
                ),
            }
        }
        if (binding.tokenStatus !== 'active') {
            return {
                ok: false,
                refusal: refusal(
                    mode,
                    'token_revoked',
                    `the token binding status is '${binding.tokenStatus}'`,
                    binding
                ),
            }
        }
    }
    if (binding.middlewareDefinitionId === null) {
        return {
            ok: false,
            refusal: refusal(
                mode,
                'middleware_missing',
                'the binding has no Traefik middleware definition',
                binding
            ),
        }
    }
    const [definition] = await db
        .select()
        .from(middlewareDefinitions)
        .where(eq(middlewareDefinitions.id, binding.middlewareDefinitionId))
        .limit(1)
    if (definition === undefined) {
        return {
            ok: false,
            refusal: refusal(
                mode,
                'middleware_missing',
                `Traefik middleware definition '${binding.middlewareDefinitionId}' was not found`,
                binding
            ),
        }
    }
    const validation = validatePreviewProtectionMiddleware(definition, mode)
    if (!validation.ok) {
        return {
            ok: false,
            refusal: refusal(
                mode,
                validation.code,
                validation.reason,
                binding,
                definition.name
            ),
        }
    }
    if (definition.name !== binding.middlewareName) {
        return {
            ok: false,
            refusal: refusal(
                mode,
                'middleware_name_mismatch',
                `the bound middleware '${binding.middlewareName}' no longer matches definition '${definition.name}'`,
                binding,
                definition.name
            ),
        }
    }
    return { ok: true, binding, definition }
}

async function attachRouteMiddleware(
    db: GlobalDatabase,
    input: {
        readonly serviceId: string
        readonly host: string
        readonly middlewareName: string
        readonly mode: PreviewProtectionBindingMode
        readonly binding: PreviewProtectionBindingRow
    }
): Promise<
    | { readonly ok: true; readonly routeId: string }
    | { readonly ok: false; readonly refusal: PreviewProtectionRefusal }
> {
    const [config] = await db
        .select({ id: traefikServiceConfigs.id })
        .from(traefikServiceConfigs)
        .where(eq(traefikServiceConfigs.serviceId, input.serviceId))
        .limit(1)
    if (config === undefined) {
        return {
            ok: false,
            refusal: refusal(
                input.mode,
                'traefik_route_config_missing',
                `service '${input.serviceId}' has no Traefik route config for host '${input.host}'`,
                input.binding,
                input.middlewareName
            ),
        }
    }
    const routes = await db
        .select()
        .from(traefikDomainRoutes)
        .where(eq(traefikDomainRoutes.configId, config.id))
    const route = routes.find(
        (candidate) =>
            routeHost(candidate.hostRule) === input.host.toLowerCase()
    )
    if (route === undefined) {
        return {
            ok: false,
            refusal: refusal(
                input.mode,
                'traefik_preview_route_missing',
                `no Traefik preview route exists for host '${input.host}'`,
                input.binding,
                input.middlewareName
            ),
        }
    }
    const middleware = attachMiddlewareToRouteValue(
        route.middleware,
        input.middlewareName
    )
    await db
        .update(traefikDomainRoutes)
        .set({ middleware, updatedAt: new Date() })
        .where(eq(traefikDomainRoutes.id, route.id))
    return { ok: true, routeId: route.id }
}

/**
 * Resolve and enforce the persisted binding for one preview. When the preview
 * route already exists, the middleware is attached to that route and the result
 * is `active`/`enforced`; before provisioning (no host yet) a valid binding is
 * `pending`, never falsely active. Any missing/invalid binding or route binding
 * is a typed refusal.
 */
export async function enforcePreviewProtection(
    db: GlobalDatabase,
    input: {
        readonly mode: PreviewProtectionBindingMode
        readonly preview: PullRequestPreviewRow
    }
): Promise<PreviewProtectionEnforcement> {
    const { mode, preview } = input
    const resolved = await resolveUsableProtectionBinding(db, {
        mode,
        serviceId: preview.serviceId,
        projectId: preview.projectId,
    })
    if (!resolved.ok) return resolved.refusal
    const { binding, definition } = resolved

    const [service] = await db
        .select({
            id: services.id,
            projectId: services.projectId,
            groupId: services.groupId,
        })
        .from(services)
        .where(eq(services.id, preview.serviceId))
        .limit(1)
    if (service !== undefined && service.projectId !== preview.projectId) {
        return refusal(
            mode,
            'binding_cross_tenant',
            'the preview service belongs to another project',
            binding,
            definition.name
        )
    }
    if (
        service !== undefined &&
        !(await middlewareDefinitionBelongsToService(db, definition, service))
    ) {
        return refusal(
            mode,
            'middleware_scope_mismatch',
            `Traefik middleware '${definition.name}' is scoped outside this service`,
            binding,
            definition.name
        )
    }

    const host = hostFromPreview(preview)
    if (host === null) {
        // Admission runs before route provisioning. The binding is valid, but
        // there is no route yet to carry the middleware, so the state is pending.
        return {
            decision: 'allow',
            status: 'pending',
            enforced: false,
            reason: null,
            authProviderRef: binding.authProviderRef,
            middlewareRef: definition.name,
            routerRef: binding.routerName,
            tokenHash: mode === 'token' ? binding.tokenHash : null,
        }
    }

    const attached = await attachRouteMiddleware(db, {
        serviceId: preview.serviceId,
        host,
        middlewareName: definition.name,
        mode,
        binding,
    })
    if (!attached.ok) return attached.refusal

    return {
        decision: 'allow',
        status: 'active',
        enforced: true,
        reason: null,
        authProviderRef: binding.authProviderRef,
        middlewareRef: definition.name,
        routerRef: attached.routeId,
        tokenHash: mode === 'token' ? binding.tokenHash : null,
    }
}

/**
 * Provisioning hook: attach the persisted auth middleware to the preview route
 * once `addPreviewRoute` has created it, and flip the recorded access state from
 * pending to active. Refusals are typed so provisioning can mark the preview failed.
 */
export async function bindPreviewProtectionRoute(
    db: GlobalDatabase,
    input: {
        readonly serviceId: string
        readonly host: string
        readonly mode: PreviewProtectionBindingMode | 'none'
        readonly previewName?: string
    }
): Promise<
    | {
          readonly bound: true
          readonly middlewareRef: string | null
          readonly routerRef: string | null
      }
    | { readonly bound: false; readonly reason: string }
> {
    if (input.mode === 'none') {
        return { bound: true, middlewareRef: null, routerRef: null }
    }
    const [service] = await db
        .select({
            id: services.id,
            projectId: services.projectId,
            groupId: services.groupId,
        })
        .from(services)
        .where(eq(services.id, input.serviceId))
        .limit(1)
    if (service === undefined) {
        return {
            bound: false,
            reason: `service '${input.serviceId}' was not found`,
        }
    }
    const resolved = await resolveUsableProtectionBinding(db, {
        mode: input.mode,
        serviceId: input.serviceId,
        projectId: service.projectId,
    })
    if (!resolved.ok) return { bound: false, reason: resolved.refusal.reason }
    const { binding, definition } = resolved
    if (
        !(await middlewareDefinitionBelongsToService(db, definition, service))
    ) {
        return {
            bound: false,
            reason: `Traefik middleware '${definition.name}' is scoped outside this service`,
        }
    }
    const attached = await attachRouteMiddleware(db, {
        serviceId: input.serviceId,
        host: input.host,
        middlewareName: definition.name,
        mode: input.mode,
        binding,
    })
    if (!attached.ok) return { bound: false, reason: attached.refusal.reason }
    if (input.previewName !== undefined) {
        const [preview] = await db
            .select({ id: pullRequestPreviews.id })
            .from(pullRequestPreviews)
            .where(
                and(
                    eq(pullRequestPreviews.serviceId, input.serviceId),
                    eq(pullRequestPreviews.previewName, input.previewName)
                )
            )
            .limit(1)
        if (preview !== undefined) {
            await db
                .update(previewAccessStates)
                .set({
                    mode: input.mode,
                    status: 'active',
                    enforced: true,
                    reason: null,
                    tokenHash:
                        input.mode === 'token' ? binding.tokenHash : null,
                    authProviderRef: binding.authProviderRef,
                    middlewareRef: definition.name,
                    routerRef: attached.routeId,
                    updatedAt: new Date(),
                })
                .where(eq(previewAccessStates.previewId, preview.id))
        }
    }
    return {
        bound: true,
        middlewareRef: definition.name,
        routerRef: attached.routeId,
    }
}
