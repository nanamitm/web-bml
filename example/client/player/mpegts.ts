import Mpegts from "mpegts.js";
import { WasmCaptionVideoPlayer } from "./wasm_caption";

export class MPEGTSVideoPlayer extends WasmCaptionVideoPlayer {
    private mediaPlayer?: ReturnType<typeof Mpegts.createPlayer>;
    public override setSource(source: string): void {
        this.mediaPlayer?.destroy(); this.resetCaptions(); this.startCaptionClock();
        if (!Mpegts.getFeatureList().mseLivePlayback) return;
        const player = Mpegts.createPlayer({ type: "mse", isLive: true,
            url: new URL(source + ".h264.m2ts", location.href).toString() },
            { enableWorker: true, liveBufferLatencyMinRemain: 1, liveBufferLatencyMaxLatency: 2 });
        this.mediaPlayer = player;
        player.on(Mpegts.Events.PES_PRIVATE_DATA_ARRIVED, data => {
            let payload: Uint8Array = data.data;
            if (data.stream_id === 0xbf && payload[0] !== 0x81) {
                if (payload.length < 3 || 3 + payload[2] > payload.length) return;
                payload = payload.subarray(3 + payload[2]);
            }
            if (data.stream_id === 0xbd && payload[0] === 0x80 && Number.isFinite(data.pts))
                this.pushAt(0xbd, payload, data.pts);
            else if (data.stream_id === 0xbf && payload[0] === 0x81)
                this.pushAt(0xbf, payload, Number.isFinite(data.nearest_pts) ? data.nearest_pts : this.video.currentTime * 1000);
        });
        player.attachMediaElement(this.video); player.load(); player.play();
    }
    public override destroy(): void { super.destroy(); this.mediaPlayer?.destroy(); this.mediaPlayer = undefined; }
}
