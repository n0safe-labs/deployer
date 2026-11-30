import { describe, expect, it } from 'vitest'

import {
    GLOBAL_TEMPLATE_SCOPE_REASON,
    variableTemplateParams,
    variableTemplateScope,
    variableTemplateScopeLabel,
} from '../variable-template-scope'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'

describe('variableTemplateScope', () => {
    it('labels a template without an owner as global', () => {
        const scope = variableTemplateScope({ id: 'tpl-1' }, PROJECT_ID)

        expect(scope).toEqual({
            kind: 'global',
            reason: GLOBAL_TEMPLATE_SCOPE_REASON,
        })
        expect(variableTemplateScopeLabel(scope)).toBe('Global')
    })

    it('only claims project scope when the row names this project', () => {
        const scope = variableTemplateScope(
            { id: 'tpl-1', projectId: PROJECT_ID },
            PROJECT_ID
        )

        expect(scope).toEqual({ kind: 'project', projectId: PROJECT_ID })
        expect(variableTemplateScopeLabel(scope)).toBe('This project')
    })

    it('does not claim another project template as this project', () => {
        expect(
            variableTemplateScope(
                { id: 'tpl-1', projectId: 'other-project' },
                PROJECT_ID
            ).kind
        ).toBe('global')
    })
})

describe('variableTemplateParams', () => {
    it('sends the project id on the project-scoped route', () => {
        expect(variableTemplateParams(PROJECT_ID)).toEqual({ id: PROJECT_ID })
    })

    it('adds the template id only for update/delete', () => {
        expect(variableTemplateParams(PROJECT_ID, 'tpl-1')).toEqual({
            id: PROJECT_ID,
            templateId: 'tpl-1',
        })
    })
})
