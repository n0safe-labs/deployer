import z from 'zod/v4'

import { projectNotificationConfigSchema } from '@deployer/contracts-entities'

/**
 * What the notification config reads back.
 *
 * The Slack webhook URL is a WRITE-ONLY secret: it grants posting to the channel, so
 * any caller holding `read` (a viewer included) must not receive it. The read names the
 * host and the last four characters of the path only, and says separately whether one is
 * stored (`PROJ-009` shape, matching `maskTarget` on a notification channel).
 */
export const projectNotificationConfigViewSchema =
    projectNotificationConfigSchema.extend({
        slackWebhookUrl: z.string().optional(),
        slackWebhookConfigured: z.boolean(),
    })
