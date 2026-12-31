import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const entryFile = path.join(rootDir, 'server', 'vercelEntry.ts');
const outFile = path.join(rootDir, 'api', 'index.js');
const packageJsonPath = path.join(rootDir, 'package.json');

function getPackageBaseName(specifier) {
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/');
    return parts.slice(0, 2).join('/');
  }
  return specifier.split('/')[0];
}

async function buildVercelApi() {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });

  const result = await esbuild.build({
    entryPoints: [entryFile],
    outfile: outFile,
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'esm',
    packages: 'external',
    metafile: true,
    sourcemap: false,
    minify: false,
    banner: {
      js: '// Vercel Node.js ESM Serverless Function bundle (tracked in git; regenerate via `npm run build:api`).',
    },
  });

  const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
  const prodDeps = new Set(Object.keys(pkg.dependencies ?? {}));

  const outputMeta = Object.values(result.metafile.outputs)[0];
  if (!outputMeta) {
    throw new Error('esbuild did not produce api/index.js output metadata.');
  }

  const externalImports = outputMeta.imports
    .filter((entry) => entry.external)
    .map((entry) => entry.path);

  // 1. Fail if any relative or absolute local import leaked into the bundle
  const unresolvedLocal = externalImports.filter(
    (spec) => spec.startsWith('.') || spec.startsWith('/')
  );
  if (unresolvedLocal.length > 0) {
    throw new Error(
      `Bundle api/index.js contains unresolved local imports: ${unresolvedLocal.join(', ')}`
    );
  }

  // 2. Fail if any external package is missing from package.json production dependencies
  const missingDeps = [];
  for (const spec of externalImports) {
    if (spec.startsWith('node:')) continue;
    const basePkg = getPackageBaseName(spec);
    if (!prodDeps.has(basePkg)) {
      missingDeps.push(`${spec} (missing "${basePkg}" in dependencies)`);
    }
  }
  if (missingDeps.length > 0) {
    throw new Error(
      `Bundle api/index.js imports packages not in package.json dependencies: ${missingDeps.join(', ')}`
    );
  }

  // 3. Normalize trailing esbuild `export { ident as default };` to explicit `export default ident;`
  let bundleCode = fs.readFileSync(outFile, 'utf8');
  const exportAsDefaultPattern = /export\s*\{\s*([A-Za-z0-9_$]+)\s+as\s+default\s*\};?\s*$/;
  if (exportAsDefaultPattern.test(bundleCode)) {
    bundleCode = bundleCode.replace(exportAsDefaultPattern, 'export default $1;\n');
    fs.writeFileSync(outFile, bundleCode, 'utf8');
  }
  if (!/(?:^|\n)export default [A-Za-z0-9_$]+;\s*$/.test(bundleCode)) {
    throw new Error('Bundle api/index.js does not end with an explicit `export default` statement.');
  }

  // 4. Static text scan to double-check zero relative import/export statements exist
  const relativeImportRegex =
    /(?:^|\n)\s*(?:import|export)\b[^;\n]*\bfrom\s*['"](\.\.?\/[^'"]+)['"]|(?:^|\n)\s*import\s*['"](\.\.?\/[^'"]+)['"]/g;
  const leakedMatches = [...bundleCode.matchAll(relativeImportRegex)].map(
    (m) => m[1] || m[2]
  );
  if (leakedMatches.length > 0) {
    throw new Error(
      `Static scan found local relative imports in api/index.js: ${leakedMatches.join(', ')}`
    );
  }

  const finalBytes = Buffer.byteLength(bundleCode, 'utf8');
  const sizeKb = (finalBytes / 1024).toFixed(1);
  console.log(
    `[build-api] Built api/index.js (${sizeKb} KB, ${externalImports.length} verified external imports, 0 local imports, explicit export default)`
  );
}

buildVercelApi().catch((err) => {
  console.error('[build-api] Failed:', err);
  process.exit(1);
});
