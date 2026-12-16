import type { CredentialHandle, CredentialProvider, CredentialRequest, Connector } from '../core/contracts.ts';
import { CredentialUnavailable } from '../core/contracts.ts';
import type { CredentialStore, Database } from '../core/ports.ts';
import type { Env } from '../types.ts';
import type { ConnectorRuntime, McpServer } from '../gateway/types.ts';
import { ModuleConnector } from './module-connector.ts';

/** Resolves GitHub owner credentials through the credential store. The raw
 *  token is only available inside the connector's withValue callback. */
class GitHubCredentialProvider implements CredentialProvider {
  readonly #database: Database;
  readonly #store: CredentialStore;

  constructor(database: Database, store: CredentialStore) {
    this.#database = database;
    this.#store = store;
  }

  async resolve(request: CredentialRequest): Promise<CredentialHandle> {
    if (request.connectorId !== 'github') throw new CredentialUnavailable('unsupported connector');
    const subject = request.subject.toLowerCase();
    return {
      connectorId: request.connectorId,
      subject,
      withValue: async use => {
        const row = await this.#database
          .prepare('SELECT owner,key_id,iv,ciphertext FROM github_connections WHERE owner=? AND enabled=1')
          .bind(subject).first();
        if (!row) throw new CredentialUnavailable('no enabled connection');
        const secret = await this.#store.unseal(subject, { keyId: row.key_id, iv: row.iv, ciphertext: row.ciphertext });
        return use(secret);
      },
    };
  }
}

export function createGitHubConnector(server: McpServer, env: Env, store: CredentialStore, runtime: Omit<ConnectorRuntime, 'credentials'> = {}): Connector {
  return new ModuleConnector(server, env, { ...runtime, credentials: new GitHubCredentialProvider(env.MCP_DB, store) });
}
