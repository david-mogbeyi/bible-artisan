'use client';

import {
  hasForbiddenUserTextCharacter,
  type LibraryState,
  LIBRARY_QUERY_TOO_MANY_WORDS,
  MAX_LIBRARY_QUERY_LENGTH,
  MAX_LIBRARY_QUERY_TOKENS,
  type StudyListItem,
  type StudySort,
  studySearchTokens,
  USER_TEXT_INVALID_CHARACTERS,
} from '@bible-artisan/contracts';
import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { ProblemAlert, type ProblemCopy } from '@/components/bible/problem-alert';
import { StillBlock } from '@/components/scene/block';
import { StudyCard } from './study-card';
import { type StudyMenu, useStudyQuickActions } from './study-quick-actions';
import { RequireAuth } from '@/components/require-auth';
import { classifyError } from '@/lib/api-errors';
import { formatPurgeDate, type LibraryRequest, libraryQueryKey, listStudies } from '@/lib/studies';
import { dateFormat } from '@/lib/dates';

const LOAD_COPY: ProblemCopy = {
  notFound: "Couldn't load your studies.",
  refused: "Couldn't load your studies.",
  unavailable: "Couldn't load your studies.",
};
const MORE_COPY: ProblemCopy = {
  notFound: "Couldn't load more studies.",
  refused: "Couldn't load more studies.",
  unavailable: "Couldn't load more studies.",
};

const SORT_LABELS: Record<StudySort, string> = {
  recent: 'Recent activity',
  created: 'Date created',
  title: 'Title',
};

/** The Show filter (BIB-22): which lifecycle state the library lists. */
const STATE_LABELS: Record<LibraryState, string> = {
  active: 'Active',
  archived: 'Archived',
  trashed: 'Trash',
};

/** What an unfiltered empty listing says, per state. */
const EMPTY_COPY: Record<LibraryState, string> = {
  active: 'No studies yet.',
  archived: 'No archived studies.',
  trashed: 'Trash is empty.',
};

/** How the status region names a Show change: "Showing archived studies: 3 studies." */
const SHOWING: Record<LibraryState, string> = {
  active: 'Showing active studies',
  archived: 'Showing archived studies',
  trashed: 'Showing trash',
};

interface Filters {
  state: LibraryState;
  q: string | null;
  tag: { id: string; name: string } | null;
  sort: StudySort;
}

/** What the status region says once a new listing has loaded: "<what changed>: <results>". */
function resultsSummary(
  count: number,
  more: boolean,
  filtered: boolean,
  state: LibraryState,
): string {
  if (count === 0) return filtered ? 'no studies match.' : EMPTY_COPY[state].toLowerCase();
  return `${count} ${count === 1 ? 'study' : 'studies'}${more ? ', more available' : ''}.`;
}

const timeFormat = dateFormat({ hour: 'numeric', minute: '2-digit' });

/**
 * `/studies` (BIB-21, FR-STUDY-004): the signed-in user's own studies, pinned first, searchable by
 * title, description and tag, filterable by a tag, sortable, in pages of 50 with Load more. Show
 * (BIB-22, FR-STUDY-005/006) switches between active, archived and trashed studies; Trash lists
 * one group in sort order with each study's permanent deletion date.
 *
 * Privacy (PRD section 9): the search text and the tag filter live in component state only. They
 * never go into the page URL, browser history or localStorage, and TanStack Query holds them
 * only in memory.
 */
export function StudyLibraryPage() {
  return <RequireAuth>{() => <StudyLibrary />}</RequireAuth>;
}

function StudyLibrary() {
  const queryClient = useQueryClient();
  const inputId = useId();
  const sortId = useId();
  const stateId = useId();
  const errorId = useId();
  const [input, setInput] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>({
    state: 'active',
    q: null,
    tag: null,
    sort: 'recent',
  });
  // The page's one polite status region: results after a search, filter or sort change, Load more,
  // and what a quick action did. Search errors go to their own alert region next to the field.
  const [announcement, setAnnouncement] = useState('');
  const quickActions = useStudyQuickActions({ announce: setAnnouncement });
  const searchRef = useRef<HTMLInputElement>(null);
  // Set when the listing changes on request; announced (with the results) once it has loaded.
  const pendingResults = useRef<string | null>(null);
  const [listingChanges, setListingChanges] = useState(0);
  const announceResults = (what: string) => {
    pendingResults.current = what;
    setListingChanges((n) => n + 1);
  };
  // When the last page arrives, Load more disappears; focus moves to the first study it added,
  // so a keyboard user is not left on the page body.
  const focusStudyId = useRef<string | null>(null);
  const resultsRef = useRef<HTMLElement>(null);
  /** Focuses the pending study once its link is rendered (whichever comes first: this or the commit). */
  const focusPendingStudy = () => {
    const id = focusStudyId.current;
    if (id === null) return;
    const link = resultsRef.current?.querySelector<HTMLElement>(`[data-study-id="${id}"]`);
    if (!link) return;
    focusStudyId.current = null;
    link.focus();
  };

  const request: LibraryRequest = {
    state: filters.state,
    sort: filters.sort,
    // Trash is one list in sort order: a pin says nothing about what is about to be deleted.
    ...(filters.state === 'trashed' ? { pinnedFirst: false } : {}),
    ...(filters.q !== null ? { q: filters.q } : {}),
    ...(filters.tag !== null ? { tagId: filters.tag.id } : {}),
  };
  const queryKey = libraryQueryKey(request);
  const list = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => listStudies(request, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    // Loading never blanks saved content (PRD section 11): the previous results stay until the
    // new ones arrive. Not across Show states, though: archived studies must never appear under
    // the Trash heading (or the reverse) while the other listing loads.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2].state === filters.state ? keepPreviousData(previous) : undefined,
  });

  const filtered = filters.q !== null || filters.tag !== null;
  /**
   * Clears the search and tag filter. The buttons that call this disappear with the filters, so
   * focus moves to the search field rather than falling to the page body.
   */
  const clearFilters = () => {
    setInput('');
    setInputError(null);
    setFilters((current) => ({ ...current, q: null, tag: null }));
    announceResults('Filters cleared');
    searchRef.current?.focus();
  };

  /** A search the API would refuse: said at once (alert region) with focus on the field. */
  const refuseSearch = (message: string) => {
    setInputError(message);
    searchRef.current?.focus();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = input.trim();
    setInputError(null);
    // PRD section 11: "Empty search resets filters".
    if (text === '' || studySearchTokens(text).length === 0) {
      clearFilters();
      return;
    }
    if (hasForbiddenUserTextCharacter(text)) {
      refuseSearch(USER_TEXT_INVALID_CHARACTERS);
      return;
    }
    if (studySearchTokens(text).length > MAX_LIBRARY_QUERY_TOKENS) {
      refuseSearch(LIBRARY_QUERY_TOO_MANY_WORDS);
      return;
    }
    setFilters((current) => ({ ...current, q: text }));
    announceResults('Search results');
  };

  const loadMore = async () => {
    const result = await list.fetchNextPage();
    if (result.isError) {
      // A cursor the server no longer accepts (400): start the list over rather than guess.
      if (classifyError(result.error).kind === 'refused') {
        setAnnouncement('Your studies changed. Showing the list from the start.');
        await queryClient.resetQueries({ queryKey, exact: true });
      }
      return;
    }
    const added = result.data?.pages.at(-1)?.items ?? [];
    setAnnouncement(`${added.length} more ${added.length === 1 ? 'study' : 'studies'} loaded.`);
    const first = added[0];
    if (!result.hasNextPage && first) {
      focusStudyId.current = first.id;
      focusPendingStudy();
    }
  };

  useEffect(focusPendingStudy, [list.data]);

  const items = list.data?.pages.flatMap((page) => page.items) ?? [];

  // Once the requested listing is on screen (its own results, cached or fresh, not the previous
  // ones kept while it loads), say what it holds. A failed load is reported by its own alert.
  useEffect(() => {
    const what = pendingResults.current;
    if (what === null) return;
    if (list.data && !list.isPlaceholderData) {
      pendingResults.current = null;
      setAnnouncement(
        `${what}: ${resultsSummary(items.length, list.hasNextPage, filtered, filters.state)}`,
      );
    } else if (list.isError) {
      pendingResults.current = null;
    }
  }, [
    list.data,
    list.isPlaceholderData,
    list.isError,
    list.hasNextPage,
    items.length,
    filtered,
    filters.state,
    listingChanges,
  ]);
  // The API lists Trash without a pinned group (`pinnedFirst=false`), so it shows as one list.
  const grouped = filters.state !== 'trashed';
  const pinned = grouped ? items.filter((item) => item.pinned) : [];
  const others = grouped ? items.filter((item) => !item.pinned) : items;
  const filterByTag = (tag: { id: string; name: string }) => {
    setFilters((current) => ({ ...current, tag }));
    announceResults(`Studies tagged ${tag.name}`);
  };

  return (
    <main className="page">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1>Your studies</h1>
        <Link href="/studies/new" className="btn btn-primary no-underline min-[900px]:hidden">
          <Plus aria-hidden="true" className="size-4" />
          New study
        </Link>
      </header>

      <div className="flex flex-col gap-3">
        <form role="search" onSubmit={submit} className="flex flex-col gap-1.5" noValidate>
          <label htmlFor={inputId} className="sr-only">
            Search titles, descriptions, tags and notes
          </label>
          <div className="flex flex-wrap gap-2">
            <div className="search-field flex-1 basis-48">
              <Search aria-hidden="true" className="size-4" />
              <input
                ref={searchRef}
                id={inputId}
                type="search"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                aria-invalid={inputError ? true : undefined}
                aria-describedby={inputError ? errorId : undefined}
                autoComplete="off"
                maxLength={MAX_LIBRARY_QUERY_LENGTH}
                placeholder="Search titles, descriptions, tags and notes"
              />
            </div>
            <button type="submit" className="btn min-h-11">
              Search
            </button>
          </div>
          {/* An alert, announced as it appears; the field (focused) points to it as well. */}
          {inputError ? (
            <p id={errorId} role="alert" className="text-ink">
              {inputError}
            </p>
          ) : null}
        </form>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <div className="flex items-center gap-2">
            <label htmlFor={stateId} className="text-[13px] text-muted">
              Show
            </label>
            <select
              id={stateId}
              value={filters.state}
              onChange={(event) => {
                const state = event.target.value as LibraryState;
                // A new listing starts at its first page: the cursor belongs to the query key.
                setFilters((current) => ({ ...current, state }));
                announceResults(SHOWING[state]);
              }}
              className="w-auto !min-h-8 !py-1 text-[13px]"
            >
              {(Object.keys(STATE_LABELS) as LibraryState[]).map((state) => (
                <option key={state} value={state}>
                  {STATE_LABELS[state]}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor={sortId} className="text-[13px] text-muted">
              Sort by
            </label>
            <select
              id={sortId}
              value={filters.sort}
              onChange={(event) => {
                const sort = event.target.value as StudySort;
                setFilters((current) => ({ ...current, sort }));
                announceResults(`Sorted by ${SORT_LABELS[sort]}`);
              }}
              className="w-auto !min-h-8 !py-1 text-[13px]"
            >
              {(Object.keys(SORT_LABELS) as StudySort[]).map((sort) => (
                <option key={sort} value={sort}>
                  {SORT_LABELS[sort]}
                </option>
              ))}
            </select>
          </div>
          {filters.tag ? (
            <p className="flex items-center gap-2">
              <span>Tag: {filters.tag.name}</span>
              <button
                type="button"
                onClick={() => {
                  setFilters((current) => ({ ...current, tag: null }));
                  announceResults('Tag filter cleared');
                  // The button goes away with the filter: keep focus in the search controls.
                  searchRef.current?.focus();
                }}
                className="btn btn-sm"
              >
                Clear tag filter
              </button>
            </p>
          ) : null}
          {filtered ? (
            <button type="button" onClick={clearFilters} className="link">
              Clear filters
            </button>
          ) : null}
        </div>
      </div>

      <p role="status" className="sr-only">
        {announcement}
      </p>

      {list.isError && list.isRefetchError && list.data ? (
        <div role="alert" className="panel flex flex-wrap items-center gap-3 px-3 py-2">
          <p>
            Couldn&apos;t refresh. Showing results from {timeFormat.format(list.dataUpdatedAt)}.
          </p>
          <button type="button" onClick={() => void list.refetch()} className="btn btn-sm">
            Retry
          </button>
        </div>
      ) : null}

      {list.data ? (
        <section
          ref={resultsRef}
          aria-label="Studies"
          aria-busy={list.isPlaceholderData || list.isFetching ? true : undefined}
          className="flex flex-col gap-6"
        >
          {list.isPlaceholderData ? <p className="text-muted">Updating…</p> : null}
          {items.length === 0 ? (
            filtered ? (
              <div className="flex flex-col items-start gap-2">
                <p>No studies match.</p>
                <button type="button" onClick={clearFilters} className="link">
                  Clear filters
                </button>
              </div>
            ) : filters.state === 'active' ? (
              <div className="flex flex-col items-center gap-3 rounded-card bg-sheet p-10 text-center">
                <StillBlock type="question" className="w-40" />
                <p>{EMPTY_COPY.active}</p>
                <Link href="/studies/new" className="btn btn-primary no-underline">
                  Start a new study
                </Link>
              </div>
            ) : (
              <p>{EMPTY_COPY[filters.state]}</p>
            )
          ) : null}
          {pinned.length > 0 ? (
            <StudyGroup
              heading="Pinned"
              items={pinned}
              menu={quickActions.menu}
              onTag={filterByTag}
            />
          ) : null}
          {others.length > 0 ? (
            <StudyGroup
              heading={
                filters.state === 'trashed'
                  ? 'In trash'
                  : pinned.length > 0
                    ? 'Other studies'
                    : 'Studies'
              }
              items={others}
              menu={quickActions.menu}
              onTag={filterByTag}
            />
          ) : null}
          {list.isFetchNextPageError ? (
            <ProblemAlert error={list.error} copy={MORE_COPY} onRetry={() => void loadMore()} />
          ) : null}
          {list.hasNextPage ? (
            <button
              type="button"
              aria-disabled={list.isFetchingNextPage ? true : undefined}
              onClick={() => {
                if (!list.isFetchingNextPage) void loadMore();
              }}
              className="btn self-start"
            >
              {list.isFetchingNextPage ? 'Loading more…' : 'Load more'}
            </button>
          ) : null}
        </section>
      ) : list.isError ? (
        <ProblemAlert error={list.error} copy={LOAD_COPY} onRetry={() => void list.refetch()} />
      ) : (
        <div aria-busy="true" className="flex flex-col gap-3">
          <p className="text-muted">Loading your studies…</p>
          {[0, 1, 2].map((n) => (
            <div key={n} aria-hidden="true" className="h-36 rounded-card bg-subtle" />
          ))}
        </div>
      )}
      {quickActions.ui}
    </main>
  );
}

function StudyGroup({
  heading,
  items,
  menu,
  onTag,
}: {
  heading: string;
  items: StudyListItem[];
  menu: StudyMenu;
  onTag: (tag: { id: string; name: string }) => void;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-base">
        {heading}
      </h2>
      <ul className="grid gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item) => (
          <StudyCard key={item.id} study={item} menu={menu}>
            {item.purgeAt !== null ? (
              <p>Deleted permanently on {formatPurgeDate(item.purgeAt)}</p>
            ) : null}
            {/* PRD section 14: search results say where they matched (BIB-23). */}
            {item.matchedInNotes ? <p className="text-sm">Found in notes</p> : null}
            {item.tags.length > 0 ? (
              <ul aria-label="Tags" className="flex flex-wrap gap-2">
                {item.tags.map((tag) => (
                  <li key={tag.id}>
                    <button
                      type="button"
                      aria-label={`Filter by tag ${tag.name}`}
                      onClick={() => onTag(tag)}
                      className="chip cursor-pointer hover:bg-subtle"
                    >
                      {tag.name}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </StudyCard>
        ))}
      </ul>
    </section>
  );
}
