import {
  type AvailabilityClass, type DataClassification, type ExecutionLocation,
  isAvailabilityClass, isDataClassification, isExecutionLocation,
} from './classification.ts';

/**
 * Versioned registry for professional skills and capabilities. A skill is
 * addressed by (skillId, version); disabling or retiring a version makes it
 * unresolvable immediately, while other versions stay available. The registry
 * stores declarations only: execution stays with the owning provider.
 */

export type SkillState = 'enabled' | 'disabled' | 'retired';

export interface SkillDescriptor {
  skillId: string;
  version: string;
  provider: string;
  capabilityType: string;
  description: string;
  dataClassification: DataClassification;
  availabilityClass: AvailabilityClass;
  executionLocations: readonly ExecutionLocation[];
  /** True while the skill may be resolved and invoked. */
  state: SkillState;
  registeredAt: number;
}

export class SkillRegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SkillRegistryError';
  }
}

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

function identifier(value: unknown, label: string): string {
  if (typeof value !== 'string' || !IDENTIFIER.test(value)) throw new SkillRegistryError('invalid_' + label);
  return value;
}

/** Numeric segment comparison: 1.2.10 > 1.2.9. Non-numeric segments compare as text. */
export function compareVersions(a: string, b: string): number {
  const left = a.split(/[.-]/), right = b.split(/[.-]/);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const x = left[index] ?? '0', y = right[index] ?? '0';
    const nx = Number(x), ny = Number(y);
    if (Number.isSafeInteger(nx) && Number.isSafeInteger(ny)) {
      if (nx !== ny) return nx < ny ? -1 : 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

export interface SkillRegistration {
  skillId: string;
  version: string;
  provider: string;
  capabilityType: string;
  description: string;
  dataClassification: DataClassification;
  availabilityClass: AvailabilityClass;
  executionLocations: readonly ExecutionLocation[];
}

export class SkillRegistry {
  readonly #skills = new Map<string, SkillDescriptor>();
  readonly #now: () => number;

  constructor({ now = Date.now }: { now?: () => number } = {}) {
    this.#now = now;
  }

  #key(skillId: string, version: string): string { return skillId + '@' + version; }

  register(registration: SkillRegistration): SkillDescriptor {
    const skillId = identifier(registration?.skillId, 'skill_id');
    const version = identifier(registration?.version, 'version');
    identifier(registration?.provider, 'provider');
    identifier(registration?.capabilityType, 'capability_type');
    if (typeof registration.description !== 'string' || !registration.description.trim()) {
      throw new SkillRegistryError('invalid_description');
    }
    if (!isDataClassification(registration.dataClassification)) throw new SkillRegistryError('invalid_data_classification');
    if (!isAvailabilityClass(registration.availabilityClass)) throw new SkillRegistryError('invalid_availability_class');
    const locations = registration.executionLocations;
    if (!Array.isArray(locations) || locations.length === 0 ||
        !locations.every(isExecutionLocation) || new Set(locations).size !== locations.length) {
      throw new SkillRegistryError('invalid_execution_locations');
    }
    const key = this.#key(skillId, version);
    if (this.#skills.has(key)) throw new SkillRegistryError('duplicate_skill_version');
    const descriptor: SkillDescriptor = Object.freeze({
      skillId, version, provider: registration.provider, capabilityType: registration.capabilityType,
      description: registration.description, dataClassification: registration.dataClassification,
      availabilityClass: registration.availabilityClass, executionLocations: Object.freeze([...locations]),
      state: 'enabled', registeredAt: this.#now(),
    });
    this.#skills.set(key, descriptor);
    return descriptor;
  }

  /** Highest enabled version by default; an exact version when requested.
   *  A pinned version always wins over a newer one. */
  resolve(skillId: string, version?: string): SkillDescriptor | undefined {
    if (version !== undefined) {
      const exact = this.#skills.get(this.#key(skillId, version));
      return exact?.state === 'enabled' ? exact : undefined;
    }
    const pinned = this.#pins.get(skillId);
    if (pinned !== undefined) {
      const exact = this.#skills.get(this.#key(skillId, pinned));
      // A retired or disabled pinned version is not silently downgraded.
      return exact?.state === 'enabled' ? exact : undefined;
    }
    return this.list({ skillId }).filter(skill => skill.state === 'enabled')
      .sort((a, b) => compareVersions(b.version, a.version))[0];
  }

  list(filter: { skillId?: string; state?: SkillState } = {}): SkillDescriptor[] {
    return [...this.#skills.values()]
      .filter(skill => (filter.skillId === undefined || skill.skillId === filter.skillId) &&
        (filter.state === undefined || skill.state === filter.state))
      .sort((a, b) => a.skillId.localeCompare(b.skillId) || compareVersions(b.version, a.version));
  }

  #transition(skillId: string, version: string, from: SkillState[], to: SkillState): SkillDescriptor {
    const key = this.#key(skillId, version);
    const current = this.#skills.get(key);
    if (!current) throw new SkillRegistryError('unknown_skill_version');
    if (!from.includes(current.state)) throw new SkillRegistryError('invalid_skill_transition');
    const next: SkillDescriptor = Object.freeze({ ...current, state: to });
    this.#skills.set(key, next);
    return next;
  }

  disable(skillId: string, version: string): SkillDescriptor { return this.#transition(skillId, version, ['enabled'], 'disabled'); }
  enable(skillId: string, version: string): SkillDescriptor { return this.#transition(skillId, version, ['disabled'], 'enabled'); }

  /** Retirement is final: a retired version cannot be re-enabled. */
  retire(skillId: string, version: string): SkillDescriptor { return this.#transition(skillId, version, ['enabled', 'disabled'], 'retired'); }

  readonly #pins = new Map<string, string>();
  readonly #upgrades = new Map<string, { version: string; proposedAt: number }>();

  pin(skillId: string, version: string): SkillDescriptor {
    const descriptor = this.#skills.get(this.#key(skillId, version));
    if (!descriptor) throw new SkillRegistryError('unknown_skill_version');
    if (descriptor.state !== 'enabled') throw new SkillRegistryError('skill_not_enabled');
    this.#pins.set(skillId, version);
    return descriptor;
  }

  unpin(skillId: string): boolean { return this.#pins.delete(skillId); }

  pinnedVersion(skillId: string): string | undefined { return this.#pins.get(skillId); }

  /** An upgrade is only a proposal until it is approved. */
  proposeUpgrade(skillId: string, version: string): { skillId: string; version: string; current: string | null } {
    const descriptor = this.#skills.get(this.#key(skillId, version));
    if (!descriptor || descriptor.state !== 'enabled') throw new SkillRegistryError('unknown_skill_version');
    if (this.#pins.get(skillId) === version) throw new SkillRegistryError('already_pinned');
    this.#upgrades.set(skillId, { version, proposedAt: this.#now() });
    return { skillId, version, current: this.#pins.get(skillId) ?? null };
  }

  pendingUpgrade(skillId: string): string | undefined { return this.#upgrades.get(skillId)?.version; }

  approveUpgrade(skillId: string): SkillDescriptor {
    const proposal = this.#upgrades.get(skillId);
    if (!proposal) throw new SkillRegistryError('no_pending_upgrade');
    this.#upgrades.delete(skillId);
    return this.pin(skillId, proposal.version);
  }

  rejectUpgrade(skillId: string): boolean { return this.#upgrades.delete(skillId); }
}
