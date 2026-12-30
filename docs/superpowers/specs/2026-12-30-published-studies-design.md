# Published studies: a lesson and the journey behind it

Date: 2026-12-30. Status: approved by the owner (2026-12-30).
Builds on `2026-12-28-study-scene-design.md` ("Play my study").

## Why

The owner wants other people to be able to "play through" their studies: someone shares what they
learnt about a subject, and it becomes a course that others can look at and learn from. The idea
comes from designedtoscale.app, where a subject is taught as a scene you step through, each step
with one idea and what changed. The same site inspired "Play my study", which already replays a
study to its owner.

A real study wanders. A good lesson doesn't. The owner wants both: the short lesson, and the full
journey that shows how they got there.

## Goals

1. The owner publishes a study and gets one link. Anyone with the link can play it, with no account.
2. The published study has two views: **Lesson** (the steps the author picked, in the order they
   chose, with their notes) and **Full journey** (every shared step, in the order it happened).
3. The author sees exactly what others will see before anything goes live.
4. Nothing private leaves the study unless the author chose to share it.
5. The author can update or unpublish at any time, and unpublishing works at once.

## Not goals

- No comments, reactions, ratings, followers or public debate (PRD section 7 rules out a social network and public debate).
- No editing together, and no copying someone's published study into your own account.
- No library, search or directory of published studies. People get in by link only.
- No payments, quizzes, certificates, accounts for learners, or saved progress.
- No courses made of several studies.
- AI doesn't publish, pick steps or write the author's notes. The MCP tools don't change.

## What would make this a failure

- A private note, node, title or earlier draft can be found anywhere in what a visitor receives,
  whether or not the page shows it.
- A later edit to the study shows up in public before the author publishes again.
- Publishing feels like writing a course from scratch.
- A visitor can't tell the author's points from the ones AI added.

## Approaches

1. **One published copy with both views (chosen).** Publishing saves a fixed copy of the shared parts,
   with one list of steps for each view. One link, and the views can't contradict each other. The cost
   is that a reordered lesson can mention something the learner hasn't met yet.
2. **Two separate publications.** The lesson could be anything, but the author looks after two things
   and learners lose the link between what is taught and how it was found.
3. **A live public view of the study.** The least to store, but every later edit would be public at once,
   and one missed filter would expose private work. Ruled out.

The owner picked 1 on 2026-12-30.

## The design

### What the author does

A **Publish** button on the study page opens the publish screen. Active and archived studies can be
published. A study in the trash can't.

```
Publish "Oògùn in Yoruba spirituality"

Title for readers    [ Oògùn in Yoruba spirituality      ]
Name shown           [ David                             ]  (optional)
Introduction         [ What this study is about…         ]  (optional)

Steps                                 Lesson 10 · Journey only 31 · Private 2
 1  Question   What is oògùn?             ( Lesson ) ( Journey only ) ( Private )
      Why this matters: [                                         ]
      [ ] Include my note "Where the word comes from"
 2  Scripture  Galatians 5:19-21          ( Lesson ) ( Journey only ) ( Private )
 …
Closing words        [ What to take away…                ]  (optional)

                                         [ Preview as a reader ]
```

- **Each step is Lesson, Journey only or Private.** On the first publish, every step starts as Journey only.
- **Private belongs to the node, not the step.** A node can have several steps (a conclusion that was
  later challenged). Making one Private makes all of that node's steps Private, and the screen says so.
  A node made from a Private one, by "Change to…", starts Private too.
- **Notes are off until the author adds them.** Each note on a shared node has its own "Include my note" box.
  If an included note mentions a node that isn't shared, the screen points it out, and readers see
  "another node" in its place. That is the one trace a left-out node can leave.
- **Lesson steps** can be reordered, by dragging or with Move up and Move down buttons, and each can
  carry a "Why this matters" note. A step taken out of the lesson keeps its note, for the author only, in
  case it goes back in.
- **An out-of-order warning, not a block.** When two linked steps are in the opposite order to the journey,
  the screen says "Linked to step 7, which came first in your study". The author decides.
- **Preview comes before every publish and update.** It shows the real reader page, made by the same server
  code that publishes, and it is where the Publish button is. This is also where the author reads the link
  notes, some of which AI wrote.
- **Before the first publish**, a short confirmation says that anyone with the link can see it, how many
  steps are shared, how many of those came from AI, and that copies people make can't be taken back.

After publishing, the screen shows the link, when it was published, **Update**, and **Unpublish**.
Steps added since then are marked "New since you published" and have no setting yet. **An update leaves them
out until the author chooses one for each**, or uses "Share all new steps". Changed wording and new links
between shared nodes do go out with an update, so the preview lists them first.

### What a reader sees

A page at `/p/<link id>`, outside the signed-in app.

- It opens on the Lesson. If the author marked no lesson steps, it opens on the Full journey and the
  switch isn't shown.
- The introduction comes first and the closing words last. Both belong to the Lesson, so without lesson
  steps they aren't published, and the publish screen says so.
- Each step shows the scene built up to that point, the step's type and text, the verse with its
  translation named, "Why this matters" (Lesson only), what changed, and Back and Next.
- Left and right arrow keys move between steps. An outline lists them all, and doubles as the
  List View equivalent: every step can be read there without the scene.
- A node or link that AI added says "From AI", in words. A passage AI added doesn't carry that mark today
  (its origin is "scripture"), so the server reads it from the accepted-suggestion history. The first question
  and passage of a study that AI started stay the author's, as ADR 0003 decided.
- The address carries the view and step number, so one step can be shared.
- Phones get one column: scene, step, outline. Reduced motion works as it does in Play my study.
- An unknown, unpublished or malformed link gets one page: "This study isn't available."

### What is shared, and what never is

| In the study                            | In the published copy                                                    |
| --------------------------------------- | ------------------------------------------------------------------------ |
| Question, thought, observation, source  | Shared as it reads at publishing, unless its node is Private             |
| Scripture                               | The reference, with the exact stored text and its attribution            |
| Conclusion                              | Shared. Each of its steps shows what it said and its status at that time |
| Why a conclusion changed                | Shared with that step                                                    |
| Links                                   | Only when both ends are shared, with type, note and AI origin            |
| Picture and place in the scene          | Shared                                                                   |
| Notes on a shared node                  | Only the ones the author adds, as they read at publishing                |
| Other notes, and highlights             | **Never**, in this version                                               |
| Private nodes, deleted nodes            | **Never.** Only an added note can hint at one (below)                    |
| Study title, description, tags          | **Never.** The reader title is its own field, filled in from the study's |
| Dates and times, reading visits, search | **Never**                                                                |
| Email, account id, study and node ids   | **Never.** The copy has its own ids                                      |

Five places could leak by accident, so the build must close them:

1. **Recorded step text names other nodes** ("Connected “A” to “B”"). It is never copied. The published
   wording is built again from shared nodes only.
2. **Conclusion history holds earlier wording.** It is shared only through that conclusion's own steps, and
   the publish screen shows the author each of those wordings.
3. **A link's note may describe a private node.** The link goes with the node, so its note goes too.
4. **"Change to…" makes a new node with a new id**, which would lose the Private setting. The setting follows
   the node it was made from, whether or not the original was kept.
5. **A note can mention other nodes by name.** The names of nodes that aren't shared are taken out.

A Source can hold a long quotation from someone else's book. The publish screen reminds the author to share
only what they have the right to share.

### Data

`study_publication`: one row per study at most.

- `study_id` and `owner_id`, with the composite foreign key to `study(owner_id, id)`, deleted with the study.
- `choices`: the author's working draft (title, name, introduction, closing words, each node's and step's
  setting, which notes are included, lesson order, "Why this matters" texts). Private.
- `snapshot`: the published copy both views read, or null when not published. Its shape is a versioned Zod
  schema in `packages/contracts`, checked before saving and again before serving.
- `public_id`: 128 random bits, URL-safe and unique. Made on the first publish. It stays the same across
  updates. **Unpublishing discards it**, so publishing again gives a new link and old links stay dead.
- `revision` and `published_at`. "New since you published" compares steps, because the study's content revision
  also moves for private edits.

Duplicating a study doesn't copy its publication or its choices.

Steps are worked out in the web app today (`apps/web/src/lib/steps.ts`), from at most ten pages of history.
The server now needs the same answer in full, so the pure function moves to `packages/contracts` and both
sides use it.

A new API module, `publishing`, owns the table. It reads studies through the services other modules export.

### API

Private, scoped by the session's owner. Another user's study is a 404.

| Route                                     | Does                                                          |
| ----------------------------------------- | ------------------------------------------------------------- |
| `GET /v1/studies/:id/publication`         | The author's choices, the steps to choose from, and the state |
| `PUT /v1/studies/:id/publication`         | Saves the choices. Changes nothing in public                  |
| `GET /v1/studies/:id/publication/preview` | Exactly what publishing now would serve                       |
| `POST /v1/studies/:id/publication`        | Publishes, or updates what is published                       |
| `DELETE /v1/studies/:id/publication`      | Unpublishes. Keeps the choices                                |

Changes need `expectedRevision` and accept `Idempotency-Key`. Publishing also names what was previewed: a
digest of the whole copy. If publishing would now serve anything else, it answers 409 and the author looks at
the preview again, so nothing unseen is ever published. Publishing and unpublishing write a
`study_published` or `study_unpublished` StudyEvent in the same transaction. They don't change the study's
content revision, and saving choices writes no event.

The shared mutation service refuses two of these today: changing an archived study, and a change that writes no
event. It gains a narrow allowance for each. Unpublishing must always work, even for a study at its storage or
history limit.

Public: `GET /v1/public/studies/:publicId`. It takes no session, returns the snapshot and nothing else, and
gives the same 404 for unknown, malformed and unpublished ids. It is `no-store`, so unpublishing takes effect
at once, and it is rate limited per client address inside the API process.

It is also a 404 when the study is in the trash and from the moment account deletion is confirmed. Moving a
study to the trash unpublishes it, and restoring it doesn't publish it again.

### Rules and documents to change

This is the first time anyone but the owner can read study content, so the change is made in the open:

- **AGENTS.md rule 1** gains one named exception: the public route, which reads only a published snapshot and
  never a private table.
- **ADR 0004** records the decision. The PRD's "no public links in MVP" and its route list are updated in
  the repo's snapshot, and the owner makes the same edit in the Google Doc.
- **The privacy page** says what publishing shares and what unpublishing can and can't undo.
- **Logs** keep the route pattern, never the link id, title or name.
- The page asks search engines not to index it and sends no referrer to other sites.

### Limits

Title 200 characters, name 80, introduction and closing words 1,000 each, "Why this matters" 600. A snapshot
over 5 MB is refused with a plain message. It counts toward the owner's storage.

## Order of work

1. **Stage 1: Full journey.** The table, the shared step function, publish, update, unpublish, preview, the
   public route and the reader page. Steps are Shared or Private, and notes can be added. The snapshot format already has room for
   the lesson, so stage 2 needs no new table.
2. **Stage 2: Lesson.** The Lesson setting, reordering, "Why this matters", the introduction and closing
   words, the out-of-order warning, and the switch between views.

Each stage gets a full review, because both touch owner isolation and what becomes public.

**Before any link goes to a real person**, separately from this work: the app is hosted with backups, the
terms cover shared content, and readers have a way to report a study. Until then it is tested on the owner's
Mac with made-up studies.

## How we know it works

- A test publishes a study full of marked private text (notes not added, highlights, private, converted and
  deleted nodes, mentions of private nodes, tags, the description, links to private nodes) and finds none of it anywhere in the public response.
- Editing, deleting or adding in the study changes nothing in public until Update, and an update leaves out
  every new step the author hasn't chosen.
- After Unpublish, trashing the study or confirming account deletion, the next public request is a 404.
- Another user gets a 404 on all five private routes.
- What Preview returns and what the public route returns after publishing are the same.
- The reader page works by keyboard alone, with a screen reader, at phone width and with reduced motion.
- The owner publishes their Oògùn study on their own Mac, sends the link to no one, and plays both views from start to finish.

## Left to the builder

- Whether the reader page reuses the study canvas or is a smaller player made from the same blocks and wires.
  A separate player is suggested, because `graph-section.tsx` is built around editing.
- How nodes are placed when the author never arranged the scene.
- The rate limit's numbers, and the exact words on screen.

## Calls made here, not by the owner

- Link only, with no public list of studies.
- Highlights, and notes that aren't on a shared node, stay out in this version.
- After the first publish, new steps stay out until the author chooses.
- Publishing always goes through the preview.
- Private applies to a whole node, not one step.
- Unpublishing kills the old link for good.
- The author's name is optional, and is never filled in from the account without being shown first.
