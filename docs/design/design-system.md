# Design system

The look of every page: a warm paper workbench with illustrated, isometric objects on it. The study
screen's design and its reasons are in `docs/superpowers/specs/2026-12-28-study-scene-design.md`. The
values themselves live in `apps/web/src/app/globals.css` (`@theme`); this page says how to use them.

## Principles

1. **The study is the illustration.** Pictures show real items, never decoration. Everything around the
   scene stays quiet. Outside a study a block stands for the reader's own item (Home's last passage,
   question and conclusion; what New study will open with), for the place it leads to, or on the sign-in
   page for the steps of a study. An item that does not exist yet is faint and says so.
2. **Ink outlines what you can press.** Buttons have an ink outline and a hard ink shadow that collapses
   when pressed. Plain cards have a thin line and a soft shadow.
3. **Leaf means "this one".** The primary action and the current thing are leaf green under ink text. There
   is one primary action per panel.
4. **Colour never speaks alone.** Every type, status and relationship is also written in words.
5. **Scripture looks like Scripture.** Only verbatim text from the corpus is set in Literata, on its own
   paper, with its attribution beside it. The reader's own words sit on lilac.

## Colour

| Token                                 | Use                                                        |
| ------------------------------------- | ---------------------------------------------------------- |
| `canvas`, `sheet`, `surface`, `raise` | page, centre sheet, cards, buttons and fields              |
| `line`, `line-strong`                 | separators (decorative), control edges (at least 3:1)      |
| `ink`, `muted`                        | text and outlines, secondary text                          |
| `leaf`, `leaf-light`, `accent`        | primary action and current thing, passed steps, their text |
| `danger`, `danger-soft`               | errors, deleting, and relationships that disagree          |
| `focus`                               | the focus ring, 3px, nothing else                          |
| `verse`, `note`                       | Scripture's paper, the reader's own words                  |
| `node-<type>`, `node-<type>-soft`     | an item type in lists and tags, beside its icon and name   |

Text keeps 4.5:1 on whatever is behind it, and control edges 3:1. `contrast-tokens.test.ts` checks the
pairs in use; a new pair is added there.

## Type

JetBrains Mono for the interface: 14px body, 13px supporting text, 20px panel headings, 24 to 30px page
titles at weight 800. No all-caps labels. Literata only for Scripture, from 17px.

## Building blocks (classes in `globals.css`)

`btn` (`btn-sm`, `btn-primary`), `card`, `panel` (a card with padding), `well` (an inset group), `tag`,
`chip`, `verse-card`, `note-card`, `workspace-tab`, `section-label`, `page` (the column of every page but the
study). `StillBlock` with `scene-ground` and `still-label` draws an item outside the canvas, and
`StudyCard` a study in a list, with a folder that keeps its colour everywhere. Icons are lucide, 16px beside text,
hidden from screen readers when the words are there.

## The scene

- `apps/web/src/lib/scene.ts` holds the geometry: the block, the angled grid (130 by 75) and how a wire runs.
  `apps/web/src/lib/graph-view.ts` places new items. Both are plain functions with unit tests.
- Pictures are 3D models made from code in `scripts/scene-art` and rendered to `apps/web/public/scene`, so
  they are ours and all lit the same way. To add one, add a model, run `node scripts/scene-art/render.mjs`,
  and add its name to `NODE_PICTURES` with a migration for the CHECK.
- An item's label is always in front of the picture below it.
- Item types differ by block colour, block height, picture and written name.

## Motion

Motion shows what changed: a new block drops in, dots run along the selected item's wires twice, the camera
glides to the chosen step. Nothing loops. With reduced motion the camera jumps and nothing else moves.

## Layout

Pages other than the study are one centred column of cards, up to 62rem wide.

From 900px the study fills the window: the sheet with the scene, and a side panel of tabs. From 1240px the
list of studies stands on the left. Below 900px everything stacks in one column and the places move behind
Menu. Nothing scrolls sideways at 320px or at 200% text.

## Words

Plain and short. The user has "items", "relationships", "steps" and "studies"; "node", "edge" and "graph
snapshot" stay in the code. A button says what happens, and says the same word when it is done. Errors say
what was not done and what to do next.
