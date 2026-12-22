import { describe, expect, it } from 'vitest'

import {
    findExpandContractViolations,
    type MigrationSqlInput,
} from '../check-migrations-expand-contract'

const migrationPath = (folder: string): string =>
    `packages/schema/migrations/global/${folder}/migration.sql`

const EXPAND_0393 = migrationPath('20261216023400_0393_cluster_setup')
const CONTRACT_0394 = migrationPath('20261216023500_0394_cluster_contract')
const EXPAND_0395 = migrationPath('20261216023600_0395_later')

const input = (path: string, sql: string): MigrationSqlInput => ({ path, sql })

describe('findExpandContractViolations', () => {
    it('passes additive expand operations and backfills', () => {
        const violations = findExpandContractViolations([
            input(
                EXPAND_0393,
                `
                CREATE TABLE IF NOT EXISTS "nodes" ("id" text PRIMARY KEY);
                --> statement-breakpoint
                CREATE INDEX IF NOT EXISTS "nodes_id_idx" ON "nodes" ("id");
                --> statement-breakpoint
                ALTER TABLE IF EXISTS "nodes" ADD COLUMN IF NOT EXISTS "label" text;
                --> statement-breakpoint
                ALTER TABLE "nodes" ADD COLUMN "tier" text NOT NULL DEFAULT 'edge';
                --> statement-breakpoint
                ALTER TABLE "nodes" ADD CONSTRAINT "nodes_tier_check" CHECK ("tier" <> '');
                --> statement-breakpoint
                UPDATE "nodes" SET "label" = 'node' WHERE "label" IS NULL;
                `
            ),
        ])
        expect(violations).toEqual([])
    })

    it('refuses destructive operations without a contract marker or earlier expand window', () => {
        const noMarker = findExpandContractViolations([
            input(EXPAND_0393, `CREATE TABLE "nodes" ("id" text);`),
            input(CONTRACT_0394, `ALTER TABLE "nodes" DROP COLUMN "legacy";`),
        ])
        expect(noMarker).toHaveLength(1)
        expect(noMarker[0]).toMatchObject({
            path: CONTRACT_0394,
            code: 'EXPAND_CONTRACT_DESTRUCTIVE_WITHOUT_WINDOW',
        })

        const markerNoWindow = findExpandContractViolations([
            input(
                CONTRACT_0394,
                `-- expand-contract: contract\nDROP TABLE "nodes";`
            ),
        ])
        expect(markerNoWindow).toHaveLength(1)
        expect(markerNoWindow[0]?.code).toBe(
            'EXPAND_CONTRACT_DESTRUCTIVE_WITHOUT_WINDOW'
        )

        const differentTable = findExpandContractViolations([
            input(EXPAND_0393, `CREATE TABLE "other" ("id" text);`),
            input(
                CONTRACT_0394,
                `-- expand-contract: contract\nALTER TABLE "nodes" DROP COLUMN "legacy";`
            ),
        ])
        expect(differentTable).toHaveLength(1)
    })

    it('allows destructive operations with a contract marker and an earlier migration touching the same table', () => {
        const violations = findExpandContractViolations([
            input(
                EXPAND_0393,
                `CREATE TABLE IF NOT EXISTS "nodes" ("id" text, "legacy" text);`
            ),
            input(
                CONTRACT_0394,
                `
                -- expand-contract: contract
                ALTER TABLE "nodes" DROP COLUMN IF EXISTS "legacy";
                --> statement-breakpoint
                ALTER TABLE "nodes" RENAME COLUMN "old" TO "new";
                --> statement-breakpoint
                ALTER TABLE "nodes" ALTER COLUMN "name" TYPE varchar(200);
                --> statement-breakpoint
                ALTER TABLE "nodes" DROP CONSTRAINT IF EXISTS "nodes_old_check";
                `
            ),
        ])
        expect(violations).toEqual([])
    })

    it('does not count a same-migration or later migration as the expand window', () => {
        const sameMigration = findExpandContractViolations([
            input(
                CONTRACT_0394,
                `-- expand-contract: contract\nCREATE TABLE "nodes" ("id" text);\nALTER TABLE "nodes" DROP COLUMN "legacy";`
            ),
        ])
        expect(sameMigration).toHaveLength(1)
        expect(sameMigration[0]?.code).toBe(
            'EXPAND_CONTRACT_DESTRUCTIVE_WITHOUT_WINDOW'
        )

        const laterOnly = findExpandContractViolations([
            input(
                CONTRACT_0394,
                `-- expand-contract: contract\nDROP TABLE "nodes";`
            ),
            input(EXPAND_0395, `ALTER TABLE "nodes" ADD COLUMN "x" text;`),
        ])
        expect(laterOnly).toHaveLength(1)
    })

    it('refuses ALTER TABLE ADD COLUMN NOT NULL without DEFAULT unless a backfill marker is present', () => {
        const missing = findExpandContractViolations([
            input(
                EXPAND_0393,
                `ALTER TABLE "nodes" ADD COLUMN "tier" text NOT NULL;`
            ),
        ])
        expect(missing).toHaveLength(1)
        expect(missing[0]).toMatchObject({
            path: EXPAND_0393,
            code: 'EXPAND_REQUIRES_BACKFILL',
            line: 1,
        })

        const withBackfill = findExpandContractViolations([
            input(
                EXPAND_0393,
                `-- backfill: populate tier from capabilities before enforcing NOT NULL\nALTER TABLE "nodes" ADD COLUMN "tier" text NOT NULL;`
            ),
        ])
        expect(withBackfill).toEqual([])

        const quoted = findExpandContractViolations([
            input(
                EXPAND_0393,
                `alter table if exists "Nodes" add column if not exists "tier" text not null;`
            ),
        ])
        expect(quoted).toHaveLength(1)
        expect(quoted[0]?.code).toBe('EXPAND_REQUIRES_BACKFILL')
    })

    it('handles multiple ADD COLUMN actions and ignores strings/comments', () => {
        const violations = findExpandContractViolations([
            input(
                EXPAND_0393,
                `
                -- DROP TABLE "nodes"; this comment is not SQL
                ALTER TABLE "nodes"
                    ADD COLUMN "nullable" text,
                    ADD COLUMN "tier" text NOT NULL,
                    ADD COLUMN "region" text NOT NULL DEFAULT 'eu';
                --> statement-breakpoint
                INSERT INTO "audit" ("message") VALUES ('ALTER TABLE "nodes" DROP COLUMN "id"');
                /* DROP TABLE "nodes"; */
                `
            ),
        ])
        expect(violations).toHaveLength(1)
        expect(violations[0]).toMatchObject({
            code: 'EXPAND_REQUIRES_BACKFILL',
        })
        expect(violations[0]?.statement).toContain('ADD COLUMN "tier"')
    })
})
