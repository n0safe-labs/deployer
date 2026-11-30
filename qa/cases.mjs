/**
 * Case format:
 *
 *   {
 *     id: 'AREA-NN', area: 'create' | 'update' | 'group',
 *     title, preconditions,        // shown in USE-CASES.md, not executed
 *     steps: [ ['goto', '/groups'], ['click', 'New project'], ... ],
 *     assert: [ ['assertText', '…'], ['assertPath', '^/groups/'] ],
 *   }
 *
 * Step DSL: goto, click, fill, choose, assertText, assertPath, waitForText, wait,
 * press, capturePath, apiGet. `{{run}}` and `{{var}}` interpolate. Cases run in
 * file order and share vars, so later cases reuse `{{projectGroupPath}}` and
 * `{{serviceId}}` captured by earlier ones.
 *
 * `choose` is for Radix/native selects; `click` targets buttons, links, tabs and text.
 */

import { FINTECH_CASES } from './cases/fintech.mjs'
import { ECOMMERCE_CASES } from './cases/ecommerce.mjs'
import { SAAS_CASES } from './cases/saas.mjs'
import { DATA_CASES } from './cases/data.mjs'
import { HEALTHCARE_CASES } from './cases/healthcare.mjs'
import { MEDIA_CASES } from './cases/media.mjs'
import { IOT_CASES } from './cases/iot.mjs'
import { OSS_CASES } from './cases/oss.mjs'
import { ENTERPRISE_CASES } from './cases/enterprise.mjs'
import { STARTUP_CASES } from './cases/startup.mjs'

const SERVICE = '{{run}}-api'

const CORE_CASES = [
    {
        id: 'CREATE-PROJECT-01',
        area: 'create',
        title: 'Create a real project from the groups page',
        preconditions: 'Signed in as an admin; Company group exists.',
        steps: [
            ['goto', '/groups'],
            ['click', 'New project'],
            ['fill', 'Project name', '{{run}} project'],
            ['click', 'Create project'],
            ['assertPath', '^/groups/'],
            ['assertText', '{{run}} project'],
            ['capturePath', 'projectGroupPath', '^/groups/(.+)$'],
        ],
    },
    {
        id: 'CREATE-GROUP-01',
        area: 'group',
        title: 'Create a plain group in the company tree',
        preconditions: 'Company group exists.',
        steps: [
            ['goto', '/groups'],
            ['click', 'New group'],
            ['click', 'Plain group'],
            ['fill', 'Name', 'qa-{{run}}-group'],
            ['click', 'Create group'],
            ['assertPath', 'qa-{{run}}-group'],
            ['assertText', 'qa-{{run}}-group'],
        ],
    },
    {
        id: 'CREATE-SERVICE-01',
        area: 'create',
        title: 'Create an application service inside the new project',
        preconditions: 'CREATE-PROJECT-01 passed; the project group is open.',
        steps: [
            ['goto', '/groups/{{projectGroupPath}}'],
            ['click', 'Add service'],
            ['click', 'Application'],
            ['fill', 'Service name', SERVICE],
            ['wait', 700],
            ['click', 'Create now|Create as draft'],
            ['assertPath', '^/services/[^/]+$'],
            ['capturePath', 'serviceId', '^/services/([^/]+)$'],
            ['assertText', SERVICE],
        ],
    },
    {
        id: 'OPEN-SERVICE-01',
        area: 'create',
        title: 'Open the service page by its id',
        preconditions: 'CREATE-SERVICE-01 captured serviceId.',
        steps: [
            ['goto', '/services/{{serviceId}}'],
            ['assertText', SERVICE],
            ['assertText', 'Internal name'],
            ['assertText', 'Components'],
        ],
    },
    {
        id: 'RENAME-SERVICE-01',
        area: 'update',
        title: 'Rename the service from Edit service',
        preconditions: 'The service exists and is active.',
        steps: [
            ['goto', '/services/{{serviceId}}'],
            ['click', 'Edit service'],
            ['fill', 'Name', '{{run}}-api-renamed'],
            ['click', 'Save service'],
            ['assertText', '{{run}}-api-renamed'],
        ],
    },
    {
        id: 'PAUSE-RESUME-01',
        area: 'update',
        title: 'Pause then resume the service',
        preconditions: 'The service exists and is active.',
        steps: [
            ['goto', '/services/{{serviceId}}'],
            ['click', 'Pause service'],
            ['assertText', 'Paused'],
            ['assertText', 'Resume service'],
            ['click', 'Resume service'],
            ['assertText', 'Pause service'],
        ],
    },
    {
        id: 'DEPLOY-SHEET-01',
        area: 'update',
        title: 'Open the deploy sheet with the service preselected',
        preconditions: 'The service exists; its group declares an environment.',
        steps: [
            ['goto', '/services/{{serviceId}}'],
            ['click', 'Deploy'],
            ['assertText', 'Start a release'],
            ['assertText', 'Deploys the service from the source saved on it'],
            ['assertText', 'Start release'],
        ],
    },
    {
        id: 'GROUP-SETTINGS-01',
        area: 'group',
        title: 'Open the project group settings overview',
        preconditions: 'CREATE-PROJECT-01 passed.',
        steps: [
            ['goto', '/groups/{{projectGroupPath}}?tab=settings'],
            ['assertText', 'What this group sets itself'],
            ['assertText', 'Operations and ownership'],
            ['assertText', 'Releases and approvals'],
        ],
    },
    {
        id: 'COMPOSE-PROPOSAL-01',
        area: 'create',
        title: 'Paste a compose file and get a two-service proposal',
        preconditions: 'A project-backed group exists (compose import needs one).',
        steps: [
            ['goto', '/groups/{{projectGroupPath}}'],
            ['click', 'Add service'],
            ['click', 'Compose file'],
            [
                'fill',
                'Compose file',
                'services:\n  web:\n    image: nginx:alpine\n    ports:\n      - "80:80"\n  cache:\n    image: redis:7\n',
            ],
            ['click', 'Read the file'],
            ['assertText', 'Found 2 compose services'],
            ['assertText', 'Use 2 components as one service'],
        ],
    },
    {
        id: 'BUILD-VAR-DYNAMIC-01',
        area: 'update',
        title: 'Add a dynamic build argument (${{ deployment.commitShort }}) and save it',
        preconditions: 'The service exists; build settings are editable.',
        steps: [
            ['goto', '/services/{{serviceId}}/build'],
            ['click', 'Add argument'],
            ['fill', 'Name of argument 1', 'IMAGE_TAG'],
            ['fill', 'Value of argument 1', '${{ deployment.commitShort }}'],
            ['fillEmpty', 'NAME', 'QA_BUILD_ARG'],
            ['click', 'Save build settings'],
            ['assertText', 'Build settings saved'],
            ['assertText', 'IMAGE_TAG'],
        ],
    },
    {
        id: 'API-SESSION-01',
        area: 'update',
        title: 'The same browser session answers the auth API',
        preconditions: 'Auth resolved by the runner.',
        steps: [
            ['goto', '/'],
            ['apiGet', '/api/api/auth/get-session', 200],
            ['assertText', 'admin@admin.com'],
        ],
    },
]

export const CASES = [
    ...CORE_CASES,
    ...FINTECH_CASES,
    ...ECOMMERCE_CASES,
    ...SAAS_CASES,
    ...DATA_CASES,
    ...HEALTHCARE_CASES,
    ...MEDIA_CASES,
    ...IOT_CASES,
    ...OSS_CASES,
    ...ENTERPRISE_CASES,
    ...STARTUP_CASES,
]
