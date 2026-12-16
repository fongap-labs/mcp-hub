/** Runtime validation of tool arguments against the declared JSON Schema subset.
 *  The tool declaration stays the single source of truth: the same schema drives
 *  discovery, validation and documentation. */

type Schema = Record<string, unknown>;

export interface SchemaValidation {
  ok: boolean;
  message?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function typeMatches(type: string, value: unknown): boolean {
  switch (type) {
    case 'object': return isPlainObject(value);
    case 'array': return Array.isArray(value);
    case 'string': return typeof value === 'string';
    case 'integer': return typeof value === 'number' && Number.isInteger(value);
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    case 'null': return value === null;
    default: return false;
  }
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function codePointLength(value: string): number {
  return [...value].length;
}

function validateNode(schema: unknown, value: unknown, path: string, errors: string[]): void {
  if (errors.length > 0) return;
  if (!isPlainObject(schema)) {
    errors.push(`${path}: invalid tool schema`);
    return;
  }
  const type = schema.type;
  if (typeof type === 'string' && !typeMatches(type, value)) {
    errors.push(`${path}: expected ${type}`);
    return;
  }
  if (Array.isArray(type) && type.length > 0 && !type.some(candidate => typeof candidate === 'string' && typeMatches(candidate, value))) {
    errors.push(`${path}: expected one of ${type.filter(t => typeof t === 'string').join('|')}`);
    return;
  }
  if ('enum' in schema) {
    const allowed = Array.isArray(schema.enum) ? schema.enum : [];
    if (!allowed.some(candidate => sameJson(candidate, value))) {
      errors.push(`${path}: value is not an allowed option`);
      return;
    }
  }
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) errors.push(`${path}: must be >= ${schema.minimum}`);
    if (typeof schema.maximum === 'number' && value > schema.maximum) errors.push(`${path}: must be <= ${schema.maximum}`);
  }
  if (typeof value === 'string') {
    const length = codePointLength(value);
    if (typeof schema.minLength === 'number' && length < schema.minLength) errors.push(`${path}: shorter than ${schema.minLength}`);
    if (typeof schema.maxLength === 'number' && length > schema.maxLength) errors.push(`${path}: longer than ${schema.maxLength}`);
    if (typeof schema.pattern === 'string') {
      let pattern: RegExp | null = null;
      try { pattern = new RegExp(schema.pattern); } catch { pattern = null; }
      if (!pattern) errors.push(`${path}: invalid schema pattern`);
      else if (!pattern.test(value)) errors.push(`${path}: does not match the required format`);
    }
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) errors.push(`${path}: fewer than ${schema.minItems} items`);
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) errors.push(`${path}: more than ${schema.maxItems} items`);
    if (schema.items !== undefined) value.forEach((item, index) => validateNode(schema.items, item, `${path}[${index}]`, errors));
  }
  if (isPlainObject(value)) {
    const properties = isPlainObject(schema.properties) ? schema.properties : {};
    const required = Array.isArray(schema.required) ? schema.required.filter(key => typeof key === 'string') : [];
    for (const key of required) {
      if (!Object.hasOwn(value, key)) errors.push(`${path}: missing required property ${key}`);
    }
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(properties, key)) {
        validateNode(properties[key], item, `${path}.${key}`, errors);
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}: unexpected property ${key.slice(0, 64)}`);
      } else if (isPlainObject(schema.additionalProperties)) {
        validateNode(schema.additionalProperties, item, `${path}.${key}`, errors);
      }
    }
  }
}

export function validateArguments(schema: unknown, value: unknown): SchemaValidation {
  const errors: string[] = [];
  validateNode(schema, value, '$', errors);
  return errors.length > 0 ? { ok: false, message: errors[0] } : { ok: true };
}
