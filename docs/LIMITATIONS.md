[← Back to the README](../README.md)

# Limitations

A result describes one keyboard path through one shop. It is a finding to check, not a
certificate.

**What it does not test**

- It is not a screen reader. It does not check what is announced, whether error messages are
  read out, reading order, visible focus, contrast, zoom or image descriptions.
- Only one purchase path, up to payment. The card form and placing the order are not tested.
- Only Chromium, at one desktop window size. No phones or touch.
- It does not sign in, solve CAPTCHAs or get past bot protection.

**Where it can fail**

- Controls inside embedded frames, such as many card and address widgets, and inside closed
  web components cannot be read. Looking for one ends in `error`. ([#4](https://github.com/muddasir03/checkpath/issues/4))
- Checkpath tries arrow keys in menus, menu bars, toolbars and tab lists that move focus
  between items using `tabindex="0"` and `tabindex="-1"` (roving tabindex). If it sees a
  matching item but cannot reach it with arrows, it keeps tabbing for another match.
  If none is reached, the result is `error`. Widgets that keep focus on a container
  (`aria-activedescendant`) or use custom navigation keys are not supported. ([#5](https://github.com/muddasir03/checkpath/issues/5))
- A mouse-only element is found only if it shows the wanted text and has its own mouse
  listener. A click handled by a parent element is not traced.
- A custom radio group whose choices cannot be read is walked through, which selects them.
- A button with no name is reported only if it is the only one on the page and naming it
  lets the journey get further. This is not tried on other websites.
- On a one-page checkout, it does not check for missing required fields inside web components. ([#6](https://github.com/muddasir03/checkpath/issues/6))
- Only standard drop-down lists can be chosen from. Custom-built ones end in `error`. ([#7](https://github.com/muddasir03/checkpath/issues/7))
- With the model, form fields and radio buttons that have no name are missed (`error`). ([#3](https://github.com/muddasir03/checkpath/issues/3))
- The element responsible is named for only about half of the planted faults. ([#8](https://github.com/muddasir03/checkpath/issues/8))
- A suggested fix is a patch tried in the browser, not a change to your source code. A
  passing retest does not mean it is the best fix. There is no fix for a keyboard trap.
- The guard that keeps the tool on your computer covers the pages it visits. Images and
  scripts on those pages can still come from elsewhere.

**Language and test details**

- Form fields and payment pages still rely on English wording. The order check also recognises
  some Spanish, Portuguese, French, German, Italian, Japanese, Chinese and Korean labels.
  It checks the accessible name, so it can miss an unfamiliar label or refuse a harmless one.
  **Use only test shops that cannot take real orders.** ([#1](https://github.com/muddasir03/checkpath/issues/1))
- One set of made-up details, with a United States address.

**The AI model**

- The written journey works only on the demo shop. Any other shop needs a model.
- A small local model can get lost, and another model or shop may give other results.
- Claude Haiku 5.5 has not been measured.

**How far it has been proven**

- The demo shop is small and our own. One outside shop has been tried, on one path, in
  development mode, after its test setup was corrected.
- No blind person has tested the tool or its report yet. ([#9](https://github.com/muddasir03/checkpath/issues/9))
