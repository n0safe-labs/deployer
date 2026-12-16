import { Context } from 'effect'

import {
    DEFAULT_G04_CONFIG,
    resolveG04Config,
    type RuntimeAppG04ConfigShape,
} from './runtime-app.g04.rules'

export class RuntimeAppG04Config extends Context.Service<
    RuntimeAppG04Config,
    RuntimeAppG04ConfigShape
>()('runtime/RuntimeAppG04Config') {}

export const defaultG04Config = (): RuntimeAppG04ConfigShape =>
    DEFAULT_G04_CONFIG

export const liveG04Config = (
    env: Record<string, string | undefined> = process.env
): RuntimeAppG04ConfigShape => resolveG04Config(env)
