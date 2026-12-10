const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { resolve } = require('node:path');
const { readFileSync } = require('node:fs');
const { CaptionPlayer, createWasmCaptionBackend, extractCaptionID3, extractCaptionCue } = require('../dist/client/caption');
const bytes = (track = 0) => new Uint8Array([track === 0 ? 0x80 : 0x81, 0xff, 0xf0, 4]);
function setup(extra = {}) {
    const frames = [], sounds = [], decoded = [];
    let resets = 0, destroyed = 0;
    const backend = {
        decode(track, payload, pts) { decoded.push({ track, payload: payload.slice(), pts }); return { pts, duration: null, builtinSoundId: 2 }; },
        render() { return { status: 3, images: [] }; },
        reset() { ++resets; }, destroy() { ++destroyed; },
    };
    const player = new CaptionPlayer({ backend, onFrame: frame => frames.push(frame),
        onSound: (track, sound) => sounds.push({ track, sound }), ...extra });
    return { player, frames, sounds, decoded, backend, get resets() { return resets; }, get destroyed() { return destroyed; } };
}
test('PES before first PCR is copied, held in transport order, and scheduled across wrap', () => {
    const state = setup();
    const data = bytes();
    state.player.push(0xbd, data, 90); data[0] = 0;
    state.player.push(0xbf, bytes(1));
    assert.equal(state.decoded.length, 0);
    const period = 2 ** 33 / 90;
    state.player.updateTime(period - 2, 960, 540);
    assert.equal(state.decoded[0].payload[0], 0x80);
    assert.ok(Math.abs(state.decoded[0].pts - (period + 1)) < 0.01);
    assert.ok(Math.abs(state.decoded[1].pts - (period - 2)) < 0.01);
    assert.deepEqual(state.sounds, [{ track: 1, sound: 2 }]);
    state.player.updateTime(1, 960, 540);
    assert.equal(state.resets, 0, '33-bit wrap is not a seek');
    assert.equal(state.sounds.length, 2);
    state.player.updateTime(2, 960, 540);
    assert.equal(state.sounds.length, 2, 'PRA plays only once');
});
test('delay, hidden track, redraw and discontinuity lifecycle', () => {
    const state = setup({ clock: 'media', settings: { delayMs: 100 } });
    state.player.updateTime(0, 960, 540);
    state.player.pushAt(0xbd, bytes(), 100);
    state.player.updateTime(199, 960, 540); assert.equal(state.sounds.length, 0);
    state.player.updateTime(200, 960, 540); assert.equal(state.sounds.length, 1);
    state.player.setSettings({ showCaption: false });
    state.player.pushAt(0xbd, bytes(), 300);
    state.player.updateTime(400, 960, 540); assert.equal(state.sounds.length, 1);
    const before = state.frames.length;
    state.player.setSettings({ showCaption: true }); state.player.updateTime(401, 960, 540);
    assert.ok(state.frames.length > before, 'unchanged backend frame is resent when shown');
    state.player.updateTime(20000, 960, 540); assert.equal(state.resets, 1);
    state.player.destroy(); state.player.destroy(); assert.equal(state.destroyed, 1);
    assert.throws(() => state.player.updateTime(0, 960, 540), /destroyed/);
});
test('bounded pre-clock queue, validation, reset and explicit media timestamps', () => {
    const state = setup({ clock: 'media' });
    for (let i = 0; i < 200; ++i) state.player.pushAt(0xbd, bytes(), i);
    state.player.updateTime(0, 960, 540);
    assert.equal(state.decoded.length, 128); assert.equal(state.decoded[0].pts, 72);
    assert.throws(() => state.player.push(0xbd, bytes(), 2 ** 33), RangeError);
    assert.throws(() => state.player.updateTime(NaN, 960, 540), TypeError);
    assert.throws(() => state.player.updateTime(0, 8192, 8192), RangeError);
    state.player.reset(); state.player.updateTime(0, 960, 540);
    assert.equal(state.decoded.length, 128);
});
test('bad pre-clock PES reports an error without losing subsequent packets', () => {
    const errors = [];
    const state = setup({ onError: error => errors.push(error) });
    const decode = state.backend.decode;
    state.backend.decode = (track, payload, pts) => {
        if (payload[3] === 0) throw new Error('bad packet');
        return decode(track, payload, pts);
    };
    state.player.push(0xbd, new Uint8Array([0x80, 255, 240, 0]), 0);
    state.player.push(0xbd, bytes(), 0);
    state.player.setSettings({ delayMs: undefined });
    state.player.updateTime(0, 960, 540);
    assert.equal(errors.length, 1);
    assert.equal(state.decoded.length, 1);
    assert.equal(state.sounds.length, 1);
    state.player.destroy();
});
function synchsafe(n) { return [n >> 21 & 127, n >> 14 & 127, n >> 7 & 127, n & 127]; }
function tag(name, payload, version = 4) {
    const size = version === 4 ? synchsafe(payload.length) : [payload.length >>> 24, payload.length >>> 16 & 255, payload.length >>> 8 & 255, payload.length & 255];
    const frame = Buffer.concat([Buffer.from(name), Buffer.from([...size, 0, 0]), payload]);
    return Buffer.concat([Buffer.from([73, 68, 51, version, 0, 0, ...synchsafe(frame.length)]), frame]);
}
test('HLS ID3 PRIV/TXXX, v2.3/v2.4, padding, native cues and malformed boundaries', () => {
    const payload = bytes();
    for (const version of [3, 4]) {
        const id3 = tag('PRIV', Buffer.concat([Buffer.from('aribb24.js\0'), payload]), version);
        assert.deepEqual(extractCaptionID3(id3), [payload]);
        assert.deepEqual(extractCaptionID3(Buffer.concat([Buffer.alloc(5), id3])), [payload]);
        for (let i = 0; i < id3.length; ++i) assert.deepEqual(extractCaptionID3(id3.subarray(0, i)), []);
    }
    const txxx = tag('TXXX', Buffer.from('\x03aribb24.js\0' + Buffer.from(payload).toString('base64') + '\0'));
    assert.deepEqual(extractCaptionID3(txxx), [payload]);
    assert.deepEqual(extractCaptionCue({ value: { key: 'PRIV', info: 'aribb24.js', data: payload } }), [payload]);
    assert.deepEqual(extractCaptionCue({ value: { key: 'TXXX', info: 'aribb24.js', data: 'invalid!!' } }), []);
    assert.deepEqual(extractCaptionCue({ value: { key: 'PRIV', info: 'other', data: payload } }), []);
});
test('WASM initialization failure cleans up already created engines', async () => {
    let destroyed = 0, calls = 0;
    await assert.rejects(createWasmCaptionBackend({ moduleUrl: 'test', fonts: [], loadModule: async () => ({
        async createCaptionEngine() {
            if (++calls === 2) throw new Error('second engine failed');
            return { hasRenderer: true, destroy() { ++destroyed; } };
        },
    }) }), /second engine/);
    assert.equal(destroyed, 1);
});
test('actual WASM through common API: glyphs, superimpose, expiry, hidden redraw and reset', async () => {
    const directory = resolve(__dirname, '../example/dist/caption-wasm');
    const backend = await createWasmCaptionBackend({
        moduleUrl: pathToFileURL(resolve(directory, 'aribcaption.mjs')).href,
        fonts: [new Uint8Array(readFileSync(resolve(directory, 'KosugiMaru-Regular.ttf')))],
        moduleOptions: { wasmBinary: new Uint8Array(readFileSync(resolve(directory, 'aribcaption_wasm.wasm'))) },
    });
    const frames = [];
    const player = new CaptionPlayer({ backend, clock: 'media', onFrame: frame => frames.push(frame) });
    function statement(body, type = 0x80) {
        const length = body.length + 5;
        const group = [0, 0, length >> 8, length & 255, 31, 32, 0, body.length >> 8, body.length & 255, ...body];
        return new Uint8Array([type, 255, 240, 4, 0, 0, group.length >> 8, group.length & 255, ...group, 0, 0]);
    }
    const latest = track => frames.filter(frame => frame.track === track).at(-1);
    const glyphs = track => assert.ok(latest(track).images.some(image => image.rgba.some((v, i) => i % 4 !== 3 && v > 0)));
    try {
        player.pushAt(0xbd, statement([12, 0x24, 0x22, 0x9d, 0x20, 0x4a, 12]), 1000);
        player.pushAt(0xbf, statement([12, 14, 65], 0x81), 1100);
        player.updateTime(999, 960, 540); assert.equal(latest(0).images.length, 0);
        player.updateTime(1000, 960, 540); glyphs(0);
        player.updateTime(1100, 960, 540); glyphs(1);
        player.setSettings({ showCaption: false }); assert.equal(latest(0).images.length, 0);
        player.setSettings({ showCaption: true }); player.updateTime(1101, 960, 540); glyphs(0);
        player.updateTime(2000, 960, 540); assert.equal(latest(0).images.length, 0); glyphs(1);
        player.reset(); player.updateTime(0, 960, 540); assert.equal(latest(1).images.length, 0);
    } finally { player.destroy(); }
});
