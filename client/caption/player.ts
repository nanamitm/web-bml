import type { CaptionBackend, CaptionPlayerAPI, CaptionPlayerOptions, CaptionSettings, CaptionTrack } from "./types";

const period = 2 ** 33 / 90;
const maxQueued = 128;
const maxQueuedBytes = 8 * 1024 * 1024;
export function wrapCaptionTime(delta: number): number {
    return ((delta + period / 2) % period + period) % period - period / 2;
}
function finite(value: number): void {
    if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) throw new TypeError("Invalid caption time");
}
type Packet = { track: CaptionTrack, payload: Uint8Array, pts?: number, explicit: boolean };

/** Shared clock, lifecycle and presentation logic; no DOM or platform font APIs. */
export class CaptionPlayer implements CaptionPlayerAPI {
    private readonly backend: CaptionBackend;
    private settings: CaptionSettings = { showCaption: true, showSuperimpose: true, delayMs: 0, superimposeDelayMs: 0 };
    private rawNow?: number;
    private now?: number;
    private width = 0;
    private height = 0;
    private force = true;
    private destroyed = false;
    private pending: Packet[] = [];
    private pendingBytes = 0;
    private sounds: { track: CaptionTrack, pts: number, sound: number }[] = [];
    private lastCaption: (number | undefined)[] = [undefined, undefined];
    constructor(private readonly options: CaptionPlayerOptions) {
        this.backend = options.backend;
        this.setSettings(options.settings ?? {});
    }
    private alive(): void { if (this.destroyed) throw new Error("Caption player is destroyed"); }
    private visible(track: CaptionTrack): boolean { return track === 0 ? this.settings.showCaption : this.settings.showSuperimpose; }
    private delay(track: CaptionTrack): number { return track === 0 ? this.settings.delayMs : this.settings.superimposeDelayMs; }
    private clear(track: CaptionTrack): void {
        this.options.onFrame({ track, width: this.width, height: this.height, images: [] });
    }
    public setSettings(settings: Partial<CaptionSettings>): void {
        this.alive();
        for (const key of ["delayMs", "superimposeDelayMs"] as const) {
            if (settings[key] != null) {
                finite(settings[key]);
                if (Math.abs(settings[key]) > 60000) throw new RangeError("Caption delay exceeds 60 seconds");
            }
        }
        for (const key of ["showCaption", "showSuperimpose"] as const) {
            if (settings[key] != null && typeof settings[key] !== "boolean") throw new TypeError("Invalid visibility setting");
        }
        this.settings = { ...this.settings, ...Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined)) };
        this.force = true;
        for (const track of [0, 1] as const) if (!this.visible(track)) this.clear(track);
    }
    public requestRedraw(): void { this.alive(); this.force = true; }
    public push(streamId: number, payload: Uint8Array, pts90kHz?: number): void {
        if (pts90kHz != null) {
            finite(pts90kHz);
            if (pts90kHz < 0 || pts90kHz >= 2 ** 33) throw new RangeError("PTS must be a raw 33-bit timestamp");
        }
        this.input(streamId, payload, streamId === 0xbd && pts90kHz != null ? pts90kHz / 90 : undefined, false);
    }
    public pushAt(streamId: number, payload: Uint8Array, ptsMs: number): void {
        finite(ptsMs);
        this.input(streamId, payload, ptsMs, true);
    }
    private input(streamId: number, payload: Uint8Array, pts: number | undefined, explicit: boolean): void {
        this.alive();
        if (streamId !== 0xbd && streamId !== 0xbf) return;
        const track = streamId === 0xbd ? 0 : 1;
        if (!(payload instanceof Uint8Array) || !payload.length || payload.length > 1024 * 1024)
            throw new TypeError("Caption payload must be a nonempty Uint8Array, at most 1 MiB");
        if (payload[0] !== (track === 0 ? 0x80 : 0x81)) return;
        const packet: Packet = { track, payload, pts, explicit };
        if (this.now == null) {
            // Retain transport order and own the bytes until the first clock arrives.
            while (this.pending.length >= maxQueued || this.pendingBytes + payload.length > maxQueuedBytes) {
                this.pendingBytes -= this.pending.shift()!.payload.length;
            }
            packet.payload = new Uint8Array(payload);
            this.pending.push(packet);
            this.pendingBytes += payload.length;
        } else this.decode(packet);
    }
    private decode(packet: Packet): void {
        const pts = packet.pts == null ? this.now! : packet.explicit || this.options.clock === "media"
            ? packet.pts : this.now! + wrapCaptionTime(packet.pts - this.rawNow!);
        let caption;
        try { caption = this.backend.decode(packet.track, packet.payload, pts); }
        catch (error) {
            this.lastCaption[packet.track] = undefined;
            this.clear(packet.track);
            if (this.options.onError) { this.options.onError(error instanceof Error ? error : new Error(String(error))); return; }
            throw error;
        }
        if (!caption) return;
        this.lastCaption[packet.track] = caption.pts;
        if (caption.builtinSoundId != null) {
            this.sounds.push({ track: packet.track, pts: caption.pts, sound: caption.builtinSoundId });
            this.sounds.sort((a, b) => a.pts - b.pts);
            if (this.sounds.length > 256) this.sounds.shift();
        }
    }
    public updateTime(timeMs: number, width: number, height: number): void {
        this.alive(); finite(timeMs);
        if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
            width > 8192 || height > 8192 || width * height > 16777216) throw new RangeError("Invalid caption frame size");
        const delta = this.rawNow == null ? 0 : this.options.clock === "media"
            ? timeMs - this.rawNow : wrapCaptionTime(timeMs - this.rawNow);
        if (this.rawNow != null && Math.abs(delta) > 10000) this.reset();
        this.now = this.now == null ? timeMs : this.now + delta;
        this.rawNow = timeMs;
        this.force ||= width !== this.width || height !== this.height;
        this.width = width; this.height = height;
        const pending = this.pending;
        this.pending = []; this.pendingBytes = 0;
        try {
            for (const packet of pending) this.decode(packet);
            this.sounds = this.sounds.filter(sound => {
                if (sound.pts > this.now! - this.delay(sound.track)) return true;
                // Late packets must not replay an old chime after a long stall.
                if (this.visible(sound.track) && this.now! - this.delay(sound.track) - sound.pts < 1000)
                    this.options.onSound?.(sound.track, sound.sound);
                return false;
            });
            for (const track of [0, 1] as const) {
                if (!this.visible(track)) continue;
                const at = this.now - this.delay(track);
                const last = this.lastCaption[track];
                if (last == null || at - last >= 180000) { this.clear(track); continue; }
                const result = this.backend.render(track, at, width, height);
                if (result.status === 0) {
                    this.clear(track);
                    this.options.onError?.(new Error(`Caption rendering failed on track ${track}`));
                } else if (result.status !== 3 || this.force) {
                    this.options.onFrame({ track, width, height, images: result.images });
                }
            }
        } catch (error) {
            this.clear(0); this.clear(1);
            if (this.options.onError) this.options.onError(error instanceof Error ? error : new Error(String(error)));
            else throw error;
        }
        this.force = false;
    }
    public reset(): void {
        this.alive(); this.backend.reset();
        this.rawNow = this.now = undefined;
        this.pending = []; this.pendingBytes = 0; this.sounds = [];
        this.lastCaption = [undefined, undefined]; this.force = true;
        this.clear(0); this.clear(1);
    }
    public destroy(): void {
        if (this.destroyed) return;
        this.backend.destroy();
        this.pending = []; this.sounds = []; this.pendingBytes = 0;
        this.clear(0); this.clear(1); this.destroyed = true;
    }
}
