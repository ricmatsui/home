import fs from 'node:fs';
import path from 'node:path';
import { Jimp } from 'jimp';
import { Box, Detection, scaleBox } from './vision.js';
import { createLogger, elapsedMs } from './log.js';

const log = createLogger('annotate');

const BOX_COLOR = 0xff0000ff; // opaque red, RGBA
const TRUTH_COLOR = 0x00ff00ff; // opaque green: the labelled box, drawn only by the eval

// Fractions of the frame's short side, so a 320x240 notification picture and a
// 1152x864 stream grab are marked alike.
const BRACKET_THICKNESS = 0.007;
/** Clear space between the box and its brackets, so they frame the animal rather than cover it. */
const BRACKET_GAP = 0.02;
/** Fraction of the bracketed region's shorter side. */
const BRACKET_ARM = 0.25;

export type Verdict = 'cat' | 'nocat';

/**
 * Where a frame came from. A notification picture can land in the same second as
 * a stream grab, so it carries its source in the file name rather than overwrite
 * one mid-inference; stream frames keep the bare name they have always had.
 */
export type FrameSource = 'stream' | 'notification';

/** Minimal surface of a Jimp image, so drawing can be tested without decoding one. */
export interface DrawableImage {
    width: number;
    height: number;
    setPixelColor(hex: number, x: number, y: number): unknown;
}

function pad(value: number): string {
    return String(value).padStart(2, '0');
}

function frameDay(at: Date): string {
    return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

function frameStem(at: Date, source: FrameSource): string {
    const time = `${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
    return source === 'stream' ? time : `${time}-${source}`;
}

export function rawFramePath(framesPath: string, at: Date, source: FrameSource = 'stream'): string {
    return path.join(framesPath, frameDay(at), `${frameStem(at, source)}.raw.jpg`);
}

export function resultPaths(
    framesPath: string,
    at: Date,
    verdict: Verdict,
    source: FrameSource = 'stream',
): { annotated: string; json: string } {
    const dir = path.join(framesPath, frameDay(at));
    const stem = frameStem(at, source);
    return {
        annotated: path.join(dir, `${stem}-${verdict}.jpg`),
        json: path.join(dir, `${stem}.json`),
    };
}

/** Inclusive on both corners; anything outside the image is dropped. */
function fillRect(image: DrawableImage, color: number, box: Box): void {
    const xMin = Math.max(box.xMin, 0);
    const yMin = Math.max(box.yMin, 0);
    const xMax = Math.min(box.xMax, image.width - 1);
    const yMax = Math.min(box.yMax, image.height - 1);

    for (let y = yMin; y <= yMax; y += 1) {
        for (let x = xMin; x <= xMax; x += 1) image.setPixelColor(color, x, y);
    }
}

/** Marks each box with four corner brackets set out from it, leaving its edges and inside clear. */
export function drawBrackets(image: DrawableImage, boxes: Box[], color = BOX_COLOR): void {
    const short = Math.min(image.width, image.height);
    const thickness = Math.max(1, Math.round(BRACKET_THICKNESS * short));
    const gap = Math.round(BRACKET_GAP * short);

    for (const box of boxes) {
        // Pulled back inside the frame, so an animal at the edge still gets all four
        // corners. This also absorbs a hand-drawn box running one past the last pixel.
        const left = Math.max(box.xMin - gap - thickness, 0);
        const top = Math.max(box.yMin - gap - thickness, 0);
        const right = Math.min(box.xMax + gap + thickness, image.width - 1);
        const bottom = Math.min(box.yMax + gap + thickness, image.height - 1);

        const side = Math.min(right - left, bottom - top);
        const arm = Math.min(Math.floor(side / 2), Math.max(3 * thickness, Math.round(BRACKET_ARM * side)));

        const edge = thickness - 1;
        const reach = arm - 1;

        const strokes: Box[] = [
            // top left
            { xMin: left, yMin: top, xMax: left + reach, yMax: top + edge },
            { xMin: left, yMin: top, xMax: left + edge, yMax: top + reach },
            // top right
            { xMin: right - reach, yMin: top, xMax: right, yMax: top + edge },
            { xMin: right - edge, yMin: top, xMax: right, yMax: top + reach },
            // bottom left
            { xMin: left, yMin: bottom - edge, xMax: left + reach, yMax: bottom },
            { xMin: left, yMin: bottom - reach, xMax: left + edge, yMax: bottom },
            // bottom right
            { xMin: right - reach, yMin: bottom - edge, xMax: right, yMax: bottom },
            { xMin: right - edge, yMin: bottom - reach, xMax: right, yMax: bottom },
        ];

        for (const stroke of strokes) fillRect(image, color, stroke);
    }
}

/**
 * Decode once: the frame's real size is what the 0-1000 coordinates scale against.
 * `truth` is the labelled box, which the eval draws underneath so a drifting box
 * shows as the offset between the two sets of brackets.
 */
export async function annotate(
    raw: Buffer,
    detections: Detection[],
    truth?: Box | null,
): Promise<{ buffer: Buffer; boxes: Box[] }> {
    const started = performance.now();
    const image = await Jimp.fromBuffer(raw);
    const boxes = detections.map((detection) => scaleBox(detection.box_2d, image.width, image.height));

    if (truth) drawBrackets(image, [truth], TRUTH_COLOR);
    drawBrackets(image, boxes);

    const buffer = await image.getBuffer('image/jpeg', { quality: 90 });

    log.debug('annotated', {
        width: image.width,
        height: image.height,
        boxes: JSON.stringify(boxes),
        bytes: buffer.length,
        ms: elapsedMs(started),
    });

    return { buffer, boxes };
}

export async function writeResult(options: {
    framesPath: string;
    at: Date;
    source: FrameSource;
    verdict: Verdict;
    annotated: Buffer | null;
    body: unknown;
}): Promise<void> {
    const paths = resultPaths(options.framesPath, options.at, options.verdict, options.source);

    await fs.promises.mkdir(path.dirname(paths.json), { recursive: true });
    if (options.annotated) await fs.promises.writeFile(paths.annotated, options.annotated);
    await fs.promises.writeFile(paths.json, `${JSON.stringify(options.body, null, 2)}\n`);

    log.debug('wrote result', {
        verdict: options.verdict,
        json: paths.json,
        annotated: options.annotated ? paths.annotated : 'none',
    });
}
