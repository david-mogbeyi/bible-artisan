# Design system

The look of every page: quiet, white and crisp, so the illustrated, isometric objects are the only colour.
A very light grey sidebar holds the places, a slim bar over the page holds search and New study, and
hairlines do the work that boxes and shadows would. The study
screen's design and its reasons are in `docs/superpowers/specs/2026-12-28-study-scene-design.md`. The
values themselves live in `apps/web/src/app/globals.css` (`@theme`); this page says how to use them.

## Principles

1. **The study is the illustration.** Everything around the scene stays quiet. Outside a study a block stands
   for the reader's own node (Home's last passage, question and conclusion; what New study will open with)
   or, round Home's greeting and on the sign-in page, for the kinds of node a study is made of. A node that
   does not exist yet is faint and says so.
2. **Space and hairlines before boxes.** Content sits straight on the page. A box is for something that is one
   thing among others (a study, a node, a record) or that opens over the page, and never holds another box
   just to group it. Only controls and things that float have a shadow.
3. **Ink means "do this", grey means "here".** The primary action is black, with one per panel. The current
   place, tab or option is on grey, in ink and a little bolder.
4. **Colour never speaks alone.** Every type, status and relationship is also written in words.
5. **Scripture looks like Scripture.** Only verbatim text from the corpus is set in Literata, on its own
   paper, with its attribution beside it. The reader's own words sit on lilac.

## Colour

| Token                             | Use                                                       |
| --------------------------------- | --------------------------------------------------------- |
| `canvas`, `surface`, `raise`      | the page, boxes on it, buttons and fields: white in light |
| `sheet`, `subtle`                 | the sidebar and inset groups, tags and hover              |
| `line`                            | separators and boxes (decorative)                         |
| `edge`                            | a control that its words or icon already show             |
| `line-strong`                     | the edge of an empty field or tick box (at least 3:1)     |
| `ink`, `muted`                    | text, secondary text                                      |
| `accent`, `accent-hover`          | primary action (under `on-accent`), the current step      |
| `current`, `accent-soft`          | a chosen thing that keeps its ink text                    |
| `link`                            | links inside the reader's own notes, nothing else         |
| `danger`, `danger-soft`           | errors, deleting, and relationships that disagree         |
| `focus`                           | the focus ring, 3px, nothing else                         |
| `verse`, `note`                   | Scripture's paper, the reader's own words                 |
| `node-<type>`, `node-<type>-soft` | a node type in lists and tags, beside its icon and name   |

Text keeps 4.5:1 on whatever is behind it, and the edge of an empty field 3:1. `contrast-tokens.test.ts` checks the
pairs in use; a new pair is added there.

**Dark** is a choice in Settings, kept in the browser (`lib/theme.ts`); light is what a new reader sees. It
is the same tokens with other values, in the `data-theme='dark'` block of `globals.css`, so a screen that
names no color of its own needs nothing more. A new token needs a value there too. It is grey again, with no
tint, and a thing is lighter the nearer it is: page, box, button. `accent` turns pale, so text on it is
`on-accent`, never white; behind a dialog the page is dimmed with black, not `ink`. Blocks, folders and pictures are objects
and keep their colors, so nothing written in `ink` sits straight on one.

## Type

Inter for the interface: 14px body, 13px supporting text. Headings are the same face at weight 500 and
tighter: 16px for a section, 20px in panels, 24px for page titles, 36px for Home's greeting. Rank comes from
size and grey rather than bold. No all-caps labels. Literata only for Scripture, from 17px.

## Building blocks (classes in `globals.css`)

`btn` (`btn-sm`, `btn-primary`, `btn-ghost`, `btn-danger`), `segmented`
(a few choices as one control), `link` (a link or quiet action in text: ink, with a faint underline that darkens on hover), `place` (a link in the
sidebar), `search-field` (a field with a magnifier), `settings-section` (what it is, beside what you can do), `pick` (a radio button with its picture),
`scene-float` (a small panel over the scene), `card`, `panel` (a card with padding), `well` (an inset group), `tag`,
`chip`, `verse-card`, `note-card`, `workspace-tab`, `section-label`, `page` (the column of every page but the
study). `StillBlock` with `scene-ground` and `still-label` draws a node outside the canvas, and
`StudyCard` a study in a list, with a folder that keeps its colour everywhere. Icons are lucide, 16px beside text (18px in the sidebar),
hidden from screen readers when the words are there.

`player` is the published study's page: the scene, and beside it (under it on a phone) the step and the
list of all steps, with Back and Next always at the foot. The author's preview shows the same thing.

Buttons, fields and lists are 36px high, so a row of them lines up; `btn-sm` is 32px. Tick boxes, radio
buttons, unfolding sections and the search field's cross are drawn in this look too, not the browser's.

Every `select` opens a list in this look (`base-select` in `globals.css`; a browser without it shows its
own). Give a select whose value changes length a fixed width. `select-books`, with `BookOptions`, lays Bible
books out in columns by testament. `select-numbers` lays chapters and verses out as a grid of numbers.

## The scene

- `apps/web/src/lib/scene.ts` holds the geometry: the block, the angled grid (130 by 75) and how a wire runs.
  `apps/web/src/lib/graph-view.ts` places new nodes. Both are plain functions with unit tests.
- Pictures are 3D models made from code in `scripts/scene-art` and rendered to `apps/web/public/scene`, so
  they are ours and all lit the same way. To add one, add a model, run `node scripts/scene-art/render.mjs`,
  and add its name to `NODE_PICTURES` with a migration for the CHECK.
- A node's label is always in front of the picture below it.
- Node types differ by block colour, block height, picture and written name.

## Motion

Motion shows what changed: a new block drops in, dots run along the selected node's wires twice, the camera
glides to the chosen step. Nothing loops. With reduced motion the camera jumps and nothing else moves.

## Layout

Pages other than the study are one centred column, 64rem wide at most, so every page starts on the same line.
A chapter is no wider than 48rem, to stay easy to read.

From 900px the sidebar stands on the left with each place as an icon over its name, and the bar over the page
holds search, what is being saved, and New study. The study fills the rest of the window edge to edge: the
scene, and beside a hairline a side panel of tabs, each an icon over a word. From 1240px the sidebar is wide
enough for the list of studies, which scrolls by itself; the button at the left of the bar collapses it to
the places and back, and this browser remembers which. The account and Sign out are always at its foot.
Below 900px the sidebar is a bar across the top with the places, New study and Sign out behind Menu, and
everything stacks in one column.
Nothing scrolls sideways at 320px or at 200% text.

## Words

Plain and short. The user has "nodes", "relationships", "steps" and "studies"; "item", "edge" and "graph
snapshot" stay in the code. A button says what happens, and says the same word when it is done. Errors say
what was not done and what to do next.
