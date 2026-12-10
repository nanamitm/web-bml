import { WasmCaptionVideoPlayer } from "./wasm_caption";

export class WebmVideoPlayer extends WasmCaptionVideoPlayer {
    public override setSource(source: string): void {
        this.resetCaptions();
        this.video.innerHTML = "";
        const element = document.createElement("source");
        element.type = "video/webm";
        element.src = source + ".webm";
        this.video.append(element);
        this.startCaptionClock();
    }
    public override push(streamId: number, data: Uint8Array, pts?: number): void {
        if (streamId === 0xbd && pts != null) this.pushAt(streamId, data, (pts % 2 ** 33) / 90);
        else if (streamId === 0xbf) this.pushAt(streamId, data, this.video.currentTime * 1000);
    }
}
