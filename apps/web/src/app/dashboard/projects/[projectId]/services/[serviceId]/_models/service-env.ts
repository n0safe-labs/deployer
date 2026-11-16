import z from 'zod/v4'

/**
 * Selected environment for the service workspace, in `?env=`.
 *
 * Environments are free-form names on the service links, so the schema accepts
 * any string. `all` means "no narrowing" and is the default so a shared link
 * without the parameter behaves exactly like the old page.
 */
export const serviceEnvSchema = z.object({
    env: z.string().default('all'),
})

export type ServiceEnvQuery = z.infer<typeof serviceEnvSchema>
