import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useChores } from './useChores';
import * as api from '../api/donetick';
import { ApiError, ChoreChangedError, NetworkError, SessionExpiredError } from '../lib/errors';
import type { Chore, HistoryEntry } from '../types';

const NOW = new Date('2026-08-15T12:00:00Z');
const clock = () => NOW;

function chore(overrides: Partial<Chore> = {}): Chore {
    return {
        id: 1,
        name: 'Trash',
        nextDueDate: '2026-08-10T12:00:00Z',
        isActive: true,
        priority: 0,
        isPrivate: false,
        description: '',
        updatedAt: '2026-08-01T12:00:00Z',
        ...overrides,
    };
}

beforeEach(() => {
    vi.spyOn(api, 'getChores').mockResolvedValue([]);
    vi.spyOn(api, 'getChoreHistory').mockResolvedValue([]);
    vi.spyOn(api, 'completeChore').mockResolvedValue(undefined);
    vi.spyOn(api, 'rescheduleChore').mockResolvedValue(undefined);
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('useChores', () => {
    it('loads due chores on mount, filtered and sorted', async () => {
        vi.mocked(api.getChores).mockResolvedValue([
            chore({ id: 1, priority: 0 }),
            chore({ id: 2, priority: 1 }),
            chore({ id: 3, nextDueDate: '2026-09-01T12:00:00Z' }),
        ]);

        const { result } = renderHook(() => useChores({ now: clock }));

        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.dueChores.map((c) => c.id)).toEqual([2, 1]);
    });

    it('marks a row done after the API succeeds', async () => {
        vi.mocked(api.getChores).mockResolvedValue([chore({ id: 5 })]);

        const { result } = renderHook(() => useChores({ now: clock }));
        await waitFor(() => expect(result.current.loading).toBe(false));

        await act(async () => {
            await result.current.complete(5);
        });

        expect(result.current.rowStatus[5]).toBe('done');
        expect(api.completeChore).toHaveBeenCalledWith({
            id: 5,
            dueDate: '2026-08-10T12:00:00Z',
            completedBy: undefined,
        });
    });

    it('holds the row open for a choice before anything is sent', async () => {
        vi.mocked(api.getChores).mockResolvedValue([chore({ id: 5 })]);

        const { result } = renderHook(() => useChores({ now: clock }));
        await waitFor(() => expect(result.current.loading).toBe(false));

        act(() => {
            result.current.beginComplete(5);
        });

        expect(result.current.rowStatus[5]).toBe('picking');
        expect(api.completeChore).not.toHaveBeenCalled();
    });

    it('closes the row again when the choice is cancelled', async () => {
        vi.mocked(api.getChores).mockResolvedValue([chore({ id: 5 })]);

        const { result } = renderHook(() => useChores({ now: clock }));
        await waitFor(() => expect(result.current.loading).toBe(false));

        act(() => {
            result.current.beginComplete(5);
        });
        act(() => {
            result.current.cancelComplete(5);
        });

        expect(result.current.rowStatus[5]).toBe('idle');
        expect(api.completeChore).not.toHaveBeenCalled();
    });

    it('credits the completion to the person it was told about', async () => {
        vi.mocked(api.getChores).mockResolvedValue([chore({ id: 5 })]);

        const { result } = renderHook(() => useChores({ now: clock }));
        await waitFor(() => expect(result.current.loading).toBe(false));

        await act(async () => {
            await result.current.complete(5, { name: 'John', id: 2 });
        });

        expect(api.completeChore).toHaveBeenCalledWith({
            id: 5,
            dueDate: '2026-08-10T12:00:00Z',
            completedBy: 2,
        });
    });

    /*
     * There is no undo and no cancel, so the finished row is the only chance
     * to see that the right person was credited. Recorded only once the API
     * has said yes — a name against a completion that failed would be a
     * confirmation of something that did not happen.
     */
    it('remembers who completed a row, but not before the API agrees', async () => {
        vi.mocked(api.getChores).mockResolvedValue([chore({ id: 5 })]);
        vi.mocked(api.completeChore).mockRejectedValueOnce(new ApiError(400, 'Nope'));

        const { result } = renderHook(() => useChores({ now: clock }));
        await waitFor(() => expect(result.current.loading).toBe(false));

        await act(async () => {
            await result.current.complete(5, { name: 'John', id: 2 });
        });
        expect(result.current.rowCompletedBy[5]).toBeUndefined();

        await act(async () => {
            await result.current.complete(5, { name: 'John', id: 2 });
        });
        expect(result.current.rowCompletedBy[5]).toEqual({ name: 'John', id: 2 });
    });

    it('keeps the completed chore in the list', async () => {
        vi.mocked(api.getChores).mockResolvedValue([chore({ id: 5 })]);

        const { result } = renderHook(() => useChores({ now: clock }));
        await waitFor(() => expect(result.current.loading).toBe(false));

        await act(async () => {
            await result.current.complete(5);
        });

        expect(result.current.dueChores.map((c) => c.id)).toEqual([5]);
    });

    it('records a per-row error without setting the global error', async () => {
        vi.mocked(api.getChores).mockResolvedValue([chore({ id: 5 })]);
        vi.mocked(api.completeChore).mockRejectedValue(
            new ApiError(400, 'Chore is out of completion window'),
        );

        const { result } = renderHook(() => useChores({ now: clock }));
        await waitFor(() => expect(result.current.loading).toBe(false));

        await act(async () => {
            await result.current.complete(5);
        });

        expect(result.current.rowStatus[5]).toBe('error');
        expect(result.current.rowError[5]).toBe('Chore is out of completion window');
        expect(result.current.error).toBeNull();
    });

    /*
     * The staleness guard lives in the API client, but it can only compare
     * against a due date somebody hands it — and the only honest value is the
     * one the row was rendered from. Reading it back out of the hook's own
     * state is what ties the check to what the tapper actually saw.
     */
    it('sends the due date the board is showing along with the completion', async () => {
        vi.mocked(api.getChores).mockResolvedValue([
            chore({ id: 5, nextDueDate: '2026-08-11T09:00:00Z' }),
        ]);

        const { result } = renderHook(() => useChores({ now: clock }));
        await waitFor(() => expect(result.current.loading).toBe(false));

        await act(async () => {
            await result.current.complete(5);
        });

        expect(api.completeChore).toHaveBeenCalledWith({
            id: 5,
            dueDate: '2026-08-11T09:00:00Z',
            completedBy: undefined,
        });
    });

    // A chore that moved on is a fact about that row, not about the board, so
    // it belongs inline rather than in the banner that blocks everything.
    it('reports a refused stale completion on the row', async () => {
        vi.mocked(api.getChores).mockResolvedValue([chore({ id: 5 })]);
        vi.mocked(api.completeChore).mockRejectedValue(new ChoreChangedError());

        const { result } = renderHook(() => useChores({ now: clock }));
        await waitFor(() => expect(result.current.loading).toBe(false));

        await act(async () => {
            await result.current.complete(5);
        });

        expect(result.current.rowStatus[5]).toBe('error');
        expect(result.current.rowError[5]).toBe('Due date changed — refresh.');
        expect(result.current.error).toBeNull();
    });

    it('promotes a session expiry during completion to the global error', async () => {
        vi.mocked(api.getChores).mockResolvedValue([chore({ id: 5 })]);
        vi.mocked(api.completeChore).mockRejectedValue(new SessionExpiredError());

        const { result } = renderHook(() => useChores({ now: clock }));
        await waitFor(() => expect(result.current.loading).toBe(false));

        await act(async () => {
            await result.current.complete(5);
        });

        expect(result.current.error).toBeInstanceOf(SessionExpiredError);
    });

    it('sets the global error when the initial load fails', async () => {
        vi.mocked(api.getChores).mockRejectedValue(new SessionExpiredError());

        const { result } = renderHook(() => useChores({ now: clock }));

        await waitFor(() => expect(result.current.error).toBeInstanceOf(SessionExpiredError));
        expect(result.current.loading).toBe(false);
    });

    it('refresh refetches and clears completed row state', async () => {
        vi.mocked(api.getChores).mockResolvedValue([chore({ id: 5 })]);

        const { result } = renderHook(() => useChores({ now: clock }));
        await waitFor(() => expect(result.current.loading).toBe(false));

        await act(async () => {
            await result.current.complete(5);
        });
        expect(result.current.rowStatus[5]).toBe('done');

        vi.mocked(api.getChores).mockResolvedValue([chore({ id: 9 })]);
        await act(async () => {
            await result.current.refresh();
        });

        expect(result.current.rowStatus).toEqual({});
        expect(result.current.rowCompletedBy).toEqual({});
        expect(result.current.dueChores.map((c) => c.id)).toEqual([9]);
    });

    it('keeps completed row state until the refresh actually returns', async () => {
        vi.mocked(api.getChores).mockResolvedValue([chore({ id: 5 })]);

        const { result } = renderHook(() => useChores({ now: clock }));
        await waitFor(() => expect(result.current.loading).toBe(false));

        await act(async () => {
            await result.current.complete(5);
        });

        vi.mocked(api.getChores).mockReturnValue(new Promise(() => {}));
        act(() => {
            void result.current.refresh();
        });

        // Clearing row state up front un-strikes the row against stale chores.
        await waitFor(() => expect(result.current.loading).toBe(true));
        expect(result.current.rowStatus[5]).toBe('done');
    });

    it('does not fetch on its own after mounting', async () => {
        const { result } = renderHook(() => useChores({ now: clock }));
        await waitFor(() => expect(result.current.loading).toBe(false));

        const callsAfterMount = vi.mocked(api.getChores).mock.calls.length;
        window.dispatchEvent(new Event('focus'));
        await new Promise((resolve) => setTimeout(resolve, 50));

        expect(vi.mocked(api.getChores).mock.calls.length).toBe(callsAfterMount);
    });

    describe('rescheduling', () => {
        async function loaded(chores: Chore[]) {
            vi.mocked(api.getChores).mockResolvedValue(chores);
            const hook = renderHook(() => useChores({ now: clock }));
            await waitFor(() => expect(hook.result.current.loading).toBe(false));
            return hook.result;
        }

        it('holds the row open for how many days before anything is sent', async () => {
            const result = await loaded([chore({ id: 5 })]);

            act(() => {
                result.current.beginReschedule(5);
            });

            expect(result.current.rowStatus[5]).toBe('rescheduling');
            expect(api.rescheduleChore).not.toHaveBeenCalled();
        });

        it('closes the row again when the choice is cancelled', async () => {
            const result = await loaded([chore({ id: 5 })]);

            act(() => {
                result.current.beginReschedule(5);
            });
            act(() => {
                result.current.cancelReschedule(5);
            });

            expect(result.current.rowStatus[5]).toBe('idle');
            expect(api.rescheduleChore).not.toHaveBeenCalled();
        });

        // Due 10 August, five days before the clock: counted from today, not
        // from the date it was already late for.
        it('sends the due date the board is showing and the one it moves to', async () => {
            const result = await loaded([chore({ id: 5, nextDueDate: '2026-08-10T12:00:00Z' })]);

            await act(async () => {
                await result.current.reschedule(5, 3);
            });

            expect(api.rescheduleChore).toHaveBeenCalledWith({
                id: 5,
                dueDate: '2026-08-10T12:00:00Z',
                nextDueDate: '2026-08-18T12:00:00.000Z',
            });
        });

        it('moves the chore, and says so, once the API agrees', async () => {
            const result = await loaded([chore({ id: 5 })]);

            await act(async () => {
                await result.current.reschedule(5, 3);
            });

            expect(result.current.rowStatus[5]).toBe('moved');
            expect(result.current.allChores[0].nextDueDate).toBe('2026-08-18T12:00:00.000Z');
            // Still listed: dropping it would hop the rows below it up.
            expect(result.current.dueChores.map((c) => c.id)).toEqual([5]);
            expect(result.current.dueChores[0].nextDueDate).toBe('2026-08-18T12:00:00.000Z');
        });

        it('leaves the due date alone until the API agrees', async () => {
            let settle!: () => void;
            vi.mocked(api.rescheduleChore).mockReturnValue(
                new Promise((resolve) => {
                    settle = () => resolve(undefined);
                }),
            );
            const result = await loaded([chore({ id: 5 })]);

            act(() => {
                void result.current.reschedule(5, 3);
            });

            expect(result.current.rowStatus[5]).toBe('moving');
            expect(result.current.allChores[0].nextDueDate).toBe('2026-08-10T12:00:00Z');

            await act(async () => {
                settle();
            });
            expect(result.current.rowStatus[5]).toBe('moved');
        });

        it('reports a refused stale move on the row, and moves nothing', async () => {
            vi.mocked(api.rescheduleChore).mockRejectedValue(new ChoreChangedError());
            const result = await loaded([chore({ id: 5 })]);

            await act(async () => {
                await result.current.reschedule(5, 1);
            });

            expect(result.current.rowStatus[5]).toBe('error');
            expect(result.current.rowError[5]).toBe('Due date changed — refresh.');
            expect(result.current.allChores[0].nextDueDate).toBe('2026-08-10T12:00:00Z');
            expect(result.current.error).toBeNull();
        });

        it('promotes a session expiry to the global error', async () => {
            vi.mocked(api.rescheduleChore).mockRejectedValue(new SessionExpiredError());
            const result = await loaded([chore({ id: 5 })]);

            await act(async () => {
                await result.current.reschedule(5, 1);
            });

            expect(result.current.error).toBeInstanceOf(SessionExpiredError);
            expect(result.current.rowStatus[5]).toBe('idle');
        });

        it('sends nothing for a chore with no due date to count from', async () => {
            const result = await loaded([chore({ id: 5, nextDueDate: null })]);

            await act(async () => {
                await result.current.reschedule(5, 1);
            });

            expect(api.rescheduleChore).not.toHaveBeenCalled();
            expect(result.current.rowStatus[5]).toBeUndefined();
        });

        // A completion after a move is checked against the date the move set,
        // not the one the fetch brought back.
        it('completes a moved chore against its new due date', async () => {
            const result = await loaded([chore({ id: 5 })]);

            await act(async () => {
                await result.current.reschedule(5, 3);
            });
            await act(async () => {
                await result.current.complete(5);
            });

            expect(api.completeChore).toHaveBeenCalledWith(
                expect.objectContaining({ id: 5, dueDate: '2026-08-18T12:00:00.000Z' }),
            );
        });
    });

    describe('polling', () => {
        const DUE = '2026-08-10T12:00:00Z';
        const NEXT = '2026-08-17T12:00:00Z';
        const USERS = [
            { name: 'Jane', id: 1 },
            { name: 'John', id: 2 },
        ];

        function completed(overrides: Partial<HistoryEntry> = {}): HistoryEntry {
            return { status: 1, dueDate: DUE, completedBy: 2, ...overrides };
        }

        async function loaded(chores: Chore[]) {
            vi.mocked(api.getChores).mockResolvedValue(chores);
            const hook = renderHook(() => useChores({ now: clock, users: USERS }));
            await waitFor(() => expect(hook.result.current.loading).toBe(false));
            return hook.result;
        }

        // What Donetick says now, for the poll to find.
        function donetickHas(chores: Chore[], history: HistoryEntry[] = []) {
            vi.mocked(api.getChores).mockResolvedValue(chores);
            vi.mocked(api.getChoreHistory).mockResolvedValue(history);
        }

        it('crosses off a row completed elsewhere and says who did it', async () => {
            const result = await loaded([chore({ id: 5 })]);
            donetickHas([chore({ id: 5, nextDueDate: NEXT })], [completed()]);

            await act(async () => {
                await result.current.poll();
            });

            expect(result.current.rowStatus[5]).toBe('done');
            expect(result.current.rowCompletedBy[5]).toEqual({ name: 'John', id: 2 });
            expect(api.getChoreHistory).toHaveBeenCalledWith(5);
        });

        // The board still shows what was done, not the occurrence after it.
        it('keeps the completed row as it was drawn', async () => {
            const result = await loaded([chore({ id: 5 })]);
            donetickHas([chore({ id: 5, nextDueDate: NEXT })], [completed()]);

            await act(async () => {
                await result.current.poll();
            });

            expect(result.current.dueChores.map((c) => [c.id, c.nextDueDate])).toEqual([[5, DUE]]);
        });

        it('crosses off a one-off chore that left the list on completion', async () => {
            const result = await loaded([chore({ id: 5 })]);
            donetickHas([], [completed()]);

            await act(async () => {
                await result.current.poll();
            });

            expect(result.current.rowStatus[5]).toBe('done');
        });

        // Nobody to name is not a reason to leave the row looking undone.
        it('crosses off without a name when the person is not on the roster', async () => {
            const result = await loaded([chore({ id: 5 })]);
            donetickHas([chore({ id: 5, nextDueDate: NEXT })], [completed({ completedBy: 9 })]);

            await act(async () => {
                await result.current.poll();
            });

            expect(result.current.rowStatus[5]).toBe('done');
            expect(result.current.rowCompletedBy[5]).toBeUndefined();
        });

        // A moved due date is not a confirmed completion.
        it('reads a chore skipped elsewhere as moved, not done', async () => {
            const result = await loaded([chore({ id: 5 })]);
            donetickHas([chore({ id: 5, nextDueDate: NEXT })], [completed({ status: 2 })]);

            await act(async () => {
                await result.current.poll();
            });

            expect(result.current.rowStatus[5]).toBe('moved');
            expect(result.current.dueChores[0].nextDueDate).toBe(NEXT);
        });

        it('completes a chore moved elsewhere against its new due date', async () => {
            const result = await loaded([chore({ id: 5 })]);
            donetickHas([chore({ id: 5, nextDueDate: NEXT })]);

            await act(async () => {
                await result.current.poll();
            });
            await act(async () => {
                await result.current.complete(5);
            });

            expect(api.completeChore).toHaveBeenCalledWith(
                expect.objectContaining({ id: 5, dueDate: NEXT }),
            );
        });

        it('leaves a chore gone without a completion as drawn', async () => {
            const result = await loaded([chore({ id: 5 })]);
            donetickHas([]);

            await act(async () => {
                await result.current.poll();
            });

            expect(result.current.rowStatus[5]).toBeUndefined();
            expect(result.current.dueChores.map((c) => c.id)).toEqual([5]);
        });

        it('reads no history for a chore that has not changed', async () => {
            const result = await loaded([chore({ id: 5 })]);
            donetickHas([chore({ id: 5 })]);

            await act(async () => {
                await result.current.poll();
            });

            expect(api.getChoreHistory).not.toHaveBeenCalled();
            expect(result.current.rowStatus).toEqual({});
        });

        it('neither adds nor reorders rows', async () => {
            const result = await loaded([chore({ id: 5, priority: 1 }), chore({ id: 6, priority: 2 })]);
            donetickHas([
                chore({ id: 7, priority: 1 }),
                chore({ id: 6, priority: 1 }),
                chore({ id: 5, priority: 1, nextDueDate: NEXT }),
            ]);

            await act(async () => {
                await result.current.poll();
            });

            expect(result.current.dueChores.map((c) => c.id)).toEqual([5, 6]);
        });

        // The picker stays open under the thumb that opened it.
        it('leaves a row somebody is mid-tap on alone', async () => {
            const result = await loaded([chore({ id: 5 })]);
            act(() => {
                result.current.beginComplete(5);
            });
            donetickHas([chore({ id: 5, nextDueDate: NEXT })], [completed()]);

            await act(async () => {
                await result.current.poll();
            });

            expect(result.current.rowStatus[5]).toBe('picking');
            expect(api.getChoreHistory).not.toHaveBeenCalled();
        });

        it('leaves a row tapped while its history was on the way alone', async () => {
            const result = await loaded([chore({ id: 5 })]);
            vi.mocked(api.getChores).mockResolvedValue([chore({ id: 5, nextDueDate: NEXT })]);
            let answer!: (history: HistoryEntry[]) => void;
            vi.mocked(api.getChoreHistory).mockReturnValue(
                new Promise((resolve) => {
                    answer = resolve;
                }),
            );

            let polled!: Promise<void>;
            act(() => {
                polled = result.current.poll();
            });
            await waitFor(() => expect(api.getChoreHistory).toHaveBeenCalled());
            act(() => {
                result.current.beginComplete(5);
            });
            await act(async () => {
                answer([completed()]);
                await polled;
            });

            expect(result.current.rowStatus[5]).toBe('picking');
        });

        // The refused stale tap is exactly what a poll explains.
        it('clears the error on a row it crosses off', async () => {
            const result = await loaded([chore({ id: 5 })]);
            vi.mocked(api.completeChore).mockRejectedValue(new ChoreChangedError());
            await act(async () => {
                await result.current.complete(5);
            });
            donetickHas([chore({ id: 5, nextDueDate: NEXT })], [completed()]);

            await act(async () => {
                await result.current.poll();
            });

            expect(result.current.rowStatus[5]).toBe('done');
            expect(result.current.rowError[5]).toBeUndefined();
        });

        it('settles the other rows when one history read fails', async () => {
            const result = await loaded([chore({ id: 5 }), chore({ id: 6 })]);
            vi.mocked(api.getChores).mockResolvedValue([]);
            vi.mocked(api.getChoreHistory).mockImplementation((id) =>
                id === 5
                    ? Promise.reject(new ApiError(500, 'Failed to retrieve chore'))
                    : Promise.resolve([completed()]),
            );

            await act(async () => {
                await result.current.poll();
            });

            expect(result.current.rowStatus[5]).toBeUndefined();
            expect(result.current.rowStatus[6]).toBe('done');
            expect(result.current.error).toBeNull();
        });

        it('discards an answer that overlapped a refresh', async () => {
            const result = await loaded([chore({ id: 5 })]);
            vi.mocked(api.getChores).mockResolvedValue([chore({ id: 5, nextDueDate: NEXT })]);
            let answer!: (history: HistoryEntry[]) => void;
            vi.mocked(api.getChoreHistory).mockReturnValue(
                new Promise((resolve) => {
                    answer = resolve;
                }),
            );

            let polled!: Promise<void>;
            act(() => {
                polled = result.current.poll();
            });
            await waitFor(() => expect(api.getChoreHistory).toHaveBeenCalled());
            await act(async () => {
                await result.current.refresh();
            });
            await act(async () => {
                answer([completed()]);
                await polled;
            });

            // The refreshed row is the next occurrence, which nobody has done.
            expect(result.current.rowStatus[5]).toBeUndefined();
        });

        it('stays quiet when Donetick cannot be reached', async () => {
            const result = await loaded([chore({ id: 5 })]);
            vi.mocked(api.getChores).mockRejectedValue(new NetworkError());

            await act(async () => {
                await result.current.poll();
            });

            expect(result.current.error).toBeNull();
            expect(result.current.dueChores.map((c) => c.id)).toEqual([5]);
        });

        it('puts a lapsed session up in the banner', async () => {
            const result = await loaded([chore({ id: 5 })]);
            vi.mocked(api.getChores).mockRejectedValue(new SessionExpiredError());

            await act(async () => {
                await result.current.poll();
            });

            expect(result.current.error).toBeInstanceOf(SessionExpiredError);
        });
    });
});
