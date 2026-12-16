import type { Env, McpAuth, DataObject } from '../../types.ts';
import type { ConnectorRuntime, McpTool } from '../../gateway/types.ts';
import type { ToolRisk } from '../../core/contracts.ts';
import { PublicError, githubPath, getOwnerToken, apiFetch, apiFetchText, summarize, redact, type GitHubKind } from '../../github.ts';
import { now, randomId, validOwner, validRepo } from '../../util.ts';
import { APPROVAL_POLICY_VERSION, GITHUB_CREATE_ISSUE_TOOL, approvalArgumentsDigest } from '../../approval.ts';

const S = { type: 'string' };
const N = { type: 'integer', minimum: 1 };
const P = { type: 'integer', minimum: 1, maximum: 1000 };
/** Logs are tail-sliced: the failure context is at the end, and the whole
 *  payload must stay well below the MCP response cap. */
const MAX_LOG_CHARS = 20000;

function spec(name: string, description: string, props: Record<string, unknown>, required: string[] = ['owner', 'repo'], risk?: ToolRisk): McpTool {
  return { name, description, inputSchema: { type: 'object', properties: props, required, additionalProperties: false }, ...(risk ? { risk } : {}) };
}

export function listGitHubTools(env: Env, auth: McpAuth): readonly McpTool[] {
  const tools = [
    spec('github_available_owners', 'List GitHub usernames/organizations configured in this MCP; NEVER reveals tokens.', {}, []),
    spec('github_get_repository', 'Read GitHub repository metadata using the token mapped to owner.', { owner: S, repo: S }),
    spec('github_list_issues', 'List issues, excluding pull requests.', { owner: S, repo: S, state: { type: 'string', enum: ['open', 'closed', 'all'] }, per_page: { type: 'integer', minimum: 1, maximum: 50 }, page: P }),
    spec('github_get_issue', 'Read one issue.', { owner: S, repo: S, number: N }, ['owner', 'repo', 'number']),
    spec('github_list_pull_requests', 'List pull requests.', { owner: S, repo: S, state: { type: 'string', enum: ['open', 'closed', 'all'] }, per_page: { type: 'integer', minimum: 1, maximum: 50 }, page: P }),
    spec('github_get_pull_request', 'Read one pull request.', { owner: S, repo: S, number: N }, ['owner', 'repo', 'number']),
    spec('github_get_pull_request_files', 'List the files changed by a pull request (no patch text).', { owner: S, repo: S, number: N }, ['owner', 'repo', 'number']),
    spec('github_list_directory', 'List a repository directory (metadata only, never file contents).', { owner: S, repo: S, path: S, ref: S }, ['owner', 'repo']),
    spec('github_list_branches', 'List repository branches with their head commits.', { owner: S, repo: S, page: P }),
    spec('github_get_commit', 'Read one commit by ref or SHA.', { owner: S, repo: S, ref: S }, ['owner', 'repo', 'ref']),
    spec('github_get_check_runs', 'Read CI check runs for a ref or SHA (PR gate status).', { owner: S, repo: S, ref: S, page: P }, ['owner', 'repo', 'ref']),
    spec('github_list_workflow_runs', 'List recent GitHub Actions workflow runs.', { owner: S, repo: S, page: P }),
    spec('github_get_workflow_jobs', 'List jobs (with failed steps) for one Actions run.', { owner: S, repo: S, run_id: { type: 'integer', minimum: 1 } }, ['owner', 'repo', 'run_id']),
    spec('github_get_job_logs', 'Read a bounded, redacted slice of one Actions job log.', { owner: S, repo: S, job_id: { type: 'integer', minimum: 1 } }, ['owner', 'repo', 'job_id']),
    spec('github_list_rulesets', 'List repository rulesets (read-only).', { owner: S, repo: S, page: P }),
    spec('github_get_ruleset', 'Read one repository ruleset (read-only).', { owner: S, repo: S, number: N }, ['owner', 'repo', 'number']),
    spec('github_get_branch_protection', 'Read branch protection settings (read-only).', { owner: S, repo: S, ref: S }, ['owner', 'repo', 'ref']),
    spec('github_list_releases', 'List releases with bounded asset metadata.', { owner: S, repo: S, page: P }),
    spec('github_get_release', 'Read one release (no release body).', { owner: S, repo: S, number: N }, ['owner', 'repo', 'number']),
    spec('github_list_release_assets', 'List assets of one release.', { owner: S, repo: S, number: N }, ['owner', 'repo', 'number']),
    spec('github_compare', 'Compare two refs (base...head) and summarize commits and changed files.', { owner: S, repo: S, base: S, head: S }, ['owner', 'repo', 'base', 'head']),
  ];
  if (env.GMC_CONTENT_MODE === 'enabled') {
    tools.push(spec('github_read_file', 'Read a repository file; CONTENT MAY CONTAIN SECRETS. Disabled by default.', { owner: S, repo: S, path: S, ref: S }, ['owner', 'repo', 'path']));
  }
  if (env.GMC_WRITE_MODE === 'approval' && auth.scopes.includes('mcp:write')) {
    tools.push(spec('github_create_issue', 'Request creating a GitHub issue; executes ONLY after independent administrator approval.', { owner: S, repo: S, title: S, body: S }, ['owner', 'repo', 'title'], 'write'));
  }
  tools.push(spec('github_operation_status', 'Check the status of a write request submitted by this MCP client.', { request_id: S }, ['request_id']));
  return tools;
}

export async function callGitHubTool(name: string, args: DataObject, env: Env, auth: McpAuth, runtime?: ConnectorRuntime): Promise<unknown> {
  const scopes = auth.scopes;
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new PublicError('Invalid arguments');
  if (name === 'github_available_owners') {
    const { results = [] } = await env.MCP_DB.prepare('SELECT owner,owner_kind FROM github_connections WHERE enabled=1 ORDER BY owner LIMIT 100').all();
    return results.filter(x => auth.allowedOwners.includes(x.owner.toLowerCase())).map(({ owner, owner_kind }) => ({ owner, kind: owner_kind }));
  }
  if (name === 'github_operation_status') {
    if (typeof args.request_id !== 'string' || !/^[-_A-Za-z0-9]{43}$/.test(args.request_id)) throw new PublicError('Invalid request id');
    const row = await env.MCP_DB.prepare('SELECT owner,repo,title,body,status,result_json,expires_at,tool_id,arguments_digest,policy_version,client_auth_version FROM approval_requests WHERE id=? AND client_id=?').bind(args.request_id, auth.clientId).first();
    if (!row || !auth.allowedOwners.includes(row.owner)) throw new PublicError('Operation not available');
    // The approval is only meaningful while the tool, policy, authorization
    // version and exact arguments it was created for are unchanged.
    const digest = await approvalArgumentsDigest({ owner: row.owner, repo: row.repo, title: row.title, body: row.body });
    if (row.tool_id !== GITHUB_CREATE_ISSUE_TOOL || row.policy_version !== APPROVAL_POLICY_VERSION ||
      row.client_auth_version !== auth.authVersion || digest !== row.arguments_digest) {
      return { status: 'invalidated', message: 'The authorization or request binding changed. No result is available.' };
    }
    if (row.status === 'pending' && (row.expires_at as number) <= now()) return { status: 'expired' };
    return { owner: row.owner, repo: row.repo, title: row.title, status: row.status, result: row.result_json ? JSON.parse(row.result_json as string) : null };
  }

  const types: Record<string, GitHubKind | undefined> = {
    github_get_repository: 'repo',
    github_list_issues: 'issues',
    github_get_issue: 'issue',
    github_list_pull_requests: 'pulls',
    github_get_pull_request: 'pull',
    github_get_pull_request_files: 'pull_files',
    github_read_file: 'file',
    github_list_directory: 'directory',
    github_list_branches: 'branches',
    github_get_commit: 'commit',
    github_get_check_runs: 'check_runs',
    github_list_workflow_runs: 'workflow_runs',
    github_get_workflow_jobs: 'workflow_jobs',
    github_get_job_logs: 'job_logs',
    github_list_rulesets: 'rulesets',
    github_get_ruleset: 'ruleset',
    github_get_branch_protection: 'branch_protection',
    github_list_releases: 'releases',
    github_get_release: 'release',
    github_list_release_assets: 'release_assets',
    github_compare: 'compare',
  };
  const kind = types[name];
  if (kind === 'file' && env.GMC_CONTENT_MODE !== 'enabled') throw new PublicError('File reading is disabled');
  if (!kind && name !== 'github_create_issue') throw new PublicError('Unknown tool');
  if (name === 'github_create_issue' && !(env.GMC_WRITE_MODE === 'approval' && scopes.includes('mcp:write'))) throw new PublicError('Write access is disabled');
  if (!validOwner(args.owner) || !auth.allowedOwners.includes(args.owner.toLowerCase())) throw new PublicError('Owner not authorized for this MCP client');
  if (!validRepo(args.repo)) throw new PublicError('Invalid repository name');

  const path = githubPath({
    owner: args.owner,
    repo: args.repo,
    kind: kind || 'repo',
    number: typeof args.number === 'number' ? args.number : undefined,
    runId: typeof args.run_id === 'number' ? args.run_id : undefined,
    path: typeof args.path === 'string' ? args.path : undefined,
    ref: typeof args.ref === 'string' ? args.ref : undefined,
    base: typeof args.base === 'string' ? args.base : undefined,
    head: typeof args.head === 'string' ? args.head : undefined,
    state: typeof args.state === 'string' ? args.state : undefined,
    per_page: typeof args.per_page === 'number' ? args.per_page : undefined,
    page: typeof args.page === 'number' ? args.page : undefined,
  });
  if (name === 'github_create_issue') {
    if (typeof args.title !== 'string' || args.title.length < 1 || args.title.length > 256 || typeof (args.body ?? '') !== 'string' || String(args.body ?? '').length > 10000) {
      throw new PublicError('Invalid issue title or body');
    }
    const requestId = randomId();
    const body = String(args.body || '');
    const digest = await approvalArgumentsDigest({ owner: args.owner.toLowerCase(), repo: args.repo, title: args.title, body });
    await env.MCP_DB.prepare('INSERT INTO approval_requests(id,client_id,owner,repo,title,body,status,created_at,expires_at,tool_id,arguments_digest,policy_version,client_auth_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(requestId, auth.clientId, args.owner.toLowerCase(), args.repo, args.title, body, 'pending', now(), now() + 600, GITHUB_CREATE_ISSUE_TOOL, digest, APPROVAL_POLICY_VERSION, auth.authVersion).run();
    return { status: 'pending', request_id: requestId, message: 'Administrator approval is required. Use github_operation_status to check later.' };
  }
  if (kind === 'job_logs') {
    const token = await getOwnerToken(env, args.owner, runtime?.credentials);
    const raw = await apiFetchText(token, path, { network: runtime?.network });
    const redacted = redact(raw);
    const truncated = redacted.length > MAX_LOG_CHARS;
    return { truncated, bytes: raw.length, log: truncated ? redacted.slice(-MAX_LOG_CHARS) : redacted };
  }
  const token = await getOwnerToken(env, args.owner, runtime?.credentials);
  const data = await apiFetch(token, path, {}, runtime?.network);
  return summarize(kind || 'repo', data);
}
