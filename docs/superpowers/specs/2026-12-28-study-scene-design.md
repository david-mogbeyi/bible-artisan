# Study scene: the redesign

Date: 2026-12-28. Visual reference: the approved mockup (https://claude.ai/artifact/VB9yfmpKGcfdk2Z9CKr6GN).

## Why

The owner found the first interface "so disappointing": small text cards on a grey canvas, with every
other tool stacked down one long page. The look they asked for is that of designedtoscale.app: a warm,
illustrated, isometric scene you move through step by step. They approved a clickable mockup of the study
screen and asked for the real thing, on their real data, and then for the rest of the app to match.

A study should read as a story you can look at: where it began, what you asked, what you read, what you
concluded, and what changed your mind.

## Goals

1. The study screen is the mockup, with real data: an illustrated scene, a numbered path, and a side panel
   that explains the current step.
2. A chapter can be read inside the study, beside the scene, without leaving it.
3. Home, the studies list, the Bible page, sign-in, settings and new study share the same look.

## Not goals

- No change to what a study contains, to how it is saved, or to the AI rules.
- No drawn illustration per passage. Pictures come from a small built-in set.
- No dark theme.

## What would make this a failure

- Losing a layout, a note or an edit because of the new look.
- A pretty scene that is slower or harder to work in than the old one.
- Anything that used to be reachable (notes, AI suggestions, exports, List View, undo, branches, limits)
  becoming unreachable, or reachable only with a mouse.

## Approaches

1. **Rebuild the study screen on the existing canvas engine and data (chosen).** React Flow keeps panning,
   zooming, selection, keyboard movement, saving and conflict handling. Only how a node and a wire are
   drawn, where new nodes go, and the page around the canvas change. Lowest risk to stored work.
2. **A new scene engine (SVG or WebGL) beside the old canvas.** Full control of the drawing, but the saving,
   undo, keyboard and accessibility work would be written and tested a second time.
3. **A read-only "story view" added next to the old page.** Quickest, but the place where the work happens
   would still look like the old one, which was the complaint.

The owner picked option 1 because it gives the mockup's look without putting stored studies at risk.

## The design

### Look

| Token                        | Value                                   | Use                                      |
| ---------------------------- | --------------------------------------- | ---------------------------------------- |
| paper / sheet / card / raise | `#f3eadd` `#f9f2e8` `#f8f1e6` `#fdf9f3` | page, centre sheet, cards, buttons       |
| line / line strong           | `#ddd3c5` / `#857a6c`                   | separators / control edges (3:1)         |
| ink / soft                   | `#1d1b18` / `#5c564e`                   | text and outlines / secondary text       |
| leaf                         | `#cfe3b2`                               | the primary action and the current thing |
| clay                         | `#a83c28`                               | "challenges" and danger                  |
| focus                        | `#2f6fb3`                               | the focus ring                           |

Interface type is JetBrains Mono. Scripture, and only Scripture, is Literata. Buttons have an ink outline
and a hard ink shadow that collapses when pressed. The full token list is `docs/design/design-system.md`.

### The scene

- Each item is an isometric block with a picture standing on it and its label underneath. The six types
  differ by block colour, block height, picture and, always, by name in words.

  | Type        | Block       | Picture                    |
  | ----------- | ----------- | -------------------------- |
  | Scripture   | gold        | open book (can be swapped) |
  | Question    | sky         | lantern                    |
  | Observation | teal        | magnifying glass           |
  | Thought     | lilac       | ink pot and quill          |
  | Conclusion  | green, tall | cairn                      |
  | Source      | stone       | stack of books             |

- Wires run along the two isometric axes, turning a corner when they must. "Challenges" is a dashed clay
  wire. Every wire says its relationship in words.
- The scene sits on an angled grid. A dragged or arrow-moved block snaps to it.
- New items are placed automatically beside the thing they connect to, else next along the path.
- **Old layouts are never rewritten.** Blocks are taller than the old cards, so the scene draws stored
  vertical positions at twice the distance and halves them again when saving. An old layout opens as the
  owner left it, only roomier. If it sits off the angled grid, the scene offers **Tidy up**, which shows the
  result first, saves only on Apply, and can be undone.
- After the first move, the places the scene chose itself are kept too (never over one saved elsewhere), so the
  next visit doesn't place the others anew.
- A study with more than 40 items opens on its main question and what is within two links of it, with
  "Show all" beside it, unless fewer than five items are that close.
- A Scripture item's picture can be changed on its step. The choice is presentation, like a position:
  stored per node, checked against the view revision, and it never marks the study's content as changed.

### Steps

- A step is a recorded event that changed what the scene shows: an item was added, or a conclusion was
  revised, challenged, established or abandoned. Links made after a step and before the next one are listed
  under it as "What changed". Nothing is inferred; the text is the thread's own wording.
- The path lists the steps in order. Choosing one selects its item and moves the camera to it. The whole
  scene stays in view, so choosing a step never hides work.
- **Play my study** is the one mode that hides things: it rebuilds the scene from the first step, one step at
  a time, and says so with a "Show everything" button. It waits on each step: Back and Forward beside the scene,
  the left and right arrow keys, the step panel's Back and Next, and the path all move it, and nodes from later
  steps stay hidden. "Auto-play" moves it on by itself and stops at the last step. Only "Show everything", Escape
  or picking a node elsewhere ends it.
- With reduced motion, the camera jumps and nothing drops in or flows.

### The side panel

Tabs, all always mounted so unsaved work survives switching: **Step**, **Read**, **Notes**, **Items**,
**Summary**, **Thread**, **Study**.

- Step (default): step number, type, the item, its verse with your highlights marked, your note, the earlier
  version of a conclusion, what changed, Back and Next, then "Ask a new question" and the list of your
  questions with their status in words.
- Read: the chapter reader inside the study.
- Items: the full list of items and the editing detail that already exists. Notes, Summary (with AI
  suggestions), Thread and Study (details, export, archive) are the existing panels.

### Small screens

One column: scene, path, side panel. The scene shows the current block large and does not trap scrolling.
Moving blocks still needs 900px. List View is one press away.

### Data

- `study_node_picture (study_id, owner_id, node_id, picture)`: composite foreign key to the node, a CHECK on
  the picture name. Written by `PUT /v1/studies/:id/nodes/:nodeId/picture` against the view revision, with an
  internal `node_picture_saved` event in the same transaction.
- A `path` filter on the existing thread endpoint returns only events that make steps, so the path does not
  page through every visit.

## Rules this must keep

AGENTS.md rules 1 to 11. In particular: 404 for another owner's study, the picture change and its event in
one transaction, Scripture only from the corpus with its attribution beside it, no private text in logs or
URLs, and a keyboard or List View route for everything on the canvas.

## Order of work

1. Study screen, including the new look, pictures and steps.
2. Reading inside the study.
3. The remaining pages.

Each lands as its own pull request after tests, a check in a real browser at desktop and phone sizes, and a
review.
