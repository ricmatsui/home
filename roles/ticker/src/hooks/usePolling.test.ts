import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POLL_MS, usePolling } from './usePolling';

function setVisibility(state: DocumentVisibilityState) {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
    document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('usePolling', () => {
    it('polls once a tick while the page is visible', () => {
        const onPoll = vi.fn();

        renderHook(() => usePolling(onPoll));

        vi.advanceTimersByTime(POLL_MS - 1);
        expect(onPoll).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(onPoll).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(POLL_MS);
        expect(onPoll).toHaveBeenCalledTimes(2);
    });

    it('skips ticks while the page is hidden', () => {
        const onPoll = vi.fn();
        renderHook(() => usePolling(onPoll));

        setVisibility('hidden');
        vi.advanceTimersByTime(POLL_MS * 3);

        expect(onPoll).not.toHaveBeenCalled();
    });

    it('polls the moment the page becomes visible again', () => {
        const onPoll = vi.fn();
        renderHook(() => usePolling(onPoll));

        setVisibility('hidden');
        setVisibility('visible');

        expect(onPoll).toHaveBeenCalledTimes(1);
    });

    // A re-render on every tap must not restart the five minutes.
    it('keeps its tick across re-renders', () => {
        const onPoll = vi.fn();
        const { rerender } = renderHook(() => usePolling(() => onPoll()));

        vi.advanceTimersByTime(POLL_MS - 1);
        rerender();
        vi.advanceTimersByTime(1);

        expect(onPoll).toHaveBeenCalledTimes(1);
    });

    it('stops once unmounted', () => {
        const onPoll = vi.fn();
        const { unmount } = renderHook(() => usePolling(onPoll));

        unmount();
        vi.advanceTimersByTime(POLL_MS * 3);
        setVisibility('visible');

        expect(onPoll).not.toHaveBeenCalled();
    });
});
