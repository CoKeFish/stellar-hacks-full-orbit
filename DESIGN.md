---
name: Postpaid
description: Escrow released by signed email, presented as a postcard and a printed money order.
colors:
  blue: "#194fbf"
  deep: "#103d9b"
  sky: "#c7e6ff"
  stripe-blue: "#265dba"
  stripe-red: "#d9534e"
  ink: "#112b4a"
  body: "#344f6b"
  muted: "#566579"
  print: "#2459b0"
  rule: "#9dbbe3"
  tint: "#e6f0fb"
  line: "#c3cdd8"
  paper: "#fffefa"
  white: "#ffffff"
  success: "#116045"
  warning: "#9c440b"
  error: "#923125"
typography:
  display: {fontFamily: "Rokkitt, Rockwell, Georgia, serif", fontSize: "5.5rem", fontWeight: 600, lineHeight: 0.95, letterSpacing: "-.028em"}
  subject: {fontFamily: "Rokkitt, Rockwell, Georgia, serif", fontSize: "1.42rem", fontWeight: 600, lineHeight: 1.15, letterSpacing: "0"}
  title: {fontFamily: "Rokkitt, Rockwell, Georgia, serif", fontSize: "1.85rem", fontWeight: 600, lineHeight: 1.08, letterSpacing: "-.015em"}
  body: {fontFamily: "Familjen Grotesk, sans-serif", fontSize: "1rem", fontWeight: 400, lineHeight: 1.5}
  typed: {fontFamily: "Courier Prime, Courier New, monospace", fontSize: "1.06rem", fontWeight: 400, lineHeight: 1.4}
  action: {fontFamily: "Familjen Grotesk, sans-serif", fontSize: "1.02rem", fontWeight: 600, lineHeight: 1.5}
  link: {fontFamily: "Familjen Grotesk, sans-serif", fontSize: ".9rem", fontWeight: 600, lineHeight: 1.5}
rounded:
  paper: "14px"
  form: "6px"
  action: "6px"
  network: "32px"
spacing:
  icon: "8px"
  row: "12px"
  gutter: "16px"
  column: "20px"
components:
  postcard:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.paper}"
    padding: "42px 40px 36px"
  order-cell:
    backgroundColor: "{colors.white}"
    textColor: "{colors.ink}"
    typography: "{typography.typed}"
    padding: "9px 14px 8px"
  button-primary:
    backgroundColor: "{colors.blue}"
    textColor: "{colors.white}"
    typography: "{typography.action}"
    rounded: "{rounded.action}"
  button-primary-hover:
    backgroundColor: "{colors.deep}"
  button-link:
    textColor: "{colors.blue}"
    typography: "{typography.link}"
  network:
    rounded: "{rounded.network}"
    padding: "0 15px"
    textColor: "{colors.ink}"
  result:
    textColor: "{colors.success}"
    padding: "6px 0 18px"
  result-warning:
    textColor: "{colors.warning}"
  dialog:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.paper}"
    padding: "34px"
---

# Design System: Postpaid

## Overview

**Creative North Star: "Postal stationery in daylight"**

Clouds frame a postcard. Its left side holds the work and its right side the address: who approves, who gets paid and the one action. The blue and red edge, the perforated stamp and the wavy postmark identify it before the reader reaches the text.

Forms look like a postal money order: one printed frame with joined cells, small blue labels and answers in typewriter letters. What will happen also reads as one sentence that fills in as they write.

**Key Characteristics:**

- Navy slab headings against sky and paper.
- A postcard that uses the whole width on a computer and becomes a letter on a phone.
- A stamp for each paid milestone, and an empty dashed place for each one that waits.
- One full-width cobalt action at the foot of the address side.

## Colors

Cool blues carry the interface, with warmer accents in the stationery and status messages.

### Primary

- **Cobalt** (#194fbf) marks actions and example approvers. **Deep blue** (#103d9b) marks hover and keyboard focus.

### Secondary

- **Sky** (#c7e6ff) backs the cloud illustration. **Postal blue** (#265dba) and **postal red** (#d9534e) alternate along the top edge.
- **Green** (#116045) marks a completed check, **amber** (#9c440b) a warning and **brick** (#923125) a file error.

### Neutral

- **Print blue** (#2459b0) draws the frame and labels of forms, **rule** (#9dbbe3) their inner lines and **tint** (#e6f0fb) their headers.
- **Ink** (#112b4a) carries headings and sender names. **Slate** (#344f6b) carries explanations and **muted slate** (#566579) labels address fields.
- **Paper** (#fffefa) fills the letter and dialogs. **White** (#ffffff) sits on cobalt. **Mist** (#c3cdd8) draws dashed folds.

**The Status Rule.** Pair each check or warning icon with words that identify which step succeeded or failed.

## Typography

Rokkitt, a slab serif from the age of posters and post offices, carries the brand, headings, subjects and totals. Familjen Grotesk carries controls and explanations. Courier Prime marks what somebody typed or what a machine printed: answers, addresses and amounts in a list.

### Hierarchy

- **Display** opens the landing in 600, with a lighter 500 for “by email”. It scales to 3.5rem at 650px and 2.9rem at 370px.
- **Title** opens a section or a dialog. **Subject** names a milestone in a list.
- **Typed** never labels anything: labels are Familjen Grotesk in print blue.
- **Body** sets the reading rhythm. **Action** and **Link** distinguish the main step from supporting controls.

## Layout

Content runs to 1168px. The landing alternates two columns so that both sides carry content: text with an example beside it, never a narrow column in the middle.

App pages put a title over the postcard, which has a flexible work side and a 408px address side with a dashed fold between them. Below 940px they become one column: the amount, what to do now, and the facts at the end.

At 650px and below, use 20px page gutters and card insets, and one cell per line in forms. At 370px the gutters shrink to 16px. Let the page scroll on short screens.

## Elevation & Depth

### Shadow Vocabulary

The postcard casts a diffuse blue shadow with a tighter edge (0 18px 45px -12px #2c5c913d, 0 4px 9px #2b518b12). The action (0 2px 4px #143d8421) sits closer to the surface. Dialogs cast a wider shadow (0 16px 55px #042a5340) over a navy scrim.

## Shapes

Round the paper corners and follow their curve with the 7px diagonal stripe. A dashed 1px fold separates the two sides. Tilt the perforated stamp 8° and overlap it with the postmark.

## Components

- **Postcard.** Keep the stamp on the address side, beside the approver or the total. Pair the striped redaction with “Private”.
- **Money order.** Join the cells in one frame. Highlight the whole cell on focus, and tint it red with the reason below its row when something is wrong.
- **Agreement.** One sentence in the display face says what will happen. Blanks show what is missing.
- **Path.** Every page of an escrow is a list of numbered steps. All the titles show, only the current step opens, and it has one main button. Finished steps turn green and keep one line, with a way to change them. Round numbers are steps; places for stamps are milestones.
- **Form.** One question per step, with a bar of three parts on top. Finished parts are links back. The agreement fills in beside it.
- **Milestones.** Each has a place for its stamp, its state in words and its amount. The list only shows when there is more than one.
- **Seal.** A tilted double frame says whether the signature of the sender was checked. Warnings stay straight, to be read.
- **Animated example.** Five scenes in the letter of the landing. Each part rests in its last state and only arrives with a movement, so without motion the scenes are still pictures. The bar of a step tells when it ends. It can be paused and waits until it is in view.
- **Demo bar.** Flat navy with amber, above the header and outside the stationery, so nobody takes it for the service. Every simulated control lives there, one at a time.
- **Examples.** Call them examples, and mix industries. The rest of the page explains escrow without assuming a use case.
- **Email control.** A dashed control opens or receives an email file. Give the reason next to it when an email cannot be used.
- **Steps.** Number the pending ones, spin the current one and check the finished ones in green. Only the download shows a bar.
- **Actions.** The main button darkens on hover and press. While disabled it shows a spinner and the current step. Its minimum height falls from 54px to 50px on phones. Supporting links underline on hover.
- **Navigation.** The amber tag of the test network stays beside the name on every page and size, and opens what it means. Help and the wallet sit on the right, as icons on phones. The language is in the footer.
- **Results.** Place status above the next action. A matching receipt reveals the transaction link. A warning offers a retry.
- **Dialogs.** Limit the sheet to 540px wide and 88svh tall. Keep the circular close control at the upper right. Show file errors below the chooser.

## Do's and Don'ts

### Do:

- **Do** keep the date intact when the signed subject wraps.
- **Do** give keyboard focus a 3px deep blue outline with a 4px offset.

### Don't:

- **Don't** imply network confirmation when only the local proof has passed.
- **Don't** animate anything when reduced motion is requested.
- **Don't** open help before it is needed, or say the same thing twice.
- **Don't** move a button while someone is about to press it: keep the place of the messages above it.
