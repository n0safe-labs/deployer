import type { AttentionItem } from '@deployer/bff-contracts'

import { AuthDashboardDeployments } from '@/routes'


/**
 * Where each row's verb goes (wave-4/03 §3, D4).
 *
 * Three row kinds are still derived with a list URL in `href`
 * (`derive-attention-items.ts:132/152/192`). A verb that lands on an unfiltered
 * 100-row list does not complete the action, so the target is rebuilt from the
 * row's own identity here, and only the kinds whose `href` already names an
 * object (node, edge, mesh) keep the server's value.
 *
 * The sheets are the row's own route params, which is why they are a
 * discriminant rather than a URL: the caller writes `?approval=` through the
 * typed route instead of hand-building a query string.
 */
export type InboxAction =
    | { kind: 'sheet'; sheet: 'approval' | 'admission'; id: string; verb: string }
    | { kind: 'link'; href: string; verb: string }

const VERBS = {
    approval: 'Review',
    admission: 'Decide',
    deployment: 'Open runs',
    node: 'Open node',
    edge: 'Network',
    mesh: 'Network',
} as const

/** `prefix:<id>` → `<id>`; the contract documents the prefix per kind. */
function idOf(item: AttentionItem, prefix: string): string | null {
    const head = `${prefix}:`
    return item.id.startsWith(head) ? item.id.slice(head.length) : null
}

export function inboxAction(item: AttentionItem): InboxAction {
    const verb = VERBS[item.kind]

    if (item.kind === 'approval') {
        const id = idOf(item, 'approval')
        if (id !== null) return { kind: 'sheet', sheet: 'approval', id, verb }
    }

    if (item.kind === 'admission') {
        const id = idOf(item, 'admission')
        if (id !== null) return { kind: 'sheet', sheet: 'admission', id, verb }
    }

    if (item.kind === 'deployment') {
        const serviceId = idOf(item, 'deployment')
        if (serviceId !== null) {
            return {
                kind: 'link',
                href: AuthDashboardDeployments(
                    {},
                    { service: serviceId }
                ),
                verb,
            }
        }
    }

    // node / edge / mesh: the server's href already names the object (or the
    // lane register that owns the fix).
    return { kind: 'link', href: item.href, verb }
}
