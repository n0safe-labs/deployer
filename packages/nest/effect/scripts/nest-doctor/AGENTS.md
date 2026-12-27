# Nest Doctor scope

- Keep the scanner read-only. It must not import or bootstrap the application it is inspecting.
- Static findings must distinguish confirmed, high-confidence, inferred and unverified conclusions. Never report an external/dynamic provider as definitely missing solely because source analysis could not resolve it.
- Treat Nest module visibility accurately: own providers, imported modules' exports and reachable global-module exports. Never make sibling or parent providers implicitly visible.
- Keep the runtime log parser independent from static source parsing so it can diagnose captured logs without repository source.
- Add a fixture for every new diagnostic rule in doctor.spec.ts.
- Update docs/architecture/nest-doctor.md when adding rules, commands, output formats or supported Nest patterns.
- Preserve the existing narrow CI DI gates; do not make a broad scanner a CI blocker until its findings have been reviewed against dynamic module registration in every API service.
