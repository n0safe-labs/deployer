import { describe, expect, it } from 'vitest'

import { actionsFor, childKinds, isPreviewOwned } from './actions'
import { applyGraphEdits, EMPTY_EDITS, withAddedNode, withHidden, withPatch } from './edits'
import type { InfraGraph, InfraNode } from './types'

function node(overrides: Partial<InfraNode> & Pick<InfraNode, 'id' | 'kind' | 'label'>): InfraNode {
    return {
        sublabel: '',
        parentId: null,
        scope: 'project',
        status: 'live',
        projectId: null,
        environmentId: null,
        envKind: null,
        previewId: null,
        href: null,
        meta: {},
        ...overrides,
    }
}

const org = node({ id: 'org', kind: 'organization', label: 'Acme' })
const project = node({ id: 'project:p', kind: 'project', label: 'Shop', parentId: 'org', projectId: 'p', href: '/groups' })
const env = node({ id: 'env:e', kind: 'environment', label: 'Production', parentId: 'project:p', projectId: 'p', environmentId: 'e', envKind: 'production', href: '/groups/environments/e' })
const service = node({ id: 'inst:s@e', kind: 'service', label: 'api', parentId: 'env:e', projectId: 'p', environmentId: 'e', envKind: 'production', href: '/services/s' })
const database = node({ id: 'inst:d@e', kind: 'database', label: 'db', parentId: 'env:e', projectId: 'p', environmentId: 'e', envKind: 'production', href: '/groups/services/d' })
const external = node({ id: 'ext:stripe', kind: 'external', label: 'Stripe', parentId: 'org', scope: 'external' })

const graph: InfraGraph = {
    nodes: [org, project, env, service, database, external],
    edges: [
        { id: 'e1', from: 'inst:s@e', to: 'inst:d@e', kind: 'binds', label: 'db', crossEnv: false, crossProject: false, external: false },
        { id: 'e2', from: 'inst:s@e', to: 'ext:stripe', kind: 'uses', label: 'calls', crossEnv: false, crossProject: false, external: true },
    ],
    events: [
        { id: 'ev1', at: '2026-01-01T00:00:00.000Z', nodeId: 'inst:s@e', kind: 'release', severity: 'info', summary: 'released' },
        { id: 'ev2', at: '2026-01-02T00:00:00.000Z', nodeId: 'inst:d@e', kind: 'config', severity: 'info', summary: 'changed' },
    ],
}

describe('applyGraphEdits', () => {
    it('returns the same graph when nothing was edited', () => {
        expect(applyGraphEdits(graph, EMPTY_EDITS)).toBe(graph)
    })

    it('hides a container and everything under it, and drops the edges that lose an end', () => {
        const edited = applyGraphEdits(graph, withHidden(EMPTY_EDITS, 'env:e'))
        expect(edited.nodes.map((entry) => entry.id)).toEqual(['org', 'project:p', 'ext:stripe'])
        expect(edited.edges).toEqual([])
        expect(edited.events).toEqual([])
    })

    it('keeps an edge between two nodes that are still visible', () => {
        const edited = applyGraphEdits(graph, withHidden(EMPTY_EDITS, 'inst:d@e'))
        expect(edited.nodes.map((entry) => entry.id)).toContain('inst:s@e')
        // The s -> d edge is gone, the s -> Stripe edge stays.
        expect(edited.edges.map((edge) => edge.id)).toEqual(['e2'])
        expect(edited.events.map((event) => event.id)).toEqual(['ev1'])
    })

    it('applies a rename, a status and new facts without touching the others', () => {
        const edited = applyGraphEdits(
            graph,
            withPatch(EMPTY_EDITS, 'inst:s@e', { label: 'edge-api', status: 'fault', meta: { Port: '8080' } })
        )
        const changed = edited.nodes.find((entry) => entry.id === 'inst:s@e')
        expect(changed).toMatchObject({ label: 'edge-api', status: 'fault', sublabel: '' })
        expect(changed?.meta).toEqual({ Port: '8080' })
        expect(edited.nodes.find((entry) => entry.id === 'inst:d@e')?.label).toBe('db')
    })

    it('adds a node under a visible parent and an edge between two visible nodes', () => {
        const cache = node({ id: 'inst:cache@e', kind: 'database', label: 'cache', parentId: 'env:e', projectId: 'p', environmentId: 'e', envKind: 'production' })
        let edits = withAddedNode(EMPTY_EDITS, cache)
        edits = {
            ...edits,
            addedEdges: [{ id: 'e3', from: 'inst:s@e', to: 'inst:cache@e', kind: 'binds', label: 'cache', crossEnv: false, crossProject: false, external: false }],
        }
        const edited = applyGraphEdits(graph, edits)
        expect(edited.nodes.map((entry) => entry.id)).toContain('inst:cache@e')
        expect(edited.edges.map((edge) => edge.id)).toContain('e3')
    })

    it('does not add a node whose parent is hidden', () => {
        const cache = node({ id: 'inst:cache@e', kind: 'database', label: 'cache', parentId: 'env:e', projectId: 'p' })
        const edits = withAddedNode(withHidden(EMPTY_EDITS, 'env:e'), cache)
        expect(applyGraphEdits(graph, edits).nodes.map((entry) => entry.id)).not.toContain('inst:cache@e')
    })
})

describe('actionsFor', () => {
    it('offers create, run, edit and removal where they apply', () => {
        expect(actionsFor(service).map((action) => action.label)).toEqual([
            'Open page',
            'Add preview',
            'Stop service',
            'Edit service',
            'Remove service from this view',
        ])
        expect(actionsFor(database).map((action) => action.label)).toContain('Stop database')
        // A stopped service is started, not stopped.
        const stopped = { ...service, status: 'idle' as const }
        expect(actionsFor(stopped).map((action) => action.label)).toContain('Start service')
    })

    it('names the common child for a container', () => {
        expect(actionsFor(project).map((action) => action.label)).toContain('Add service')
        expect(actionsFor(env).map((action) => action.label)).toContain('Add service')
        expect(actionsFor(org).map((action) => action.label)).toContain('Add group')
        expect(actionsFor(node({ id: 'domain:d', kind: 'domain', label: 'shop.test' })).map((action) => action.label)).toContain('Add router')
    })

    it('gives a preview-owned thing a real delete and a real node only a view removal', () => {
        const tool = node({ id: 'tool:t', kind: 'tool', label: 'Mailpit' })
        expect(isPreviewOwned(tool)).toBe(true)
        expect(actionsFor(tool).map((action) => action.label)).toContain('Delete tool')

        expect(isPreviewOwned(project)).toBe(false)
        expect(actionsFor(project).map((action) => action.label)).toContain('Remove project from this view')
    })

    it('never offers to delete the organization', () => {
        expect(actionsFor(org).some((action) => action.verb === 'remove')).toBe(false)
    })

    it('knows the child kinds of every container, and none for a leaf', () => {
        expect(childKinds('project')).toEqual(['service', 'database', 'worker', 'job', 'environment', 'tool'])
        expect(childKinds('preview')).toEqual([])
        expect(childKinds('service')).toEqual(['preview'])
    })
})
