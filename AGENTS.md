# Agent Guide

Follow the central rules in [Action Worker AGENTS.md](https://github.com/fongap-labs/action-worker/blob/main/AGENTS.md); central rules and machine-executable policy win on conflict.

Repository conventions live in `docs/README.md`. `main` is the only PR target (`dev` is retired). Preserve MCP modules, OAuth Resource, tool identifiers, Runner protocol, HTTP paths, database schema and client compatibility contracts. Production deployment goes only through Action Worker. Never write credentials or overwrite existing encryption keys. Interfaces, comments and logs use English; maintenance documents use Simplified Chinese. Run `npm run validate` before submitting.
