import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'SettingsIntegrationsNotifications',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        new: z
            .enum([
                'slack',
                'discord',
                'webhook',
                'push',
                'ntfy',
                'gotify',
                'pushover',
                'mattermost',
                'teams',
                'lark',
                'resend',
                'apprise',
            ])
            .optional(),
        edit: z.string().optional(),
        route: z.string().optional(),
        newRoute: z.boolean().optional(),
    }),
}
