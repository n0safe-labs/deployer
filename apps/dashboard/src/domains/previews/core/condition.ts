import { globMatch } from '../../topology/detect-match/glob'

import { PREVIEW_EVENTS } from './types'

import type {
    Condition,
    ConditionField,
    ConditionOp,
    PreviewContext,
} from './types'

/**
 * Evaluating and describing conditions.
 *
 * A condition decides things as different as "does this change get a preview?", "which
 * environment is it cut from?" and "where does its database come from?", so it has to be both
 * exact (the evaluator) and readable (the describer): every rule on screen is shown as a
 * sentence, and every decision can be explained by quoting the sentence that made it.
 */

// ── builders ─────────────────────────────────────────────────────────────────

export const all = (...of: Condition[]): Condition => ({ type: 'all', of })
export const any = (...of: Condition[]): Condition => ({ type: 'any', of })
export const not = (of: Condition): Condition => ({ type: 'not', of })
export const when = (
    field: ConditionField,
    op: ConditionOp,
    value: string | string[] | boolean = true
): Condition => ({ type: 'match', field, op, value })

// ── evaluation ───────────────────────────────────────────────────────────────

const LIST_FIELDS: readonly ConditionField[] = [
    'label',
    'labels',
    'path',
    'paths',
    'team',
    'teams',
]
const BOOLEAN_FIELDS: readonly ConditionField[] = ['draft', 'fork']

export function isListField(field: ConditionField): boolean {
    return LIST_FIELDS.includes(field)
}

export function isBooleanField(field: ConditionField): boolean {
    return BOOLEAN_FIELDS.includes(field)
}

function scalarOf(field: ConditionField, ctx: PreviewContext): string {
    switch (field) {
        case 'event':
            return ctx.event
        case 'branch':
            return ctx.branch
        case 'baseBranch':
            return ctx.baseBranch ?? ''
        case 'author':
            return ctx.author
        case 'title':
            return ctx.title
        case 'comment':
        case 'comments':
            return ctx.comment ?? ''
        default:
            return ''
    }
}

function listOf(field: ConditionField, ctx: PreviewContext): string[] {
    switch (field) {
        case 'label':
        case 'labels':
            return ctx.labels
        case 'path':
        case 'paths':
            return ctx.changedPaths
        case 'team':
        case 'teams':
            return ctx.teams
        default:
            return []
    }
}

function testOne(
    op: ConditionOp,
    actual: string,
    wanted: string | string[]
): boolean {
    const values = Array.isArray(wanted) ? wanted : [wanted]
    switch (op) {
        case 'is':
            return values.some((value) => actual === value)
        case 'is_not':
            return values.every((value) => actual !== value)
        case 'in':
            return values.includes(actual)
        case 'glob':
            return values.some(
                (value) => value !== '' && globMatch(value, actual)
            )
        case 'contains':
            return values.some(
                (value) =>
                    value !== '' &&
                    actual.toLowerCase().includes(value.toLowerCase())
            )
        case 'regex':
            return values.some((value) => {
                try {
                    return new RegExp(value).test(actual)
                } catch {
                    return false
                }
            })
        case 'exists':
            return actual !== ''
    }
}

export function evaluate(condition: Condition, ctx: PreviewContext): boolean {
    switch (condition.type) {
        case 'always':
            return true
        case 'all':
            return condition.of.every((entry) => evaluate(entry, ctx))
        case 'any':
            return condition.of.some((entry) => evaluate(entry, ctx))
        case 'not':
            return !evaluate(condition.of, ctx)
        case 'match': {
            const { field, op, value } = condition
            if (isBooleanField(field)) {
                const actual = field === 'draft' ? ctx.draft : ctx.fork
                return op === 'is_not'
                    ? actual !== (value === true)
                    : actual === (value === true)
            }
            if (isListField(field)) {
                const items = listOf(field, ctx)
                if (op === 'exists') return items.length > 0
                // "is not" over a list means NONE of the items equal it; everything else means ANY item does.
                if (op === 'is_not')
                    return items.every((item) =>
                        testOne('is_not', item, value as string | string[])
                    )
                return items.some((item) =>
                    testOne(op, item, value as string | string[])
                )
            }
            if (op === 'exists') return scalarOf(field, ctx) !== ''
            return testOne(op, scalarOf(field, ctx), value as string | string[])
        }
    }
}

// ── description ──────────────────────────────────────────────────────────────

const FIELD_PHRASE: Record<ConditionField, string> = {
    event: 'the event',
    branch: 'the branch',
    baseBranch: 'the target branch',
    label: 'a label',
    labels: 'a label',
    author: 'the author',
    team: 'the author’s team',
    teams: 'the author’s team',
    path: 'a changed file',
    paths: 'a changed file',
    title: 'the title',
    draft: 'the pull request',
    fork: 'the pull request',
    comment: 'the comment',
    comments: 'the comment',
}

const OP_PHRASE: Record<ConditionOp, string> = {
    is: 'is',
    is_not: 'is not',
    in: 'is one of',
    glob: 'matches',
    regex: 'matches the pattern',
    contains: 'contains',
    exists: 'is set',
}

function quote(
    value: string | string[] | boolean,
    field: ConditionField
): string {
    if (typeof value === 'boolean') return ''
    const show = (item: string) =>
        field === 'event'
            ? (PREVIEW_EVENTS.find(
                  (entry) => entry.value === item
              )?.label.toLowerCase() ?? item)
            : `“${item}”`
    return Array.isArray(value) ? value.map(show).join(', ') : show(value)
}

export function describeCondition(
    condition: Condition,
    nested = false
): string {
    switch (condition.type) {
        case 'always':
            return 'always'
        case 'all':
        case 'any': {
            if (condition.of.length === 0)
                return condition.type === 'all' ? 'always' : 'never'
            if (condition.of.length === 1) {
                const [only] = condition.of
                if (only !== undefined) return describeCondition(only, nested)
            }
            const text = condition.of
                .map((entry) => describeCondition(entry, true))
                .join(condition.type === 'all' ? ' and ' : ' or ')
            return nested ? `(${text})` : text
        }
        case 'not':
            // "not the pull request is a draft" reads badly: flip a yes/no field instead.
            if (
                condition.of.type === 'match' &&
                isBooleanField(condition.of.field)
            ) {
                return describeCondition(
                    {
                        ...condition.of,
                        op: condition.of.op === 'is_not' ? 'is' : 'is_not',
                    },
                    nested
                )
            }
            return `not ${describeCondition(condition.of, true)}`
        case 'match': {
            const { field, op, value } = condition
            if (isBooleanField(field)) {
                const yes = (value === true) !== (op === 'is_not')
                return field === 'draft'
                    ? yes
                        ? 'the pull request is a draft'
                        : 'the pull request is not a draft'
                    : yes
                      ? 'the pull request comes from a fork'
                      : 'the pull request is from this repository'
            }
            if (op === 'exists')
                return `${FIELD_PHRASE[field]} ${isListField(field) ? 'exists' : 'is set'}`
            if (
                (field === 'label' || field === 'labels') &&
                (op === 'is' || op === 'in')
            )
                return `a label is ${quote(value, field)}`
            if ((field === 'label' || field === 'labels') && op === 'is_not')
                return `no label is ${quote(value, field)}`
            return `${FIELD_PHRASE[field]} ${OP_PHRASE[op]} ${quote(value, field)}`
        }
    }
}

// ── validation ───────────────────────────────────────────────────────────────

export function validateCondition(condition: Condition): string[] {
    const problems: string[] = []
    const walk = (entry: Condition) => {
        if (entry.type === 'all' || entry.type === 'any') entry.of.forEach(walk)
        else if (entry.type === 'not') walk(entry.of)
        else if (entry.type === 'match') {
            if (entry.op === 'exists' || isBooleanField(entry.field)) return
            const values = Array.isArray(entry.value)
                ? entry.value
                : [String(entry.value)]
            if (
                values.length === 0 ||
                values.every((value) => value.trim() === '')
            ) {
                problems.push(`Enter a value for ${FIELD_PHRASE[entry.field]}.`)
            }
            if (entry.op === 'regex') {
                for (const value of values) {
                    try {
                        new RegExp(value)
                    } catch {
                        problems.push(`“${value}” is not a valid pattern.`)
                    }
                }
            }
        }
    }
    walk(condition)
    return problems
}

/** Whether a condition is the trivial "always" (so the screen can hide an empty rule). */
export function isAlways(condition: Condition): boolean {
    return (
        condition.type === 'always' ||
        (condition.type === 'all' && condition.of.every(isAlways))
    )
}
