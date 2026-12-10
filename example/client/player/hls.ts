import Hls from "hls.js";
import { extractCaptionID3, extractCaptionCue } from "web-bml/caption";
import { WasmCaptionVideoPlayer } from "./wasm_caption";

export class HLSVideoPlayer extends WasmCaptionVideoPlayer {
    private hls?: Hls;
    private tracks = new Map<TextTrack, () => void>();
    private seen = new WeakSet<TextTrackCue>();
    private addTrack = (event: TrackEvent) => { if (event.track instanceof TextTrack) this.watchTrack(event.track); };
    private clearSeen = () => { this.seen = new WeakSet(); };
    public override setSource(source: string): void {
        this.hls?.destroy(); this.resetCaptions(); this.clearSeen(); this.startCaptionClock();
        if (Hls.isSupported()) {
            this.hls = new Hls({ manifestLoadingTimeOut: 60000 });
            this.hls.on(Hls.Events.FRAG_PARSING_METADATA, (_event, data) => {
                for (const sample of data.samples) {
                    for (const payload of extractCaptionID3(sample.data))
                        this.pushAt(payload[0] === 0x80 ? 0xbd : 0xbf, payload, sample.pts * 1000);
                }
            });
            this.hls.loadSource(source + ".m3u8"); this.hls.attachMedia(this.video);
        } else if (this.video.canPlayType("application/vnd.apple.mpegurl")) {
            this.video.textTracks.addEventListener("addtrack", this.addTrack);
            this.video.addEventListener("seeking", this.clearSeen);
            for (const track of Array.from(this.video.textTracks)) this.watchTrack(track);
            this.video.src = source + ".m3u8";
        }
    }
    private watchTrack(track: TextTrack): void {
        if (track.kind !== "metadata" || this.tracks.has(track)) return;
        const consume = () => {
            if (this.video.seeking) return;
            for (const cue of Array.from(track.activeCues ?? [])) {
                if (this.seen.has(cue)) continue;
                this.seen.add(cue);
                for (const payload of extractCaptionCue(cue))
                    this.pushAt(payload[0] === 0x80 ? 0xbd : 0xbf, payload, cue.startTime * 1000);
            }
        };
        this.tracks.set(track, consume);
        track.mode = "hidden"; track.addEventListener("cuechange", consume); consume();
    }
    public override destroy(): void {
        super.destroy(); this.hls?.destroy(); this.hls = undefined;
        this.video.textTracks.removeEventListener("addtrack", this.addTrack);
        this.video.removeEventListener("seeking", this.clearSeen);
        for (const [track, listener] of this.tracks) track.removeEventListener("cuechange", listener);
        this.tracks.clear();
    }
}
