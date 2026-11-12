import { defineRelations } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'

import * as authSchema from '@deployer/nest-schema/global/identity/auth'

import { createBetterAuth, provisioningSecret } from './config/auth/auth'

export type Auth = ReturnType<typeof createBetterAuth>['auth']

// Export an auth instance using the factory with config object directly
export const auth = createBetterAuth(
    drizzle.mock({ relations: defineRelations(authSchema) }),
    {
        DEV_AUTH_KEY: process.env.DEV_AUTH_KEY,
        DEFAULT_ADMIN_EMAIL: process.env.DEFAULT_ADMIN_EMAIL,
        NODE_ENV: process.env.NODE_ENV ?? 'development',
        BASE_URL: process.env.NEXT_PUBLIC_API_URL,
        APP_URL: process.env.APP_URL,
        NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
        TRUSTED_ORIGINS: process.env.TRUSTED_ORIGINS,
        AUTH_BASE_DOMAIN: process.env.AUTH_BASE_DOMAIN,
    },
    provisioningSecret()
).auth
