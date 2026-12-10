export type CaptionTrack = 0 | 1;
export type CaptionProfile = 8 | 18;
export interface CaptionImage {
    x: number; y: number; width: number; height: number;
    /** Tightly packed RGBA8888, straight alpha. Owned by the caller. */
    rgba: Uint8Array;
}
export interface CaptionFrame {
    track: CaptionTrack; width: number; height: number;
    images: CaptionImage[];
}
export interface DecodedCaption {
    pts: number; duration: number | null; builtinSoundId: number | null;
}
export interface CaptionRenderResult {
    /** Status 3 must still supply the current images, for forced redraws. */
    status: 0 | 1 | 2 | 3;
    images: CaptionImage[];
}
/** In-process decoder/renderer. A WebView host can instead implement CaptionPlayerAPI. */
export interface CaptionBackend {
    decode(track: CaptionTrack, payload: Uint8Array, ptsMs: number): DecodedCaption | null;
    render(track: CaptionTrack, timeMs: number, width: number, height: number): CaptionRenderResult;
    reset(): void;
    destroy(): void;
}
export interface CaptionSettings {
    showCaption: boolean;
    showSuperimpose: boolean;
    delayMs: number;
    superimposeDelayMs: number;
}
/** Host-neutral control contract, also usable by an asynchronous native bridge. */
export interface CaptionPlayerAPI {
    /** Raw 33-bit transport PTS (90 kHz); private_stream_2 ignores this PTS. */
    push(streamId: number, payload: Uint8Array, pts90kHz?: number): void;
    /** Explicit presentation time in milliseconds, on the updateTime clock. */
    pushAt(streamId: number, payload: Uint8Array, ptsMs: number): void;
    /** Transport PCR in milliseconds, or media milliseconds when clock='media'. */
    updateTime(timeMs: number, width: number, height: number): void;
    setSettings(settings: Partial<CaptionSettings>): void;
    requestRedraw(): void;
    reset(): void;
    destroy(): void;
}
export interface CaptionPlayerOptions {
    backend: CaptionBackend;
    /** Transport clock unwraps 33-bit PCR. Media clock uses HTMLMediaElement time. */
    clock?: "transport" | "media";
    settings?: Partial<CaptionSettings>;
    onFrame(frame: CaptionFrame): void;
    onSound?(track: CaptionTrack, sound: number): void;
    onError?(error: Error): void;
}
