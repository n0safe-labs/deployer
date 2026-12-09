import type {
    AlertRuleComparator,
    AlertRuleCondition,
    AlertSilence,
} from '@deployer/bff-contracts/modules/alerts'

const COMPARATOR_WORDS: Readonly<Record<AlertRuleComparator, string>> = {
    gt: '>',
    gte: '≥',
    lt: '<',
    lte: '≤',
    eq: '=',
    neq: '≠',
}

/** The condition in the operator's words; the server stores the same parts. */
export function conditionWords(condition: AlertRuleCondition): string {
    if (condition.kind === 'event')
        return `event ${condition.eventType ?? '(missing)'}`
    const base = `${condition.kind} ${condition.metric ?? '(missing)'}`
    const compared =
        condition.comparator !== null && condition.threshold !== null
            ? ` ${COMPARATOR_WORDS[condition.comparator]} ${String(condition.threshold)}`
            : ''
    const held =
        condition.durationSeconds > 0
            ? ` for ${String(condition.durationSeconds)}s`
            : ''
    return `${base}${compared}${held}`
}

/** What a silence covers, in the operator's words. */
export function silenceTargetWords(silence: AlertSilence): string {
    switch (silence.scope) {
        case 'platform':
            return 'Platform'
        case 'project':
            return `Project ${silence.projectId ?? '—'}`
        case 'service':
            return `Service ${silence.serviceId ?? '—'}`
        case 'rule':
            return `Rule ${silence.ruleId ?? '—'}`
        case 'label':
            return `Label ${silence.labelKey ?? '—'}${
                silence.labelValue === null ? '' : `=${silence.labelValue}`
            }`
    }
}
