# UI/UX reference: "Where We Live, and Where We Don't"

- **Status:** reference, not an approved design. Nothing here is a ticket until the owner approves a design that cites it.
- **For:** the project manager and the Design department (`docs/teams.md`).
- **Source:** <https://wherewelive.bogachev.fr/> by Alexander Bogachev (2026). The owner named it on 2026-12-17 as an example of an improved and efficient UI/UX for this project.
- **Use:** patterns only. Copy none of that site's code, text, data, figures or assets. Credit it as inspiration wherever a design or pull request draws on it.

## How this was studied

| Evidence | What it covers |
| --- | --- |
| The owner's phone screenshot of the world view (2026-12-17) | Phone layout, top bar, headline, callout, legend, bottom sheet |
| The page's own text and "About" section, fetched 2026-12-17 | Controls, interactions, legend rules, method, limits, credits |
| `src/App.tsx` and `src/components/*` at `c4f4454a` | The globe as it stands |

Not covered: the reference's live map was not driven. The browser used for this study has no WebGL 2, so the page showed only its fallback message. Motion, timing, and feel are therefore not assessed, and anything below about interaction comes from the page's own description. Check on a real phone before turning an item into a design.

## What makes the reference efficient

1. **It opens on a finding, not a title.** The first thing on the page is one sentence built around one large number that tells the reader what the map means. The map then proves the sentence.
2. **One secondary sentence, one switch.** Under the headline sits a single supporting fact and a single labelled switch that adds a human-scale comparison. Nothing else competes above the map.
3. **Modes are words.** The top bar is a scope selector, two view names and "About", all as text. The current view is underlined. No icon has to be decoded.
4. **The phone map carries three controls.** Zoom in, zoom out and one reading aid. Everything else lives in the top bar or the sheet.
5. **The reading unit is a named place.** The callout shows a place name, its population and density, and a ring and two short labels that split its land into shares. A reader gets an answer without knowing what a grid cell is.
6. **The legend shows the encoding itself.** A small sample of real columns sits beside the colour bands, with a few cut-off numbers joined to matching heights. Height and colour are read from one object, and the values follow the zoom.
7. **Detail waits in a bottom sheet titled with a question.** The collapsed sheet shows one line that names what is inside. The map keeps the screen until the reader asks for more.
8. **Reading happens under a fixed centre mark on touch.** The place under the cross is the one described, so a finger never covers what is being read.
9. **Method, limits and sources are on the page.** Definitions, known errors and every dataset with its licence are one tap away under "About".
10. **It fails in plain words.** Without WebGL 2 the page says what is missing and what to try. (Seen first-hand during this study.)

## The globe as it stands, against those patterns

| Pattern | Globe today | Gap |
| --- | --- | --- |
| Opens on a finding | `Header`: "World Population", total, "Kontur 2023" | A label and a source. No sentence says what the globe shows. `FirstRunCue` explains the encoding once, then is gone for good. |
| Modes as words | `Controls`: seven icon-only buttons in three groups | On a phone the rail sits mid-right with rotate, reset, night lights, share, zoom in, zoom out and help. Meaning depends on tooltips, which touch does not have. |
| Three controls on the phone map | Seven, plus search, header, legend, readout and credit | The phone view spends its edges on chrome. The first-run card has to dodge the rail. |
| Named place as reading unit | `InfoPanel`: people, density, cell size, lat/lng, H3 index | Engineering units. The H3 index is shown to every visitor. No place name unless the reader searched for one. |
| Legend shows the encoding | `Legend`: Inferno gradient bar, decade ticks, "log scale · height & color share it" | Accurate, but height is explained in words only. Nothing shows how tall a given density draws at this zoom. |
| Detail in a sheet | Bottom grid stacks readout, legend and credit on phones | Three panels share the bottom edge at once. There is no place for method or limits. |
| Centre-mark reading on touch | Pick on hover (pointer) or tap | A tap puts the finger over the cell being read. |
| Method and limits in the page | `docs/data.md` in the repo; one credit line in the UI | A visitor cannot learn the data's vintage, method or limits without leaving the site. |
| Plain failure message | Loader says "Starting the WebGL renderer" | No WebGL-unavailable message was found in `src/` (grep only; confirm before filing). |

What the globe already does that the reference shows no sign of, and should keep: deep links for any view, a full keyboard model with a shortcuts dialog, reduced-motion handling, a screen-reader summary of the encoding, search for any place on Earth, and detail down to 400 m.

## What to adopt, in order

Ordered by what a phone visitor gains first, then by cost. Items 1 to 5 are client-only. Each needs an approved design in `docs/designs/` before it becomes a ticket.

1. **Phone layout: one bottom sheet, a three-button rail.** Move the readout, the legend's detail, the secondary actions (rotate, reset, night lights, share, help) and the long credits into a collapsible sheet with a one-line title. Keep zoom in, zoom out and one more control on the map. The Kontur credit line stays visible outside the sheet (`CLAUDE.md`, Conventions). The factory design system already has `Sheet`, `Legend`, `MapControl` and `PlaceCard` components to build from. Closes most of the phone gap in one design.
2. **A headline finding in place of the title block.** One sentence, one number, derived from the shipped data and asserted by a test. The owner chooses the sentence. If the number needs a new field in `manifest.json`, that is a data-format change and falls under "Ask first".
3. **A readout in a visitor's terms.** Lead with density in words and a rounded figure. Put the H3 index and coordinates behind a disclosure. On touch, read the cell under a fixed centre mark instead of under the finger.
4. **A legend that shows height.** Draw two or three sample columns at the current height scale beside the ramp, so the "height and colour share one scale" rule is seen, not read. Inferno, `log1p` and the single density domain stay exactly as they are.
5. **"About this map" in the page.** Method, vintage, limits and sources from `docs/data.md`, in the sheet. Add a plain message for a browser with no WebGL 2 if the check above confirms none exists.
6. **Later, behind a data decision: named-place summaries.** A callout for a country or city (name, population, density, share of area that is inhabited) needs an administrative join in `pipeline/` and new shipped files. That changes a data format and adds a dataset with its own licence, so it is the owner's call.
7. **Later: a one-switch comparison and a few presets.** For example, compare the place under the mark with the world average, and offer a short list of starting points. Design after item 3 exists.

Suggested `design.` evals to go with item 1, so the change is measured: at 375 px wide, no control overlaps another panel, every control is at least 44 px, and the legend and credit line are both on screen with the sheet collapsed.

## What does not transfer

- **The light theme and single-hue blue ramp.** This project's dark globe, Inferno ramp and `log1p` encoding are invariants (`CLAUDE.md`). Take the layout patterns, leave the palette.
- **The "why is it empty" layers.** Land cover, aridity, climate and relief are a different thesis and a different data stack, and one of that site's listed sources is non-commercial only. This globe's subject is where people are, at 400 m.
- **A flat equal-area world view.** The globe is built on deck.gl `_GlobeView`, and its camera, culling and tier selection are written for it. A second projection is a new render path, not a toggle. The transferable part is naming view modes in words.
- **Country-by-country navigation as the main path.** The reference steps through about two hundred countries. The globe's strength is search and zoom to any place. Place summaries (item 6) can add to that, not replace it.
- **An isolated, slowly turning country view.** It depends on country geometry this project does not ship, and adds motion the reduced-motion work would have to cover.
- **Anything literal.** Wording, numbers, flags, colours, chart designs and data from that site are its author's. Do not reuse them.

## Questions for the owner

1. Is item 1 (the phone sheet and a three-button rail) the first design to draft? Yes or no.
2. What should the headline sentence say? Options to pick from or replace: the share of grid cells that hold half of all people; the share of land cells with anyone in them; the densest 400 m cell and where it is.
3. Are named-place summaries (item 6) worth a new dataset and a pipeline change? Yes, later, or no.
