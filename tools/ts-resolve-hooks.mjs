// Enables the app's tsconfig path alias and extensionless relative imports
// when running TypeScript tests with `node --test`.
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

function resolveFile(baseUrl) {
  if (/\.[a-z]+$/i.test(baseUrl.pathname)) {
    return existsSync(fileURLToPath(baseUrl)) ? baseUrl : null;
  }
  for (const ext of ['.ts', '.tsx', '/index.ts', '/index.tsx']) {
    const candidate = new URL(baseUrl.href + ext);
    if (existsSync(fileURLToPath(candidate))) return candidate;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    // CommonJS require handles its own extension lookup; returning a file URL
    // for a require() call would break it.
    const isRequire =
      context.conditions?.includes('require') && !context.conditions?.includes('import');
    if (isRequire) return nextResolve(specifier, context);

    let base = null;
    if (specifier.startsWith('@/')) {
      // tools/ -> repository root
      base = new URL(`../${specifier.slice(2)}`, import.meta.url);
    } else if (specifier.startsWith('.') && context.parentURL) {
      base = new URL(specifier, context.parentURL);
    }

    if (base) {
      const resolved = resolveFile(base);
      if (resolved) return nextResolve(resolved.href, context);
    }
    return nextResolve(specifier, context);
  },
});
