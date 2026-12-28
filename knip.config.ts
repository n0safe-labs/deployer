import type { KnipConfig } from 'knip'

const config: KnipConfig = {
  // Workspaces to include
  workspaces: {
    '.': {
      entry: [
        'scripts/**/*.ts',
        'vitest.config.mts',
      ],
      project: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx'],
    },
    // ── WHY EVERY api APP NEEDS ITS OWN ENTRY ──────────────────────
    // Without these, the root `.` workspace's `**/*.ts` glob picks the files up
    // as PROJECT files with no ENTRY, so knip reports the whole tree as unused
    // (84 files) purely for want of a declared start point. An entry is the
    // root module and the boot script; everything reachable from those is live.
    //
    // `shared/` is not an app: it is a package, and is covered by the
    // `packages/**` entry below.
    'apps/api/tier/bff': {
      entry: ['src/main.ts', 'src/cli.ts', 'vitest.config.mts'],
      project: ['src/**/*.ts', 'src/**/*.tsx'],
    },
    'apps/api/tier/*': {
      entry: ['src/main.ts', 'vitest.config.mts'],
      project: ['src/**/*.ts'],
    },
    'apps/workers/*': {
      entry: ['src/main.ts', 'vitest.config.mts'],
      project: ['src/**/*.ts'],
    },
    'apps/api/shared': {
      entry: [
        'src/server/index.ts',
        'src/auth.ts',
        'src/e2e-harness/vitest/setup.ts',
        'vitest.config.mts',
      ],
      project: ['src/**/*.ts'],
    },
    'apps/dashboard': {
      entry: [
        'next.config.ts',
        'src/app/**/*.{ts,tsx}',
        'src/proxy.ts',
        'vitest.config.mts',
      ],
      project: ['src/**/*.{ts,tsx}'],
    },
    'apps/setup': {
      entry: [
        'next.config.ts',
        'src/app/**/*.{ts,tsx}',
        'src/instrumentation.ts',
        'src/proxy.ts',
        'vitest.config.mts',
      ],
      project: ['src/**/*.{ts,tsx}'],
    },
    'apps/setup/ui': {
      entry: ['src/main.tsx', 'vite.config.ts'],
      project: ['src/**/*.{ts,tsx}'],
    },
    'apps/relay': {
      entry: ['src/main.ts', 'vitest.config.mts'],
      project: ['src/**/*.ts'],
    },
    'apps/cli': {
      entry: ['src/main.ts', 'vitest.config.mts'],
      project: ['src/**/*.ts'],
    },
    'apps/mcp': {
      entry: ['src/main.ts', 'vitest.config.mts'],
      project: ['src/**/*.ts'],
    },
    'tooling/**': {
      entry: [
        'src/index.ts',
        'src/index.tsx',
        'vitest.config.ts',
        'vitest.config.mts',
      ],
      project: ['src/**/*.ts', 'src/**/*.tsx'],
    },
    'apps/doc': {
      entry: [
        'src/app/**/*.tsx',
        'src/app/**/*.ts',
        'next.config.ts',
        'source.config.ts',
      ],
      project: ['src/**/*.ts', 'src/**/*.tsx', 'content/**/*.mdx'],
    },
    'packages/**': {
      entry: [
        'src/index.ts',
        'src/index.tsx',
        'vitest.config.ts',
        'vitest.config.mts',
      ],
      project: ['src/**/*.ts', 'src/**/*.tsx'],
    },
  },

  // Ignore patterns - files to exclude from analysis
  ignore: [
    // Build outputs
    '**/dist/**',
    '**/.next/**',
    '**/build/**',
    '**/coverage/**',
    '**/.turbo/**',
    '**/public/**',
    
    // Node modules
    '**/node_modules/**',
    
    // Test files (Knip has special handling for these)
    '**/__tests__/**',
    '**/*.test.ts',
    '**/*.test.tsx',
    '**/*.spec.ts',
    '**/*.spec.tsx',
    '**/*.e2e-spec.ts',
    '**/*.e2e-spec.tsx',
    '**/*.e2e.ts',
    '**/e2e/**',
    
    // Config files that are used but not explicitly imported
    '**/.eslintrc.js',
    '**/eslint.config.ts',
    '**/prettier.config.js',
    '**/postcss.config.mjs',
    '**/tailwind.config.ts',
    '**/tailwind.config.mts',
    
    // Docker and CI files
    '**/Dockerfile*',
    '**/.dockerignore',
    '**/.github/**',
    
    // Environment and config
    '**/.env*',
    '**/tsconfig*.json',
    
    // Documentation
    '**/*.md',
    '**/AGENTS.md',
    
    // Generated files
  ],

  // Ignore certain dependencies that are used but hard to detect
  ignoreDependencies: [
    // Runtime dependencies used in ways Knip can't detect
    '@types/node', // TypeScript types
    '@types/react',
    '@types/react-dom',
    
    // Build tools
    'typescript',
    'vite',
    'turbo',
    
    // Linting and formatting (used via CLI)
    'eslint',
    'prettier',
    
    // Docker and environment tools
    'dotenv-cli',
    'concurrently',
    'cross-env',
    'rimraf',
    
    // Testing framework (used via CLI)
    'vitest',
    '@vitest/ui',
    '@vitest/coverage-v8',
    'nyc',
    
    // Next.js peer dependencies
    'next',
    'react',
    'react-dom',
    
    // NestJS CLI tools
    '@nestjs/cli',
    '@nestjs/schematics',
    
    // PostCSS plugins (used via config)
    '@tailwindcss/postcss',
    'tailwindcss',
    
    // Scripts and CLI tools
    '@n0safe/envcli',
    '@n0safe/trycli',
    '@n0safe/rununtil',
  ],

  // Ignore binaries that are called but not in dependencies
  ignoreBinaries: [
    'docker',
    'docker-compose',
    'bun',
    'bunx',
    'sh',
  ],

  // Ignore exports from certain files (used by external tools)
  ignoreExportsUsedInFile: {
    interface: true,
    type: true,
  },

  // Plugin configurations
  next: {
    entry: [
      'next.config.ts',
      'src/middleware.ts',
      'src/app/**/*.tsx',
      'src/app/**/*.ts',
    ],
  },
  
  vitest: {
    // Glob, not the exact name: the web app names its setups per project
    // (`vitest.setup.unit.ts` / `vitest.setup.e2e.ts`) so each one is obviously
    // bound to a single environment. An exact `vitest.setup.ts` entry would
    // leave those files unreferenced and knip would report them as unused.
    entry: ['vitest.config.{ts,mts}', 'vitest.setup*.ts'],
  },
}

export default config
