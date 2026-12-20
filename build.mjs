import { build } from 'esbuild';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

if (process.argv.includes('--test')) {
  const files = (await readdir('.')).filter(name => name.endsWith('.test.ts'));
  if (!files.length) throw new Error('Missing tests');
  for (const entry of files) {
    const { outputFiles } = await build({
      entryPoints: [entry], write: false, platform: 'node', bundle: true, format: 'cjs'
    });
    execFileSync(process.execPath, ['-'], { input: outputFiles[0].contents, stdio: ['pipe', 'inherit', 'inherit'] });
  }
} else {
  await build({
    entryPoints: ['main.ts'], outfile: 'main.js', platform: 'browser', format: 'cjs',
    bundle: true, target: 'es2021', external: ['obsidian'],
    footer: {js: '/* yaml · '+(await readFile('node_modules/yaml/LICENSE','utf8'))+' */'}
  });
  const css = await Promise.all(['header.css', 'settings.css', 'editor.css'].map(file => readFile(file, 'utf8')));
  await writeFile('styles.css', css.join('\n'));
}
