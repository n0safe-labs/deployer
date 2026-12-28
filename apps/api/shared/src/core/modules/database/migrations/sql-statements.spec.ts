import { describe, expect, it } from 'vitest'

import { splitSqlStatements } from './sql-statements'

describe('splitSqlStatements', () => {
    it('splits simple multi-command migration scripts', () => {
        expect(
            splitSqlStatements(
                'CREATE TABLE a (x int); ALTER TABLE a ADD COLUMN y int;'
            )
        ).toEqual([
            'CREATE TABLE a (x int);',
            'ALTER TABLE a ADD COLUMN y int;',
        ])
    })

    it('keeps semicolons inside strings, identifiers, comments and dollar bodies', () => {
        const script = `-- comment; with ; semicolon
CREATE TABLE "a;b" (x text DEFAULT 'a;b');
DO $$
BEGIN
    PERFORM 1; PERFORM 2;
END $$;
/* nested /* ; */ comment; */
INSERT INTO "a;b" VALUES ('it''s; fine');`
        const statements = splitSqlStatements(script)
        expect(statements).toHaveLength(3)
        expect(statements[1]).toContain('PERFORM 2;')
        expect(statements[2]).toContain("'it''s; fine'")
    })

    it('ignores comment-only trailing fragments', () => {
        expect(splitSqlStatements('SELECT 1;\n-- trailing\n')).toEqual([
            'SELECT 1;',
        ])
    })
})
