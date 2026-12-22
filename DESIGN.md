---
name: We Regret
description: Conditional payments with signed email, presented on a sheet of stationery.
colors:
  blue: "#194fbf"
  deep: "#103d9b"
  sky: "#c7e6ff"
  stripe-blue: "#265dba"
  stripe-red: "#d9534e"
  ink: "#112b4a"
  body: "#344f6b"
  muted: "#566579"
  line: "#ced6df"
  paper: "#fffefa"
  white: "#ffffff"
  success: "#116045"
  warning: "#9c440b"
  error: "#923125"
typography:
  display: {fontFamily: "Source Serif 4, Georgia, serif", fontSize: "4.25rem", fontWeight: 550, lineHeight: 1.1, letterSpacing: "-.032em"}
  subject: {fontFamily: "Source Serif 4, Georgia, serif", fontSize: "1.8rem", fontWeight: 550, lineHeight: 1.19, letterSpacing: "-.025em"}
  title: {fontFamily: "Source Serif 4, Georgia, serif", fontSize: "2rem", fontWeight: 550, lineHeight: 1.18, letterSpacing: "-.025em"}
  body: {fontFamily: "Public Sans, sans-serif", fontSize: "1rem", fontWeight: 400, lineHeight: 1.5}
  action: {fontFamily: "Public Sans, sans-serif", fontSize: "1.02rem", fontWeight: 600, lineHeight: 1.5}
  link: {fontFamily: "Public Sans, sans-serif", fontSize: ".9rem", fontWeight: 550, lineHeight: 1.5}
rounded:
  paper: "16px"
  action: "10px"
  network: "32px"
spacing:
  icon: "8px"
  row: "12px"
  gutter: "16px"
  column: "20px"
components:
  letter:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.paper}"
    padding: "38px 36px 30px"
  button-primary:
    backgroundColor: "{colors.blue}"
    textColor: "{colors.white}"
    typography: "{typography.action}"
    rounded: "{rounded.action}"
    width: "100%"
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
    padding: "32px"
---

# Design System: We Regret

## Overview

**Creative North Star: "Postal stationery in daylight"**

Clouds frame one warm sheet of paper. The blue and red edge, perforated stamp and wavy postmark identify the letter before the reader reaches the subject.

The subject and sender carry the evidence. Keep the controls close to them so a reader can compare the signed words with the result in place.

**Key Characteristics:**

- Navy serif headings against sky and paper.
- One envelope stamp for all payment rules.
- One full-width cobalt action at the foot of the letter.

## Colors

Cool blues carry the interface, with warmer accents in the stationery and status messages.

### Primary

- **Cobalt** (#194fbf) marks actions and example senders. **Deep blue** (#103d9b) marks hover and keyboard focus.

### Secondary

- **Sky** (#c7e6ff) backs the cloud illustration. **Postal blue** (#265dba) and **postal red** (#d9534e) alternate along the top edge.
- **Green** (#116045) marks a completed check, **amber** (#9c440b) a warning and **brick** (#923125) a file error.

### Neutral

- **Ink** (#112b4a) carries headings and sender names. **Slate** (#344f6b) carries explanations and **muted slate** (#566579) labels address fields.
- **Paper** (#fffefa) fills the letter and dialogs. **White** (#ffffff) sits on cobalt. **Mist** (#ced6df) divides fields.

**The Status Rule.** Pair each check or warning icon with words that identify which step succeeded or failed.

## Typography

Source Serif 4 (Georgia, serif) gives the brand, headline, subject and dialog titles their print character. Public Sans (sans-serif) carries the controls and supporting text. Use tabular figures and reserve monospace for raw headers.

### Hierarchy

- **Display** uses a medium face with a lighter italic emphasis (500). It scales to 2.6rem at 480px and 2rem at 370px.
- **Subject** balances lines within 17em. **Title** opens a dialog.
- **Body** sets the reading rhythm. The sender stands out at 1.08rem and weight 650. **Action** and **Link** distinguish the main step from supporting controls.

## Layout

Center a 800px main column under the wider masthead (90%, up to 1320px). Keep the letter left-aligned inside its own 610px limit. Address labels and values use two columns with a 20px gap and 130px reserved for postage.

At 650px and below, use 16px outer gutters, 22px letter insets and 75px for postage. At 370px those insets shrink to 17px and postage gets 50px. Compress vertical gaps on short screens and allow the page to scroll.

## Elevation & Depth

### Shadow Vocabulary

The letter casts a diffuse blue shadow with a tighter edge (0 18px 45px -12px #2c5c913d, 0 4px 9px #2b518b12). The action (0 2px 4px #143d8421) sits closer to the surface. Dialogs cast a wider shadow (0 16px 55px #042a5340) over a navy scrim.

## Shapes

Round the paper corners and follow their curve with the 7px diagonal stripe. A dashed 1px rule separates the addresses from the subject. Tilt the perforated stamp 8° and overlap it with the postmark.

## Components

- **Letter.** Keep the stamp beside the sender. Pair the striped redaction with a lock and “Private”. Keep the original email accessible after verification.
- **Examples.** Keep example senders in the picker. The main screen explains payment conditions without assuming a specific use case.
- **Email control.** A dashed control opens or receives an email file. Give the reason next to it when an email cannot be used.
- **Forms.** Serif questions divide the sheet, with labels above 48px fields. Close with one sentence that says what will happen, then the action with its amount.
- **Steps.** Number the pending ones, spin the current one and check the finished ones in green. Only the download shows a bar.
- **Actions.** The main button darkens on hover and press. While disabled it shows a spinner and the current step. Its minimum height falls from 54px to 50px on phones. Supporting links underline on hover.
- **Navigation.** Place help beside the translucent network link. The link brightens on hover and disappears at 480px, leaving the footer contract link available.
- **Results.** Place status above the next action. A matching receipt reveals the transaction link. A warning offers a retry.
- **Dialogs.** Limit the sheet to 500px wide and 88svh tall. Keep the circular close control at the upper right. Show file errors below the chooser.

## Do's and Don'ts

### Do:

- **Do** keep the date intact when the signed subject wraps.
- **Do** give keyboard focus a 3px deep blue outline with a 4px offset.

### Don't:

- **Don't** imply network confirmation when only the local proof has passed.
- **Don't** animate the spinner or success mark when reduced motion is requested.
