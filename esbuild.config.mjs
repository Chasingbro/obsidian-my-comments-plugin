import esbuild from 'esbuild';
import process from 'process';
import builtins from 'builtin-modules';

const watch = process.argv.includes('--watch');

const context = await esbuild.context({
  entryPoints: ['src/main.ts'],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'es2020',
  outfile: 'main.js',
  external: ['obsidian', 'electron', ...builtins],
  sourcemap: watch ? 'inline' : false,
  logLevel: 'info',
});

if (watch) {
  await context.watch();
  console.log('[my-comments] watching...');
} else {
  await context.rebuild();
  await context.dispose();
}
