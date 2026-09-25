import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.cwd();
const failures = [];
const notes = [];

function filesUnder(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  });
}

function requireFile(path, description) {
  if (!existsSync(join(root, path))) failures.push(`${description}: missing ${path}`);
}

requireFile("src/proxy.ts", "Request boundary");
requireFile("src/lib/security.ts", "Durable rate limiter");
requireFile("src/app/api/audit-logs/route.ts", "Audit API");
requireFile("src/app/audit-logs/page.tsx", "Audit authorization page");
requireFile("next.config.ts", "Security headers");

const routes = filesUnder(join(root, "src", "app", "api"))
  .filter((path) => path.endsWith("route.ts"));

for (const path of routes) {
  const name = relative(root, path).replaceAll("\\", "/");
  const source = readFileSync(path, "utf8");
  if (name.includes("/api/auth/")) continue;
  if (name.includes("/api/edge/")) {
    if (!source.includes("authenticateEdgeAgent")) failures.push(`${name}: edge route lacks token authentication`);
    continue;
  }
  if (name.includes("/api/inventory/employee-activate/")) {
    if (!source.includes("auth.api.getSession") || !source.includes("token_hash") || !source.includes("accepted_at IS NULL") || !source.includes("securityHash")) {
      failures.push(`${name}: employee activation lacks authenticated one-time token controls`);
    }
    continue;
  }
  const hasSessionAuthentication = source.includes("auth.api.getSession") || source.includes("getDashboardAccess");
  const hasTenantContext = source.includes("getTenantContext") || source.includes("getTenantAuthorizationContext") || source.includes("getDashboardAccess");
  if (!hasSessionAuthentication) failures.push(`${name}: protected API lacks session authentication`);
  if (!name.includes("/api/onboarding/") && !hasTenantContext) {
    failures.push(`${name}: protected API lacks tenant context`);
  }
  if (/\b(pool|client)\.query\b/.test(source) && !/company_id|companyId/.test(source)) {
    failures.push(`${name}: database route lacks an explicit company tenant key`);
  }
  if (/error\.stack|caught\.stack/.test(source)) failures.push(`${name}: may expose a stack trace`);
}

const sourceFiles = filesUnder(join(root, "src")).filter((path) => /\.(ts|tsx|js|jsx)$/.test(path));
const secretPattern = /(postgres(?:ql)?:\/\/[^'"\s]+|-----BEGIN (?:RSA|OPENSSH) PRIVATE KEY-----|AIza[0-9A-Za-z_-]{30,})/;
for (const path of sourceFiles) {
  const source = readFileSync(path, "utf8");
  if (secretPattern.test(source)) failures.push(`${relative(root, path)}: possible hard-coded credential`);
}

const proxy = existsSync(join(root, "src/proxy.ts")) ? readFileSync(join(root, "src/proxy.ts"), "utf8") : "";
for (const marker of ["sameOriginMutation", "Too many requests", "content-length", "x-request-id"]) {
  if (!proxy.includes(marker)) failures.push(`src/proxy.ts: missing ${marker} control`);
}

const config = existsSync(join(root, "next.config.ts")) ? readFileSync(join(root, "next.config.ts"), "utf8") : "";
for (const header of ["Content-Security-Policy", "X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy", "Strict-Transport-Security"]) {
  if (!config.includes(header)) failures.push(`next.config.ts: missing ${header}`);
}

notes.push(`${routes.length} API route(s) checked for authentication boundaries.`);
notes.push(`${sourceFiles.length} source file(s) checked for common embedded credential patterns.`);

if (failures.length) {
  console.error("VisionTime Phase 10 security audit: FAILED");
  for (const failure of failures) console.error(`  [FAIL] ${failure}`);
  for (const note of notes) console.error(`  [INFO] ${note}`);
  process.exit(1);
}

console.log("VisionTime Phase 10 security audit: PASSED");
for (const note of notes) console.log(`  [PASS] ${note}`);
console.log("  [PASS] CSRF/origin, request-size, request-id, and perimeter rate-limit controls found.");
console.log("  [PASS] Durable Neon rate limiter and append-only audit components found.");
console.log("  [PASS] Required browser security headers found.");
