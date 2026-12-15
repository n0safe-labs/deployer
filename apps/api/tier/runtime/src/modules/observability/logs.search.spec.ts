import { and } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import {
    matchesParsedLogSearch,
    parseLogSearchQuery,
} from '@deployer/runtime-contracts/modules/logs'

import { runtimeLogSearchConditions } from './logs.parse'

const LINE = {
    message: 'ERROR connection reset by peer timeout=5000',
    level: 'error' as const,
    stream: 'stderr' as const,
    environment: 'production',
    deploymentId: '33333333-3333-4333-8333-333333333333',
    projectId: '22222222-2222-4222-8222-222222222222',
    containerId: 'abcdef123456',
    containerName: 'api-1',
}

describe('parseLogSearchQuery', () => {
    it('parses bare terms and quoted phrases case-insensitively', () => {
        const parsed = parseLogSearchQuery('ERROR "connection reset" Peer')

        expect(parsed.terms).toEqual([
            { value: 'ERROR', negated: false, quoted: false },
            { value: 'connection reset', negated: false, quoted: true },
            { value: 'Peer', negated: false, quoted: false },
        ])
        expect(parsed.filters).toEqual([])
        expect(matchesParsedLogSearch(LINE, parsed)).toBe(true)
    })

    it('supports negated terms and negated quoted phrases', () => {
        const parsed = parseLogSearchQuery('-timeout -"disk full"')

        expect(parsed.terms).toEqual([
            { value: 'timeout', negated: true, quoted: false },
            { value: 'disk full', negated: true, quoted: true },
        ])
        expect(matchesParsedLogSearch(LINE, parsed)).toBe(false)
        expect(
            matchesParsedLogSearch(LINE, parseLogSearchQuery('-timeout'))
        ).toBe(false)
        expect(
            matchesParsedLogSearch(LINE, parseLogSearchQuery('-"disk full"'))
        ).toBe(true)
    })

    it('parses every field filter and keeps multiple filters ANDed', () => {
        const parsed = parseLogSearchQuery(
            'level:error stream:stderr environment:production deployment:33333333-3333-4333-8333-333333333333 project:22222222-2222-4222-8222-222222222222 container:API-1'
        )

        expect(parsed.filters).toEqual([
            { field: 'level', value: 'error' },
            { field: 'stream', value: 'stderr' },
            { field: 'environment', value: 'production' },
            {
                field: 'deployment',
                value: '33333333-3333-4333-8333-333333333333',
            },
            {
                field: 'project',
                value: '22222222-2222-4222-8222-222222222222',
            },
            { field: 'container', value: 'API-1' },
        ])
        expect(matchesParsedLogSearch(LINE, parsed)).toBe(true)
        expect(
            matchesParsedLogSearch(
                LINE,
                parseLogSearchQuery('level:error level:warn')
            )
        ).toBe(false)
        expect(
            matchesParsedLogSearch(
                LINE,
                parseLogSearchQuery('container:abcdef123456')
            )
        ).toBe(true)
        expect(
            matchesParsedLogSearch(LINE, parseLogSearchQuery('container:other'))
        ).toBe(false)
        expect(
            matchesParsedLogSearch(
                LINE,
                parseLogSearchQuery('environment:"prod east"')
            )
        ).toBe(false)
    })

    it('normalises level, stream and uuid values but keeps unknown values literal', () => {
        const parsed = parseLogSearchQuery(
            'level:ERROR stream:STDERR deployment:33333333-3333-4333-8333-333333333333'
        )
        expect(parsed.filters).toEqual([
            { field: 'level', value: 'error' },
            { field: 'stream', value: 'stderr' },
            {
                field: 'deployment',
                value: '33333333-3333-4333-8333-333333333333',
            },
        ])

        const unknown = parseLogSearchQuery(
            'level:banana stream:pipe project:not-a-uuid foo:bar level:'
        )
        expect(unknown.filters).toEqual([])
        expect(unknown.terms.map((term) => term.value)).toEqual([
            'level:banana',
            'stream:pipe',
            'project:not-a-uuid',
            'foo:bar',
            'level:',
        ])
    })

    it('degrades an unclosed quote to one phrase and ignores empty quotes', () => {
        expect(parseLogSearchQuery('ok "connection reset')).toEqual({
            terms: [
                { value: 'ok', negated: false, quoted: false },
                { value: 'connection reset', negated: false, quoted: true },
            ],
            filters: [],
        })
        expect(parseLogSearchQuery('"" -""')).toEqual({
            terms: [],
            filters: [],
        })
        expect(parseLogSearchQuery('"unclosed -timeout')).toEqual({
            terms: [
                {
                    value: 'unclosed -timeout',
                    negated: false,
                    quoted: true,
                },
            ],
            filters: [],
        })
        expect(parseLogSearchQuery('')).toEqual({ terms: [], filters: [] })
    })

    it('builds escaped ILIKE / NOT ILIKE and field SQL conditions', () => {
        const parsed = parseLogSearchQuery(
            'level:error stream:stderr environment:production deployment:33333333-3333-4333-8333-333333333333 project:22222222-2222-4222-8222-222222222222 container:API-1 -timeout "disk_ok" 100%'
        )
        const conditions = runtimeLogSearchConditions(parsed)
        expect(conditions).toHaveLength(9)
        const query = new PgDialect().sqlToQuery(and(...conditions)!)
        expect(query.sql).toContain('"runtime_logs"."message" NOT ILIKE')
        expect(query.sql).toContain('"runtime_logs"."message" ILIKE')
        expect(query.sql).toContain('"runtime_logs"."level" =')
        expect(query.sql).toContain('"runtime_logs"."stream" =')
        expect(query.sql).toContain('"runtime_logs"."environment" =')
        expect(query.sql).toContain('"runtime_logs"."deployment_id" =')
        expect(query.sql).toContain('"runtime_logs"."project_id" =')
        expect(query.sql).toContain('lower("runtime_logs"."container_id") =')
        expect(query.params).toContain('%timeout%')
        expect(query.params).toContain('%disk\\_ok%')
        expect(query.params).toContain('%100\\%%')
        expect(query.params).toContain('api-1')
    })

    it('keeps a negated unknown key:value as a literal negated term', () => {
        expect(parseLogSearchQuery('-foo:bar')).toEqual({
            terms: [{ value: 'foo:bar', negated: true, quoted: false }],
            filters: [],
        })
        expect(
            matchesParsedLogSearch(LINE, parseLogSearchQuery('-foo:bar'))
        ).toBe(true)
    })
})
