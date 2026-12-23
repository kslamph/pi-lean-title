# pi-lean-title

Auto-name Pi sessions: one small LLM call names the current session (and therefore
the terminal tab, which shows `π - <session name> - <folder>`) from the conversation
topic, instead of every tab just showing the folder name.

## Behavior

- **Off until you pick a model.** With no title model configured the extension is
  inert: no LLM calls, titles stay as-is.
- **Once per session, at a prompt-count trigger.** When a run settles and the
  session has reached the configured number of user prompts (default **3**,
  configurable **1–10**), the configured model gets the current branch's
  conversation (User/Assistant text only, truncated; the first prompt is always
  kept) and replies with a short title in your language.
- **Doesn't block you.** The call runs in the background with a 30s timeout.
  Print mode waits for it, so the title is saved before pi exits.
- **Never overwrites.** If the session already has a name (e.g. you ran `/name`,
  even while the title was being generated), nothing happens.
- **One retry.** A failed generation is reported and tried once more after a
  later prompt.
- The name is set via `pi.setSessionName()`, so it also labels the session in
  `/resume` instead of the first message.

Cost: normally one small call per session, two if the first fails. Output is
capped at 512 tokens with reasoning `off` (the default), or 4096 for a model
that reasons. Nothing is called until a model is configured.

## Configure

Run **`/title`** to open the config TUI (same style as pi-lean-sub's
`/subagents-watchdog`): pick the title model from a searchable list of your
available models, set the prompt-count trigger, or generate a title right now.
`/title now` generates immediately from the conversation so far.

Or edit `~/.pi/agent/settings.json` directly:

```json
{
  "title": {
    "model": "cpa/muse-ember-1.1-free",
    "thinking": "off",
    "afterPrompts": 3
  }
}
```

- `model` — `provider/modelId` (a `:thinking` suffix like `:low` also works).
  Remove it (or pick “off” in the TUI) to disable the feature.
- `enabled` — set to `false` to turn titles off but keep the model; picking a
  model in the TUI turns them on again.
- `thinking` — reasoning level for the title call; unset means `off`.
- `afterPrompts` — generate on the Nth user prompt, 1–10, default 3.

## Install

```sh
pi install ~/piext/pi-title   # local path, loaded in place
# or, once published:
pi install npm:pi-lean-title
```

## Development

```sh
npm install
npm test          # node --test tests/*.test.ts
npm run typecheck
```
