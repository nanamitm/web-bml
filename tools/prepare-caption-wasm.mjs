// Build from a fixed libaribcaption revision, or copy an already built checkout.
import { access, copyFile, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import wawoff2 from 'wawoff2';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, 'example/dist/caption-wasm');
const revision = '6e44f44b11f6f8b1ab00077255e38bb230d9c23b';
const args = process.argv.slice(2);
const fromIndex = args.indexOf('--from');
const exists = async p => { try { await access(p); return true; } catch { return false; } };
const assets = ['READY.json', 'aribcaption.mjs', 'aribcaption_wasm.mjs', 'aribcaption_wasm.wasm', 'KosugiMaru-Regular.ttf'];
if (args.includes('--if-missing') && (await Promise.all(assets.map(file => exists(resolve(output, file))))).every(Boolean)) process.exit(0);
function run(command, args) {
    const result = spawnSync(command, args, { stdio: 'inherit', cwd: root });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${command} failed (${result.status})`);
}
let directory;
if (fromIndex !== -1) {
    if (!args[fromIndex + 1]) throw new Error('--from requires a libaribcaption build-wasm/wasm directory');
    directory = resolve(args[fromIndex + 1]);
} else {
    const source = resolve(root, 'work/caption-wasm/source');
    const build = resolve(root, 'work/caption-wasm/build');
    await mkdir(dirname(source), { recursive: true });
    if (!await exists(resolve(source, '.git'))) run('git', ['clone', '--no-checkout', '--filter=blob:none',
        'https://github.com/nanamitm/libaribcaption.git', source]);
    run('git', ['-C', source, 'fetch', '--depth=1', 'origin', revision]);
    run('git', ['-C', source, 'checkout', '--detach', revision]);
    let emscripten = process.env.EMSCRIPTEN;
    if (!emscripten && process.env.EMSDK) emscripten = resolve(process.env.EMSDK, 'upstream/emscripten');
    if (!emscripten) {
        const where = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which',
            [process.platform === 'win32' ? 'emcc.bat' : 'emcc'], { encoding: 'utf8' });
        if (where.status === 0) emscripten = dirname(where.stdout.trim().split(/\r?\n/)[0]);
    }
    if (!emscripten) throw new Error('Activate Emscripten, or use --from /path/to/libaribcaption/build-wasm/wasm');
    const cmake = process.env.CMAKE || 'cmake';
    run(cmake, ['-S', source, '-B', build, '-G', 'Ninja', '-DCMAKE_BUILD_TYPE=Release',
        `-DCMAKE_TOOLCHAIN_FILE=${resolve(emscripten, 'cmake/Modules/Platform/Emscripten.cmake')}`]);
    run(cmake, ['--build', build, '--target', 'aribcaption_wasm', '-j', '2']);
    directory = resolve(build, 'wasm');
}
await mkdir(output, { recursive: true });
await rm(resolve(output, 'READY.json'), { force: true });
for (const file of ['aribcaption.mjs', 'aribcaption_wasm.mjs', 'aribcaption_wasm.wasm'])
    await copyFile(resolve(directory, file), resolve(output, file));
// The default embedded FreeType does not accept WOFF2. Expand our existing,
// redistributable BML font; no OS font is copied into the sample distribution.
const font = await wawoff2.decompress(await readFile(resolve(root, 'fonts/KosugiMaru-Regular.woff2')));
await writeFile(resolve(output, 'KosugiMaru-Regular.ttf'), font);
for (const file of ['LICENSE.txt', 'AUTHORS.txt'])
    await copyFile(resolve(root, 'fonts', file), resolve(output, `font-${file}`));
// Both a normal checkout and this script's cached build are supported.
const sourceLicense = fromIndex !== -1 ? resolve(directory, '../../LICENSE') : resolve(root, 'work/caption-wasm/source/LICENSE');
await copyFile(sourceLicense, resolve(output, 'libaribcaption-LICENSE.txt'));
await copyFile(resolve(directory, '../_deps/freetype-src/docs/FTL.TXT'), resolve(output, 'FreeType-LICENSE.txt'));
await writeFile(resolve(output, 'THIRD-PARTY.txt'), 'This software is based in part on the work of the FreeType Team.\n');
await writeFile(resolve(output, 'READY.json'), JSON.stringify({ libaribcaptionRevision: fromIndex === -1 ? revision : 'local build', font: 'KosugiMaru-Regular' }) + '\n');
console.log(`Caption WASM and font prepared: ${output}`);
