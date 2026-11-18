import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthSignin',
    params: z.object({}),
    search: z.object({
        /** The one redirect contract (AUTH §3);
         *         * also accepts the legacy names. */
        returnTo: z.string().optional(),
        redirectTo: z.string().optional(),
        callbackUrl: z.string().optional(),
        /** Failure code from a provider, read into the door's one alert. */
        error: z.string().optional(),
    }),
}
