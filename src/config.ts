import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ThinkingLevel, TitleConfig, TitleConfigPatch } from "./types.ts";

const VALID_THINKING = new Set<ThinkingLevel>(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

export const AFTER_PROMPTS_DEFAULT = 3;
export const AFTER_PROMPTS_MIN = 1;
export const AFTER_PROMPTS_MAX = 10;

export function getAgentDir(): string {
	return process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent");
}

export function normalizeThinking(value: string | undefined): ThinkingLevel | undefined {
	if (!value) return undefined;
	const lower = value.trim().toLowerCase();
	return VALID_THINKING.has(lower as ThinkingLevel) ? (lower as ThinkingLevel) : undefined;
}

export function parseModelSpec(spec: string | undefined): { provider?: string; modelId?: string; thinking?: ThinkingLevel } {
	if (!spec || !spec.trim()) return {};
	let raw = spec.trim();
	let thinking: ThinkingLevel | undefined;
	const lastColon = raw.lastIndexOf(":");
	if (lastColon > 0) {
		const maybeThinking = normalizeThinking(raw.slice(lastColon + 1));
		if (maybeThinking) {
			thinking = maybeThinking;
			raw = raw.slice(0, lastColon);
		}
	}
	const slash = raw.indexOf("/");
	if (slash > 0) {
		return { provider: raw.slice(0, slash), modelId: raw.slice(slash + 1), thinking };
	}
	return { modelId: raw, thinking };
}

/** Clamp a configured trigger count to 1-10; non-numbers fall back to the default (3). */
export function clampAfterPrompts(value: unknown): number {
	const n = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : AFTER_PROMPTS_DEFAULT;
	return Math.min(AFTER_PROMPTS_MAX, Math.max(AFTER_PROMPTS_MIN, n));
}

/** Parsed settings.json; {} when missing or empty. Throws when it exists but is not a readable JSON object. */
function readSettingsFile(settingsPath: string): Record<string, unknown> {
	let text: string;
	try {
		text = fs.readFileSync(settingsPath, "utf8").replace(/^\uFEFF/, "");
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
		throw new Error(`cannot read ${settingsPath} (${err instanceof Error ? err.message : String(err)})`);
	}
	if (!text.trim()) return {};
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch (err) {
		throw new Error(`${settingsPath} is not valid JSON (${err instanceof Error ? err.message : String(err)})`);
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${settingsPath} is not a JSON object`);
	return parsed as Record<string, unknown>;
}

/** Read + validate `title` from global settings.json. No model => disabled. */
export function loadTitleConfig(agentDir = getAgentDir()): TitleConfig {
	let rawTitle: Record<string, unknown> = {};
	let settingsError: string | undefined;
	try {
		const raw = readSettingsFile(path.join(agentDir, "settings.json")) as { title?: unknown };
		if (raw?.title && typeof raw.title === "object" && !Array.isArray(raw.title)) {
			rawTitle = raw.title as Record<string, unknown>;
		}
	} catch (err) {
		settingsError = (err as Error).message; // disabled, and the config TUI/status says why
	}
	const modelRaw = typeof rawTitle.model === "string" && rawTitle.model.trim() ? rawTitle.model.trim() : undefined;
	const thinking = normalizeThinking(typeof rawTitle.thinking === "string" ? rawTitle.thinking : undefined) ?? parseModelSpec(modelRaw).thinking;
	return {
		...(settingsError ? { settingsError } : {}),
		enabled: modelRaw !== undefined && rawTitle.enabled !== false,
		model: modelRaw,
		thinking,
		afterPrompts: clampAfterPrompts(rawTitle.afterPrompts),
	};
}

/** Read settings.json before a rewrite; refuses (throws) when it is unreadable so the save cannot wipe it. */
function readSettingsForUpdate(settingsPath: string): Record<string, unknown> {
	try {
		return readSettingsFile(settingsPath);
	} catch (err) {
		throw new Error(`Settings not saved: ${(err as Error).message}. Fix the file and retry.`);
	}
}

/** The file a path points to; the path itself when it does not exist yet. */
function resolveTarget(filePath: string): string {
	try {
		return fs.realpathSync(filePath);
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return filePath;
		throw err;
	}
}

/** Merge a patch into `title` in settings.json (undefined deletes a key), preserving all other settings. Returns the normalized config. */
export function saveTitleConfig(patch: TitleConfigPatch, agentDir = getAgentDir()): TitleConfig {
	const settingsPath = path.join(agentDir, "settings.json");
	fs.mkdirSync(agentDir, { recursive: true });
	const root = readSettingsForUpdate(settingsPath);
	const title =
		root.title && typeof root.title === "object" && !Array.isArray(root.title)
			? { ...(root.title as Record<string, unknown>) }
			: {};

	for (const [key, value] of Object.entries(patch)) {
		if (value === undefined) delete title[key];
		else title[key] = value;
	}

	root.title = title;

	// Write through a symlink and keep the file's mode; a plain rename would replace both.
	const target = resolveTarget(settingsPath);
	const mode = fs.statSync(target, { throwIfNoEntry: false })?.mode;
	const tmpPath = `${target}.${process.pid}.tmp`;
	fs.writeFileSync(tmpPath, `${JSON.stringify(root, null, 2)}\n`, { encoding: "utf8", mode: mode === undefined ? undefined : mode & 0o777 });
	if (mode !== undefined) fs.chmodSync(tmpPath, mode & 0o777); // the umask applies to the mode above
	fs.renameSync(tmpPath, target);
	return loadTitleConfig(agentDir);
}
