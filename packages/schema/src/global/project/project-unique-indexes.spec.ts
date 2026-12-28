import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { listServiceMigrations } from '../../migrations'

import { services } from './deployment'
import {
    environments,
    serviceEnvironments,
} from './environment'

/**
 * PROJ-049 / PROJ-050: the columns that ADDRESS a row must be unique inside
 * their project. A duplicate service name made every name-based lookup pick a
 * row at random (deploy hook, manifest, CLI); a duplicate environment name or
 * slug made the deploy reference resolve to whichever row came first.
 *
 * No Postgres is available in this workspace, so the assertion is on the
 * DECLARED constraint (the Drizzle table config) plus the migration that creates
 * it. That is the pair a human can regress: an index declared here without a
 * migration never exists in a database.
 */
const indexColumns = (
    table: Parameters<typeof getTableConfig>[0]
): Record<string, string[]> =>
    Object.fromEntries(
        getTableConfig(table).indexes.map((index) => [
            index.config.name,
            index.config.columns.map((column) => {
                const name = (column as { name?: string }).name
                return name ?? '<expression>'
            }),
        ])
    )

const migrationsSql = listServiceMigrations('project')
    .map((migration) => readFileSync(migration.sqlPath, 'utf8'))
    .join('\n')

describe('project identity uniqueness (PROJ-049, PROJ-050)', () => {
    it('declares one service name per project', () => {
        expect(indexColumns(services).services_project_name_uniq).toEqual([
            'project_id',
            'name',
        ])
    })

    it('declares one environment name and slug per project', () => {
        const indexes = indexColumns(environments)
        expect(indexes.environments_project_name_uniq).toEqual([
            'project_id',
            'name',
        ])
        expect(indexes.environments_project_slug_uniq).toEqual([
            'project_id',
            'slug',
        ])
    })

    it('declares the service-environment link constraint that exists in raw SQL', () => {
        expect(
            indexColumns(serviceEnvironments).service_environments_unique
        ).toEqual(['service_id', 'environment_id'])
    })

    it('ships a migration for every declared constraint', () => {
        for (const name of [
            'services_project_name_uniq',
            'environments_project_name_uniq',
            'environments_project_slug_uniq',
            'service_environments_unique',
        ]) {
            expect(migrationsSql).toContain(name)
        }
    })
})
