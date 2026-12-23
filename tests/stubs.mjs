// Load a src/ module with its native dependencies replaced by small stand-ins.
import { registerHooks } from 'node:module';

export function stubModules(file, modules) {
  return registerHooks({ resolve(specifier, context, nextResolve) {
    if (context.parentURL?.includes(`/src/${file}`)) {
      if (specifier in modules) return { url: `data:text/javascript,${encodeURIComponent(modules[specifier])}`, shortCircuit: true };
      if (specifier.startsWith('./') && !specifier.endsWith('.ts')) return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  } });
}
export const settle = () => new Promise(resolve => setImmediate(resolve));
export const REACT = 'export const useSyncExternalStore = (_, get) => get();';
