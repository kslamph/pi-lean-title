import type { Model } from "@earendil-works/pi-ai";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { getAgentDir, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth, type Component, type TUI } from "@earendil-works/pi-tui";
import { AFTER_PROMPTS_MAX, AFTER_PROMPTS_MIN, loadTitleConfig, saveTitleConfig } from "./config.ts";
import { resolveTitleModel } from "./title.ts";
import type { ThinkingLevel, TitleConfig } from "./types.ts";

const BORDER_COLOR = "\x1b[38;2;122;162;247m";
const RESET = "\x1b[0m";

const OVERLAY_OPTIONS = {
	overlay: true,
	overlayOptions: {
		anchor: "bottom-center",
		width: "80%",
		minWidth: 56,
		maxHeight: "65%",
		margin: { bottom: 1, left: 1, right: 1 },
	},
} as const;

function padRight(text: string, width: number): string {
	return text + " ".repeat(Math.max(0, width - visibleWidth(text)));
}

function border(text: string): string {
	return `${BORDER_COLOR}${text}${RESET}`;
}

export function filterPickerItems(items: readonly string[], query: string): string[] {
	const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
	if (tokens.length === 0) return [...items];
	return items.filter((item) => {
		const lower = item.toLowerCase();
		return tokens.every((tok) => lower.includes(tok));
	});
}

/** Candidate chat models for the picker: scoped models, else available, else the full catalogue. */
export function resolveCandidateModels(ctx: Pick<ExtensionContext, "modelRegistry" | "scopedModels">): string[] {
	const scoped = (ctx.scopedModels ?? [])
		.map((s) => s.model)
		.filter((m) => m && "maxTokens" in m);
	const available =
		scoped.length > 0
			? scoped
			: (ctx.modelRegistry.getAvailable?.() ?? []).filter((m) => "maxTokens" in m);
	const source = available.length > 0 ? available : ctx.modelRegistry.getAll().filter((m) => "maxTokens" in m);
	return [...new Set(source.map((m) => `${m.provider}/${m.id}`))].sort();
}

/** Thinking levels a model accepts; delegates to pi's own model capability logic. */
export function supportedThinkingLevels(model: Model<any> | undefined): ThinkingLevel[] {
	if (!model) return ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
	return getSupportedThinkingLevels(model);
}

class SearchablePicker implements Component {
	private readonly tui: TUI;
	private readonly theme: Theme;
	private readonly title: string;
	private readonly items: readonly string[];
	private readonly done: (value: string | undefined) => void;
	private query = "";
	private selectedIdx = 0;

	constructor(
		tui: TUI,
		theme: Theme,
		title: string,
		items: readonly string[],
		done: (value: string | undefined) => void,
	) {
		this.tui = tui;
		this.theme = theme;
		this.title = title;
		this.items = items;
		this.done = done;
	}

	invalidate(): void {}

	handleInput(data: string): void {
		if (matchesKey(data, "escape")) {
			this.done(undefined);
			return;
		}
		const filtered = filterPickerItems(this.items, this.query);
		if (matchesKey(data, "enter")) {
			this.done(filtered[this.selectedIdx]);
			return;
		}
		if (matchesKey(data, "up") || matchesKey(data, "ctrl+p")) {
			if (filtered.length > 0) this.selectedIdx = (this.selectedIdx - 1 + filtered.length) % filtered.length;
			this.tui.requestRender();
			return;
		}
		if (matchesKey(data, "down") || matchesKey(data, "ctrl+n")) {
			if (filtered.length > 0) this.selectedIdx = (this.selectedIdx + 1) % filtered.length;
			this.tui.requestRender();
			return;
		}
		if (matchesKey(data, "backspace")) {
			this.query = this.query.slice(0, -1);
			this.selectedIdx = 0;
			this.tui.requestRender();
			return;
		}
		if (matchesKey(data, "ctrl+u")) {
			this.query = "";
			this.selectedIdx = 0;
			this.tui.requestRender();
			return;
		}
		// Printable ASCII/UTF-8 text input
		if (data.length > 0 && !data.startsWith("\x1b") && data.charCodeAt(0) >= 32) {
			this.query += data.replace(/[\r\n]/g, "");
			this.selectedIdx = 0;
			this.tui.requestRender();
		}
	}

	render(width: number): string[] {
		const innerW = Math.max(20, width - 4);
		const top = border(`╭${"─".repeat(width - 2)}╮`);
		const bot = border(`╰${"─".repeat(width - 2)}╯`);
		const boxLine = (text: string) => `${border("│")} ${padRight(truncateToWidth(text, innerW), innerW)} ${border("│")}`;

		const filtered = filterPickerItems(this.items, this.query);
		this.selectedIdx = filtered.length > 0 ? Math.max(0, Math.min(this.selectedIdx, filtered.length - 1)) : 0;

		const header = `${this.theme.fg("accent", this.title)}  ${this.theme.fg("dim", `(${filtered.length}/${this.items.length})`)}`;
		const searchLine = `${this.theme.fg("dim", "Search: ")}${this.query}${this.theme.fg("accent", "▏")}`;

		const maxRows = 12;
		const start = Math.max(0, Math.min(this.selectedIdx - Math.floor(maxRows / 2), Math.max(0, filtered.length - maxRows)));
		const visible = filtered.slice(start, start + maxRows);

		const body =
			visible.length === 0
				? [this.theme.fg("dim", "No matching models.")]
				: visible.map((item, i) => {
						const absIdx = start + i;
						const prefix = absIdx === this.selectedIdx ? this.theme.fg("accent", "▸ ") : "  ";
						return `${prefix}${absIdx === this.selectedIdx ? this.theme.fg("accent", item) : item}`;
					});

		const footer = this.theme.fg("dim", "Type to filter · ↑↓ move · Enter select · Ctrl+U clear · Esc cancel");
		return [top, boxLine(header), boxLine(searchLine), boxLine(this.theme.fg("dim", "─".repeat(innerW))), ...body.map(boxLine), boxLine(footer), bot];
	}
}

export type TitleSettingsRowId = "model" | "after" | "now";

export interface TitleSettingsRow {
	id: TitleSettingsRowId;
	label: string;
	tip: string;
}

/** Pure row model for the title settings picker. */
export function formatTitleSettingsRows(config: TitleConfig): TitleSettingsRow[] {
	return [
		{
			id: "model",
			label: config.settingsError
				? "Title model: (settings.json unreadable)"
				: `Title model: ${config.model ?? "(off — no model configured)"}${config.model && !config.enabled ? " (disabled)" : ""}`,
			tip: config.settingsError ?? "Small LLM call that names the session/tab. No model = feature off.",
		},
		{
			id: "after",
			label: `Generate after: ${config.afterPrompts} user prompt(s)`,
			tip: `Wait for this many user prompts before generating (1-${AFTER_PROMPTS_MAX}, default 3). Unnamed sessions only.`,
		},
		{
			id: "now",
			label: "Generate title now",
			tip: config.model ? "Name this session from the conversation so far." : "Pick a title model first.",
		},
	];
}

class TitleSettingsPicker implements Component {
	private readonly tui: TUI;
	private readonly theme: Theme;
	private readonly rows: readonly TitleSettingsRow[];
	private readonly done: (value: TitleSettingsRowId | undefined) => void;
	private selectedIdx = 0;

	constructor(tui: TUI, theme: Theme, rows: readonly TitleSettingsRow[], done: (value: TitleSettingsRowId | undefined) => void) {
		this.tui = tui;
		this.theme = theme;
		this.rows = rows;
		this.done = done;
	}

	invalidate(): void {}

	handleInput(data: string): void {
		if (matchesKey(data, "escape")) {
			this.done(undefined);
			return;
		}
		if (matchesKey(data, "enter")) {
			this.done(this.rows[this.selectedIdx]?.id);
			return;
		}
		if (matchesKey(data, "up") || matchesKey(data, "ctrl+p")) {
			if (this.rows.length > 0) this.selectedIdx = (this.selectedIdx - 1 + this.rows.length) % this.rows.length;
			this.tui.requestRender();
			return;
		}
		if (matchesKey(data, "down") || matchesKey(data, "ctrl+n")) {
			if (this.rows.length > 0) this.selectedIdx = (this.selectedIdx + 1) % this.rows.length;
			this.tui.requestRender();
		}
	}

	render(width: number): string[] {
		const innerW = Math.max(20, width - 4);
		const top = border(`╭${"─".repeat(width - 2)}╮`);
		const bot = border(`╰${"─".repeat(width - 2)}╯`);
		const boxLine = (text: string) => `${border("│")} ${padRight(truncateToWidth(text, innerW), innerW)} ${border("│")}`;

		this.selectedIdx = this.rows.length > 0 ? Math.max(0, Math.min(this.selectedIdx, this.rows.length - 1)) : 0;
		const header = this.theme.fg("accent", "Session Title (pi-lean-title)");
		const body = this.rows.map((row, i) => {
			const prefix = i === this.selectedIdx ? this.theme.fg("accent", "▸ ") : "  ";
			return `${prefix}${i === this.selectedIdx ? this.theme.fg("accent", row.label) : row.label}`;
		});
		const tip = this.rows[this.selectedIdx]?.tip ?? "";
		const footer = this.theme.fg("dim", tip);
		return [top, boxLine(header), boxLine(this.theme.fg("dim", "─".repeat(innerW))), ...body.map(boxLine), boxLine(footer), bot];
	}
}

const TITLE_OFF_MODEL = "(off — no model configured)";

/** Run a settings save; on failure show the error and return false. */
function trySave(ctx: ExtensionContext, save: () => void): boolean {
	try {
		save();
		return true;
	} catch (err) {
		ctx.ui.notify(err instanceof Error ? err.message : String(err), "error");
		return false;
	}
}

/** Interactive TUI to configure the title model and trigger prompt count in settings.json. */
export async function openTitleConfigTui(
	ctx: ExtensionContext,
	agentDir = getAgentDir(),
	generateNow: (ctx: ExtensionContext) => Promise<void>,
): Promise<void> {
	if (!ctx.hasUI) {
		ctx.ui.notify("Title configuration TUI requires interactive UI.", "warning");
		return;
	}

	while (true) {
		const config = loadTitleConfig(agentDir);
		const rows = formatTitleSettingsRows(config);
		const picked = await ctx.ui.custom<TitleSettingsRowId | undefined>(
			(tui, theme, _kb, done) => new TitleSettingsPicker(tui, theme, rows, done),
			OVERLAY_OPTIONS,
		);
		if (!picked) return;

		if (picked === "model") {
			const items = [TITLE_OFF_MODEL, ...resolveCandidateModels(ctx)];
			const choice = await ctx.ui.custom<string | undefined>(
				(tui, theme, _kb, done) => new SearchablePicker(tui, theme, "Select title model", items, done),
				OVERLAY_OPTIONS,
			);
			if (!choice) continue;
			if (choice === TITLE_OFF_MODEL) {
				if (!trySave(ctx, () => saveTitleConfig({ model: undefined, thinking: undefined }, agentDir))) continue;
				ctx.ui.notify("♪ updated -> title off (no model)", "info");
			} else {
				const fresh = loadTitleConfig(agentDir);
				const supported = supportedThinkingLevels(resolveTitleModel(ctx, choice));
				const patch = {
					model: choice,
					enabled: undefined,
					// picking a model turns titles on; keep a configured thinking level only when the model supports it
					thinking: fresh.thinking && supported.includes(fresh.thinking) ? fresh.thinking : undefined,
				};
				if (!trySave(ctx, () => saveTitleConfig(patch, agentDir))) continue;
				ctx.ui.notify(`♪ updated -> ${choice}`, "info");
			}
			continue;
		}

		if (picked === "now") {
			await generateNow(ctx);
			continue;
		}

		// "after" row: prompt for the trigger count via ctx.ui.input(title, placeholder)
		const title = `Generate title after N user prompts (${AFTER_PROMPTS_MIN}-${AFTER_PROMPTS_MAX})`;
		const raw = await ctx.ui.input(title, String(config.afterPrompts));
		if (raw === undefined) continue;
		const trimmed = raw.trim();
		if (!trimmed) continue;
		if (!/^\d+$/.test(trimmed)) {
			ctx.ui.notify(`Invalid prompt count "${trimmed}": enter a whole number between ${AFTER_PROMPTS_MIN} and ${AFTER_PROMPTS_MAX}.`, "error");
			continue;
		}
		const n = Number.parseInt(trimmed, 10);
		if (n < AFTER_PROMPTS_MIN || n > AFTER_PROMPTS_MAX) {
			ctx.ui.notify(`Invalid prompt count ${n}: must be between ${AFTER_PROMPTS_MIN} and ${AFTER_PROMPTS_MAX}.`, "error");
			continue;
		}
		if (!trySave(ctx, () => saveTitleConfig({ afterPrompts: n }, agentDir))) continue;
		ctx.ui.notify(`♪ updated -> after ${n} prompt(s)`, "info");
	}
}
