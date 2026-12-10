import { WasmCaptionVideoPlayer } from "./wasm_caption";

// Raw transport clock supplied by web-bml/ts.
export class CaptionPlayer extends WasmCaptionVideoPlayer {
    constructor(video: HTMLVideoElement, container: HTMLElement) { super(video, container, "transport"); }
    public updateTime(pcrMs: number): void { this.updateCaptionTime(pcrMs); }
}
