import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The plugin and website resolve different pnpm peer variants of the ORM, whose unique symbols are
// distinct types. Point both at the website's copy, as the playground's bundler config does.
function ormPaths(root) {
  return Object.fromEntries(
    ['@prisma/orm-family-sql', '@prisma/orm-framework', '@prisma/orm-sqlite'].flatMap((name) => {
      const directory = join(root, 'node_modules', name);
      const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
      return Object.entries(manifest.exports)
        .filter(([, target]) => typeof target === 'string')
        .map(([subpath, target]) => [
          `${name}${subpath.slice(1)}`,
          [join(directory, target.replace(/\.mjs$/, '.d.mts'))],
        ]);
    }),
  );
}

export function playgroundCompilerOptions(root) {
  return {
    target: 'ES2022',
    module: 'ESNext',
    moduleResolution: 'Bundler',
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    esModuleInterop: true,
    resolveJsonModule: true,
    paths: {
      'drizzle-orm': [join(root, 'node_modules/drizzle-orm')],
      'drizzle-orm/*': [join(root, 'node_modules/drizzle-orm/*')],
      'node:sqlite': [join(root, 'lib/playground/prisma-next/node-sqlite.ts')],
      ...ormPaths(root),
    },
  };
}
