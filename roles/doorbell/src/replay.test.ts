import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { encodeReplay } from './replay.js';

function jpeg(width: number, height: number, background: string): Promise<Buffer> {
    return sharp({ create: { width, height, channels: 3, background } }).jpeg().toBuffer();
}

test('a window becomes one looping animated webp, frame by frame in arrival order', async () => {
    const replay = await encodeReplay([
        await jpeg(64, 48, '#f00'),
        await jpeg(64, 48, '#0f0'),
        await jpeg(64, 48, '#00f'),
    ]);
    const meta = await sharp(replay).metadata();

    assert.equal(meta.format, 'webp');
    assert.equal(meta.pages, 3);
    assert.equal(meta.loop, 0);

    const { data } = await sharp(replay, { page: 1 }).raw().toBuffer({ resolveWithObject: true });
    assert.ok(data[1] > 200 && data[0] < 50, 'the second frame is the second one received');
});

test('the last frame is held longer before the loop restarts', async () => {
    const replay = await encodeReplay([
        await jpeg(64, 48, '#f00'),
        await jpeg(64, 48, '#0f0'),
        await jpeg(64, 48, '#00f'),
    ]);

    assert.deepEqual((await sharp(replay).metadata()).delay, [250, 250, 700]);
});

test('smaller frames are scaled up to the largest, which keeps its own size', async () => {
    const replay = await encodeReplay([
        await jpeg(32, 24, '#f00'),
        await jpeg(128, 96, '#0f0'),
    ]);
    const meta = await sharp(replay).metadata();

    assert.equal(meta.width, 128);
    assert.equal(meta.height, 96);
});

test('a single frame is a replay too', async () => {
    const replay = await encodeReplay([await jpeg(64, 48, '#f00')]);
    const meta = await sharp(replay).metadata();

    assert.equal(meta.format, 'webp');
    assert.equal(meta.width, 64);
});
