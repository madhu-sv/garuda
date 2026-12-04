import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_ECDH_CURVE } from "node:tls";
import { describe, expect, it } from "vitest";

/**
 * Post-quantum key exchange in TLS (docs/security-deps.md). Node's OpenSSL 3.5 offers the hybrid
 * X25519MLKEM768 (RFC 10024) first by default. Garuda keeps it by never setting its own key
 * exchange list: a custom `ecdhCurve` would drop the hybrid for every connection to the model
 * APIs and the web.
 */

const SRC = join(import.meta.dirname, "..", "src");

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /\.tsx?$/.test(e.name))
    .map((e) => join(e.parentPath, e.name));

/** Code that sets TLS key exchange groups: the option, or Node's process-wide default. */
const SETS_GROUPS = /\becdhCurve\b|\bDEFAULT_ECDH_CURVE\s*=/;

describe("post-quantum TLS", () => {
  it("no source file sets its own key exchange groups", () => {
    const offenders = sourceFiles(SRC).filter((file) =>
      SETS_GROUPS.test(readFileSync(file, "utf8")),
    );
    expect(offenders).toEqual([]);
  });

  it("the pattern finds the ways to set them", () => {
    expect(SETS_GROUPS.test("tls.connect({ ecdhCurve: 'X25519' })")).toBe(true);
    expect(SETS_GROUPS.test("tls.DEFAULT_ECDH_CURVE = 'prime256v1';")).toBe(true);
    expect(SETS_GROUPS.test("new Agent({ connect: { servername } })")).toBe(false);
  });

  it("Node keeps OpenSSL's default list, and bundles OpenSSL 3.5 or later (ML-KEM)", () => {
    expect(DEFAULT_ECDH_CURVE).toBe("auto");
    const [major = 0, minor = 0] = (process.versions.openssl ?? "0.0")
      .split(".")
      .map((n) => Number.parseInt(n, 10));
    expect(major * 100 + minor, `OpenSSL ${process.versions.openssl}`).toBeGreaterThanOrEqual(305);
  });
});
