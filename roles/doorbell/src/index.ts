import { loadConfig } from './config.js';
import { subscribeToDoorbellEvents } from './events.js';
import { ActivityWindow } from './window.js';
import { CatPresence } from './presence.js';
import { SerialQueue } from './queue.js';
import { createVisionClient, errorCode } from './vision.js';
import { Frame, grabFrame, saveFrame } from './frames.js';
import { annotate, writeResult } from './annotate.js';
import { connectMqtt } from './mqtt.js';
import { createFrigateEvents } from './frigate.js';
import { encodeReplay } from './replay.js';
import { CAMERA_NOTIFICATION_TOPIC, parseCameraNotification } from './notifications.js';
import { createLogger, elapsedMs } from './log.js';
import { metrics } from './metrics.js';

const log = createLogger('doorbell');

const config = loadConfig();

// Everything the service was told at startup, so a surprising run can be read
// against its actual settings. The credentials are summarised, never printed.
log.info('starting', {
    log_level: process.env.LOG_LEVEL ?? 'info',
    node: process.version,
    tz: process.env.TZ,
    pubsub_subscription: config.pubsubSubscription,
    google_project: config.googleCredentials.project_id,
    google_client_email: config.googleCredentials.client_email,
    nest_device_id: config.nestDeviceId,
    go2rtc_url: config.go2rtcUrl,
    go2rtc_stream: config.go2rtcStream,
    lm_studio_url: config.lmStudioUrl,
    lm_studio_model: config.lmStudioModel,
    mqtt_url: config.mqttUrl,
    frigate_url: config.frigateUrl,
    frigate_camera: config.frigateCamera,
    window_ms: config.windowMs,
    poll_ms: config.pollMs,
    off_heartbeat_ms: config.offHeartbeatMs,
    miss_limit: config.missLimit,
    presence_hold_ms: config.presenceHoldMs,
    queue_warn_depth: config.queueWarnDepth,
    frames_path: config.framesPath,
});

/**
 * Abandons inference in flight. Only shutdown pulls it — deliberately not the window
 * closing, which is what lets a frame outlive the window that grabbed it.
 */
const abandon = new AbortController();

let shuttingDown = false;

const broker = await connectMqtt({
    url: config.mqttUrl,
    camera: config.frigateCamera,
    offHeartbeatMs: config.offHeartbeatMs,
});
const vision = createVisionClient({ baseUrl: config.lmStudioUrl, model: config.lmStudioModel });
const frigateEvents = createFrigateEvents({ baseUrl: config.frigateUrl, camera: config.frigateCamera });

const presence = new CatPresence({
    missLimit: config.missLimit,
    holdMs: config.presenceHoldMs,
    onChange: (present) => {
        log.info(`cat ${present ? 'present' : 'absent'}`);
        broker.setCatPresent(present);
        metrics.gauge('cat.present', present ? 1 : 0);
        if (present) frigateEvents.recordCat();
    },
});

const queue = new SerialQueue<Frame>({
    warnDepth: config.queueWarnDepth,
    onBacklog: (depth) => log.warn('queue is backed up', { depth, warn_depth: config.queueWarnDepth }),
    onError: (error, frame) => {
        log.error('failed to process frame', {
            path: frame.rawPath,
            code: errorCode(error),
            error,
        });
        metrics.increment('frame.error', { code: errorCode(error) ?? 'unknown' });
    },
    worker: async (frame) => {
        const started = performance.now();
        log.debug('processing frame', {
            path: frame.rawPath,
            source: frame.source,
            age_ms: Date.now() - frame.at.getTime(),
        });

        let detections;
        try {
            detections = await vision.detect(frame.rawPath, { signal: abandon.signal });
        } catch (error) {
            // An inference failure says nothing about the cat, so the miss counter
            // is deliberately left alone.
            await writeResult({
                framesPath: config.framesPath,
                at: frame.at,
                source: frame.source,
                verdict: 'nocat',
                annotated: null,
                body: { error: String(error) },
            });
            throw error;
        }

        const { buffer, boxes } = await annotate(frame.raw, detections);
        const cat = detections.length > 0;

        await writeResult({
            framesPath: config.framesPath,
            at: frame.at,
            source: frame.source,
            verdict: cat ? 'cat' : 'nocat',
            annotated: buffer,
            body: { detections, boxes },
        });

        if (cat) {
            broker.publishCat(buffer, {
                at: frame.at.toISOString(),
                source: frame.source,
                detections: detections.map((detection, index) => ({ label: detection.label, box: boxes[index] })),
            });
        }
        presence.recordDetection(cat);
        metrics.increment('frame.processed', { verdict: cat ? 'cat' : 'nocat', source: frame.source });

        log.info('frame processed', {
            path: frame.rawPath,
            source: frame.source,
            verdict: cat ? 'cat' : 'nocat',
            detections: detections.length,
            ms: elapsedMs(started),
        });
    },
});

interface Recording {
    openedAt: Date;
    frames: Buffer[];
}

/**
 * The open window's frames, in arrival order. Membership is by arrival rather than
 * by timestamp: a notification picture can be stamped before the window it opened.
 */
let recording: Recording | null = null;

/** Chained, so shutdown can let the last window publish before the broker goes. */
let replays: Promise<void> = Promise.resolve();

async function replayWindow(window: Recording & { closedAt: Date }): Promise<void> {
    if (window.frames.length === 0) {
        log.debug('nothing to replay, no frames received');
        return;
    }

    try {
        broker.publishWindow(await encodeReplay(window.frames), {
            opened_at: window.openedAt.toISOString(),
            closed_at: window.closedAt.toISOString(),
            frames: window.frames.length,
        });
        metrics.increment('replay', { result: 'ok' });
    } catch (error) {
        log.error('failed to replay window', { frames: window.frames.length, error });
        metrics.increment('replay', { result: 'error' });
    }
}

/** Published as it arrives, recorded into the open window, then queued for inference. */
function receive(frame: Frame): void {
    broker.publishFrame(frame.raw, { at: frame.at.toISOString(), source: frame.source });
    recording?.frames.push(frame.raw);
    queue.push(frame);
}

async function tick(signal: AbortSignal): Promise<void> {
    try {
        receive(await grabFrame({
            go2rtcUrl: config.go2rtcUrl,
            stream: config.go2rtcStream,
            framesPath: config.framesPath,
            signal,
        }));
        metrics.increment('frame.grab', { result: 'ok' });
    } catch (error) {
        // A grab cut short by the window expiring is how a quiet window ends, not
        // something to page about. Anything else: same reasoning as an inference
        // failure, no frame means no evidence.
        if (signal.aborted) log.debug('frame grab abandoned, window closed');
        else {
            log.error('frame grab failed', { error });
            metrics.increment('frame.grab', { result: 'error' });
        }
    }
}

const activityWindow = new ActivityWindow({
    windowMs: config.windowMs,
    pollMs: config.pollMs,
    callbacks: {
        onOpen: () => {
            log.info('window open', { window_ms: config.windowMs, poll_ms: config.pollMs });
            broker.setWindowOpen(true);
            frigateEvents.openWindow();
            recording = { openedAt: new Date(), frames: [] };
        },
        onTick: (signal) => tick(signal),
        onClose: () => {
            log.info('window closed', { queue_depth: queue.size, cat_present: presence.present });
            frigateEvents.closeWindow();
            broker.setWindowOpen(false);
            if (recording) {
                const window = { ...recording, closedAt: new Date() };
                recording = null;
                replays = replays.then(() => replayWindow(window));
            }
        },
    },
});

const subscription = subscribeToDoorbellEvents({
    subscription: config.pubsubSubscription,
    credentials: config.googleCredentials,
    deviceId: config.nestDeviceId,
    onEvent: () => {
        metrics.increment('event');
        activityWindow.onEvent();
    },
    onFatal: (error) => {
        log.error('pubsub subscription failed', { error });
        void shutdown(1);
    },
});

log.info('subscribed', { subscription: config.pubsubSubscription });

await broker.subscribeToCameraNotifications(async (data) => {
    const notification = parseCameraNotification(data);

    if (!notification) {
        log.debug('notification ignored, no picture');
        return;
    }

    if (shuttingDown) {
        log.debug('notification ignored, shutting down');
        return;
    }

    log.info('notification', {
        title: notification.title,
        text: notification.text,
        at: notification.at,
        bytes: notification.picture.length,
    });
    activityWindow.onEvent();

    try {
        receive(await saveFrame({
            framesPath: config.framesPath,
            at: notification.at,
            source: 'notification',
            raw: notification.picture,
        }));
        metrics.increment('notification', { result: 'ok' });
    } catch (error) {
        log.error('failed to save notification frame', { error });
        metrics.increment('notification', { result: 'error' });
    }
});

log.info('subscribed', { topic: CAMERA_NOTIFICATION_TOPIC });

async function shutdown(code: number): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;

    log.info('shutting down', { code, window_open: activityWindow.isOpen, queue_depth: queue.size });
    activityWindow.close();
    // The queue is unbounded and a single inference may hold a ten-minute deadline,
    // so draining it as it stands could outlast anything willing to wait. Abandoning
    // first makes every queued frame fail fast without opening a request, and the
    // drain below is then only about letting their results be written.
    abandon.abort();

    try {
        await subscription.close();
        await queue.drain();
        await frigateEvents.drain();
        await replays;
        await broker.end();
        await new Promise<void>((resolve) => metrics.close(() => resolve()));
    } catch (error) {
        log.error('shutdown failed', { error });
    }

    log.info('stopped', { code });
    process.exit(code);
}

process.on('SIGTERM', () => {
    log.debug('signal', { signal: 'SIGTERM' });
    void shutdown(0);
});
process.on('SIGINT', () => {
    log.debug('signal', { signal: 'SIGINT' });
    void shutdown(0);
});

// Node would exit on both of these anyway; the handlers exist so the reason is in
// the log and the availability topic still goes offline on the way out.
process.on('unhandledRejection', (reason) => {
    log.error('unhandled rejection', { error: reason });
    void shutdown(1);
});
process.on('uncaughtException', (error) => {
    log.error('uncaught exception', { error });
    void shutdown(1);
});
