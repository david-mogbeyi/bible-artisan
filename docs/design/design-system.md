# Design system

The look of every page: a bound study book. A navy spine on the left holds every place, and white pages
beside it carry the illustrated, isometric objects. The study
screen's design and its reasons are in `docs/superpowers/specs/2026-12-28-study-scene-design.md`. The
values themselves live in `apps/web/src/app/globals.css` (`@theme`); this page says how to use them.

## Principles

1. **The study is the illustration.** Pictures show real nodes, never decoration. Everything around the
   scene stays quiet. Outside a study a block stands for the reader's own node (Home's last passage,
   question and conclusion; what New study will open with), for the place it leads to, or on the sign-in
   page for the steps of a study. A node that does not exist yet is faint and says so.
2. **Only what you can press looks pressable.** Buttons have an edge and a small soft shadow. Tags and
   counts are flat. Off is flat grey, still readable.
3. **Navy means "do this" or "this one".** The primary action and the current thing are navy; there is one
   primary action per panel. No node type is navy, so it never reads as a kind of node. Gilt marks your
   place (the ribbon on the spine, the ring round the current step) and New study, and nothing else.
4. **Colour never speaks alone.** Every type, status and relationship is also written in words.
5. **Scripture looks like Scripture.** Only verbatim text from the corpus is set in Literata, on its own
   paper, with its attribution beside it. The reader's own words sit on lilac.

## Colour

| Token                                 | Use                                                     |
| ------------------------------------- | ------------------------------------------------------- |
| `canvas`, `sheet`, `surface`, `raise` | page, inset groups, cards, buttons and fields           |
| `line`, `line-strong`                 | separators (decorative), control edges (at least 3:1)   |
| `ink`, `muted`                        | text, secondary text                                    |
| `accent`, `accent-hover`              | primary action (under `on-accent`), the current thing   |
| `current`, `accent-soft`              | a chosen thing that keeps its ink text, passed steps    |
| `binding*`, `on-binding*`             | the spine, and text on it                               |
| `gilt`                                | your place, and New study                               |
| `danger`, `danger-soft`               | errors, deleting, and relationships that disagree       |
| `focus`                               | the focus ring, 3px, nothing else                       |
| `verse`, `note`                       | Scripture's paper, the reader's own words               |
| `node-<type>`, `node-<type>-soft`     | a node type in lists and tags, beside its icon and name |

Text keeps 4.5:1 on whatever is behind it, and control edges 3:1. `contrast-tokens.test.ts` checks the
pairs in use; a new pair is added there.

**Dark** is a choice in Settings, kept in the browser (`lib/theme.ts`); light is what a new reader sees. It
is the same tokens with other values, in the `data-theme='dark'` block of `globals.css`, so a screen that
names no color of its own needs nothing more. A new token needs a value there too. `accent` turns pale, so
text on it is `on-accent`, never white; text on `gilt` is `on-gilt`. Blocks, folders and pictures are objects
and keep their colors, so nothing written in `ink` sits straight on one.

## Type

Hanken Grotesk for the interface: 15px body, 13 to 14px supporting text. Bricolage Grotesque
(`font-display`) for headings at weight 700: 20px in panels, 24 to 30px for page titles. No all-caps
labels. Literata only for Scripture, from 17px.

## Building blocks (classes in `globals.css`)

`btn` (`btn-sm`, `btn-primary`, `btn-ghost`, `btn-danger`; `btn-gilt` is New study's alone), `segmented`
(a few choices as one control), `link` (a link or quiet action in text: no underline until hover), `place` (a link on the spine), `pick` (a radio button with its picture),
`scene-float` (a small panel over the scene), `card`, `panel` (a card with padding), `well` (an inset group), `tag`,
`chip`, `verse-card`, `note-card`, `workspace-tab`, `section-label`, `page` (the column of every page but the
study). `StillBlock` with `scene-ground` and `still-label` draws a node outside the canvas, and
`StudyCard` a study in a list, with a folder that keeps its colour everywhere. Icons are lucide, 16px beside text (20px on the spine),
hidden from screen readers when the words are there.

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

Pages other than the study are one centred column of cards, up to 62rem wide.

From 900px the spine stands on the left with each place as an icon over its name, and the study fills the
rest of the window: the sheet with the scene, and a side panel of tabs, each an icon over a word. From
1240px the spine is wide enough for Bible search and the list of studies, which scrolls by itself. Sign out
is always at the foot of the spine. Below 900px the spine is a bar across the top with the places and Sign
out behind Menu, and everything stacks in one column.
Nothing scrolls sideways at 320px or at 200% text.

## Words

Plain and short. The user has "nodes", "relationships", "steps" and "studies"; "item", "edge" and "graph
snapshot" stay in the code. A button says what happens, and says the same word when it is done. Errors say
what was not done and what to do next.
