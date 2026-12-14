import {afterEach, describe, expect, it, vi} from "vitest";
import {createProjectFromTemplate} from "../templates/templates";
import {loadProjects, readProjectFile, RESET_BACKUP_PREFIX, saveProjects} from "./projects";

const PROJECTS_KEY = "suspension-lab.projects.v1";
const TEMPLATE_KEYS_KEY = "suspension-lab.project-templates.v1";
const storage = new Map<string, string>();

describe("project template assignments", () => {
    afterEach(() => {
        storage.clear();
        vi.unstubAllGlobals();
    });

    it("uses the Default template for saved projects without provenance", () => {
        vi.stubGlobal("localStorage", {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => storage.set(key, value),
        });
        storage.set(PROJECTS_KEY, JSON.stringify([createProjectFromTemplate("default", "Project", "project-id")]));

        expect(loadProjects().templateKeys).toEqual({"project-id": "default"});
    });

    it("persists template assignments separately from project JSON", () => {
        vi.stubGlobal("localStorage", {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => storage.set(key, value),
        });
        const project = createProjectFromTemplate("default", "Project", "project-id");
        project.rearSuspension.mainArmInnerMountHeightMm = 315;
        project.rearSuspension.frontToRearLengthMm = 1800;
        project.rearSuspension.toeArmInnerMountWidthMm = 910;
        project.rearSuspension.toeArmInnerMountHeightMm = 310;
        project.rearSuspension.toeArmMainArmWidthMm = 210;
        project.rearSuspension.leftRotationRad = 0.4;
        project.rearSuspension.rightRotationRad = -0.3;

        saveProjects([project], {"project-id": "default"});

        expect(JSON.parse(storage.get(PROJECTS_KEY)!)).toEqual([project]);
        expect(JSON.parse(storage.get(TEMPLATE_KEYS_KEY)!)).toEqual({"project-id": "default"});
        expect(loadProjects().projects[0].rearSuspension.mainArmInnerMountHeightMm).toBe(315);
        expect(loadProjects().projects[0].rearSuspension.frontToRearLengthMm).toBe(1800);
        expect(loadProjects().projects[0].rearSuspension).toMatchObject({
            toeArmInnerMountWidthMm: 910, toeArmInnerMountHeightMm: 310, toeArmMainArmWidthMm: 210,
            leftRotationRad: 0.4, rightRotationRad: -0.3,
        });
    });

    it("resets outdated saved projects once and backs up the original library", () => {
        vi.stubGlobal("localStorage", {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => storage.set(key, value),
        });
        const project = createProjectFromTemplate("default", "Project", "project-id");
        const raw = JSON.stringify([{
            ...project,
            rearSuspension: {mainArmInnerMountWidthMm: 750},
        }]);
        storage.set(PROJECTS_KEY, raw);

        const loaded = loadProjects();
        expect(loaded.projects).toEqual([project]);
        expect(loaded.warning).toContain("out of date");
        const backups = [...storage.keys()].filter((key) => key.startsWith(RESET_BACKUP_PREFIX));
        expect(backups).toHaveLength(1);
        expect(storage.get(backups[0])).toBe(raw);
        expect(JSON.parse(storage.get(PROJECTS_KEY)!)).toEqual([project]);
        expect(loadProjects().warning).toBe("");
        expect([...storage.keys()].filter((key) => key.startsWith(RESET_BACKUP_PREFIX))).toEqual(backups);
    });

    it("resets invalid projects while preserving valid projects and backing up the library", () => {
        vi.stubGlobal("localStorage", {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => storage.set(key, value),
        });
        const good = createProjectFromTemplate("default", "Good", "good-id");
        const bad = {...createProjectFromTemplate("default", "Broken", "bad-id"), steeringRack: {widthMm: -1}};
        storage.set(PROJECTS_KEY, JSON.stringify([good, bad]));
        storage.set(TEMPLATE_KEYS_KEY, JSON.stringify({"good-id": "default", "bad-id": "default"}));

        const loaded = loadProjects();
        expect(loaded.projects).toEqual([good, createProjectFromTemplate("default", "Broken", "bad-id")]);
        expect(loaded.unreadable).toEqual([]);
        expect(loaded.warning).toContain('"Broken"');
        expect(JSON.parse(storage.get(PROJECTS_KEY)!)).toEqual(loaded.projects);
        const backup = [...storage.keys()].find((key) => key.startsWith(RESET_BACKUP_PREFIX))!;
        expect(JSON.parse(storage.get(backup)!)).toEqual([good, bad]);
        expect(JSON.parse(storage.get(TEMPLATE_KEYS_KEY)!)).toEqual({"good-id": "default", "bad-id": "default"});
        expect(loadProjects().warning).toBe("");
    });

    it("resets saved projects with a negative strut angle", () => {
        vi.stubGlobal("localStorage", {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => storage.set(key, value),
        });
        const bad = createProjectFromTemplate("default", "Negative angle", "negative-angle");
        bad.wheelKnuckle.strutMountAngleDeg = -20;
        storage.set(PROJECTS_KEY, JSON.stringify([bad]));
        const loaded = loadProjects();
        expect(loaded.projects).toEqual([createProjectFromTemplate("default", "Negative angle", "negative-angle")]);
        expect(loaded.warning).toContain("Strut Mount Angle");
        expect(JSON.parse(storage.get(PROJECTS_KEY)!)).toEqual(loaded.projects);
    });

    it.each(["{not json", "null", "{}", ""])("backs up and resets malformed storage: %s", (raw) => {
        vi.stubGlobal("localStorage", {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => storage.set(key, value),
        });
        storage.set(PROJECTS_KEY, raw);

        const loaded = loadProjects();
        expect(loaded.projects).toHaveLength(1);
        expect(loaded.projects[0]).toEqual(createProjectFromTemplate(
            "default", "New suspension project", loaded.projects[0].id,
        ));
        const backup = [...storage.keys()].find((key) => key.startsWith(RESET_BACKUP_PREFIX))!;
        expect(storage.get(backup)).toBe(raw);
        expect(loaded.warning).toContain(backup);
        expect(loadProjects().warning).toBe("");
    });

    it.each(["root", "section"])("resets a project with an obsolete %s field", (location) => {
        vi.stubGlobal("localStorage", {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => storage.set(key, value),
        });
        const project = createProjectFromTemplate("default", "Old", "old-id");
        project.rearHub.rearHubSpacingMm = 123;
        const old = location === "root" ? {...project, obsolete: 1} : {
            ...project, rearHub: {...project.rearHub, trailingArmTwistLimitDeg: 100},
        };
        storage.set(PROJECTS_KEY, JSON.stringify([old]));
        const loaded = loadProjects();
        expect(loaded.projects).toEqual([createProjectFromTemplate("default", "Old", "old-id")]);
        expect(loaded.warning).toContain("out of date");
    });

    it("does not overwrite the library if the backup cannot be saved", () => {
        const raw = JSON.stringify([null]);
        storage.set(PROJECTS_KEY, raw);
        vi.stubGlobal("localStorage", {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => {
                if (key.startsWith(RESET_BACKUP_PREFIX)) throw new Error("storage full");
                storage.set(key, value);
            },
        });
        expect(() => loadProjects()).toThrow("storage full");
        expect(storage.get(PROJECTS_KEY)).toBe(raw);
    });

    it("creates an identity for malformed saved entries and preserves earlier backups", () => {
        vi.stubGlobal("localStorage", {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => storage.set(key, value),
        });
        storage.set(PROJECTS_KEY, JSON.stringify([null]));
        const first = loadProjects();
        expect(first.projects[0].name).toBe("New suspension project");
        expect(first.projects[0].id).toBeTruthy();
        storage.set(PROJECTS_KEY, JSON.stringify([false]));
        loadProjects();
        const backups = [...storage.keys()].filter((key) => key.startsWith(RESET_BACKUP_PREFIX));
        expect(backups).toHaveLength(2);
        expect(backups.map((key) => storage.get(key))).toEqual([JSON.stringify([null]), JSON.stringify([false])]);
    });

    it("ignores invalid template assignments instead of failing the load", () => {
        vi.stubGlobal("localStorage", {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => storage.set(key, value),
        });
        storage.set(PROJECTS_KEY, JSON.stringify([createProjectFromTemplate("default", "Project", "project-id")]));
        storage.set(TEMPLATE_KEYS_KEY, "[1, 2]");

        const loaded = loadProjects();
        expect(loaded.projects).toHaveLength(1);
        expect(loaded.templateKeys).toEqual({"project-id": "default"});
    });

    it("imports projects without a rear main arm inner mount height", async () => {
        const project = createProjectFromTemplate("default", "Project", "project-id");
        const text = JSON.stringify({
            ...project,
            rearSuspension: {mainArmInnerMountWidthMm: 750},
        });
        const file = {text: async () => text} as File;

        expect((await readProjectFile(file)).rearSuspension.mainArmInnerMountHeightMm).toBe(250);
        expect((await readProjectFile(file)).rearSuspension.frontToRearLengthMm).toBe(1900);
        expect((await readProjectFile(file)).rearSuspension).toMatchObject({
            mainArmInnerMountWidthMm: 750,
            toeArmInnerMountWidthMm: 570, toeArmInnerMountHeightMm: 250, toeArmMainArmWidthMm: 220,
        });
    });
});
