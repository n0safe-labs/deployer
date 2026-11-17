export const page = true
export const layout = false

import { z } from 'zod'

export const Route = {
    name: 'DevComponents',
    params: z.object({}),
}
