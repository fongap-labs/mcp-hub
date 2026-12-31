# Agent Guide

Follow the central rules in [Action Worker AGENTS.md](https://github.com/fongap-labs/action-worker/blob/main/AGENTS.md); central rules and machine-executable policy win on conflict.

Repository conventions live in `docs/README.md`. `main` is the only PR target (`dev` is retired). Preserve MCP modules, OAuth Resource, tool identifiers, Runner protocol, HTTP paths, database schema and client compatibility contracts. Production deployment goes only through Action Worker. Never write credentials or overwrite existing encryption keys. Interfaces, comments and logs use English; maintenance documents use Simplified Chinese. Run `npm run validate` before submitting.

## Architecture and Languages

- Target stack is **Rust + TypeScript** (strict): TypeScript / Node.js for UI, orchestration, API/gateway, MCP, plugins and cross-platform engineering/CI scripts; Rust for performance-sensitive paths, low-level system capabilities, security cores and zero-runtime-dependency cross-platform single-file tools.
- Additions are strictly controlled; legacy code migrates incrementally with zero breakage and no performance regression. Do not add a third language without clear benefit or rewrite simple glue in Rust. Public scripts use Node built-ins and Web standards; OS-specific implementations are confined to thin adapters; legacy JS/TS and OS-specific scripts migrate incrementally.

## Collaboration Rules

- Work to the task's requirements without adding extra gates or processes.
- When explaining design intent, inspect git commit / PR history; state clearly when the history does not say.
- Keep PR descriptions at most 40 lines using Why / What changed / Scope / Tradeoffs / Blast Radius / Verification; put logs and long tables behind links.
