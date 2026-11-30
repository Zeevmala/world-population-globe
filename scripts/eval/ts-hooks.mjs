/**
 * Module resolve hook so the eval can import the app's own TypeScript (`src/**`) in plain
 * Node: Node ≥ 22.18 strips the types natively, but `src/` mixes extensionless relative
 * imports (`'./tierBands'`, which Vite resolves) with explicit `.ts` ones. A relative
 * specifier that fails to resolve is retried with `.ts`. Registered by `eval.mjs`
 * (`module.register`) before any `src/` import.
 */
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context)
  } catch (err) {
    if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) return next(`${specifier}.ts`, context)
    throw err
  }
}
