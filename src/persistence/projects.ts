import type {SuspensionProject} from "../domain/types";
import {validateProject} from "../domain/project";
import {projectFields} from "../domain/fields";
import {createProjectFromTemplate, DEFAULT_TEMPLATE_KEY} from "../templates/templates";

const STORAGE_KEY = "suspension-lab.projects.v1";
const TEMPLATE_STORAGE_KEY = "suspension-lab.project-templates.v1";
export const RESET_BACKUP_PREFIX = `${STORAGE_KEY}.reset-backup.`;

export interface ProjectLibrary {
    projects: SuspensionProject[];
    templateKeys: Record<string, string>;
    /** Entries retained for compatibility with callers saving a loaded library. */
    unreadable: unknown[];
    /** Human-readable description of any reset, or "" if everything loaded. */
    warning: string;
}

export function loadProjects(): ProjectLibrary {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return {projects: [], templateKeys: {}, unreadable: [], warning: ""};
    let value: unknown;
    try {
        value = JSON.parse(raw);
    } catch {
        value = undefined;
    }
    const invalidLibrary = !Array.isArray(value);
    const entries: unknown[] = Array.isArray(value) ? value : [];
    const projects: SuspensionProject[] = [];
    const failures: string[] = [];
    const templateKeys = loadTemplateKeys();
    for (const entry of entries) {
        let project: SuspensionProject | undefined;
        let reason = "";
        try {
            project = validateProject(entry);
        } catch (error) {
            reason = error instanceof Error && error.message ? error.message : "invalid project";
        }
        if (project && !hasCurrentFields(entry)) {
            reason = "project fields are out of date";
        }
        if (reason) {
            const source = entry && typeof entry === "object" && !Array.isArray(entry)
                ? entry as Record<string, unknown> : {};
            const name = typeof source.name === "string" && source.name.trim()
                ? source.name : "New suspension project";
            const id = typeof source.id === "string" && source.id.trim() ? source.id : crypto.randomUUID();
            project = createProjectFromTemplate(DEFAULT_TEMPLATE_KEY, name, id);
            templateKeys[id] = DEFAULT_TEMPLATE_KEY;
            failures.push(`"${name}": ${reason}`);
        }
        if (project) projects.push(project);
    }
    if (invalidLibrary) {
        const project = createProjectFromTemplate(DEFAULT_TEMPLATE_KEY, "New suspension project");
        projects.push(project);
        templateKeys[project.id] = DEFAULT_TEMPLATE_KEY;
        failures.push("Saved project storage was invalid");
    }
    for (const project of projects) {
        templateKeys[project.id] ??= DEFAULT_TEMPLATE_KEY;
    }
    let warning = "";
    if (failures.length) {
        const backupKey = `${RESET_BACKUP_PREFIX}${crypto.randomUUID()}`;
        localStorage.setItem(backupKey, raw);
        saveProjects(projects, templateKeys);
        warning = `Outdated or invalid saved projects were reset to defaults. Original data was backed up to "${backupKey}". ${failures.join(" ")}`;
    }
    return {projects, templateKeys, unreadable: [], warning};
}

function hasCurrentFields(value: unknown): boolean {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const source = value as Record<string, unknown>;
    const sections = Object.entries(projectFields);
    const rootKeys = new Set(["id", "name", ...sections.map(([section]) => section)]);
    if (Object.keys(source).length !== rootKeys.size || Object.keys(source).some((key) => !rootKeys.has(key))) {
        return false;
    }
    return sections.every(([section, fields]) => {
        const value = source[section];
        if (!value || typeof value !== "object" || Array.isArray(value)) return false;
        const keys = Object.keys(value);
        return keys.length === Object.keys(fields).length &&
            keys.every((key) => Object.prototype.hasOwnProperty.call(fields, key));
    });
}

function loadTemplateKeys(): Record<string, string> {
    // Template assignments only affect Reset, so bad data here falls back to the default template
    // instead of blocking the project library from loading.
    const templateKeys: Record<string, string> = {};
    let parsed: unknown;
    try {
        parsed = JSON.parse(localStorage.getItem(TEMPLATE_STORAGE_KEY) ?? "{}");
    } catch {
        return templateKeys;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return templateKeys;
    for (const [projectId, templateKey] of Object.entries(parsed)) {
        if (typeof templateKey === "string") templateKeys[projectId] = templateKey;
    }
    return templateKeys;
}

export function saveProjects(
    projects: SuspensionProject[],
    templateKeys: Record<string, string>,
    unreadable: unknown[] = [],
): void {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...projects, ...unreadable]));
    const unreadableIds = unreadable.flatMap((entry) => {
        const id = entry && typeof entry === "object" ? (entry as { id?: unknown }).id : undefined;
        return typeof id === "string" && templateKeys[id] !== undefined ? [[id, templateKeys[id]]] : [];
    });
    localStorage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(Object.fromEntries([
        ...unreadableIds,
        ...projects.map((project) => [project.id, templateKeys[project.id] ?? DEFAULT_TEMPLATE_KEY]),
    ])));
}

export function downloadProject(project: SuspensionProject): void {
    const blob = new Blob([JSON.stringify(project, null, 2)], {type: "application/json"});
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${project.name.trim().replace(/[^a-z0-9-_]+/gi, "-").toLowerCase() || "suspension-project"}.json`;
    link.click();
    URL.revokeObjectURL(url);
}

export async function readProjectFile(file: File): Promise<SuspensionProject> {
    const text = await file.text();
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        throw new Error("The selected file is not valid JSON.");
    }
    return validateProject(value);
}
