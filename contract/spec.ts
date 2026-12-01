/**
 * Loads contract/openapi.yaml for the tools around it: the backend conformance tests
 * (tests/contract.ts) and the mock server (contract/mock-server.ts).
 */
import fs from 'fs';
import path from 'path';
import YAML from 'yaml';
import Ajv2020, { ValidateFunction } from 'ajv/dist/2020';
import addFormats from 'ajv-formats';

export const CONTRACT_PATH = path.join(__dirname, 'openapi.yaml');

type Json = any;

export const contract: Json = YAML.parse(fs.readFileSync(CONTRACT_PATH, 'utf8'));

export const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch'] as const;

export interface Operation {
  method: string; // upper case
  path: string; // as written in the contract, e.g. /tracks/{id}
  spec: Json;
  /** x-status: planned means the server need not implement it yet; the mock still serves it. */
  planned: boolean;
  /** True unless the operation (or, failing that, the whole contract) sets security: []. */
  requiresAuth: boolean;
}

// Literal paths first, so /tracks/starter wins over /tracks/{id}.
export const operations: Operation[] = Object.entries(contract.paths)
  .flatMap(([opPath, item]: [string, Json]) =>
    HTTP_METHODS.filter((m) => item[m]).map((m) => ({
      method: m.toUpperCase(),
      path: opPath,
      spec: item[m],
      planned: item[m]['x-status'] === 'planned',
      requiresAuth: (item[m].security ?? contract.security ?? []).length > 0,
    })),
  )
  .sort((a, b) => paramCount(a.path) - paramCount(b.path));

function paramCount(template: string): number {
  return template.match(/{/g)?.length ?? 0;
}

/** Follow a local $ref like #/components/responses/Foo. */
export function deref(node: Json): Json {
  let current = node;
  while (current && typeof current.$ref === 'string') {
    const ref: string = current.$ref;
    current = ref
      .replace(/^#\//, '')
      .split('/')
      .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'))
      .reduce((obj: Json, key) => obj?.[key], contract);
    if (current === undefined) throw new Error(`Unresolvable $ref ${ref}`);
  }
  return current;
}

/** Does /tracks/abc match the template /tracks/{id}? Compares path segments, no regex. */
function matchesTemplate(template: string, urlPath: string): boolean {
  const expected = template.split('/');
  const actual = urlPath.split('/');
  return (
    expected.length === actual.length &&
    expected.every((segment, i) =>
      segment.startsWith('{') && segment.endsWith('}') ? actual[i] !== '' : segment === actual[i],
    )
  );
}

export function findOperation(method: string, urlPath: string): Operation | undefined {
  return operations.find((op) => op.method === method.toUpperCase() && matchesTemplate(op.path, urlPath));
}

// Component schemas are given to Ajv as $defs, so a schema taken from anywhere in the
// contract compiles on its own with its #/components/schemas/... refs intact.
const rewriteRefs = (schema: Json): Json =>
  JSON.parse(JSON.stringify(schema).replace(/#\/components\/schemas\//g, '#/$defs/'));
const DEFS = rewriteRefs(contract.components.schemas);

export const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
const compiled = new Map<object, ValidateFunction>();

/** A validator for any schema object from the contract. */
export function validatorFor(schema: Json): ValidateFunction {
  let validate = compiled.get(schema);
  if (!validate) {
    validate = ajv.compile({ ...rewriteRefs(schema), $defs: DEFS });
    compiled.set(schema, validate);
  }
  return validate;
}
