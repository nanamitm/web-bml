const text = (data: Uint8Array) => new TextDecoder("utf-8").decode(data);
const isCaption = (data: Uint8Array) => data.length > 0 && (data[0] === 0x80 || data[0] === 0x81);
function base64(value: string): Uint8Array | undefined {
    try { return Uint8Array.from(atob(value.replace(/\0+$/, "")), c => c.charCodeAt(0)); } catch { return undefined; }
}
function privateFrame(owner: string, data: Uint8Array): Uint8Array[] {
    return owner === "aribb24.js" && isCaption(data) ? [new Uint8Array(data)] : [];
}
function textFrame(description: string, value: string): Uint8Array[] {
    const data = description === "aribb24.js" ? base64(value) : undefined;
    return data && isCaption(data) ? [data] : [];
}
function syncSize(data: Uint8Array, offset: number): number {
    let size = 0;
    for (let i = 0; i < 4; ++i) {
        if (data[offset + i] & 0x80) return -1;
        size = size * 128 + data[offset + i];
    }
    return size;
}
function bigSize(data: Uint8Array, offset: number): number {
    return data[offset] * 2 ** 24 + data[offset + 1] * 65536 + data[offset + 2] * 256 + data[offset + 3];
}
/** ID3v2.3/v2.4 PRIV and Latin-1/UTF-8 TXXX. Unknown/transformed frames are ignored. */
export function extractCaptionID3(data: Uint8Array): Uint8Array[] {
    const output: Uint8Array[] = [];
    let begin = text(data.subarray(0, 3)) === "ID3" ? 0 : 5;
    while (begin + 10 <= data.length && text(data.subarray(begin, begin + 3)) === "ID3") {
        const version = data[begin + 3], flags = data[begin + 5], size = syncSize(data, begin + 6);
        if ((version !== 3 && version !== 4) || size < 0 || size > data.length - begin - 10) break;
        const end = begin + 10 + size;
        let frame = begin + 10;
        if (flags & 0x80) { begin = end; continue; }
        if (flags & 0x40) {
            if (frame + 4 > end) break;
            const extended = version === 4 ? syncSize(data, frame) : bigSize(data, frame) + 4;
            if (extended < 4 || extended > end - frame) break;
            frame += extended;
        }
        while (frame + 10 <= end) {
            const name = text(data.subarray(frame, frame + 4));
            const length = version === 4 ? syncSize(data, frame + 4) : bigSize(data, frame + 4);
            if (length <= 0 || length > end - frame - 10) break;
            const body = data.subarray(frame + 10, frame + 10 + length);
            if (data[frame + 9] === 0) {
                if (name === "PRIV") {
                    const zero = body.indexOf(0);
                    if (zero >= 0) output.push(...privateFrame(text(body.subarray(0, zero)), body.subarray(zero + 1)));
                } else if (name === "TXXX" && (body[0] === 0 || body[0] === 3)) {
                    const zero = body.indexOf(0, 1);
                    if (zero >= 0) output.push(...textFrame(text(body.subarray(1, zero)), text(body.subarray(zero + 1))));
                }
            }
            frame += 10 + length;
        }
        begin = end + (version === 4 && (flags & 0x10) ? 10 : 0);
    }
    return output;
}
/** Native HLS DataCue shapes used by Safari and metadata TextTracks. */
export function extractCaptionCue(cue: unknown): Uint8Array[] {
    if (!cue || typeof cue !== "object") return [];
    const c = cue as { data?: unknown, value?: Record<string, unknown>, frame?: Record<string, unknown> };
    const bytes = (data: unknown) => data instanceof Uint8Array ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : undefined;
    const raw = bytes(c.data);
    if (raw) return extractCaptionID3(raw);
    const f = c.value ?? c.frame;
    if (!f) return [];
    const owner = f.info ?? f.owner ?? f.description;
    if (typeof owner !== "string") return [];
    if (f.key === "PRIV") {
        const data = bytes(f.data);
        return data ? privateFrame(owner, data) : [];
    }
    return f.key === "TXXX" && typeof f.data === "string" ? textFrame(owner, f.data) : [];
}
