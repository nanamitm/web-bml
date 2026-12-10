import { CaptionCanvas, CaptionPlayer, createWasmCaptionBackend, type CaptionProfile } from "web-bml/caption";
import { playRomSound } from "web-bml";
import { VideoPlayer } from "./video_player";

let fontPromise: Promise<Uint8Array> | undefined;
function font(): Promise<Uint8Array> {
    return fontPromise ??= fetch("/caption-wasm/KosugiMaru-Regular.ttf").then(async response => {
        if (!response.ok) throw new Error(`Caption font: HTTP ${response.status}`);
        return new Uint8Array(await response.arrayBuffer());
    }).catch(error => { fontPromise = undefined; throw error; });
}

/** Sample integration. Transport parsing and video playback stay in each adapter. */
export class WasmCaptionVideoPlayer extends VideoPlayer {
    private readonly view: CaptionCanvas;
    private core?: CaptionPlayer;
    private queue: { action: (player: CaptionPlayer) => void, bytes: number }[] = [];
    private queuedBytes = 0;
    private generation = 0;
    private destroyed = false;
    private profile: CaptionProfile = 8;
    private visible = true;
    private audioNode?: AudioNode;
    private frame?: number;
    private lastTime?: number;
    private readonly failure = document.createElement("div");
    private readonly seeking = () => this.resetCaptions();
    public ready: Promise<void>;
    constructor(video: HTMLVideoElement, container: HTMLElement, private readonly clock: "transport" | "media" = "media") {
        super(video, container);
        this.view = new CaptionCanvas(container, () => {
            this.core?.requestRedraw();
            if (this.lastTime != null) this.updateCaptionTime(this.lastTime);
        });
        this.failure.setAttribute("role", "status");
        Object.assign(this.failure.style, { position: "absolute", left: "0", top: "0", background: "#222", color: "white" });
        container.append(this.failure);
        this.video.addEventListener("seeking", this.seeking);
        this.ready = this.initialize();
    }
    private async initialize(): Promise<void> {
        const generation = ++this.generation;
        try {
            const backend = await createWasmCaptionBackend({
                moduleUrl: new URL("/caption-wasm/aribcaption.mjs", location.href).href,
                fonts: [await font()], profile: this.profile,
            });
            if (this.destroyed || generation !== this.generation) { backend.destroy(); return; }
            this.core = new CaptionPlayer({ backend, clock: this.clock,
                settings: { showCaption: this.visible, showSuperimpose: this.visible },
                onFrame: frame => this.view.draw(frame),
                onSound: (_track, sound) => { if (this.audioNode && this.container.style.display !== "none") playRomSound(sound, this.audioNode); },
                onError: error => this.report(error),
            });
            this.failure.textContent = "";
            const queue = this.queue; this.queue = []; this.queuedBytes = 0;
            for (const entry of queue) this.run(entry.action);
        } catch (error) {
            if (generation === this.generation && !this.destroyed) {
                this.queue = []; this.queuedBytes = 0; this.report(error);
            }
        }
    }
    private report(error: unknown): void {
        console.error("libaribcaption", error);
        this.failure.textContent = `字幕を表示できません: ${String(error)}`;
    }
    private run(action: (player: CaptionPlayer) => void, bytes = 0): void {
        if (this.destroyed) return;
        if (this.core) { try { action(this.core); } catch (error) { this.report(error); } return; }
        if (this.queue.length >= 512 || this.queuedBytes + bytes > 8 * 1024 * 1024) {
            this.report(new Error("字幕初期化待ちのデータが上限に達しました")); return;
        }
        this.queue.push({ action, bytes }); this.queuedBytes += bytes;
    }
    public setSource(_source: string): void {}
    public override setCaptionProfile(profile: CaptionProfile): void {
        if (this.profile === profile || this.destroyed) return;
        this.profile = profile; this.core?.destroy(); this.core = undefined;
        this.queue = []; this.queuedBytes = 0;
        this.ready = this.initialize();
    }
    public updateCaptionTime(timeMs: number): void {
        if (!Number.isFinite(timeMs)) return;
        this.lastTime = timeMs;
        const { width, height } = this.view.size();
        this.run(player => player.updateTime(timeMs, width, height));
    }
    public push(streamId: number, payload: Uint8Array, pts?: number): void {
        const data = payload.slice();
        this.run(player => player.push(streamId, data, pts), data.length);
    }
    public pushAt(streamId: number, payload: Uint8Array, ptsMs: number): void {
        const data = payload.slice();
        this.run(player => player.pushAt(streamId, data, ptsMs), data.length);
    }
    protected startCaptionClock(): void {
        if (this.frame != null) return;
        const tick = () => {
            if (this.destroyed) return;
            if (this.video.readyState > 0) this.updateCaptionTime(this.video.currentTime * 1000);
            this.frame = requestAnimationFrame(tick);
        };
        this.frame = requestAnimationFrame(tick);
    }
    public resetCaptions(): void {
        this.queue = []; this.queuedBytes = 0; this.lastTime = undefined;
        this.core?.reset();
    }
    public override showCC(): void {
        this.visible = true; this.container.style.display = "";
        this.run(player => player.setSettings({ showCaption: true, showSuperimpose: true }));
    }
    public override hideCC(): void {
        this.visible = false;
        this.run(player => player.setSettings({ showCaption: false, showSuperimpose: false }));
    }
    public override setPRAAudioNode(node?: AudioNode): void { this.audioNode = node; }
    public override destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true; ++this.generation;
        if (this.frame != null) cancelAnimationFrame(this.frame);
        this.video.removeEventListener("seeking", this.seeking);
        this.core?.destroy(); this.core = undefined; this.queue = []; this.queuedBytes = 0;
        this.view.destroy(); this.failure.remove();
    }
}
