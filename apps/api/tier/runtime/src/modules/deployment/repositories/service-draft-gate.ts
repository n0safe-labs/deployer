import { assertServiceNotDraft } from '../rules/service-draft.guard'

export function assertServiceDeployable(
    state: string | null | undefined
): void {
    assertServiceNotDraft(state)
}
