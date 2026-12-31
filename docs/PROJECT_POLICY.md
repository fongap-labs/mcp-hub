# MCP Hub Project Policy

> **<span style="color:red">CONFLICT: No rule here may conflict with root AGENTS.md; any conflict requires manual confirmation and must be annotated here in bold red before resolution.</span>**

This file supplements the shared root AGENTS.md with MCP Hub-specific rules. It is machine-read and English-only; it never weakens or overrides AGENTS.md.

- Repository conventions live in docs/README.md; main is the only PR target (dev is retired).
- Preserve MCP modules, OAuth Resource, tool identifiers, Runner protocol, HTTP paths, database schema and client compatibility contracts.
- Production deployment goes only through Action Worker; never write credentials or overwrite existing encryption keys.
- Run npm run validate before submitting.