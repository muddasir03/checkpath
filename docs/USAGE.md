[← Back to the README](../README.md)

# Using Checkpath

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

Each run writes `report.html`, `result.json` and one screenshot per key press to `output/`.

| Result | Meaning | Exit code |
|---|---|---|
| `passed` | The journey reached the payment page | 0 |
| `blocked` | The shop stopped the customer | 1 |
| `error` | The tool failed. This says nothing about the shop | 2 |

The goal is to stop at payment. **Use only test shops that cannot take real orders.**

### Fix, retest and replay

When Checkpath knows a fix for the cause, it shows the code before and after, applies it
in the browser and runs the journey again. `passed` means the journey got past that step
with the fix in place.

| Cause | Suggested fix |
|---|---|
| A choice or button that only a mouse can use | A real radio button, checkbox or button inside it |
| A button with no name | An `aria-label` |

Checkpath cannot edit your source code. After you make the change there, check it with a
saved run. A replay uses no model and costs nothing:

```bash
npm run checkpath -- replay output/<earlier passed run>/result.json "http://localhost:5173/"
```

A replay needs the `result.json` of a run that passed.

### Let AI steer

For a shop without a written journey, let a model choose each step. It is given the page
as its accessibility tree and picks the next action from a fixed list. The keyboard code
carries it out.

**Free, on your own computer**, with [Ollama](https://ollama.com):

```bash
ollama pull qwen3:14b     # about 9 GB, once
ollama serve              # skip if Ollama is already running
npm run checkpath -- run "http://localhost:5173/" --ai local
```

Use `--model` to choose another Ollama model.

**Or with Claude Haiku 5.5**, using your own API key, billed to you:

```bash
cp .env.example .env      # then add your key
npm run checkpath -- run "http://localhost:5173/" --ai claude
```

- **Code fills the forms.** Fields it recognises on a checkout, and the box agreeing to
  terms, are filled by the tool itself, by keyboard. The model chooses everything else.
- **No guessing at nameless buttons.** A button without a name is not pressed.
- **The model never gives the verdict.** `blocked` needs proof: a real control the
  keyboard cannot reach, or an element only a mouse can use. If the model gets lost,
  the result is `error`.
- **Order checks.** Checkpath refuses labels such as “Complete checkout”, “Purchase” and
  “注文を確定する” before sending any keys. “Checkout” is still allowed. The same check
  applies to saved runs. Unfamiliar wording can slip through. Typed details are made up.
- **Limits.** A run stops after 30 actions, or about $0.10 with Claude. Change them
  with `--max-actions` and `--max-cost`.
- **Privacy.** A local model keeps page text on your computer. With Claude, the text of
  each page is sent to Anthropic. Screenshots are never sent.

### Safety

Checkpath opens only addresses on your own computer, and also refuses redirects and
links that lead elsewhere. For another website, add `--i-have-permission`, and only if
its owner has agreed in writing.
