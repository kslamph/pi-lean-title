/** Matches pi-lean-sub: a model thinking level including "off" (pi-ai's own ThinkingLevel excludes "off"). */
export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

/** Effective pi-lean-title config (`title` section of ~/.pi/agent/settings.json). No model => feature off. */
export interface TitleConfig {
	/** Model spec `provider/modelId`, optionally with a `:thinking` suffix. Undefined = off. */
	model?: string;
	/** Reasoning level for the title call; defaults to "off" (cheap/fast) when unset. */
	thinking?: ThinkingLevel;
	/** Generate the title once the session reaches this many user prompts (1-10, default 3). */
	afterPrompts: number;
	/** True only when a model is configured (and not explicitly disabled). */
	enabled: boolean;
	/** Set when settings.json exists but could not be read/parsed; config then falls back to defaults (off). */
	settingsError?: string;
}

/** Patch accepted by saveTitleConfig; a key set to undefined is deleted from settings.json. */
export interface TitleConfigPatch {
	model?: string;
	thinking?: ThinkingLevel;
	afterPrompts?: number;
	enabled?: boolean;
}
