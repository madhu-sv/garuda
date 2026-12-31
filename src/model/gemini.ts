import { GEMINI_PAID, geminiModels, lookupGemini } from "./pricing.js";
import type { Effort, ToolUseBlock } from "./types.js";

/**
 * Gemini through Google's OpenAI-compatible endpoint (0.25). The adapter is the common one
 * (openaiCompatible.ts); this file has what Google does in its own way:
 *
 * - Thought signatures. Each step's first tool call carries one, in `extra_content`. It must go back
 *   unchanged, or the API answers 400. A call with none (another model wrote it, before /models) gets
 *   Google's documented value that skips the check.
 * - Tool schemas. The API knows a part of JSON Schema and refuses other keywords, also "$schema",
 *   so one MCP tool could make every request fail.
 * - Usage. `completion_tokens` leaves out the thinking, which costs the output price; only
 *   `total_tokens` has it.
 */

export const GEMINI_HOST = "generativelanguage.googleapis.com";

/** By host, so a provider that the user defined for this endpoint gets the same rules. */
export function isGemini(baseUrl: string | undefined): boolean {
  if (baseUrl === undefined) return false;
  try {
    return new URL(baseUrl).hostname === GEMINI_HOST;
  } catch {
    return false;
  }
}

/** Google's documented value for a call that Gemini did not write. */
export const NO_SIGNATURE = "skip_thought_signature_validator";

/** The `extra_content` of the call at `index` in its step. Only the first one must have a signature. */
export function extraContent(
  call: ToolUseBlock,
  index: number,
): { extra_content?: { google: { thought_signature: string } } } {
  const signature = call.signature ?? (index === 0 ? NO_SIGNATURE : undefined);
  return signature === undefined
    ? {}
    : { extra_content: { google: { thought_signature: signature } } };
}

/** `reasoning_effort` for Garuda's effort. "max" is Claude's only; /thinking does not offer it here. */
export function reasoningEffort(effort: Effort | undefined): { reasoning_effort?: string } {
  return effort === undefined || effort === "max" ? {} : { reasoning_effort: effort };
}

/**
 * A quota error that a retry cannot fix, in plain words, or undefined. "limit: 0" means that the key's
 * plan does not have the model at all; a limit per day comes back only the next day.
 */
export function quotaProblem(model: string, message: string): string | undefined {
  if (/free_tier/.test(message) && /\blimit: 0\b/.test(message)) {
    const free = geminiModels()
      .map((m) => m.id)
      .filter((id) => !GEMINI_PAID.has(id) && id !== model && lookupGemini(id).price !== undefined);
    return `Your key is on Google's free tier, which does not include ${model}. Turn on billing for its project in Google AI Studio, or use a model with free use: ${free.map((id) => `google/${id}`).join(", ")}.`;
  }
  return /per ?day/i.test(message)
    ? `The key's limit for today is used up for ${model}. ${message}`
    : undefined;
}

type Schema = Record<string, unknown>;

/** Keywords that go through as they are. `format` does not: most values are refused. */
const PLAIN = [
  "title",
  "description",
  "minLength",
  "maxLength",
  "pattern",
  "minimum",
  "maximum",
  "minItems",
  "maxItems",
];
/** A schema deeper than this (or one that refers to itself) becomes "any object". */
const MAX_DEPTH = 24;
/** The same past this many parts: schemas that refer to each other multiply when they are written out. */
const MAX_PARTS = 1_000;

interface Source {
  schema: Schema;
  parts: number;
}

/**
 * A tool's JSON Schema in the part of the language that Gemini takes. What it cannot say is left out:
 * the tool still checks its input, and the model reads the error.
 */
export function geminiSchema(schema: Schema): Schema {
  const out = convert(schema, { schema, parts: 0 }, 0, []);
  return { ...out, type: "object" };
}

function convert(node: unknown, root: Source, depth: number, refs: readonly string[]): Schema {
  if (!isObject(node)) return { type: "string" };
  if (depth > MAX_DEPTH || ++root.parts > MAX_PARTS) return { type: "object" };
  if (typeof node.$ref === "string") {
    const target = refs.includes(node.$ref) ? undefined : lookup(root.schema, node.$ref);
    if (target === undefined) return withText({ type: "object" }, node);
    return withText(convert(target, root, depth + 1, [...refs, node.$ref]), node);
  }
  const next = (child: unknown) => convert(child, root, depth + 1, refs);

  const all = list(node.allOf);
  if (all.length > 0) {
    const { allOf: _allOf, ...rest } = node;
    return next(
      all.reduce<Schema>((merged, part) => merge(merged, resolve(part, root.schema)), rest),
    );
  }
  const options = [...list(node.anyOf), ...list(node.oneOf)];
  if (options.length > 0) {
    const real = options.filter((o) => !isNull(o));
    const nullable = real.length < options.length ? { nullable: true } : {};
    const only = real[0];
    if (real.length === 1) return withText({ ...next(only), ...nullable }, node);
    return withText({ anyOf: real.map(next), ...nullable }, node);
  }
  if (Array.isArray(node.type)) {
    const types = node.type.filter((t) => t !== "null");
    const nullable = types.length < node.type.length ? { nullable: true } : {};
    if (types.length === 1) return { ...next({ ...node, type: types[0] }), ...nullable };
    return withText({ anyOf: types.map((type) => next({ ...node, type })), ...nullable }, node);
  }

  const values = Array.isArray(node.enum) ? node.enum : "const" in node ? [node.const] : undefined;
  const type = typeof node.type === "string" ? node.type : guess(node, values);
  const out: Schema = { type };
  for (const key of PLAIN) if (node[key] !== undefined) out[key] = node[key];
  // Only text can have a list of values.
  if (type === "string" && values !== undefined) {
    const texts = values.filter((v): v is string => typeof v === "string" && v !== "");
    if (texts.length > 0) out.enum = texts;
  }
  if (type === "array") out.items = next(node.items ?? node.prefixItems);
  if (type === "object" && isObject(node.properties)) {
    const properties = Object.fromEntries(
      Object.entries(node.properties).map(([name, value]) => [name, next(value)]),
    );
    out.properties = properties;
    // A required name with no property is refused.
    const required = list(node.required).filter((r) => typeof r === "string" && r in properties);
    if (required.length > 0) out.required = required;
  }
  return out;
}

const isObject = (value: unknown): value is Schema =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const isNull = (value: unknown) =>
  isObject(value) && (value.type === "null" || value.const === null);

/** The description beside a `$ref` or an `anyOf` says more than the one inside. */
function withText(out: Schema, node: Schema): Schema {
  return typeof node.description === "string" ? { ...out, description: node.description } : out;
}

function guess(node: Schema, values: unknown[] | undefined): string {
  if (isObject(node.properties)) return "object";
  if (node.items !== undefined) return "array";
  const first = values?.[0];
  if (typeof first === "number") return "number";
  if (typeof first === "boolean") return "boolean";
  if (typeof first === "string") return "string";
  return "object";
}

/** `#/$defs/Name` inside the tool's own schema; nothing else is followed. */
function lookup(root: Schema, ref: string): unknown {
  if (!ref.startsWith("#/")) return undefined;
  let at: unknown = root;
  for (const part of ref.slice(2).split("/")) {
    const name = part.replace(/~1/g, "/").replace(/~0/g, "~");
    if (!isObject(at) || !Object.hasOwn(at, name)) return undefined;
    at = at[name];
  }
  return at;
}

const resolve = (part: unknown, root: Schema): Schema => {
  if (!isObject(part)) return {};
  const target = typeof part.$ref === "string" ? lookup(root, part.$ref) : part;
  return isObject(target) ? target : {};
};

function merge(a: Schema, b: Schema): Schema {
  return {
    ...b,
    ...a,
    ...(isObject(a.properties) || isObject(b.properties)
      ? { properties: { ...(b.properties as Schema), ...(a.properties as Schema) } }
      : {}),
    ...(a.required === undefined && b.required === undefined
      ? {}
      : { required: [...new Set([...list(a.required), ...list(b.required)])] }),
  };
}
