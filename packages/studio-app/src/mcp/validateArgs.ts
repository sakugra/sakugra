type JsonSchema = Record<string, unknown>;

export function isArgumentObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

const matchesType: Readonly<Record<string, (value: unknown) => boolean>> = {
  object: isArgumentObject,
  array: Array.isArray,
  null: (value) => value === null,
  boolean: (value) => typeof value === 'boolean',
  string: (value) => typeof value === 'string',
  number: (value) => typeof value === 'number' && Number.isFinite(value),
  integer: (value) => Number.isInteger(value),
};

export function validateArgs(schema: JsonSchema, value: unknown, path = 'arguments'): string | null {
  const { type, enum: choices, const: constant, oneOf, anyOf } = schema;
  if (type !== undefined) {
    const types = Array.isArray(type) ? type : [type];
    if (!types.some((kind) => typeof kind === 'string' && matchesType[kind]?.(value))) {
      return `${path} must be ${types.join(' or ')}`;
    }
  }
  if (Array.isArray(choices) && !choices.includes(value)) return `${path} must be one of ${choices.join(', ')}`;
  if (Object.hasOwn(schema, 'const') && value !== constant) return `${path} must equal ${String(constant)}`;
  for (const alternatives of [oneOf, anyOf]) {
    if (!Array.isArray(alternatives)) continue;
    const matches = alternatives.filter((item) => validateArgs(item, value, path) === null).length;
    if (matches === 0 || (alternatives === oneOf && matches !== 1)) return `${path} does not match the allowed shapes`;
  }

  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) return `${path} must be >= ${schema.minimum}`;
    if (typeof schema.maximum === 'number' && value > schema.maximum) return `${path} must be <= ${schema.maximum}`;
  }
  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) return `${path} is too short`;
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) return `${path} is too long`;
    if (typeof schema.pattern === 'string' && !new RegExp(schema.pattern).test(value)) return `${path} has an invalid format`;
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) return `${path} has too few items`;
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) return `${path} has too many items`;
    if (isArgumentObject(schema.items)) {
      for (let i = 0; i < value.length; i++) {
        const problem = validateArgs(schema.items, value[i], `${path}[${i}]`);
        if (problem) return problem;
      }
    }
  }
  if (isArgumentObject(value)) {
    const properties = isArgumentObject(schema.properties) ? schema.properties : {};
    const keys = Object.keys(value).filter((key) => value[key] !== undefined);
    if (typeof schema.maxProperties === 'number' && keys.length > schema.maxProperties) return `${path} has too many properties`;
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!Object.hasOwn(value, key) || value[key] === undefined) return `${path}.${key} is required`;
      }
    }
    for (const key of keys) {
      const property = Object.hasOwn(properties, key) ? properties[key] : schema.additionalProperties;
      if (property === false) return `${path}.${key} is not allowed`;
      if (isArgumentObject(property)) {
        const problem = validateArgs(property, value[key], `${path}.${key}`);
        if (problem) return problem;
      }
    }
  }
  return null;
}
