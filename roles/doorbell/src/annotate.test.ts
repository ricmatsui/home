import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Jimp, intToRGBA } from 'jimp';
import { annotate, drawBrackets, rawFramePath, resultPaths, writeResult } from './annotate.js';

// Tests run under TZ=America/Los_Angeles, so local components are deterministic.
const AT = new Date(2026, 8, 11, 14, 5, 9);

test('raw frame path is dated and timed', () => {
    assert.equal(rawFramePath('/frames', AT), '/frames/2026-09-11/140509.raw.jpg');
});

test('result paths carry the verdict on the annotated image only', () => {
    assert.deepEqual(resultPaths('/frames', AT, 'cat'), {
        annotated: '/frames/2026-09-11/140509-cat.jpg',
        json: '/frames/2026-09-11/140509.json',
    });
    assert.equal(resultPaths('/frames', AT, 'nocat').annotated, '/frames/2026-09-11/140509-nocat.jpg');
});

test('a notification frame carries its source so it cannot collide with a stream grab', () => {
    assert.equal(rawFramePath('/frames', AT, 'notification'), '/frames/2026-09-11/140509-notification.raw.jpg');
    assert.deepEqual(resultPaths('/frames', AT, 'cat', 'notification'), {
        annotated: '/frames/2026-09-11/140509-notification-cat.jpg',
        json: '/frames/2026-09-11/140509-notification.json',
    });
});

function paintedPixels(width: number, height: number, draw: (image: { width: number; height: number; setPixelColor: (hex: number, x: number, y: number) => void }) => void): Set<string> {
    const painted = new Set<string>();
    draw({
        width,
        height,
        setPixelColor: (_hex, x, y) => {
            assert.ok(x >= 0 && x < width, `x out of bounds: ${x}`);
            assert.ok(y >= 0 && y < height, `y out of bounds: ${y}`);
            painted.add(`${x},${y}`);
        },
    });
    return painted;
}

// At 1000x1000: 7px thick, set 20px out, so the outer corners land 27px past the box.
test('drawBrackets marks the corners set out from the box', () => {
    const painted = paintedPixels(1000, 1000, (image) => {
        drawBrackets(image, [{ xMin: 400, yMin: 400, xMax: 600, yMax: 600 }]);
    });

    assert.ok(painted.has('373,373'), 'top left corner');
    assert.ok(painted.has('627,373'), 'top right corner');
    assert.ok(painted.has('373,627'), 'bottom left corner');
    assert.ok(painted.has('627,627'), 'bottom right corner');
    assert.ok(painted.has('379,379'), 'the stroke is 7px thick');
    assert.ok(!painted.has('380,380'), 'and no thicker');
});

test('drawBrackets leaves the box, its inside and the middle of each side clear', () => {
    const painted = paintedPixels(1000, 1000, (image) => {
        drawBrackets(image, [{ xMin: 400, yMin: 400, xMax: 600, yMax: 600 }]);
    });

    assert.ok(!painted.has('400,400'), 'the box corner');
    assert.ok(!painted.has('500,500'), 'the inside');
    assert.ok(!painted.has('500,373'), 'the middle of the top side');
    assert.ok(!painted.has('373,500'), 'the middle of the left side');
});

test('drawBrackets scales with the frame', () => {
    const small = paintedPixels(320, 240, (image) => {
        drawBrackets(image, [{ xMin: 100, yMin: 100, xMax: 200, yMax: 200 }]);
    });
    const large = paintedPixels(1152, 864, (image) => {
        drawBrackets(image, [{ xMin: 360, yMin: 360, xMax: 720, yMax: 720 }]);
    });

    // 0.7% of the short side: 2px at 240, 6px at 864.
    assert.ok(small.has('93,93') && small.has('94,94') && !small.has('95,95'));
    assert.ok(large.has('337,337') && large.has('342,342') && !large.has('343,343'));
});

test('drawBrackets pulls the corners inside the frame for a box at its edge', () => {
    const painted = paintedPixels(100, 100, (image) => {
        drawBrackets(image, [{ xMin: 0, yMin: 0, xMax: 99, yMax: 99 }]);
    });

    assert.ok(painted.has('0,0'));
    assert.ok(painted.has('99,99'));
});

// A hand-drawn box can run to the image's far edge, one past the last pixel.
test('drawBrackets clamps a box that reaches the full width and height', () => {
    const painted = paintedPixels(10, 10, (image) => {
        drawBrackets(image, [{ xMin: 0, yMin: 0, xMax: 10, yMax: 10 }]);
    });

    assert.ok(painted.has('9,9'));
});

test('annotate scales detections against the real frame size and returns a jpeg', async () => {
    const blank = new Jimp({ width: 100, height: 100, color: 0x000000ff });
    const raw = await blank.getBuffer('image/jpeg', { quality: 90 });

    const { buffer, boxes } = await annotate(raw, [{ label: 'cat', box_2d: [0, 0, 500, 500] }]);

    assert.deepEqual(boxes, [{ xMin: 0, yMin: 0, xMax: 50, yMax: 50 }]);
    assert.equal(buffer[0], 0xff);
    assert.equal(buffer[1], 0xd8);
});

test('drawBrackets paints in the colour it is given', () => {
    const colours = new Set<number>();
    const image = { width: 50, height: 50, setPixelColor: (hex: number) => { colours.add(hex); } };

    drawBrackets(image, [{ xMin: 10, yMin: 10, xMax: 20, yMax: 20 }], 0x00ff00ff);

    assert.deepEqual([...colours], [0x00ff00ff]);
});

test('annotate draws a labelled box beside the detections without returning it', async () => {
    const blank = new Jimp({ width: 100, height: 100, color: 0x000000ff });
    const raw = await blank.getBuffer('image/jpeg', { quality: 90 });

    const { buffer, boxes } = await annotate(raw, [{ label: 'cat', box_2d: [0, 0, 500, 500] }],
        { xMin: 0, yMin: 0, xMax: 100, yMax: 100 });
    const drawn = await Jimp.fromBuffer(buffer);
    const { r, g } = intToRGBA(drawn.getPixelColor(99, 90));

    assert.deepEqual(boxes, [{ xMin: 0, yMin: 0, xMax: 50, yMax: 50 }]);
    assert.ok(g > 150 && r < 100, `the labelled edge should be green, got r=${r} g=${g}`);
});

test('writeResult creates the day directory and both files', async () => {
    const framesPath = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'doorbell-'));

    await writeResult({
        framesPath,
        at: AT,
        source: 'stream',
        verdict: 'cat',
        annotated: Buffer.from([0xff, 0xd8]),
        body: { detections: [] },
    });

    assert.ok(fs.existsSync(path.join(framesPath, '2026-09-11', '140509-cat.jpg')));
    const json = await fs.promises.readFile(path.join(framesPath, '2026-09-11', '140509.json'), 'utf-8');
    assert.deepEqual(JSON.parse(json), { detections: [] });
});

test('writeResult with no annotated image still writes the json', async () => {
    const framesPath = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'doorbell-'));

    await writeResult({
        framesPath,
        at: AT,
        source: 'stream',
        verdict: 'nocat',
        annotated: null,
        body: { error: 'lm studio unreachable' },
    });

    assert.ok(!fs.existsSync(path.join(framesPath, '2026-09-11', '140509-nocat.jpg')));
    assert.ok(fs.existsSync(path.join(framesPath, '2026-09-11', '140509.json')));
});
