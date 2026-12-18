import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { parse } from 'yaml';

type Json = any;

/** Inlines every $ref of the vendored contract so ajv can check a response against the OpenAPI schema. */
function load(file: string): Json {
  return file.endsWith('.yaml')
    ? parse(readFileSync(file, 'utf8'))
    : JSON.parse(readFileSync(file, 'utf8'));
}

function deref(node: Json, file: string, root: Json, seen: string[] = []): Json {
  if (Array.isArray(node)) return node.map((n) => deref(n, file, root, seen));
  if (node && typeof node === 'object') {
    if (typeof node['$ref'] === 'string') {
      const ref: string = node['$ref'];
      const [path, pointer = ''] = ref.split('#');
      const targetFile = path ? resolve(dirname(file), path) : file;
      const doc = path ? load(targetFile) : root;
      let target = doc;
      for (const part of pointer.split('/').filter(Boolean)) target = target[part];
      const key = `${targetFile}#${pointer}`;
      if (seen.includes(key)) return {};
      return deref(target, targetFile, doc, [...seen, key]);
    }
    const out: Json = {};
    for (const [k, v] of Object.entries(node)) {
      if (['$schema', '$id', 'examples', 'example', 'readOnly'].includes(k)) continue;
      out[k] = deref(v, file, root, seen);
    }
    return out;
  }
  return node;
}

const FILE = resolve('contracts/openapi/store-config.yaml');
const spec = load(FILE);
const ajv = new Ajv2020({ strict: false, allErrors: true });
(addFormatsModule as unknown as (a: unknown) => void)(ajv);

/** Validates a body against a named component schema, or a response of an operation. */
export function validateSchema(name: string, body: unknown): string[] {
  const schema = deref(spec.components.schemas[name], FILE, spec);
  const ok = ajv.compile(schema)(body);
  return ok
    ? []
    : (ajv.errors ?? []).map(
        (e: { instancePath: string; message?: string }) => `${e.instancePath} ${e.message}`,
      );
}

export function validateProblem(body: unknown): string[] {
  const schema = deref({ $ref: '../schemas/common/problem.schema.json' }, FILE, spec);
  return ajv.compile(schema)(body)
    ? []
    : (ajv.errors ?? []).map(
        (e: { instancePath: string; message?: string }) => `${e.instancePath} ${e.message}`,
      );
}

/** Every path and method of the contract, to check the module serves them all. */
export function contractOperations(): { method: string; path: string; operationId: string }[] {
  const out: { method: string; path: string; operationId: string }[] = [];
  for (const [path, item] of Object.entries<Json>(spec.paths)) {
    for (const [method, op] of Object.entries<Json>(item))
      out.push({ method: method.toUpperCase(), path, operationId: op.operationId });
  }
  return out;
}

/** Validates an event payload (the `data` of a CloudEvent) against its JSON Schema in the vendored contract. */
export function validateEventData(schemaFile: string, data: unknown): string[] {
  const file = resolve('contracts/schemas/events', schemaFile);
  const schema = deref(load(file), file, load(file));
  return ajv.compile(schema)(data)
    ? []
    : (ajv.errors ?? []).map(
        (e: { instancePath: string; message?: string }) => `${e.instancePath} ${e.message}`,
      );
}
