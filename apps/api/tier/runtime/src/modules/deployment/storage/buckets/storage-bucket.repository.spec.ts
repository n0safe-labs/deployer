import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import {
    measurementCandidateOrder,
    StorageBucketRepositoryImpl,
} from './storage-bucket.repository'

describe('StorageBucketRepository measurement candidates', () => {
    it('orders unmeasured first then oldest measured with deterministic tie-breakers', () => {
        const dialect = new PgDialect()
        const sql = measurementCandidateOrder().map((fragment) =>
            dialect.sqlToQuery(fragment).sql.toLowerCase()
        )
        expect(sql).toHaveLength(3)
        expect(sql[0]).toContain('last_measured_at')
        expect(sql[0]).toContain('asc nulls first')
        expect(sql[1]).toContain('created_at')
        expect(sql[1]).toContain('asc')
        expect(sql[2]).toContain('id')
        expect(sql[2]).toContain('asc')
        expect(typeof StorageBucketRepositoryImpl).toBe('function')
    })
})
