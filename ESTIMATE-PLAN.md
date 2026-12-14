# Estimate feature — plan

Our own working notes for the estimate (pricing) feature Eddie asked for.
Built one task at a time; each task is checked by Usman before the next.

**Source:** Eddie's document *"Claude Estimation App Prompt — Construction
Scope & Pricing Rules"* (in this folder), plus his answers to our questions
(Dec 2026).

---

## What Eddie wants, in one paragraph

A price estimate for each **room**, built from a list of work items. Every
line is **quantity × price per quantity**, starts with a default, and can be
changed. Quantities the app already knows from the **Measure tab** fill in by
themselves. He can add his own lines. Each room shows its total, and the job
shows every room's total plus one combined total. For now it is only for
him; later it becomes a quote for the customer.

---

## His answers

| Question | Answer |
|---|---|
| Per job or per room? | **Per room.** |
| How is each item counted? | Every line is **quantity × price per quantity**. |
| Cabinets | Two lines: **materials** and **installation**, each as **linear feet × price per linear foot**. |
| Fill quantities from measurements? | **Yes.** Painting = room sq ft, casing = windows and doors, lighting by type. He can still change them. |
| Lighting | **Recessed, Pendant, Under-cabinet** each their own line. **Overhead, Range hood, Exhaust fan** also their own lines. |
| Job total | **Yes**: each room's total, plus one combined total for the job. |
| Items with no price in his document | **Start at $0**; he types the price as he goes. |
| His own extra items | **Yes**, he can add lines. |
| Who sees prices | **Admins and workers.** |
| Tax, markup, discount | **None.** Plain total. |
| Customer quote | **Not now.** Later the estimate should convert into a quote. |
| Countertops | **Not included at all.** |

---

## The line items

Defaults from his document. Everything without a price starts at **$0**.

| Line | Unit | Default price | Quantity filled from |
|---|---|---|---|
| Appliance hookups | flat | $600 | 1 |
| Plumbing hookups | flat | $500 | 1 |
| Recessed lighting | per fixture | $150 | Lighting: Recessed quantity |
| Pendant lighting | per fixture | $150 | Lighting: Pendant quantity |
| Under-cabinet lighting | per fixture | $150 | Lighting: Under Cabinet quantity |
| Overhead lighting | per fixture | $150 | Lighting: Overhead quantity |
| Range hood | per fixture | $150 | Lighting: Range Hood quantity |
| Exhaust fan | per fixture | $150 | Lighting: Exhaust Fan quantity |
| Backsplash installation | flat | $1,200 | 1 |
| Painting | per sq ft | $5.00 | Room Size (floor sq ft) |
| Window & door casing | per opening | $150 | Openings on the room's walls: windows + doors |
| Framing | flat | $0 | — |
| General carpentry | flat | $0 | — |
| Cabinet materials | per linear ft | $0 | — |
| Cabinet installation | per linear ft | $0 | — |
| Room trim | quantity | $0 | — |
| Demolition | quantity | $0 | — |
| Drywall | quantity | $0 | — |
| Flooring | quantity | $0 | — |
| Electrical work | quantity | $0 | — |
| Plumbing (rough-in / general) | quantity | $0 | — |
| Structural beams | quantity | $0 | — |
| *His own lines* | his choice | his choice | — |

**Assumption to confirm when we build it:** the $150 default applies to every
lighting line, including range hood and exhaust fan.

---

## How it will work (the build)

- **Where:** a new **Estimate** section on each **room** in the Measure tab,
  in the same style as Room Size and Room Notes. The job's **Overview** gets
  an **Estimate** summary: each room's total and the combined total.
- **Where the data lives:** each room's estimate is saved **on the room
  record in GoHighLevel**, in **one new field** (one line per item), the same
  way Room Size and Cabinet Doors are stored. Nothing else in GoHighLevel
  changes.
- **Auto-fill:** quantities the app knows are filled in from the measurements.
  Once Eddie changes a quantity by hand, his number is kept.
- **Totals:** recalculate the moment a quantity or price changes.
- **Live data:** nothing existing is changed. The estimate is a new field
  only; measurements are read, never written.

---

## Tasks, in order

Each one is explained first, built, then checked by Usman before the next.

1. **Set up the field in GoHighLevel** (Usman, with steps from me): one new
   multi-line field on the **Room** object to hold the estimate.
2. **Room estimate:** the line list with defaults, quantity × price, editable,
   add his own lines, the room total, and Save.
3. **Auto-fill from measurements:** painting from room sq ft, casing from the
   windows and doors, and each lighting line from its fixture count.
4. **Job total:** on the job's Overview, each room's total and the combined
   total.
5. **Later:** convert the estimate into a quote for the customer. *(He said
   not now.)*

---

## Separate request: wall pieces

Eddie wants the wall **Pieces** to work exactly as they do now, but sit **in
the same accordion as the wall measurement**. The code already puts them in
the Wall Info section (after Soffit, before Notes), but he says he does not
see them there. **To discuss with him before changing anything.**
