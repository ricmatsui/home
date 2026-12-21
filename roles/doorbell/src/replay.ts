import sharp from 'sharp';
import { createLogger, elapsedMs } from './log.js';

const log = createLogger('replay');

// Replays are minutes apart, so libvips' operation cache only holds memory between
// them, and one thread suits the half CPU the service gets. Together they took ~20 MB
// off a 9-frame window's peak against the service's memory limit.
sharp.cache(false);
sharp.concurrency(1);

/** Grabs are 30s apart, so this is a quick flip through the window rather than motion. */
const FRAME_MS = 250;
/** Held before the loop restarts, so the end of the window reads as an end. */
const LAST_FRAME_MS = 700;
/**
 * Measured on a daytime window of 1152x864 grabs: about 45 KB a frame, against
 * about 50 KB for the source JPEGs, and no difference to the eye at full size.
 * The animation is retained on the broker, so size is not free.
 */
const QUALITY = 80;

/**
 * Every frame received during an activity window, in arrival order, as one looping
 * animated WebP. Frames must share a size, so all are fitted to the largest: stream
 * grabs pass through at their own resolution and the smaller notification pictures
 * are scaled up to meet them.
 */
export async function encodeReplay(raws: Buffer[]): Promise<Buffer> {
    const started = performance.now();
    const sizes = await Promise.all(raws.map((raw) => sharp(raw).metadata()));
    const largest = sizes.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a));

    const frames = await Promise.all(raws.map((raw, index) => {
        if (sizes[index].width === largest.width && sizes[index].height === largest.height) return raw;
        // Lossless in between, so the only lossy step is the WebP itself.
        return sharp(raw)
            .resize(largest.width, largest.height, { fit: 'contain', background: '#000' })
            .png({ compressionLevel: 0 })
            .toBuffer();
    }));
    const delay = frames.map((_, index) => (index === frames.length - 1 ? LAST_FRAME_MS : FRAME_MS));

    // A join needs two frames at least; one frame is simply a still.
    const replay = await (frames.length === 1 ? sharp(frames[0]) : sharp(frames, { join: { animated: true } }))
        .webp({ quality: QUALITY, delay, loop: 0 })
        .toBuffer();

    log.debug('encoded', {
        frames: frames.length,
        width: largest.width,
        height: largest.height,
        bytes: replay.length,
        ms: elapsedMs(started),
    });

    return replay;
}
