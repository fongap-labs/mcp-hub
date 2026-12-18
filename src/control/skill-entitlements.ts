import type { Env } from '../types.ts';
import type { AvailabilityClass, DataClassification, ExecutionLocation } from '../core/classification.ts';
import {
  SkillRegistry, SkillRegistryError, type SkillDescriptor,
} from '../core/skill-registry.ts';
import { EntitlementEngine, type Entitlement } from '../core/entitlements.ts';
import { randomId } from '../util.ts';

/**
 * D1-backed persistence for the skill catalog and commercial entitlements.
 * The domain engines stay the authority for validation: rows are rehydrated
 * into them before every mutation, so an invalid transition never reaches the
 * database. Execution-time reservations are settled by the trusted Runtime;
 * this store keeps declarations, pins, proposals and granted quotas.
 */

type Row = Record<string, unknown>;

const text = (row: Row, key: string): string => String(row[key] ?? '');
const number = (value: unknown): number | null => value === null || value === undefined ? null : Number(value);

export interface SkillCatalogEntry extends SkillDescriptor {
  pinVersion: string | null;
  pendingUpgrade: string | null;
}

export interface SkillRegistrationInput {
  skillId: string;
  version: string;
  provider: string;
  capabilityType: string;
  description: string;
  dataClassification: string;
  availabilityClass: string;
  executionLocations: string[];
}

export interface EntitlementGrantInput {
  principalId: string;
  skillId: string;
  version?: string | null;
  quota: number;
  expiresAt?: number | null;
}

export async function loadSkillRegistry(env: Env): Promise<SkillRegistry> {
  const registry = new SkillRegistry();
  const skills = (await env.MCP_DB.prepare('SELECT * FROM skills ORDER BY skill_id, version').all()).results as Row[];
  for (const row of skills) {
    const skillId = text(row, 'skill_id'), version = text(row, 'version');
    registry.register({
      skillId, version, provider: text(row, 'provider'), capabilityType: text(row, 'capability_type'),
      description: text(row, 'description'), dataClassification: text(row, 'data_classification') as DataClassification,
      availabilityClass: text(row, 'availability_class') as AvailabilityClass,
      executionLocations: JSON.parse(text(row, 'execution_locations')) as ExecutionLocation[],
    });
    const state = text(row, 'state');
    if (state === 'disabled') registry.disable(skillId, version);
    else if (state === 'retired') registry.retire(skillId, version);
    else if (state !== 'enabled') throw new SkillRegistryError('invalid_skill_state');
  }
  const pins = (await env.MCP_DB.prepare('SELECT skill_id, version FROM skill_pins').all()).results as Row[];
  for (const row of pins) {
    const skillId = text(row, 'skill_id'), version = text(row, 'version');
    const target = registry.list({ skillId }).find(skill => skill.version === version);
    if (target?.state === 'enabled') registry.pin(skillId, version);
  }
  const proposals = (await env.MCP_DB.prepare('SELECT skill_id, version FROM skill_upgrade_proposals').all()).results as Row[];
  for (const row of proposals) {
    const skillId = text(row, 'skill_id'), version = text(row, 'version');
    const target = registry.list({ skillId }).find(skill => skill.version === version);
    if (target?.state === 'enabled') registry.proposeUpgrade(skillId, version);
  }
  return registry;
}

export async function loadEntitlementEngine(env: Env): Promise<EntitlementEngine> {
  const engine = new EntitlementEngine();
  const rows = (await env.MCP_DB.prepare('SELECT * FROM entitlements ORDER BY created_at, entitlement_id').all()).results as Row[];
  for (const row of rows) {
    engine.restore({
      entitlementId: text(row, 'entitlement_id'),
      principalId: text(row, 'principal_id'),
      skillId: text(row, 'skill_id'),
      version: row.version === null || row.version === undefined ? null : String(row.version),
      quota: Number(row.quota),
      consumed: Number(row.consumed),
      reserved: Number(row.reserved),
      expiresAt: number(row.expires_at),
      state: text(row, 'state') === 'revoked' ? 'revoked' : 'active',
    });
  }
  return engine;
}

export async function readSkillCatalog(env: Env): Promise<SkillCatalogEntry[]> {
  const registry = await loadSkillRegistry(env);
  return registry.list().map(skill => {
    const pin = registry.pinnedVersion(skill.skillId) ?? null;
    const pending = registry.pendingUpgrade(skill.skillId) ?? null;
    return {
      ...skill,
      pinVersion: pin === skill.version ? pin : null,
      pendingUpgrade: pending === skill.version ? pending : null,
    };
  });
}

export async function readEntitlements(env: Env): Promise<Entitlement[]> {
  return (await loadEntitlementEngine(env)).list();
}

export async function registerSkill(env: Env, input: SkillRegistrationInput): Promise<SkillDescriptor> {
  const registry = await loadSkillRegistry(env);
  const descriptor = registry.register({
    skillId: input.skillId, version: input.version, provider: input.provider,
    capabilityType: input.capabilityType, description: input.description,
    dataClassification: input.dataClassification as DataClassification,
    availabilityClass: input.availabilityClass as AvailabilityClass,
    executionLocations: input.executionLocations as ExecutionLocation[],
  });
  await env.MCP_DB.prepare(
    'INSERT INTO skills(skill_id,version,provider,capability_type,description,data_classification,availability_class,execution_locations,state,registered_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
  ).bind(
    descriptor.skillId, descriptor.version, descriptor.provider, descriptor.capabilityType,
    descriptor.description, descriptor.dataClassification, descriptor.availabilityClass,
    JSON.stringify(descriptor.executionLocations), descriptor.state, descriptor.registeredAt,
  ).run();
  return descriptor;
}

export async function transitionSkill(env: Env, input: { skillId: string; version: string; action: 'enable' | 'disable' | 'retire' }): Promise<SkillDescriptor> {
  const registry = await loadSkillRegistry(env);
  const existing = registry.list({ skillId: input.skillId }).find(skill => skill.version === input.version);
  if (!existing) throw new SkillRegistryError('unknown_skill_version');
  const next = input.action === 'enable' ? registry.enable(input.skillId, input.version)
    : input.action === 'disable' ? registry.disable(input.skillId, input.version)
      : input.action === 'retire' ? registry.retire(input.skillId, input.version)
        : (() => { throw new SkillRegistryError('invalid_skill_action'); })();
  await env.MCP_DB.prepare('UPDATE skills SET state=? WHERE skill_id=? AND version=?').bind(next.state, input.skillId, input.version).run();
  return next;
}

export async function pinSkill(env: Env, input: { skillId: string; version: string }): Promise<SkillDescriptor> {
  const registry = await loadSkillRegistry(env);
  const descriptor = registry.pin(input.skillId, input.version);
  const now = Date.now();
  await env.MCP_DB.batch([
    env.MCP_DB.prepare('INSERT INTO skill_pins(skill_id,version,pinned_at) VALUES(?,?,?) ON CONFLICT(skill_id) DO UPDATE SET version=excluded.version,pinned_at=excluded.pinned_at').bind(input.skillId, input.version, now),
    env.MCP_DB.prepare('DELETE FROM skill_upgrade_proposals WHERE skill_id=? AND version=?').bind(input.skillId, input.version),
  ]);
  return descriptor;
}

export async function unpinSkill(env: Env, skillId: string): Promise<boolean> {
  const result = await env.MCP_DB.prepare('DELETE FROM skill_pins WHERE skill_id=?').bind(skillId).run() as { meta?: { changes?: number }; changes?: number | bigint };
  return Number(result.meta?.changes ?? result.changes ?? 0) > 0;
}

export async function proposeUpgrade(env: Env, input: { skillId: string; version: string }): Promise<{ skillId: string; version: string; current: string | null }> {
  const registry = await loadSkillRegistry(env);
  const proposal = registry.proposeUpgrade(input.skillId, input.version);
  await env.MCP_DB.prepare('INSERT INTO skill_upgrade_proposals(skill_id,version,proposed_at) VALUES(?,?,?) ON CONFLICT(skill_id) DO UPDATE SET version=excluded.version,proposed_at=excluded.proposed_at').bind(input.skillId, input.version, Date.now()).run();
  return proposal;
}

export async function resolveUpgrade(env: Env, input: { skillId: string; approve: boolean }): Promise<SkillDescriptor | null> {
  const registry = await loadSkillRegistry(env);
  if (!input.approve) {
    if (!registry.pendingUpgrade(input.skillId)) throw new SkillRegistryError('no_pending_upgrade');
    registry.rejectUpgrade(input.skillId);
    await env.MCP_DB.prepare('DELETE FROM skill_upgrade_proposals WHERE skill_id=?').bind(input.skillId).run();
    return null;
  }
  const descriptor = registry.approveUpgrade(input.skillId);
  await env.MCP_DB.batch([
    env.MCP_DB.prepare('INSERT INTO skill_pins(skill_id,version,pinned_at) VALUES(?,?,?) ON CONFLICT(skill_id) DO UPDATE SET version=excluded.version,pinned_at=excluded.pinned_at').bind(input.skillId, descriptor.version, Date.now()),
    env.MCP_DB.prepare('DELETE FROM skill_upgrade_proposals WHERE skill_id=?').bind(input.skillId),
  ]);
  return descriptor;
}

export async function grantEntitlement(env: Env, input: EntitlementGrantInput): Promise<Entitlement> {
  const skill = await env.MCP_DB.prepare('SELECT skill_id FROM skills WHERE skill_id=? LIMIT 1').bind(input.skillId).first();
  if (!skill) throw new TypeError('unknown_skill');
  const engine = await loadEntitlementEngine(env);
  const entitlement = engine.grant({
    entitlementId: 'ent_' + randomId(),
    principalId: input.principalId, skillId: input.skillId,
    version: input.version ?? null, quota: input.quota, expiresAt: input.expiresAt ?? null,
  });
  await env.MCP_DB.prepare(
    'INSERT INTO entitlements(entitlement_id,principal_id,skill_id,version,quota,consumed,reserved,expires_at,state,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
  ).bind(
    entitlement.entitlementId, entitlement.principalId, entitlement.skillId, entitlement.version,
    entitlement.quota, entitlement.consumed, entitlement.reserved, entitlement.expiresAt,
    entitlement.state, Date.now(),
  ).run();
  return entitlement;
}

export async function revokeEntitlement(env: Env, entitlementId: string): Promise<boolean> {
  const engine = await loadEntitlementEngine(env);
  if (!engine.get(entitlementId)) return false;
  if (!engine.revoke(entitlementId)) return false;
  await env.MCP_DB.prepare("UPDATE entitlements SET state='revoked' WHERE entitlement_id=?").bind(entitlementId).run();
  return true;
}
