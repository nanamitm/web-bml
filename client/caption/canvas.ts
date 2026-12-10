import type { CaptionFrame } from "./types";

/** Canvas presentation shared by WASM and a native WebView image bridge. */
export class CaptionCanvas {
    private readonly canvases: HTMLCanvasElement[] = [];
    private readonly scratch = document.createElement("canvas");
    private readonly resizeObserver: ResizeObserver;
    constructor(private readonly container: HTMLElement, private readonly onResize: () => void = () => {}) {
        for (const track of [0, 1]) {
            const canvas = document.createElement("canvas");
            canvas.dataset.captionTrack = String(track);
            Object.assign(canvas.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "100%", pointerEvents: "none" });
            this.canvases.push(canvas); container.append(canvas);
        }
        this.resizeObserver = new ResizeObserver(onResize);
        this.resizeObserver.observe(container);
    }
    public size(): { width: number, height: number } {
        const ratio = globalThis.devicePixelRatio || 1;
        // Limit backing pixels without altering the CSS aspect ratio.
        let width = Math.max(1, Math.round(this.container.clientWidth * ratio));
        let height = Math.max(1, Math.round(this.container.clientHeight * ratio));
        const scale = Math.min(1, 8192 / width, 8192 / height, Math.sqrt(16777216 / (width * height)));
        width = Math.max(1, Math.floor(width * scale)); height = Math.max(1, Math.floor(height * scale));
        return { width, height };
    }
    public draw(frame: CaptionFrame): void {
        const canvas = this.canvases[frame.track];
        if (frame.width > 0 && frame.height > 0 && (canvas.width !== frame.width || canvas.height !== frame.height)) {
            canvas.width = frame.width; canvas.height = frame.height;
        }
        const context = canvas.getContext("2d")!;
        context.clearRect(0, 0, canvas.width, canvas.height);
        for (const image of frame.images) {
            if (!Number.isInteger(image.width) || !Number.isInteger(image.height) || image.width < 1 || image.height < 1 ||
                image.width * image.height > 16777216 || image.rgba.length !== image.width * image.height * 4)
                throw new RangeError("Invalid caption image");
            this.scratch.width = image.width; this.scratch.height = image.height;
            this.scratch.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(image.rgba), image.width, image.height), 0, 0);
            // putImageData on the overlay would erase overlapping earlier regions.
            context.drawImage(this.scratch, image.x, image.y);
        }
    }
    public destroy(): void { this.resizeObserver.disconnect(); this.canvases.forEach(c => c.remove()); }
}
