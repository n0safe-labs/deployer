export type ListWindowNoun =
    'invitation' | 'key' | 'role' | 'assignment' | 'capability'

export const LIST_WINDOW_COPY = {
    showMore: 'Show more',
    nouns: {
        invitation: { one: 'invitation', many: 'invitations' },
        key: { one: 'key', many: 'keys' },
        role: { one: 'role', many: 'roles' },
        assignment: { one: 'assignment', many: 'assignments' },
        capability: { one: 'capability', many: 'capabilities' },
    },
    summary: (
        shown: number,
        total: number,
        noun: { readonly one: string; readonly many: string }
    ) =>
        shown >= total
            ? `All ${String(total)} ${total === 1 ? noun.one : noun.many} are shown.`
            : `Showing the first ${String(shown)} of ${String(total)} ${noun.many}.`,
} as const
