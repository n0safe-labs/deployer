/**
 * One header literal, three readers: the route fallback, the Suspense fallback
 * and the client frame. A page that repeats its title/description in two files
 * drifts the moment one is edited (`wave-4/26` D6).
 */
export const ANALYTICS_DESCRIPTION =
    'Deployment activity over the range you pick — with the runs behind each spike — and the current health of every service.'

export const ANALYTICS_HEADER = {
    template: 'overview',
    eyebrow: 'Platform',
    title: 'Analytics',
    description: ANALYTICS_DESCRIPTION,
} as const
