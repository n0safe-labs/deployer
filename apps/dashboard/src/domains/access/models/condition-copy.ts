/**
 * Copy for the newer grant-condition inputs (cidr, ip-range, weekday).
 * `.ts` module so JSX renders expressions and stays outside the literal scan.
 */
export const CONDITION_COPY = {
    cidrOption: 'CIDR network',
    ipRangeOption: 'IP address range',
    weekdayOption: 'Weekday (UTC)',
    cidrPlaceholder: '10.0.0.0/8 or 2001:db8::/32',
    ipFromPlaceholder: '203.0.113.0',
    ipToPlaceholder: '203.0.113.255',
    ipRangeFromLabel: 'From address (`from`)',
    ipRangeToLabel: 'To address (`to`)',
    requestFactNote:
        'This condition is evaluated against request facts. When the request IP or UTC clock fact is missing the server refuses rather than allowing.',
    weekdays: [
        { value: 0, label: 'Sunday' },
        { value: 1, label: 'Monday' },
        { value: 2, label: 'Tuesday' },
        { value: 3, label: 'Wednesday' },
        { value: 4, label: 'Thursday' },
        { value: 5, label: 'Friday' },
        { value: 6, label: 'Saturday' },
    ],
} as const
