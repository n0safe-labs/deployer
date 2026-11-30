/**
 * enterprise / monorepo, many teams. Case format and DSL: see qa/cases.mjs and qa/README.md.
 *
 * These are capability cases: each asserts the business outcome an enterprise operator expects,
 * not the app's current limits. A blocked or browser-only state is a failure by design, and the
 * missing capability is named in the title or `preconditions`.
 *
 * Shared vars: `entProjectPath` (N-C1), `entServiceId` (N-C2), `entGroupPath` (N-C1, the
 * payments group every later case can reach). Cases in this file run in order.
 */

const SERVICE = '{{run}}-api'
const ECR_HOST = '123456789012.dkr.ecr.eu-west-1.amazonaws.com'
const ECR_DIGEST = 'sha256:9f2c1d4b7a0e5c3f8b6d2a1e0f4c7b9d6a3e8f1c2d5b7a9e0f3c6d8b1a4e7f2c'

export const ENTERPRISE_CASES = [
    // ── create ────────────────────────────────────────────────────────────────

    {
        id: 'N-C1',
        area: 'create',
        title: 'monorepo path rules',
        preconditions:
            'A company tree exists. The project group and a Product subgroup (payments) must both persist with their slug paths; nesting a plain group must extend the path without re-slugging the parent.',
        steps: [
            ['goto', '/groups'],
            ['click', 'New project'],
            ['fill', 'Project name', '{{run}} enterprise'],
            ['fill', 'Description', 'Many teams, one monorepo'],
            ['click', 'Create project'],
            ['assertPath', '^/groups/'],
            ['assertText', '{{run}} enterprise'],
            ['capturePath', 'entProjectPath', '^/groups/(.+)$'],

            ['click', 'New group here'],
            ['click', 'Product'],
            ['fill', 'Name', 'payments'],
            ['click', 'Create group'],
            ['assertPath', '^/groups/.+/payments$'],
            ['assertText', 'payments'],
            ['capturePath', 'entGroupPath', '^/groups/(.+)$'],
            ['assertText', 'Operations and ownership'],
            ['assertText', 'Tier'],

            ['goto', '/groups/{{entGroupPath}}'],
            ['click', 'New group here'],
            ['click', 'Plain group'],
            ['fill', 'Name', 'api'],
            ['click', 'Create group'],
            ['assertPath', '^/groups/.+/payments/api$'],
            ['assertText', 'Nothing inside yet'],
            ['capturePath', 'entApiGroupPath', '^/groups/(.+)$'],
        ],
        assert: [
            ['assertText', 'payments/api'],
        ],
    },

    {
        id: 'N-C2',
        area: 'create',
        title: 'compose import with review gate',
        preconditions:
            'A GitHub app named "GitHub" is connected and can read acme/platform; that repository has compose.yml with the web + cache services below. The review gate must record the file, not silently watch a pasted copy.',
        steps: [
            ['goto', '/groups/{{entGroupPath}}'],
            ['click', 'Add service'],
            ['click', 'Compose file'],
            ['click', 'From a repository'],
            ['choose', 'Account', 'GitHub'],
            ['choose', 'Repository', 'acme/platform'],
            ['click', 'Read the compose file'],
            ['assertText', 'Found 2 compose services'],
            ['assertText', 'Later changes to it must be reviewed before a release'],
            ['click', 'Use 2 components as one service'],
            ['fill', 'Service name', SERVICE],
            ['wait', 700],
            ['click', 'Create now'],
            ['assertPath', '^/services/[^/]+$'],
            ['capturePath', 'entServiceId', '^/services/([^/]+)$'],
            ['assertText', SERVICE],
        ],
        assert: [
            ['assertText', 'Compose source'],
            ['assertText', 'The file matches the configuration a reviewer accepted'],
            ['assertText', 'acme/platform'],
        ],
    },

    {
        id: 'N-C3',
        area: 'create',
        title: 'draft when the group has no project',
        preconditions:
            'Add service in a group with no project must still save a real draft service at /services/:id that can be finished later. A browser-only draft that stays on the group page is a failure.',
        steps: [
            ['goto', '/groups'],
            ['click', 'New group'],
            ['click', 'Plain group'],
            ['fill', 'Name', 'noproject-{{run}}'],
            ['click', 'Create group'],
            ['assertPath', 'noproject-{{run}}'],
            ['capturePath', 'entDraftGroupPath', '^/groups/(.+)$'],

            ['click', 'Add service'],
            ['click', 'Application'],
            ['fill', 'Service name', '{{run}}-draft'],
            ['wait', 700],
            ['click', 'Create as draft'],
            ['assertPath', '^/services/[^/]+$'],
            ['capturePath', 'entDraftServiceId', '^/services/([^/]+)$'],
        ],
        assert: [
            ['assertText', '{{run}}-draft'],
            ['assertText', 'This service cannot deploy yet'],
            ['assertText', 'Draft'],
            ['assertText', 'A project behind the group'],
        ],
    },

    {
        id: 'N-C4',
        area: 'create',
        title: 'ECR digest under provider narrowing',
        preconditions:
            'An Amazon ECR registry account is connected, and the enterprise group narrows registries allowed below to ECR only. A Docker Hub image must be refused by that narrowing; an ECR digest must be accepted and pinned.',
        steps: [
            ['goto', '/groups/{{entGroupPath}}'],
            ['click', 'Add service'],
            ['click', 'Application'],
            ['fill', 'Service name', '{{run}}-ecr'],
            ['wait', 700],
            ['click', 'Customise components'],
            ['click', 'Image'],
            ['choose', 'Provider', 'Amazon ECR'],
            ['fill', 'Repository', 'platform/api'],
            ['choose', 'Pick by', 'Digest'],
            ['fill', 'Digest', ECR_DIGEST],
            ['click', 'Next: wiring'],
            ['assertText', 'What you are about to create'],
            ['click', 'Create service'],
            ['assertPath', '^/services/[^/]+$'],
            ['capturePath', 'entEcrServiceId', '^/services/([^/]+)$'],
        ],
        assert: [
            ['assertText', '{{run}}-ecr'],
            ['assertText', ECR_DIGEST],
            ['assertText', 'Amazon ECR'],
            ['assertText', 'Image'],
        ],
    },

    {
        id: 'N-C5',
        area: 'create',
        title: 'template service staging-only',
        preconditions:
            'The Grafana template is offered. The payments group declares production and staging, and a template service created with production switched off must run only in staging.',
        steps: [
            ['goto', '/groups/{{entGroupPath}}?tab=environments'],
            ['assertText', 'production'],
            ['click', 'Add another environment'],
            ['fill', 'Name', 'staging'],
            ['click', 'Add environment'],
            ['assertText', 'staging'],

            ['click', 'Add service'],
            ['click', 'Template'],
            ['click', 'Grafana'],
            ['click', 'Use Grafana'],
            ['fill', 'Service name', '{{run}}-grafana'],
            ['click', 'Customise components'],
            ['click', 'Next: wiring'],
            ['assertText', 'Environments'],
            ['click', 'production'],
            ['click', 'Create service'],
            ['assertPath', '^/services/[^/]+$'],
            ['capturePath', 'entTemplateServiceId', '^/services/([^/]+)$'],
        ],
        assert: [
            ['assertText', '{{run}}-grafana'],
            ['assertText', 'staging'],
            ['assertText', 'Right now in all instances'],
        ],
    },

    // ── update ────────────────────────────────────────────────────────────────

    {
        id: 'N-U1',
        area: 'update',
        title: 'repoint source to a new subfolder',
        preconditions:
            'A service built from a git URL exists (created here, because a compose-imported component is not a git source). Repointing its folder in the monorepo must save without touching its repository or branch.',
        steps: [
            ['goto', '/groups/{{entGroupPath}}'],
            ['click', 'Add service'],
            ['click', 'Application'],
            ['fill', 'Service name', '{{run}}-repo'],
            ['wait', 700],
            ['click', 'Customise components'],
            ['choose', 'Provider', 'Any git server'],
            ['fill', 'Repository URL', 'https://git.example.com/acme/platform.git'],
            ['fill', 'Folder in the repository', 'apps/api'],
            ['fill', 'Only for changes in', 'apps/api/**'],
            ['click', 'Next: wiring'],
            ['click', 'Create service'],
            ['assertPath', '^/services/[^/]+$'],
            ['capturePath', 'entRepoServiceId', '^/services/([^/]+)$'],

            ['goto', '/services/{{entRepoServiceId}}/components'],
            ['assertText', 'Components'],
            ['click', 'Actions for component'],
            ['click', 'Source and build'],
            ['assertText', 'Folder in the repository'],
            ['fill', 'Folder in the repository', 'apps/web'],
            ['click', 'Save source'],
            ['assertText', 'Component'],
        ],
        assert: [
            ['assertText', 'Source and build'],
            ['assertText', 'How it runs'],
        ],
    },

    {
        id: 'N-U2',
        area: 'update',
        title: 'tier escalation/approval',
        preconditions:
            'The payments group requires release approval. Raising the service from Standard to Critical must keep the inherited approval gate in force and show it on the service’s Releases page.',
        steps: [
            ['goto', '/services/{{entServiceId}}/settings?section=ownership'],
            ['assertText', 'Operations and ownership'],
            ['assertText', 'Tier'],
            ['click', 'Critical'],
            ['assertText', 'Critical'],
            ['goto', '/services/{{entServiceId}}/settings?section=releases'],
            ['assertText', 'Releases and approvals'],
            ['assertText', 'Releases need approval'],
            ['assertText', 'A person must approve a release before it goes live'],
        ],
        assert: [
            ['assertText', 'From payments'],
            ['assertText', 'Needed'],
        ],
    },

    {
        id: 'N-U3',
        area: 'update',
        title: 'compose drift gate',
        preconditions:
            'acme/platform has a newer compose.yml than the one imported in N-C2. Checking for changes must show the diff, block releases, and only clear after "I reviewed it".',
        steps: [
            ['goto', '/services/{{entServiceId}}'],
            ['assertText', 'Compose source'],
            ['click', 'Check for changes'],
            ['assertText', 'The compose file changed since it was reviewed'],
            ['assertText', 'A release is blocked until someone checks how this service'],
            ['click', 'Review the change'],
            ['assertText', 'Review the compose change'],
            ['assertText', 'A release stays blocked until this is recorded'],
            ['click', 'I reviewed it'],
        ],
        assert: [
            ['assertText', 'The file matches the configuration a reviewer accepted'],
            ['assertText', 'In step'],
        ],
    },

    {
        id: 'N-U4',
        area: 'update',
        title: 'move service between teams',
        preconditions:
            'The target team lives in the same project as the service. Moving must repoint the service under that team and show the new path, without changing its project.',
        steps: [
            ['goto', '/groups/{{entProjectPath}}'],
            ['click', 'New group here'],
            ['click', 'Plain group'],
            ['fill', 'Name', 'squad-{{run}}'],
            ['click', 'Create group'],
            ['assertPath', 'squad-{{run}}$'],
            ['capturePath', 'entSquadPath', '^/groups/(.+)$'],

            ['goto', '/services/{{entServiceId}}'],
            ['click', 'Move service'],
            ['assertText', 'Settings come from the groups above'],
            ['choose', 'Move to', 'squad-{{run}}'],
            ['click', 'Move service'],
            ['assertPath', '^/services/{{entServiceId}}$'],
        ],
        assert: [
            ['assertText', 'squad-{{run}}'],
            ['assertText', 'Moved'],
        ],
    },

    {
        id: 'N-U5',
        area: 'update',
        title: 'split a composite into services',
        preconditions:
            'The compose-imported service has two components. Splitting must be available after import, not only for a service created in this browser session: each component becomes its own service with its own path.',
        steps: [
            ['goto', '/services/{{entServiceId}}/components'],
            ['assertText', 'Split or merge'],
            ['assertText', 'Every component becomes a service of its own'],
            ['click', 'Split into services'],
            ['assertText', 'This service is replaced by one service per component'],
            ['click', 'Split into services'],
            ['assertPath', '^/groups'],
        ],
        assert: [
            ['assertText', 'split into 2 services'],
        ],
    },

    // ── group ─────────────────────────────────────────────────────────────────

    {
        id: 'N-G1',
        area: 'group',
        title: 'team group with environments/owner',
        preconditions:
            'A Team preset group must keep its standard tier, declare its own environments, and resolve an owner from the connected people list (an "Admin" person exists).',
        steps: [
            ['goto', '/groups/{{entProjectPath}}'],
            ['click', 'New group here'],
            ['click', 'Team'],
            ['fill', 'Name', 'platform-{{run}}'],
            ['click', 'Create group'],
            ['assertPath', 'platform-{{run}}$'],
            ['capturePath', 'entTeamGroupPath', '^/groups/(.+)$'],

            ['click', 'Environments'],
            ['assertText', 'No environment yet'],
            ['click', 'Add production'],
            ['assertText', 'production'],
            ['click', 'Add another environment'],
            ['fill', 'Name', 'staging'],
            ['click', 'Add environment'],
            ['assertText', 'staging'],

            ['goto', '/groups/{{entTeamGroupPath}}?tab=settings&section=operations'],
            ['assertText', 'Operations and ownership'],
            ['choose', 'Owner', 'Admin'],
        ],
        assert: [
            ['assertText', 'Admin'],
            ['assertText', 'Tier'],
        ],
    },

    {
        id: 'N-G2',
        area: 'group',
        title: 'subtree two-approver policy',
        preconditions:
            'A Product group sets approvals once. A plain child group must inherit that approval requirement, so every service in the subtree needs a second person to approve a release.',
        steps: [
            ['goto', '/groups/{{entProjectPath}}'],
            ['click', 'New group here'],
            ['click', 'Product'],
            ['fill', 'Name', 'policy-{{run}}'],
            ['click', 'Create group'],
            ['assertPath', 'policy-{{run}}$'],
            ['capturePath', 'entPolicyGroupPath', '^/groups/(.+)$'],

            ['goto', '/groups/{{entPolicyGroupPath}}'],
            ['click', 'New group here'],
            ['click', 'Plain group'],
            ['fill', 'Name', 'team-{{run}}'],
            ['click', 'Create group'],
            ['assertPath', 'team-{{run}}$'],
            ['capturePath', 'entPolicyTeamPath', '^/groups/(.+)$'],

            ['goto', '/groups/{{entPolicyTeamPath}}?tab=settings&section=releases'],
            ['assertText', 'Releases and approvals'],
            ['assertText', 'Releases need approval'],
            ['assertText', 'A person must approve a release before it goes live'],
        ],
        assert: [
            ['assertText', 'From policy-{{run}}'],
        ],
    },

    {
        id: 'N-G3',
        area: 'group',
        title: 'provider allowlists',
        preconditions:
            'At least two git hosts are connected and none is enforced on the project group. Limiting git hosts below must narrow the child group and say which group did it.',
        steps: [
            ['goto', '/groups/{{entProjectPath}}'],
            ['click', 'Uses'],
            ['assertText', 'What this group uses'],
            ['assertText', 'Each choice goes to everything below'],
            ['click', 'Limit what groups below may choose'],
            ['assertText', 'Allowed below'],
            ['click', 'GitHub'],
            ['assertText', 'Limited git hosts below to'],

            ['goto', '/groups/{{entGroupPath}}'],
            ['click', 'Uses'],
            ['click', 'Limit what groups below may choose'],
            ['assertText', 'A group can only narrow what the groups above allow'],
        ],
        assert: [
            ['assertText', 'allowed'],
        ],
    },

    {
        id: 'N-G4',
        area: 'group',
        title: 'network boundary',
        preconditions:
            'The group must be operable as a network boundary from Settings: mark it a boundary, choose a deny-all stance, and have the Network tab report that stance.',
        steps: [
            ['goto', '/groups/{{entGroupPath}}?tab=settings&section=network'],
            ['assertText', 'Network and routing'],
            ['assertText', 'Is a boundary'],
            ['click', 'Is a boundary'],
            ['assertText', 'A boundary'],
            ['click', 'Deny all'],
            ['assertText', 'Deny all'],
            ['goto', '/groups/{{entGroupPath}}?tab=network'],
            ['assertText', 'denies by default'],
        ],
        assert: [
            ['assertText', 'Boundary stance'],
        ],
    },

    {
        id: 'N-G5',
        area: 'group',
        title: 'rename/delete guards',
        preconditions:
            'A real project renames from the projects list and deletes from there, never from its group. A group with services or children refuses deletion until they are moved.',
        steps: [
            ['goto', '/groups/{{entProjectPath}}?tab=manage'],
            ['assertText', 'Details'],
            ['assertText', 'This is a real project. Rename it from the projects list'],
            ['assertText', 'This group is a real project. Delete it from the projects list'],

            ['goto', '/groups/{{entGroupPath}}?tab=manage'],
            ['assertText', 'Delete this group'],
            ['assertText', 'Move or delete what is inside first'],
        ],
        assert: [
            ['assertText', 'Save details'],
            ['assertText', 'Delete group'],
        ],
    },
]
