import type { CaptionBackend, CaptionProfile, CaptionRenderResult, CaptionTrack, DecodedCaption } from "./types";

interface WasmEngine {
    hasRenderer: boolean;
    decode(payload: Uint8Array, ptsMs: number): { status: number, caption: DecodedCaption | null };
    render(timeMs: number, width: number, height: number): CaptionRenderResult;
    flush(): void;
    destroy(): void;
}
export interface LibaribcaptionModule {
    createCaptionEngine(options: { fonts: Uint8Array[], type: number, profile: CaptionProfile,
        language: 1 | 2, moduleOptions?: Record<string, unknown> }): Promise<WasmEngine>;
}
export interface WasmCaptionOptions {
    /** Absolute/same-origin URL of libaribcaption's aribcaption.mjs. */
    moduleUrl: string;
    fonts: Uint8Array[];
    profile?: CaptionProfile;
    language?: 1 | 2;
    /** Supply a loader in bundlers that cannot preserve a native dynamic import. */
    loadModule?: (url: string) => Promise<LibaribcaptionModule>;
    moduleOptions?: Record<string, unknown>;
}
export async function createWasmCaptionBackend(options: WasmCaptionOptions): Promise<CaptionBackend> {
    const load = options.loadModule ?? (url => import(/* webpackIgnore: true */ url));
    const module: LibaribcaptionModule = await load(options.moduleUrl);
    const engines: WasmEngine[] = [];
    try {
        // Sequential creation ensures a failure cannot leak a successful sibling engine.
        for (const type of [0x80, 0x81]) {
            const engine = await module.createCaptionEngine({ fonts: options.fonts, type,
                profile: options.profile ?? 8, language: options.language ?? 1, moduleOptions: options.moduleOptions });
            engines.push(engine);
            if (!engine.hasRenderer) throw new Error("The caption WASM was built without a renderer");
        }
    } catch (error) { engines.forEach(e => e.destroy()); throw error; }
    let destroyed = false;
    const get = (track: CaptionTrack) => {
        if (destroyed) throw new Error("Caption backend is destroyed");
        return engines[track];
    };
    return {
        decode(track, payload, ptsMs) {
            const result = get(track).decode(payload, ptsMs);
            if (result.status === 0) throw new Error("Invalid B24 caption payload");
            return result.caption;
        },
        render: (track, at, width, height) => get(track).render(at, width, height),
        reset() { if (destroyed) throw new Error("Caption backend is destroyed"); engines.forEach(e => e.flush()); },
        destroy() { if (!destroyed) { engines.forEach(e => e.destroy()); destroyed = true; } },
    };
}
