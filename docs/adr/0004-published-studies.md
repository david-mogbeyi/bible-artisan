# ADR 0004: A study can be published at a link

- Status: accepted (owner, 2026-12-30)
- PRD: sections 7, 24, 28, 29. AGENTS.md rules 1–4, 6, 8 and 9
- Design: `docs/superpowers/specs/2026-12-30-published-studies-design.md`

The owner wants other people to be able to play through a study like a course. This is the first time
anyone but its owner can read anything in a study.

## Decision

1. **Publishing saves a fixed copy.** `study_publication.snapshot` holds everything a reader can get.
   The public route returns that and reads no other private content, so a later edit, or a mistake in
   a filter, can't make something public. A live view of the study was ruled out for that reason.
2. **One copy, two views.** Full journey is every shared step in the order it happened. Lesson is the
   steps the author picked, in their order. Both read the same nodes, so they can't disagree.
3. **Private unless shared, and everything is previewed.** The server builds the preview with the code
   that publishes. Publishing names the previewed copy by its digest, and answers 409 when it would
   serve anything else. (Revisions aren't enough: a note's autosave doesn't always move one.) A step added after publishing stays out until the author chooses it.
4. **The copy is rebuilt from shared nodes, never copied from history.** Recorded step text names other
   nodes, so its wording is made again. The copy has its own ids, and holds no dates, email, study
   title, or id from our database. Notes go in only one by one, chosen by the author.
5. **A link is 128 random bits**, made on the first publish and kept across updates. Unpublishing
   deletes the copy and the link for good; publishing again makes a new link. Moving the study to the
   trash unpublishes it. Unknown, malformed and unpublished links are the same 404.
6. **Nothing is cached or indexed.** The route is `no-store` so unpublishing works at once. The page and
   the route ask search engines to stay away, and the page sends no referrer.
7. **The web app asks as a stranger.** The reader page sends no cookie, and the route reads none, so an
   author sees exactly what others do.
8. **AI's additions are named to readers.** A node or link that AI added says "From AI". AI can't
   publish, and the MCP tools don't change. That a passage came from AI is known only from the
   history, so duplicating a study writes down which of its nodes did.

`modules/publishing` owns the table and reads the study through the services other modules export. The
mutation service allows a change to an archived study, and one that writes no event, only where a caller
says so: publishing needs both.

## Accepted costs

- **The rate limit is per process and per address**, 60 requests a minute, held in memory (rule 9).
  With more than one API process the real limit is higher. Behind a proxy every reader has the proxy's
  address until Express is told which proxy to trust, so **hosting must set that first**.
- **Copies can't be taken back.** Unpublishing stops the link; it doesn't reach a screenshot. The author
  is told before the first publish.
- **A reordered lesson may mention what a reader hasn't met.** The publish screen says so and lets the
  author decide.

## Before a link goes to a real person

The app is hosted with backups, the terms cover shared content, and readers can report a study. None of
that is built here.
