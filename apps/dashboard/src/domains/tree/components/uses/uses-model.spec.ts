import { describe, expect, it } from 'vitest'

import { BUNDLED_SCHEMA } from '../../schema/default-schema'
import { EMPTY_CONTEXT, type SchemaContext } from '../../schema/types'

import {
    buildRows,
    chooseProblem,
    narrowingNote,
    nextAllowList,
    resolveUses,
    selectChoices,
    summaryCount,
    summaryText,
    type ResolvedUse,
    type UseRow,
} from './uses-model'

import type { SettingEntry, TreeState } from '../../core/types'

const group = (
    id: string,
    parentId: string | null,
    slug: string,
    name: string
) => ({
    id,
    parentId,
    slug,
    name,
    description: '',
    projectId: null,
    reserved: false,
})
const put = (
    id: string,
    nodeId: string,
    key: string,
    value: SettingEntry['value']
): SettingEntry => ({ id, nodeId, key, value, enforced: false, envKind: null })

/** Northwind (root) sets the git host and limits DNS to two providers; Shop picks a registry and Cloudflare. */
function fixture(extra: SettingEntry[] = []): TreeState {
    return {
        groups: [
            group('root', null, 'northwind', 'Northwind'),
            group('shop', 'root', 'shop', 'Shop'),
        ],
        services: [],
        settings: [
            put('1', 'root', 'providers.gitHost', 'github'),
            put('2', 'root', 'providers.allow.dns', ['cloudflare', 'route53']),
            put('3', 'shop', 'domains.dnsProvider', 'cloudflare'),
            put('4', 'shop', 'providers.registry', 'dockerhub'),
            ...extra,
        ],
        environments: [],
        serviceEnvironments: {},
        blueprints: [],
        ports: [],
        bindings: [],
        policies: [],
    }
}

const CONTEXT: SchemaContext = {
    ...EMPTY_CONTEXT,
    providers: {
        dns: [
            { value: 'cloudflare', label: 'Cloudflare' },
            { value: 'route53', label: 'Route 53' },
            { value: 'ovh', label: 'OVH' },
        ],
        registry: [
            { value: 'dockerhub', label: 'Docker Hub' },
            { value: 'ghcr', label: 'GitHub Packages' },
        ],
        git: [
            { value: 'github', label: 'GitHub' },
            { value: 'gitlab', label: 'GitLab' },
        ],
        secrets: [],
        notification: [{ value: 'slack', label: 'Slack' }],
        certificate: [],
    },
}

const use = (
    kind: ResolvedUse['kind'],
    valueLabel: string | null
): ResolvedUse => ({
    kind,
    label: kind,
    key: kind,
    value: valueLabel === null ? null : valueLabel.toLowerCase(),
    valueLabel,
    source: valueLabel === null ? 'none' : 'here',
    fromGroupId: null,
    fromGroupName: null,
})

function row(state: TreeState, groupId: string, kind: UseRow['kind']): UseRow {
    const found = buildRows(state, groupId, BUNDLED_SCHEMA, CONTEXT).find(
        (entry) => entry.kind === kind
    )
    if (found === undefined) throw new Error(`no row for ${kind}`)
    return found
}

describe('resolveUses', () => {
    it('lists the five kinds in panel order with where each value comes from', () => {
        const uses = resolveUses(fixture(), 'shop', CONTEXT)
        expect(uses.map((entry) => entry.kind)).toEqual([
            'git',
            'registry',
            'dns',
            'secrets',
            'notification',
        ])
        expect(uses.map((entry) => entry.value)).toEqual([
            'github',
            'dockerhub',
            'cloudflare',
            null,
            null,
        ])
        expect(uses.map((entry) => entry.source)).toEqual([
            'inherited',
            'here',
            'here',
            'none',
            'none',
        ])
        expect(uses[0]?.fromGroupName).toBe('Northwind')
        expect(uses[0]?.valueLabel).toBe('GitHub')
    })

    it('shows the id when the provider is not connected any more', () => {
        const uses = resolveUses(
            fixture([put('5', 'shop', 'operations.alertChannel', 'gone')]),
            'shop',
            CONTEXT
        )
        expect(uses[4]?.valueLabel).toBe('gone')
    })
})

describe('summary', () => {
    it('names what the group uses, in panel order', () => {
        expect(summaryText(resolveUses(fixture(), 'shop', CONTEXT))).toBe(
            'GitHub · Docker Hub · Cloudflare'
        )
        expect(summaryCount(resolveUses(fixture(), 'shop', CONTEXT))).toBe(3)
    })

    it('says so when nothing is chosen', () => {
        const uses = [use('git', null), use('dns', null)]
        expect(summaryText(uses)).toBe('Nothing chosen')
        expect(summaryCount(uses)).toBe(0)
    })

    it('counts the names it leaves out and shows a repeated name once', () => {
        expect(
            summaryText([
                use('git', 'A'),
                use('registry', 'B'),
                use('dns', 'C'),
                use('secrets', 'D'),
            ])
        ).toBe('A · B · C +1')
        expect(summaryText([use('git', 'A'), use('registry', 'A')])).toBe('A')
    })
})

describe('rows', () => {
    it('keeps DNS closed until the domain is set, and says why', () => {
        const dns = row(fixture(), 'shop', 'dns')
        expect(dns.availability).toEqual({
            state: 'disabled',
            because: 'requires',
            reason: 'Set the domain first. The DNS provider writes records for it.',
        })
    })

    it('offers only what the groups above allow, and leaves out the rest', () => {
        expect(
            row(fixture(), 'shop', 'dns').choices.map((entry) => entry.value)
        ).toEqual(['cloudflare', 'route53'])
        expect(
            row(fixture(), 'shop', 'registry').choices.map(
                (entry) => entry.value
            )
        ).toEqual(['dockerhub', 'ghcr'])
    })

    it('tells apart nothing connected from nothing allowed', () => {
        expect(row(fixture(), 'shop', 'secrets').state).toBe('none-connected')
        expect(row(fixture(), 'shop', 'notification').state).toBe('ready')
        const closed = fixture([
            put('6', 'root', 'providers.allow.git', ['bitbucket']),
        ])
        expect(row(closed, 'shop', 'git').state).toBe('none-allowed')
    })

    it('knows what a reset would fall back to', () => {
        expect(row(fixture(), 'shop', 'registry').fromAbove).toBeNull()
        const over = row(
            fixture([put('7', 'shop', 'providers.gitHost', 'gitlab')]),
            'shop',
            'git'
        )
        expect(over.setHere).toBe(true)
        expect(over.use.value).toBe('gitlab')
        expect(over.fromAbove?.value).toBe('github')
        expect(over.fromAbove?.fromGroupName).toBe('Northwind')
    })

    it('describes the limit the groups above put on this kind', () => {
        const allow = row(fixture(), 'shop', 'dns').allow
        expect(allow?.inherited).toEqual({
            allowed: 2,
            total: 3,
            by: 'Northwind allows',
        })
        expect(allow?.limited).toBe(false)
        expect(allow?.selected).toEqual(['cloudflare', 'route53'])
        if (allow?.inherited == null)
            throw new Error('expected a limit from above')
        expect(narrowingNote(allow.inherited)).toBe('Northwind allows 2 of 3')
    })

    it('shows the group its own limit, narrowed by nothing above', () => {
        const allow = row(fixture(), 'root', 'dns').allow
        expect(allow?.inherited).toBeNull()
        expect(allow?.limited).toBe(true)
        expect(allow?.choices.map((entry) => entry.value)).toEqual([
            'cloudflare',
            'route53',
            'ovh',
        ])
        expect(allow?.selected).toEqual(['cloudflare', 'route53'])
    })
})

describe('selectChoices', () => {
    it('keeps a value that is no longer offered visible, and disabled', () => {
        const items = selectChoices(
            row(
                fixture([put('8', 'shop', 'providers.registry', 'gone')]),
                'shop',
                'registry'
            )
        )
        expect(items.map((item) => item.value)).toEqual([
            'dockerhub',
            'ghcr',
            'gone',
        ])
        expect(items[2]).toMatchObject({
            label: 'gone (not available here)',
            disabled: true,
        })
    })
})

describe('chooseProblem', () => {
    const dns = () => row(fixture(), 'shop', 'dns').spec

    it('accepts a connected, allowed provider', () => {
        expect(
            chooseProblem(dns(), 'cloudflare', fixture(), 'shop', CONTEXT)
        ).toBeNull()
    })

    it('refuses one the groups above do not allow', () => {
        expect(chooseProblem(dns(), 'ovh', fixture(), 'shop', CONTEXT)).toBe(
            'Northwind limits this to Cloudflare, Route 53.'
        )
    })
})

describe('nextAllowList', () => {
    it('writes the narrower list, in the order of the choices', () => {
        expect(
            nextAllowList(row(fixture(), 'root', 'dns'), [
                'route53',
                'cloudflare',
            ])
        ).toEqual({ action: 'set', value: ['cloudflare', 'route53'] })
        expect(
            nextAllowList(row(fixture(), 'root', 'dns'), ['cloudflare'])
        ).toEqual({ action: 'set', value: ['cloudflare'] })
    })

    it('removes the limit when everything is allowed again', () => {
        expect(
            nextAllowList(row(fixture(), 'root', 'dns'), [
                'cloudflare',
                'route53',
                'ovh',
            ])
        ).toEqual({ action: 'remove' })
        expect(
            nextAllowList(row(fixture(), 'shop', 'dns'), [
                'cloudflare',
                'route53',
            ])
        ).toEqual({ action: 'remove' })
    })

    it('refuses an empty list', () => {
        expect(nextAllowList(row(fixture(), 'root', 'dns'), [])).toEqual({
            action: 'refuse',
            reason: 'Keep at least one provider, or remove the limit.',
        })
    })

    it('refuses to take away the provider the group uses itself', () => {
        const change = nextAllowList(row(fixture(), 'shop', 'dns'), ['route53'])
        expect(change).toEqual({
            action: 'refuse',
            reason: "Cloudflare is this group's DNS provider. Choose another one before taking it away.",
        })
    })
})
