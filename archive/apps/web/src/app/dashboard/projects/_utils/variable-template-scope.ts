import type { VariableTemplate } from '../_components/environments/types'

/**
 * Where a variable template lives (WEB-055).
 *
 * The project-scoped routes exist and the UI sends the project id, but the
 * template entity has no `projectId`: the API returns one shared list
 * (`findTemplatesByProject` ignores its argument, see the repository TODO).
 * A template is therefore only shown as project-scoped when the API actually
 * names this project as its owner; otherwise the UI says "global" instead of
 * pretending the request path made it project-scoped.
 */
export type VariableTemplateScope =
    | { readonly kind: 'project'; readonly projectId: string }
    | { readonly kind: 'global'; readonly reason: string }

export const GLOBAL_TEMPLATE_SCOPE_REASON =
    'The API has no project owner on a template yet, so this list is shared by every project.'

export function variableTemplateScope(
    template: Pick<VariableTemplate, 'id'> & {
        /** Present only once the contract stores/reports the owner. */
        readonly projectId?: string | null
    },
    projectId: string
): VariableTemplateScope {
    return template.projectId === projectId
        ? { kind: 'project', projectId }
        : { kind: 'global', reason: GLOBAL_TEMPLATE_SCOPE_REASON }
}

/** The label the scope badge shows; keeps "project" from being implied. */
export function variableTemplateScopeLabel(
    scope: VariableTemplateScope
): string {
    return scope.kind === 'project' ? 'This project' : 'Global'
}

export function variableTemplateParams(projectId: string): { id: string }
export function variableTemplateParams(
    projectId: string,
    templateId: string
): { id: string; templateId: string }
export function variableTemplateParams(
    projectId: string,
    templateId?: string
): { id: string; templateId?: string } {
    return templateId === undefined
        ? { id: projectId }
        : { id: projectId, templateId }
}
