# Checkpath

![Checkpath: can a blind customer finish your checkout? The problem: one control that only works with a mouse stops a blind customer from buying, while the shop looks fine to everyone else. How we solve it: try to buy something using only the keyboard; name the step, and where possible the element, that blocks it; suggest a fix, apply it in the browser and test again.](docs/banner.png)

**[Live page](https://muddasir03.github.io/checkpath/)** ·
**[Case study](https://muddasir03.github.io/checkpath/case-study.html)** ·
**[The story](https://muddasir03.github.io/checkpath/story.html)** ·
**[Sample report](https://muddasir03.github.io/checkpath/report/report.html)** ·
**[Contribute](#contributing)** ·
**[Limitations](#limitations)**

Many blind people shop with a **screen reader** and a keyboard. If a control only works with a
mouse, they cannot buy. Checkpath tries to buy something using only the keyboard, names what
stops it, and tests a fix.

[![CI](https://github.com/muddasir03/checkpath/actions/workflows/ci.yml/badge.svg)](https://github.com/muddasir03/checkpath/actions/workflows/ci.yml)

![With a mouse the customer reaches payment. With a keyboard, Tab skips both delivery options, so a blind customer cannot pay. Checkpath names the element, suggests a fix and shows that the journey then passes.](docs/overview.png)

## Quick start

Needs Node 24 or newer.

```bash
git clone https://github.com/muddasir03/checkpath.git
cd checkpath
npm ci
npx --no playwright install chromium
npm run shop                                   # leave running
```

In a second terminal:

```bash
npm run checkpath -- run "http://localhost:5173/"                  # passed
npm run checkpath -- run "http://localhost:5173/?fault=delivery"   # blocked
```

Each run gives `passed`, `blocked` (the shop stopped the customer) or `error` (the tool failed,
which says nothing about the shop), with a report and a screenshot of every key press. **Use only test
shops that cannot take real orders.** See [the guide](docs/USAGE.md) for AI models, replay and safety.

## Results

With a small local model on the demo shop: **8 of 10** planted faults found, **no** false
alarms, and the correct shop passed **10 of 10** times. It has also completed the checkout of
one open-source shop. [Full results](docs/RESULTS.md) · [How it works](docs/HOW-IT-WORKS.md)

## Limitations

A pass does **not** mean a site is accessible or legally compliant. The most serious limits:

- Checkpath refuses common order and payment labels in several languages, but can miss
  unfamiliar wording ([#1](https://github.com/muddasir03/checkpath/issues/1)).
- Arrow keys are tried in common menus, toolbars and tab lists. Other widgets that need them,
  such as custom ones, can still cause a false `blocked`.
- Embedded frames, such as many card widgets, cannot be read.
- It is not a screen reader, and no blind person has tested it yet.

[All limitations](docs/LIMITATIONS.md) · [Open issues](https://github.com/muddasir03/checkpath/issues)

## Contributing

**You are welcome here**, whether you write code, test shops or use a screen reader. Start with a
[good first issue](https://github.com/muddasir03/checkpath/contribute) or read
[CONTRIBUTING.md](CONTRIBUTING.md). Every pull request is reviewed by the maintainer before it
can be merged.

## License

[MIT](LICENSE)
