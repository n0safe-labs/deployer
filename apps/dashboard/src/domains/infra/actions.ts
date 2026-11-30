import type { InfraKind, InfraNode, InfraStatus } from './types'

/**
 * What a node offers, as data.
 *
 * The graph inspector, the inspector's action row and (later) the command palette all read this
 * list, so "Delete database" means the same thing everywhere. The actions are described, not
 * performed: the screen owns the sheet, the confirmation and the store.
 */

export type InfraVerb = 'open' | 'create' | 'edit' | 'start' | 'stop' | 'remove'

export interface InfraAction {
    id: string
    verb: InfraVerb
    label: string
    tone: 'default' | 'danger'
    /** For `create`: the kinds the new child may be. */
    childKinds?: readonly InfraKind[]
    /**
     * True when the action changes only this browser tab. Every graph write is preview data
     * until the graph endpoint exists; removing a real project from the map is a view change,
     * not a delete, and says so.
     */
    preview: boolean
}

export const KIND_NOUN: Record<InfraKind, string> = {
    organization: 'organization',
    group: 'group',
    project: 'project',
    environment: 'environment',
    instance: 'instance',
    domain: 'domain',
    service: 'service',
    database: 'database',
    worker: 'worker',
    job: 'job',
    tool: 'tool',
    router: 'router',
    lb: 'load balancer',
    network: 'network',
    provider: 'provider',
    external: 'external API',
    platform: 'platform service',
    preview: 'preview',
    component: 'component',
}

/**
 * What can be created inside each container. Ordered by what an operator does most, so the
 * inspector's "Add…" names the common case; the sheet still offers every kind.
 */
export const CHILD_KINDS: Readonly<Partial<Record<InfraKind, readonly InfraKind[]>>> = {
    organization: ['group', 'project', 'tool', 'provider'],
    group: ['group', 'service', 'database', 'worker', 'job', 'tool'],
    project: ['service', 'database', 'worker', 'job', 'environment', 'tool'],
    environment: ['service', 'database', 'worker', 'job', 'domain'],
    instance: ['component'],
    domain: ['router'],
    router: ['lb'],
    network: [],
    service: ['preview'],
    database: ['preview'],
    worker: ['preview'],
    job: [],
    tool: [],
    lb: [],
    provider: [],
    external: [],
    platform: [],
    preview: [],
    component: [],
}

export function childKinds(kind: InfraKind): readonly InfraKind[] {
    return CHILD_KINDS[kind] ?? []
}

const RUNNABLE: ReadonlySet<InfraKind> = new Set<InfraKind>([
    'service',
    'database',
    'worker',
    'job',
    'platform',
])

/**
 * A thing the preview owns (a router, a tool, a preview deployment) can really be deleted from
 * the tab. A thing that exists in the backend is only removed from this view; its own page owns
 * the real delete.
 */
const PREVIEW_OWNED: ReadonlySet<InfraKind> = new Set<InfraKind>([
    'tool',
    'router',
    'lb',
    'network',
    'preview',
    'component',
])

export function isPreviewOwned(node: InfraNode): boolean {
    return PREVIEW_OWNED.has(node.kind) || node.href === null
}

/** Production crossings get the type-to-confirm treatment. */
export function needsTypedConfirm(node: InfraNode): boolean {
    return node.envKind === 'production' || node.scope === 'platform'
}

export function actionsFor(node: InfraNode): InfraAction[] {
    const noun = KIND_NOUN[node.kind]
    const children = childKinds(node.kind)
    const actions: InfraAction[] = []

    if (node.href !== null) {
        actions.push({
            id: 'open',
            verb: 'open',
            label: 'Open page',
            tone: 'default',
            preview: false,
        })
    }

    if (children.length > 0) {
        const first = children[0]
        actions.push({
            id: 'create',
            verb: 'create',
            // The sheet lets the person pick any allowed child; the button names the common one.
            label: `Add ${first === undefined ? 'something' : KIND_NOUN[first]}`,
            tone: 'default',
            childKinds: children,
            preview: true,
        })
    }

    if (RUNNABLE.has(node.kind)) {
        const stopped = node.status === 'idle'
        actions.push({
            id: stopped ? 'start' : 'stop',
            verb: stopped ? 'start' : 'stop',
            label: stopped ? `Start ${noun}` : `Stop ${noun}`,
            tone: 'default',
            preview: true,
        })
    }

    actions.push({
        id: 'edit',
        verb: 'edit',
        label: node.kind === 'organization' ? 'Rename organization' : `Edit ${noun}`,
        tone: 'default',
        preview: true,
    })

    if (node.kind !== 'organization') {
        actions.push({
            id: 'remove',
            verb: 'remove',
            label: isPreviewOwned(node)
                ? `Delete ${noun}`
                : `Remove ${noun} from this view`,
            tone: 'danger',
            preview: true,
        })
    }

    return actions
}

/** The status a service-like node gets when stopped or started. */
export function statusAfter(verb: 'start' | 'stop'): InfraStatus {
    return verb === 'start' ? 'live' : 'idle'
}
