# pi-lean-title

Auto-name Pi sessions: one small LLM call names the current session (and therefore
the terminal tab, which shows `π - <session name> - <folder>`) from the conversation
topic, instead of every tab just showing the folder name.

## Behavior

- **Off until you pick a model.** With no title model configured the extension is
  inert: no LLM calls, titles stay as-is.
- **Once per session, at a prompt-count trigger.** When a run settles and the
  session has reached the configured number of user prompts (default **3**,
  configurable **1–10**), the configured model gets the conversation transcript
  (User/Assistant text only, truncated) and replies with a short title.
- **Never overwrites.** If the session already has a name (e.g. you ran `/name`),
  nothing happens. A failed generation is reported once and not retried in that session.
- The name is set via `pi.setSessionName()`, so it also labels the session in
  `/resume` instead of the first message.

Cost: at most one small call per session (reasoning defaults to `off`, output
capped at 512 tokens), and only when a model is configured.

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
