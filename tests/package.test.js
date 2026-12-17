import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

test('packed package exposes complete public types and all runtime entry points', () => {
  const root = process.cwd();
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'minibum-consumer-'));
  try {
    const packed = JSON.parse(execFileSync('npm', [
      'pack', '--json', '--ignore-scripts', '--pack-destination', temporary,
      '--cache', path.join(temporary, 'cache'),
    ], {encoding: 'utf8'}));
    const [pack] = Array.isArray(packed) ? packed : Object.values(packed);
    const files = pack.files.map(file => file.path);
    assert.deepEqual(files.filter(file => file.endsWith('.d.ts')).sort(), [
      'dist/core.d.ts', 'dist/wrapper.d.ts',
    ]);
    assert.ok(!files.some(file => file.startsWith('dist/types/')));
    for (const guide of ['docs/core/README.md', 'docs/wrapper/README.md']) {
      assert.ok(files.includes(guide), 'Missing linked guide: ' + guide);
    }
    const installed = path.join(temporary, 'node_modules/minibum');
    fs.mkdirSync(installed, {recursive: true});
    execFileSync('tar', ['-xzf', path.join(temporary, pack.filename), '--strip-components=1', '-C', installed]);
    fs.writeFileSync(path.join(temporary, 'package.json'), JSON.stringify({type: 'module'}));
    fs.copyFileSync('tests/public-api.ts', path.join(temporary, 'consumer.ts'));
    const pkg = JSON.parse(fs.readFileSync(path.join(installed, 'package.json'), 'utf8'));
    for (const [subpath, entry] of Object.entries(pkg.exports)) {
      for (const target of [entry.types, entry.import]) {
        assert.equal(typeof target, 'string', `${subpath} needs runtime and type targets`);
        assert.ok(fs.existsSync(path.join(installed, target)), `${target} must be packaged`);
      }
      const specifier = subpath === '.' ? pkg.name : pkg.name + subpath.slice(1);
      execFileSync(process.execPath, ['--input-type=module', '-e', `
        import assert from 'node:assert/strict';
        import { $signal, $computed } from ${JSON.stringify(specifier)};
        const count = $signal(0);
        const twice = count.derived(n => n * 2);
        const total = $computed((a, b) => a + b, [count, twice]);
        const seen = [];
        const stop = total.bind(value => seen.push(value));
        count.value = 5;
        assert.deepEqual([count.value, twice.value, total.value], [5, 10, 15]);
        count.value = 6;
        assert.deepEqual(seen, [0]);
        await Promise.resolve();
        assert.deepEqual(seen, [0, 18]);
        stop();
      `], {cwd: temporary});
    }
    // Declaration emit also catches inferred public types that cannot be named (TS2742).
    for (const resolution of ['NodeNext', 'Bundler']) {
      execFileSync(process.execPath, [path.join(root, 'node_modules/typescript/bin/tsc'),
        '--strict', '--declaration', '--emitDeclarationOnly', '--target', 'ES2022',
        '--module', resolution === 'Bundler' ? 'ESNext' : 'NodeNext',
        '--moduleResolution', resolution, '--outDir', `output-${resolution}`, 'consumer.ts',
      ], {cwd: temporary, stdio: 'pipe'});
    }
  } finally {
    fs.rmSync(temporary, {recursive: true, force: true});
  }
});
