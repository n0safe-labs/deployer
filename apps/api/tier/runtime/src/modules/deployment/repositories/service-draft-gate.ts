import { RuntimeInvalid } from '../../../core/runtime.errors'

export function assertServiceDeployable(
    state: string | null | undefined
): void {
    if (state === 'draft') {
        throw new RuntimeInvalid({
            reason: 'Service is a draft; publish it before deploying.',
        })
    }
}
