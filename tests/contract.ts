/**
 * Checks real responses against the API contract in contract/openapi.yaml.
 *
 * expectContract(res) finds the operation for the request supertest sent, checks the status
 * is one the contract declares for it, and validates the body against that response's
 * schema. Every response it checks is recorded in `seen`, so a test can assert the whole
 * contract was exercised.
 */
import type { Response as SupertestResponse } from 'supertest';
import { ajv, deref, findOperation, validatorFor } from '../contract/spec';

export { contract, deref, HTTP_METHODS, operations, validatorFor } from '../contract/spec';

/** "METHOD /path status" for every response expectContract has checked. */
export const seen = new Set<string>();

export function expectContract(res: SupertestResponse): void {
  const req = (res as any).req as { method: string; path: string };
  const urlPath = req.path.split('?')[0];
  const op = findOperation(req.method, urlPath);
  if (!op) {
    throw new Error(`${req.method} ${urlPath} is not in the API contract`);
  }

  const declared = op.spec.responses?.[String(res.status)];
  if (!declared) {
    throw new Error(
      `${op.method} ${op.path} returned ${res.status}, which the contract does not declare ` +
        `(declared: ${Object.keys(op.spec.responses).join(', ')}). Body: ${JSON.stringify(res.body)}`,
    );
  }
  seen.add(`${op.method} ${op.path} ${res.status}`);

  const content = deref(declared).content;
  if (!content) {
    if (res.text) throw new Error(`${op.method} ${op.path} ${res.status} should have no body, got: ${res.text}`);
    return;
  }

  const mediaType = res.type; // without parameters such as charset
  const media = content[mediaType];
  if (!media) {
    throw new Error(
      `${op.method} ${op.path} ${res.status} returned ${mediaType || 'no content type'}; ` +
        `the contract allows ${Object.keys(content).join(', ')}`,
    );
  }
  if (!mediaType.endsWith('json') && !mediaType.startsWith('text/')) return; // binary, e.g. audio

  const body = mediaType.endsWith('json') ? res.body : res.text;
  const validate = validatorFor(media.schema);
  if (!validate(body)) {
    throw new Error(
      `${op.method} ${op.path} ${res.status} body does not match the contract:\n` +
        ajv.errorsText(validate.errors, { separator: '\n' }) +
        `\nBody: ${JSON.stringify(body, null, 2)}`,
    );
  }
}
