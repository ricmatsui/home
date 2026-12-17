import { useCallback, useEffect, useRef, useState } from 'react';
import { completeChore, getChoreHistory, getChores, rescheduleChore } from '../api/donetick';
import { changedSince, completionOf, postpone, selectDue } from '../lib/chores';
import { SessionExpiredError } from '../lib/errors';
import { USERS } from '../lib/users';
import type { Chore, RowStatus, User } from '../types';

const defaultClock = () => new Date();

/*
 * The statuses a poll may overwrite. Everything else is somebody mid-tap or a
 * write of this board's own in flight or finished, and a poll landing on
 * those would either yank a picker out from under a thumb or contradict what
 * this board just did.
 */
const SETTLED: RowStatus[] = ['idle', 'moved', 'error'];

type UseChoresOptions = {
    now?: () => Date;
    // Who a completion made elsewhere can be put down to. Injected the same
    // way the clock is, so the tests do not need the build-time variable.
    users?: User[];
};

export function useChores({ now = defaultClock, users = USERS }: UseChoresOptions = {}) {
    const [dueChores, setDueChores] = useState<Chore[]>([]);
    const [allChores, setAllChores] = useState<Chore[]>([]);
    const [rowStatus, setRowStatus] = useState<Record<number, RowStatus>>({});
    const [rowError, setRowError] = useState<Record<number, string>>({});
    // Who each finished row was credited to. Separate from rowStatus, which
    // says 'done' either way — this is the only record of which person the
    // completion actually went to.
    const [rowCompletedBy, setRowCompletedBy] = useState<Record<number, User>>({});
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<Error | null>(null);

    /*
     * Bumped when a refresh sets out and again when it lands, so a poll that
     * overlapped one in any way can tell its answer is about a board that is
     * no longer on screen.
     */
    const generation = useRef(0);
    const polling = useRef(false);
    // What a poll reads once its requests come back, rather than what it saw
    // when it set out — a row tapped in the meantime is no longer the poll's.
    const latest = useRef({ dueChores, rowStatus });
    useEffect(() => {
        latest.current = { dueChores, rowStatus };
    });

    const refresh = useCallback(async () => {
        generation.current += 1;
        setLoading(true);
        setError(null);

        try {
            const fetched = await getChores();
            setDueChores(selectDue(fetched, now()));
            setAllChores(fetched);
            // Cleared only once the replacement data is in hand. Clearing up
            // front would un-strike completed rows while the stale list is
            // still on screen.
            setRowStatus({});
            setRowError({});
            setRowCompletedBy({});
        } catch (caught) {
            setError(caught as Error);
        } finally {
            generation.current += 1;
            setLoading(false);
        }
    }, [now]);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    /*
     * Catches the board up with what happened elsewhere, without redrawing
     * it. Unlike refresh it never replaces the list: rows do not appear,
     * vanish or reorder under a thumb, and a row somebody is mid-tap on is
     * left alone. New chores wait for a refresh or the day rollover.
     *
     * A row whose chore has changed in Donetick is only crossed off once its
     * history confirms a completion of the occurrence on screen — a skip or a
     * reschedule moves the due date just the same. Those instead take on
     * Donetick's copy and read as moved, still to do, so a tap completes the
     * occurrence that is now showing. A chore gone without a completion —
     * archived, deleted — is left as drawn, and the completion's own check
     * stands guard over it.
     *
     * Failures are silent bar a lapsed session: the board on screen is still
     * what it was, just older, and the next poll tries again. A lapsed session
     * is different — every tap would fail — so it goes to the banner.
     */
    const poll = useCallback(async () => {
        if (polling.current) {
            return;
        }
        polling.current = true;
        const startedAt = generation.current;

        try {
            const fetched = await getChores();
            const isSettled = (id: number) => SETTLED.includes(latest.current.rowStatus[id] ?? 'idle');
            // Checked again once the answers are in: a row can be tapped while
            // its history is on the way.
            const changes = changedSince(
                latest.current.dueChores.filter((chore) => isSettled(chore.id)),
                fetched,
            );
            /*
             * One chore's history failing costs that row, not the poll.
             * Donetick answers a deleted chore's history with a 500, and a
             * deleted chore would otherwise stall every other row until the
             * next refresh.
             */
            const outcomes = await Promise.all(
                changes.map(async ({ chore, current }) => {
                    try {
                        const history = await getChoreHistory(chore.id);
                        return { chore, current, completion: completionOf(history, chore.nextDueDate) };
                    } catch (caught) {
                        if (caught instanceof SessionExpiredError) {
                            throw caught;
                        }
                        return null;
                    }
                }),
            );

            if (generation.current !== startedAt) {
                return;
            }

            const done: { id: number; user?: User }[] = [];
            const moved = new Map<number, Chore>();
            for (const outcome of outcomes) {
                if (!outcome) {
                    continue;
                }
                const { chore, current, completion } = outcome;
                if (!isSettled(chore.id)) {
                    continue;
                }
                if (completion) {
                    const user = users.find((candidate) => candidate.id === completion.completedBy);
                    done.push({ id: chore.id, user });
                } else if (current?.isActive) {
                    moved.set(chore.id, current);
                }
            }
            if (done.length === 0 && moved.size === 0) {
                return;
            }

            const replace = (chores: Chore[]) => chores.map((chore) => moved.get(chore.id) ?? chore);
            setAllChores(replace);
            setDueChores(replace);
            setRowStatus((current) => {
                const next = { ...current };
                done.forEach(({ id }) => (next[id] = 'done'));
                moved.forEach((_, id) => (next[id] = 'moved'));
                return next;
            });
            setRowError((current) => {
                const next = { ...current };
                done.forEach(({ id }) => delete next[id]);
                moved.forEach((_, id) => delete next[id]);
                return next;
            });
            setRowCompletedBy((current) => {
                const next = { ...current };
                done.forEach(({ id, user }) => {
                    if (user) {
                        next[id] = user;
                    }
                });
                return next;
            });
        } catch (caught) {
            if (caught instanceof SessionExpiredError && generation.current === startedAt) {
                setError(caught);
            }
        } finally {
            polling.current = false;
        }
    }, [users]);

    const clearRowError = useCallback((id: number) => {
        setRowError((current) => {
            const next = { ...current };
            delete next[id];
            return next;
        });
    }, []);

    /*
     * A lapsed session is not a problem with this row — it blocks everything,
     * so it belongs in the global banner. A chore that moved on deliberately
     * does not go there: it is one row's problem, and the rest of the board is
     * still tappable.
     */
    const fail = useCallback((id: number, caught: unknown) => {
        if (caught instanceof SessionExpiredError) {
            setError(caught);
            setRowStatus((current) => ({ ...current, [id]: 'idle' }));
            return;
        }
        setRowStatus((current) => ({ ...current, [id]: 'error' }));
        setRowError((current) => ({ ...current, [id]: (caught as Error).message }));
    }, []);

    /*
     * Tapping Done on a board with people configured does not complete
     * anything — it opens the row for a choice. The state lives here rather
     * than in the row so that a refresh clears it along with everything else;
     * kept in the component it would survive the list being replaced.
     */
    const beginComplete = useCallback((id: number) => {
        setRowStatus((current) => ({ ...current, [id]: 'picking' }));
        clearRowError(id);
    }, [clearRowError]);

    /*
     * Backing out of the choice. The row returns to 'idle' rather than having
     * its entry deleted so that this reads the same as every other status
     * move — the two are equivalent to the list, which defaults a missing row
     * to 'idle' anyway.
     */
    const cancelComplete = useCallback((id: number) => {
        setRowStatus((current) => ({ ...current, [id]: 'idle' }));
    }, []);

    /*
     * The due date goes out with the completion so the API client can refuse
     * one whose chore has moved on since the board was drawn. It is read from
     * this hook's own copy of the fetch — the same data the row rendered from,
     * on the board or in search — rather than passed in by the row, so what
     * gets checked is by construction what the person tapping was looking at.
     * The full list rather than the due one, since search can complete a
     * chore the board is not showing.
     */
    const complete = useCallback(
        async (id: number, user?: User) => {
            setRowStatus((current) => ({ ...current, [id]: 'pending' }));
            clearRowError(id);

            try {
                const dueDate = allChores.find((chore) => chore.id === id)?.nextDueDate ?? null;
                await completeChore({ id, dueDate, completedBy: user?.id });
                setRowStatus((current) => ({ ...current, [id]: 'done' }));
                if (user) {
                    setRowCompletedBy((current) => ({ ...current, [id]: user }));
                }
            } catch (caught) {
                fail(id, caught);
            }
        },
        [allChores, clearRowError, fail],
    );

    /*
     * The clock's counterpart to beginComplete: opens the row for how many
     * days, and sends nothing.
     */
    const beginReschedule = useCallback((id: number) => {
        setRowStatus((current) => ({ ...current, [id]: 'rescheduling' }));
        clearRowError(id);
    }, [clearRowError]);

    const cancelReschedule = useCallback((id: number) => {
        setRowStatus((current) => ({ ...current, [id]: 'idle' }));
    }, []);

    /*
     * The new due date is worked out from this hook's copy of the chore, as
     * the completion's check is, and written back into that copy once
     * Donetick has taken it — the 200 is the confirmation. Donetick's reply
     * carries the chore as it was before the change, so it is no use for
     * this.
     *
     * The row stays where it is on the board even when the move takes it past
     * the next day: taking it out would hop every row below it up under a
     * thumb. The next refresh drops it.
     */
    const reschedule = useCallback(
        async (id: number, days: number) => {
            const dueDate = allChores.find((chore) => chore.id === id)?.nextDueDate;
            // The clock is disabled on an undated chore; there is nothing to
            // count the days from.
            if (!dueDate) {
                return;
            }

            setRowStatus((current) => ({ ...current, [id]: 'moving' }));
            clearRowError(id);

            try {
                const nextDueDate = postpone(dueDate, days, now());
                await rescheduleChore({ id, dueDate, nextDueDate });
                const move = (chores: Chore[]) =>
                    chores.map((chore) => (chore.id === id ? { ...chore, nextDueDate } : chore));
                setAllChores(move);
                setDueChores(move);
                setRowStatus((current) => ({ ...current, [id]: 'moved' }));
            } catch (caught) {
                fail(id, caught);
            }
        },
        [allChores, now, clearRowError, fail],
    );

    return {
        dueChores,
        allChores,
        rowStatus,
        rowError,
        rowCompletedBy,
        loading,
        error,
        refresh,
        poll,
        beginComplete,
        cancelComplete,
        complete,
        beginReschedule,
        cancelReschedule,
        reschedule,
    };
}
