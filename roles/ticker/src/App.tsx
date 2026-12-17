import { useEffect, useState } from 'react';
import { ChoreList } from './components/ChoreList';
import { ErrorBanner } from './components/ErrorBanner';
import { PublicFilterButton } from './components/PublicFilterButton';
import { RefreshButton } from './components/RefreshButton';
import { SearchButton } from './components/SearchButton';
import { SearchDialog } from './components/SearchDialog';
import { useChores } from './hooks/useChores';
import { useDayRollover } from './hooks/useDayRollover';
import { useHourlyRender } from './hooks/useHourlyRender';
import { usePolling } from './hooks/usePolling';
import { usePublicOnly } from './hooks/usePublicOnly';
import { filterPublic, searchChores } from './lib/chores';
import { DONETICK_URL, LOCKED_PUBLIC } from './lib/config';
import { USERS } from './lib/users';
import type { Chore, User } from './types';

type AppProps = {
    // Injected the same way the clock is, so the tests can hand the board a
    // roster without going through the build-time variable it normally
    // comes from.
    users?: User[];
    /*
     * Whether this deployment is the public board and only ever that: the
     * kitchen tablet, which hangs on a wall behind no login. The filter is
     * held on and the control that would turn it off is not offered.
     */
    lockedPublic?: boolean;
    // Where a chore's name links to. Injected for the same reason as users.
    donetickUrl?: string;
};

export default function App({
    users = USERS,
    lockedPublic = LOCKED_PUBLIC,
    donetickUrl = DONETICK_URL,
}: AppProps = {}) {
    const {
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
    } = useChores({ users });
    const { publicOnly: publicOnlyPreferred, togglePublicOnly } = usePublicOnly();
    // The lock wins outright. A tablet that ran the ordinary board before the
    // kitchen one existed still has a preference sitting in its storage, and
    // it has no business deciding what a wall board shows.
    const publicOnly = lockedPublic || publicOnlyPreferred;
    // Null while the dialog is shut. The query lives here rather than in the
    // dialog because the results are rendered here.
    const [query, setQuery] = useState<string | null>(null);

    /*
     * Cmd+K opens search from anywhere on the board. A press while it is
     * already open leaves the query alone: the dialog is modal, so this is the
     * only listener still hearing keys, and resetting under someone mid-search
     * would throw away what they typed.
     */
    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (!event.metaKey || event.key.toLowerCase() !== 'k') {
                return;
            }
            event.preventDefault();
            setQuery((current) => current ?? '');
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, []);

    useDayRollover(() => window.location.reload());
    usePolling(() => void poll());
    useHourlyRender();

    // Applied here rather than in useChores: the filter changes what is on
    // screen, not what was fetched, so toggling it must not cost a round trip.
    const visible = publicOnly ? filterPublic(dueChores) : dueChores;

    /*
     * Whether Done opens a choice, decided here because this is the only place
     * that can see both halves of it.
     *
     * The filter is the half that is not obvious. Crediting a completion is a
     * question about the household, and the public board — the wall tablet —
     * is where the household answers it. The unfiltered board is somebody
     * looking at their own chores, private ones included, where the second tap
     * would only ever name the person already holding the device.
     *
     * The roster is the older half: one person configured is the same as none,
     * so there is nothing to choose between and Done stays a single tap.
     * Either way an unasked completion goes out unattributed, which is what
     * the board did before any of this existed.
     */
    const asksWhoDidIt = publicOnly && users.length > 1;

    /*
     * The wall tablet links nowhere. Donetick sits behind the login the
     * kitchen board does without, so a tap there would strand the tablet on a
     * sign-in page with no way back to the board.
     */
    const choreLinkBase = lockedPublic ? '' : donetickUrl;

    /*
     * Search draws its results with the board's own list, against the same
     * row state, so a chore marked done or moved in search is marked so on
     * the board behind it.
     */
    const renderList = ({ chores, emptyMessage }: { chores: Chore[]; emptyMessage: string }) => (
        <ChoreList
            chores={chores}
            rowStatus={rowStatus}
            rowError={rowError}
            rowCompletedBy={rowCompletedBy}
            users={users}
            asksWhoDidIt={asksWhoDidIt}
            donetickUrl={choreLinkBase}
            now={new Date()}
            emptyMessage={emptyMessage}
            onBeginComplete={beginComplete}
            onCancelComplete={cancelComplete}
            onComplete={(id, user) => void complete(id, user)}
            onBeginReschedule={beginReschedule}
            onCancelReschedule={cancelReschedule}
            onReschedule={(id, days) => void reschedule(id, days)}
        />
    );

    const errorBanner = error ? (
        <ErrorBanner
            error={error}
            onReload={() => window.location.reload()}
            onRetry={() => void refresh()}
        />
    ) : null;

    return (
        <main className="app">
            <header className="header">
                <h1 className="header__title">Tasks</h1>
                <div className="header__actions">
                    <SearchButton onOpen={() => setQuery('')} />
                    {lockedPublic ? null : (
                        <PublicFilterButton
                            publicOnly={publicOnly}
                            onToggle={togglePublicOnly}
                        />
                    )}
                    <RefreshButton onRefresh={() => void refresh()} loading={loading} />
                </div>
            </header>

            {errorBanner}

            {/*
              * Only render the list once there is something true to say. An
              * empty list mid-load is not the same fact as "nothing due",
              * and neither is an empty list after the load failed.
              */}
            {loading ? (
                <p className="loading">Loading…</p>
            ) : error && dueChores.length === 0 ? null : (
                renderList({ chores: visible, emptyMessage: 'Nothing due' })
            )}

            {query === null ? null : (
                <SearchDialog
                    query={query}
                    onQueryChange={setQuery}
                    onClose={() => setQuery(null)}
                >
                    {/*
                      * The board's banner is under the modal, so the dialog
                      * repeats it: a completion that fails on a lapsed session
                      * reports there, and would otherwise just go quiet.
                      */}
                    {errorBanner}
                    {/*
                      * The same rules as the board: nothing until there is
                      * something true to say. An empty query says nothing at
                      * all, and "no matches" before the first fetch lands
                      * would be a guess.
                      */}
                    {loading ? (
                        <p className="loading">Loading…</p>
                    ) : (error && allChores.length === 0) || !query.trim() ? null : (
                        renderList({
                            chores: searchChores(
                                publicOnly ? filterPublic(allChores) : allChores,
                                query,
                            ),
                            emptyMessage: 'No tasks match',
                        })
                    )}
                </SearchDialog>
            )}
        </main>
    );
}
