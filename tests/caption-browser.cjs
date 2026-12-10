const assert = require('node:assert/strict');
const { readFile, mkdir } = require('node:fs/promises');
const { resolve } = require('node:path');
const { spawn } = require('node:child_process');
const net = require('node:net');
const webpack = require('webpack');
const { chromium } = require('playwright');

(async () => {
    const root = resolve(__dirname, '..');
    const output = resolve(root, 'work/caption-browser');
    await mkdir(output, { recursive: true });
    await new Promise((resolveBuild, reject) => webpack({ mode: 'development', devtool: false,
        entry: resolve(__dirname, 'caption-browser-entry.ts'), output: { path: output, filename: 'test.js', library: { name: 'CaptionTest', type: 'window' } },
        module: { rules: [{ test: /\.ts$/, use: { loader: 'ts-loader', options: { transpileOnly: true, configFile: resolve(root, "tsconfig.json"), compilerOptions: { rootDir: root } } } }] },
        resolve: { extensions: ['.ts', '.js'] },
    }, (error, stats) => error || stats.hasErrors() ? reject(error || new Error(stats.toString())) : resolveBuild()));
    const temporary = net.createServer();
    await new Promise(resolveListen => temporary.listen(0, '127.0.0.1', resolveListen));
    const port = temporary.address().port;
    await new Promise(resolveClose => temporary.close(resolveClose));
    const server = spawn(process.execPath, ['build/server/index.js'], { cwd: resolve(root, 'example'),
        env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let logs = '';
    server.stdout.on('data', d => logs += d); server.stderr.on('data', d => logs += d);
    let browser;
    try {
        const origin = `http://127.0.0.1:${port}`;
        for (let i = 0; ; ++i) {
            try { const response = await fetch(origin + '/caption-wasm/aribcaption.mjs'); if (response.ok) break; } catch {}
            if (i === 100) throw new Error('Sample server did not start: ' + logs);
            await new Promise(resolveWait => setTimeout(resolveWait, 100));
        }
        const wasm = await fetch(origin + '/caption-wasm/aribcaption_wasm.wasm');
        assert.equal(wasm.headers.get('content-type'), 'application/wasm');
        assert.equal((await fetch(origin + '/caption-wasm/not-allowed')).status, 404);
        browser = await chromium.launch({ headless: true, ...(process.platform === 'win32' ? { channel: 'msedge' } : {}) });
        const page = await browser.newPage();
        const errors = []; page.on('pageerror', e => errors.push(String(e)));
        const bundle = await readFile(resolve(output, 'test.js'), 'utf8');
        await page.route('**/caption-test', route => route.fulfill({ contentType: 'text/html', body:
            '<div id="overlay" style="position:relative;width:960px;height:540px;background:#234"></div><script src="/caption-test.js"></script>' }));
        await page.route('**/caption-test.js', route => route.fulfill({ contentType: 'text/javascript', body: bundle }));
        await page.goto(origin + '/caption-test');
        const result = await page.evaluate(async () => {
            const { TransportCaptionPlayer, CaptionCanvas } = window.CaptionTest;
            const container = document.getElementById('overlay');
            const player = new TransportCaptionPlayer(document.createElement('video'), container);
            const statement = (body, type = 0x80) => {
                const group = [0, 0, 0, body.length + 5, 31, 32, 0, 0, body.length, ...body];
                return new Uint8Array([type, 255, 240, 4, 0, 0, 0, group.length, ...group, 0, 0]);
            };
            // Commands arrive while the WASM and font are still loading.
            player.push(0xbd, statement([12, 0x24, 0x22]), 90000);
            player.updateTime(1000);
            await player.ready;
            const hasGlyph = () => {
                const c = container.querySelector('canvas[data-caption-track="0"]');
                return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 !== 3 && v > 0);
            };
            const initial = hasGlyph();
            player.hideCC(); const hidden = hasGlyph();
            player.showCC(); player.updateTime(1001); const reshown = hasGlyph();
            player.push(0xbd, statement([12]), 180000); player.updateTime(2000); const cleared = hasGlyph();
            player.resetCaptions();
            player.destroy();
            const removed = container.querySelectorAll('canvas').length === 0;
            // Overlapping straight-alpha regions must source-over, not overwrite.
            const view = new CaptionCanvas(container);
            view.draw({ track: 0, width: 10, height: 10, images: [
                { x: 0, y: 0, width: 1, height: 1, rgba: new Uint8Array([255, 0, 0, 255]) },
                { x: 0, y: 0, width: 1, height: 1, rgba: new Uint8Array([0, 0, 255, 128]) },
            ] });
            const pixel = [...container.querySelector('canvas').getContext('2d').getImageData(0, 0, 1, 1).data];
            view.destroy();
            return { initial, hidden, reshown, cleared, removed, pixel };
        });
        assert.equal(result.initial, true); assert.equal(result.hidden, false);
        assert.equal(result.reshown, true); assert.equal(result.cleared, false); assert.equal(result.removed, true);
        assert.ok(result.pixel[0] >= 126 && result.pixel[0] <= 128);
        assert.equal(result.pixel[2], 128); assert.equal(result.pixel[3], 255);
        assert.deepEqual(errors, []);
        // Also load the migrated production local-TS bundle with the actual server routes.
        await page.goto(origin + '/play_local');
        await page.waitForFunction(() => document.querySelectorAll('canvas[data-caption-track]').length === 2);
        await page.waitForTimeout(250);
        assert.deepEqual(errors, []);
        console.log('PASS: sample HTTP assets, async WASM player, hide/show/clear, alpha compositing, cleanup, production local page');
    } finally {
        await browser?.close(); server.kill();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
