import { useEffect, useRef } from 'react';

/*
 * Five minutes. A chore cleared on a phone shows up crossed off on the wall
 * well before anyone walks over to do it again, and a list read that often is
 * nothing to Donetick.
 */
export const POLL_MS = 5 * 60 * 1000;

/*
 * Calls `onPoll` every five minutes while the page is visible, and once more
 * the moment it becomes visible again — a tab that was in the background for
 * an hour is exactly the board most likely to be out of date, and waiting out
 * the rest of a tick would show it that way first.
 */
export function usePolling(onPoll: () => void): void {
    // Held in a ref for the same reason as useDayRollover's: the board
    // re-renders on every tap, and restarting the interval each time would
    // keep pushing the next poll back.
    const latest = useRef(onPoll);
    useEffect(() => {
        latest.current = onPoll;
    });

    useEffect(() => {
        const id = setInterval(() => {
            if (document.visibilityState === 'visible') {
                latest.current();
            }
        }, POLL_MS);

        const onVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                latest.current();
            }
        };
        document.addEventListener('visibilitychange', onVisibilityChange);

        return () => {
            clearInterval(id);
            document.removeEventListener('visibilitychange', onVisibilityChange);
        };
    }, []);
}
