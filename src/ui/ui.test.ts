import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {createProjectFromTemplate, DEFAULT_TEMPLATE_KEY} from "../templates/templates";
import {allProjectFields, getFieldValue} from "../domain/fields";
import {validateProject} from "../domain/project";
import {solveSuspension} from "../domain/kinematics";
import * as persistence from "../persistence/projects";
import {getUiElements} from "./elements";
import {bindHelp} from "./helpDialog";
import {bindInputs} from "./inputs";
import {renderAlignmentPanel, renderPage, renderSidebar, renderToolbar} from "./page";
import {bindProjectManager, loadProjectState} from "./projectManager";
import {createUiRenderers} from "./renderers";
import {bindTheme, THEME_STORAGE_KEY} from "./toolbar";

class FakeElement extends EventTarget {
    value = "";
    disabled = false;
    checked = true;
    textContent = "";
    children: FakeElement[] = [];

    get valueAsNumber(): number {
        return this.value === "" ? NaN : Number(this.value);
    }

    append(child: FakeElement): void {
        this.children.push(child);
    }

    focus(): void {
    }

    showModal(): void {
    }

    close(): void {
    }

    getBoundingClientRect(): DOMRect {
        return {x: 100, y: 100, left: 100, top: 100, right: 300, bottom: 300, width: 200, height: 200, toJSON: () => ({})};
    }

    click(): void {
        this.dispatchEvent(new Event("click"));
    }
}

describe("UI composition", () => {
    it("assembles each page section once and keeps the existing control IDs", () => {
        const page = renderPage();
        expect(page).toContain(renderToolbar());
        expect(page).toContain(renderSidebar());
        expect(page).toContain(renderAlignmentPanel());
        for (const id of ["project-select", "template-dialog", "tab-front", "tab-rear", "tab-both", "tab-settings", "viewport", "show-scrub-geometry", "show-tick-marks", "show-wheel", "toe-total", "notice"]) {
            expect(page.match(new RegExp(`id="${id}"`, "g"))).toHaveLength(1);
        }
        expect(page).toContain("<h2 id=\"alignment-heading\">Dynamic Alignment</h2>");
        expect(page).toContain("aria-controls=\"alignment-tab-front\" data-tab=\"front\">Front</button>");
        expect(page).toContain("aria-controls=\"alignment-tab-rear\" data-tab=\"rear\">Rear</button>");
        expect(page).toContain("<div class=\"tab-pane active\" id=\"alignment-tab-front\"");
        expect(page).toContain("<div class=\"tab-pane\" id=\"alignment-tab-rear\"");
        expect(page).toMatch(/id="alignment-tab-front"[\s\S]*id="toe-total"[\s\S]*id="camber-values"[\s\S]*id="caster-values"/);
        expect(page).toMatch(/id="alignment-tab-rear"[\s\S]*id="rear-toe-total"[\s\S]*id="rear-camber-values"/);
        expect(page).toMatch(/id="show-scrub-geometry"[\s\S]*id="show-tick-marks" type="checkbox" checked/);
        expect(page).toMatch(/id="show-tick-marks"[\s\S]*id="show-wheel" type="checkbox" \/>/);
    });

    it("places the theme selector immediately before Reset", () => {
        const toolbar = renderToolbar();
        expect(toolbar).toMatch(/id="reset-height"[^>]*>Reset Height<\/button>\s*<button[^>]*id="reset-steering"/);
        expect(toolbar).toMatch(/id="reset-steering"[^>]*>Reset Steering<\/button>\s*<label class="sr-only" for="theme-select">/);
        expect(toolbar).toContain('<label class="sr-only" for="theme-select">Color theme</label>');
        expect(toolbar).toContain('<option value="dark">Dark</option>');
        expect(toolbar).toContain('<option value="light">Light</option>');
        expect(toolbar.indexOf('id="theme-select"')).toBeLessThan(toolbar.indexOf('id="reset-project"'));
    });

    it("renders the help button after export and a dialog with mouse controls and a Close button", () => {
        const page = renderPage();
        const toolbar = renderToolbar();
        expect(toolbar).toMatch(/id="export-project"[^>]*>Export JSON<\/button>\s*<button[^>]*id="help-button"/);
        const dialog = page.split('<dialog id="help-dialog"')[1].split("</dialog>")[0];
        expect(dialog).toContain('aria-labelledby="help-heading"');
        expect(dialog).toContain('form method="dialog"');
        expect(dialog.match(/<button\b/g)).toHaveLength(1);
        expect(dialog).toContain(">Close</button>");
        for (const instruction of [
            "Left-drag &mdash; Orbit the view",
            "Right-drag &mdash; Pan the view",
            "Scroll Wheel &mdash; Zoom in or out",
            "Draggable suspension point",
            "Fixed suspension point",
            '<strong>Ground-based dimensions</strong><small>Height is measured from the ground plane</small>',
        ]) expect(dialog).toContain(instruction);
        const sidebar = renderSidebar();
        expect(sidebar).toContain("<h1>Suspension Parameters</h1>");
        expect(sidebar).not.toContain("Hard chassis points");
        expect(sidebar).not.toContain("Front view");
        expect(sidebar).not.toContain("Ground-based dimensions");
        const rows = dialog.match(/<li>[\s\S]*?<\/li>/g);
        expect(rows).toHaveLength(5);
        for (const [index, icon] of ["orbit", "pan", "zoom"].entries()) {
            expect(rows![index].match(/<svg\b/g)).toHaveLength(2);
            expect(rows![index]).toContain(`help-${icon}-icon`);
        }
        expect(rows![0]).toContain('transform="rotate(90 12 12)"');
        expect(rows![2]).toContain('M7 10h6M10 7v6');
        expect(rows![3].match(/<svg[\s\S]*?<\/svg>/)?.[0]).toBe(rows![0].match(/<svg[\s\S]*?<\/svg>/)?.[0]);
        expect(rows![3]).toContain('class="help-point help-point-draggable" aria-hidden="true"');
        expect(rows![4]).not.toContain("<svg");
        expect(rows![4]).toContain('class="help-point" aria-hidden="true"');
    });

    it("renders every registered control once with its label, hint and numeric attributes", () => {
        const page = renderSidebar();
        expect(page).toContain("<h1>Suspension Parameters</h1>");
        expect(page).toMatch(/<div class="sidebar-pinned">[\s\S]*<h1>Suspension Parameters<\/h1>[\s\S]*data-tab="front"[\s\S]*data-tab="rear"[\s\S]*data-tab="both"[\s\S]*data-tab="settings"[\s\S]*<\/div>\s*<div class="tabs-content">/);
        const controls = allProjectFields.flatMap(({definition}) => definition.ui ? [definition.ui] : []);
        expect(new Set(controls.map(({id}) => id)).size).toBe(controls.length);
        for (const {id, label, hint, unit, min, step} of controls) {
            expect(page.match(new RegExp(`id="${id}"`, "g"))).toHaveLength(1);
            expect(page).toContain(`for="${id}"`);
            expect(page).toContain(`<strong>${label}</strong><small>${hint}</small>`);
            expect(page).toContain(`<input id="${id}" type="number"${min === undefined ? "" : ` min="${min}"`} step="${step}" /> <small>${unit}</small>`);
        }
    });

    it("places trailing arm dimensions in the rear trailing arm section", () => {
        const sidebar = renderSidebar();
        const rearHub = sidebar.split("<h2>Rear Hub</h2>")[1].split("</details>")[0];
        const trailingArm = sidebar.split("<h2>Rear Trailing Arm</h2>")[1].split("</details>")[0];
        for (const id of [
            "rear-trailing-arm-length", "rear-trailing-arm-mount-height",
            "rear-trailing-arm-mount-width", "rear-trailing-arm-mount-forward-offset", "rear-trailing-arm-lateral-offset",
            "rear-trailing-arm-height",
        ]) {
            expect(rearHub).not.toContain(`id="${id}"`);
            expect(trailingArm).toContain(`id="${id}"`);
        }
    });

    it("renders every configuration section as an initially expanded collapsible section", () => {
        const sidebar = renderSidebar();
        const sections = sidebar.match(/<details class="build-sequence" open>[\s\S]*?<\/details>/g);
        expect(sections).toHaveLength(9);
        for (const section of sections!) {
            const heading = section.match(/<summary class="geometry-heading">[\s\S]*?<\/summary>/)?.[0];
            expect(heading).toMatch(/<summary class="geometry-heading"><h2>.+<\/h2><\/summary>/);
            expect(heading).not.toContain("<span>");
        }
        const frontPane = sidebar.split('id="tab-front"')[1].split("</div>")[0];
        const rearPane = sidebar.split('id="tab-rear"')[1].split("</div>")[0];
        const bothPane = sidebar.split('id="tab-both"')[1].split("</div>")[0];
        expect(frontPane).not.toContain("<h2>Wheel &amp; Tire</h2>");
        expect(rearPane).not.toContain("<h2>Wheel &amp; Tire</h2>");
        expect(bothPane).toContain("<h2>Wheel &amp; Tire</h2>");

        const settingsPane = sidebar.split('id="tab-settings"')[1].split("</div>")[0];
        const frontOptions = settingsPane.match(/<select id="front-suspension-type">([\s\S]*?)<\/select>/)?.[1];
        const rearOptions = settingsPane.match(/<select id="rear-suspension-type">([\s\S]*?)<\/select>/)?.[1];
        expect(frontOptions).toContain('<option value="mac-strut" selected>Mac Strut</option>');
        expect(frontOptions).toContain('<option value="double-wishbone" disabled>Double Wishbone</option>');
        expect(frontOptions).toContain('<option value="revoknuckle-super-strut" disabled>RevoKnuckle/Super Strut</option>');
        expect(rearOptions).toContain('<option value="multi-link" selected>Multi-Link</option>');
        expect(rearOptions).toContain('<option value="torsion-beam" disabled>Torsion beam</option>');
        expect(rearOptions).toContain('<option value="double-wishbone" disabled>Double Wishbone</option>');
        expect(rearOptions).toContain('<option value="chapman-strut" disabled>Chapman Strut</option>');
    });


});

describe("UI bindings", () => {
    const nodes = new Map<string, FakeElement>();
    const getNode = (selector: string): FakeElement => {
        let node = nodes.get(selector);
        if (!node) {
            node = new FakeElement();
            nodes.set(selector, node);
        }
        return node;
    };
    const renderers = {
        showNotice: vi.fn(),
        renderGeometry: vi.fn(),
        renderProjectSelect: vi.fn(),
        renderAlignmentMeasurements: vi.fn(),
        selectAlignmentTab: vi.fn(),
    };

    beforeEach(() => {
        nodes.clear();
        vi.clearAllMocks();
        vi.stubGlobal("document", {
            querySelector: getNode,
            querySelectorAll: () => [],
            createElement: () => new FakeElement(),
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    function makeState() {
        const current = createProjectFromTemplate(DEFAULT_TEMPLATE_KEY, "First", "first");
        return {
            current,
            projects: [current],
            projectTemplateKeys: {first: DEFAULT_TEMPLATE_KEY},
            unreadableProjects: [] as unknown[],
            initialNotice: "",
            storageLoadFailed: false,
        };
    }

    it("opens the help dialog when Help is clicked", () => {
        const button = getNode("#help-button");
        const dialog = getNode("#help-dialog");
        const showModal = vi.spyOn(dialog, "showModal");
        bindHelp(button, dialog);
        button.click();
        expect(showModal).toHaveBeenCalledOnce();
    });

    it("closes the help dialog only for left clicks outside its bounds", () => {
        const dialog = getNode("#help-dialog");
        const close = vi.spyOn(dialog, "close");
        bindHelp(getNode("#help-button"), dialog);

        const click = (clientX: number, clientY: number, button = 0, target?: EventTarget) => {
            const event = Object.assign(new Event("click"), {clientX, clientY, button});
            if (target) Object.defineProperty(event, "target", {value: target});
            dialog.dispatchEvent(event);
        };
        click(99, 200);
        click(301, 200);
        click(200, 99);
        click(200, 301);
        expect(close).toHaveBeenCalledTimes(4);
        click(100, 100);
        click(200, 200);
        click(300, 300);
        click(99, 200, 2);
        click(99, 200, 0, new EventTarget());
        expect(close).toHaveBeenCalledTimes(4);
    });

    it.each([null, "dark", "", "invalid"])("defaults to dark for stored theme %s", (savedTheme) => {
        const select = getNode("#theme-select");
        const lightTheme = {disabled: false};
        const getItem = vi.fn(() => savedTheme);
        vi.stubGlobal("localStorage", {getItem, setItem: vi.fn()});
        expect(bindTheme(select, lightTheme, vi.fn())).toBe("");
        expect(select.value).toBe("dark");
        expect(lightTheme.disabled).toBe(true);
        expect(getItem).toHaveBeenCalledWith(THEME_STORAGE_KEY);
    });

    it("restores and persists theme selections across page loads", () => {
        const storage = new Map<string, string>();
        vi.stubGlobal("localStorage", {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => storage.set(key, value),
        });
        const select = getNode("#theme-select");
        const lightTheme = {disabled: true};
        const onError = vi.fn();
        bindTheme(select, lightTheme, onError);
        select.value = "light";
        select.dispatchEvent(new Event("change"));
        expect(lightTheme.disabled).toBe(false);
        expect(storage.get(THEME_STORAGE_KEY)).toBe("light");

        const reloadedSelect = new FakeElement();
        const reloadedTheme = {disabled: true};
        bindTheme(reloadedSelect, reloadedTheme, onError);
        expect(reloadedSelect.value).toBe("light");
        expect(reloadedTheme.disabled).toBe(false);

        reloadedSelect.value = "dark";
        reloadedSelect.dispatchEvent(new Event("change"));
        expect(reloadedTheme.disabled).toBe(true);
        expect(storage.get(THEME_STORAGE_KEY)).toBe("dark");
        const nextSelect = new FakeElement();
        bindTheme(nextSelect, reloadedTheme, onError);
        expect(nextSelect.value).toBe("dark");
        expect(reloadedTheme.disabled).toBe(true);
        expect(onError).not.toHaveBeenCalled();
    });

    it("reports storage failures while keeping theme switching usable", () => {
        const select = getNode("#theme-select");
        const lightTheme = {disabled: false};
        const onError = vi.fn();
        vi.stubGlobal("localStorage", {
            getItem: () => { throw new Error("storage unavailable"); },
            setItem: () => { throw new Error("storage unavailable"); },
        });
        expect(bindTheme(select, lightTheme, onError)).toBe("Could not load the saved theme; using Dark.");
        expect(select.value).toBe("dark");
        expect(lightTheme.disabled).toBe(true);
        select.value = "light";
        select.dispatchEvent(new Event("change"));
        expect(lightTheme.disabled).toBe(false);
        expect(onError).toHaveBeenCalledWith("Could not save the selected theme.");
    });

    it("rejects invalid input without persisting and restores the displayed value", () => {
        const state = makeState();
        const persist = vi.fn(() => true);
        bindInputs(state, getUiElements(), renderers, persist);
        const original = state.current.frontLowerControlArmPickup.widthMm;
        getNode("#pickup-width").value = "-1";
        getNode("#pickup-width").dispatchEvent(new Event("change"));
        expect(state.current.frontLowerControlArmPickup.widthMm).toBe(original);
        expect(renderers.showNotice).toHaveBeenCalledWith(
            "Front Control Arm Front Mount Location must be a positive finite number.", "error",
        );
        expect(renderers.renderGeometry).toHaveBeenCalledOnce();
        expect(persist).not.toHaveBeenCalled();
    });

    it("updates the selected project and clamps rack travel before persisting", () => {
        const state = makeState();
        const persist = vi.fn(() => true);
        bindInputs(state, getUiElements(), renderers, persist);
        state.current.steeringRack.rackTravelMm = 1000;
        getNode("#steering-housing-width").value = "800";
        getNode("#steering-housing-width").dispatchEvent(new Event("change"));
        expect(state.current.steeringRack.housingWidthMm).toBe(800);
        expect(state.current.steeringRack.rackTravelMm).toBeLessThan(1000);
        expect(persist).toHaveBeenCalledOnce();
    });

    it("resets front and rear heights while preserving dimensions and other positions", () => {
        const state = makeState();
        const other = createProjectFromTemplate(DEFAULT_TEMPLATE_KEY, "Second", "second");
        state.projects.push(other);
        state.current = other;
        other.wheelKnuckle.strutStaticLengthMm = 600;
        other.steeringRack.rackTravelMm = 15;
        other.frontControlArm.leftRotationRad += 0.1;
        other.frontControlArm.rightRotationRad -= 0.1;
        other.rearSuspension.leftVerticalOffsetMm = 20;
        other.rearSuspension.rightVerticalOffsetMm = -20;
        other.rearSuspension.leftLongitudinalOffsetMm = 5;
        other.rearSuspension.rightLongitudinalOffsetMm = -5;
        const before = structuredClone(other);
        const untouched = structuredClone(state.projects[0]);
        const save = vi.spyOn(persistence, "saveProjects").mockImplementation(() => {});
        bindProjectManager(state, getUiElements(), renderers);

        getNode("#reset-height").click();

        const after = state.current;
        expect(after.frontControlArm.leftRotationRad).not.toBe(before.frontControlArm.leftRotationRad);
        expect(after.frontControlArm.rightRotationRad).not.toBe(before.frontControlArm.rightRotationRad);
        expect(after.rearSuspension.leftVerticalOffsetMm).toBe(0);
        expect(after.rearSuspension.rightVerticalOffsetMm).toBe(0);
        for (const length of solveSuspension(after).knucklePoints.strutLengths) expect(length).toBeCloseTo(600, 6);
        const expected = structuredClone(before);
        expected.frontControlArm.leftRotationRad = after.frontControlArm.leftRotationRad;
        expected.frontControlArm.rightRotationRad = after.frontControlArm.rightRotationRad;
        expected.rearSuspension.leftVerticalOffsetMm = 0;
        expected.rearSuspension.rightVerticalOffsetMm = 0;
        expect(after).toEqual(expected);
        expect(state.projects[0]).toEqual(untouched);
        expect(renderers.renderGeometry).toHaveBeenCalledOnce();
        expect(save).toHaveBeenCalledWith(state.projects, state.projectTemplateKeys, state.unreadableProjects);
        expect(renderers.showNotice).not.toHaveBeenCalled();
    });

    it.each(["front", "rear"])("does not partially reset height when %s static height is unreachable", (side) => {
        const state = makeState();
        state.current.rearSuspension.leftVerticalOffsetMm = 20;
        if (side === "front") state.current.wheelKnuckle.strutStaticLengthMm = 1000;
        else state.current.rearSuspension.mainArmLengthMm = 1;
        const before = structuredClone(state.current);
        const save = vi.spyOn(persistence, "saveProjects").mockImplementation(() => {});
        bindProjectManager(state, getUiElements(), renderers);

        getNode("#reset-height").click();

        expect(state.current).toEqual(before);
        expect(renderers.showNotice).toHaveBeenCalledWith(expect.any(String), "error");
        expect(renderers.renderGeometry).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
    });

    it("reports storage failure when resetting height", () => {
        const state = makeState();
        state.current.rearSuspension.leftVerticalOffsetMm = 20;
        vi.spyOn(persistence, "saveProjects").mockImplementation(() => { throw new Error("storage unavailable"); });
        bindProjectManager(state, getUiElements(), renderers);
        getNode("#reset-height").click();
        expect(state.current.rearSuspension.leftVerticalOffsetMm).toBe(0);
        expect(renderers.showNotice).toHaveBeenCalledWith("storage unavailable", "error");
    });

    it.each([-80, 80])("centers steering from %i mm without changing other project values", (travel) => {
        const state = makeState();
        const other = createProjectFromTemplate(DEFAULT_TEMPLATE_KEY, "Second", "second");
        state.projects.push(other);
        state.current = other;
        other.steeringRack.rackTravelMm = travel;
        other.steeringRack.tieRodLengthMm = 345;
        other.frontControlArm.leftRotationRad = 0.1;
        const expected = structuredClone(other);
        expected.steeringRack.rackTravelMm = 0;
        const untouched = structuredClone(state.projects[0]);
        const save = vi.spyOn(persistence, "saveProjects").mockImplementation(() => {});
        bindProjectManager(state, getUiElements(), renderers);

        getNode("#reset-steering").click();

        expect(state.current).toEqual(expected);
        expect(state.projects[0]).toEqual(untouched);
        expect(renderers.renderGeometry).toHaveBeenCalledOnce();
        expect(save).toHaveBeenCalledWith(state.projects, state.projectTemplateKeys, state.unreadableProjects);
    });

    it("reports a storage failure when resetting steering", () => {
        const state = makeState();
        state.current.steeringRack.rackTravelMm = 20;
        vi.spyOn(persistence, "saveProjects").mockImplementation(() => { throw new Error("storage unavailable"); });
        bindProjectManager(state, getUiElements(), renderers);

        getNode("#reset-steering").click();

        expect(state.current.steeringRack.rackTravelMm).toBe(0);
        expect(renderers.showNotice).toHaveBeenCalledWith("storage unavailable", "error");
    });

    it("accepts inward and outward camber outer lateral offsets", () => {
        const state = makeState();
        const persist = vi.fn(() => true);
        bindInputs(state, getUiElements(), renderers, persist);
        const input = getNode("#rear-camber-arm-outer-mount-lateral-offset");
        for (const value of [-30, 30]) {
            input.value = String(value);
            input.dispatchEvent(new Event("change"));
            expect(state.current.rearHub.camberArmOuterMountLateralOffsetMm).toBe(value);
        }
        expect(persist).toHaveBeenCalledTimes(2);
        expect(renderers.showNotice).not.toHaveBeenCalled();
    });

    it("accepts positive and negative trailing arm lateral offsets", () => {
        const state = makeState();
        const persist = vi.fn(() => true);
        bindInputs(state, getUiElements(), renderers, persist);
        const input = getNode("#rear-trailing-arm-lateral-offset");
        for (const value of [-30, 30]) {
            input.value = String(value);
            input.dispatchEvent(new Event("change"));
            expect(state.current.rearHub.trailingArmLateralOffsetMm).toBe(value);
        }
        expect(persist).toHaveBeenCalledTimes(2);
        expect(renderers.showNotice).not.toHaveBeenCalled();
    });

    it("accepts positive and negative trailing arm heights", () => {
        const state = makeState();
        const persist = vi.fn(() => true);
        bindInputs(state, getUiElements(), renderers, persist);
        const input = getNode("#rear-trailing-arm-height");
        for (const value of [-30, 30]) {
            input.value = String(value);
            input.dispatchEvent(new Event("change"));
            expect(state.current.rearHub.trailingArmHeightMm).toBe(value);
        }
        expect(persist).toHaveBeenCalledTimes(2);
        expect(renderers.showNotice).not.toHaveBeenCalled();
    });

    it("selects the current project and reports save failures", () => {
        const state = makeState();
        const second = createProjectFromTemplate(DEFAULT_TEMPLATE_KEY, "Second", "second");
        state.projects.push(second);
        vi.spyOn(persistence, "saveProjects").mockImplementation(() => {
            throw new Error("storage full");
        });
        const manager = bindProjectManager(state, getUiElements(), renderers);
        getNode("#project-select").value = "second";
        getNode("#project-select").dispatchEvent(new Event("change"));
        expect(state.current).toBe(second);
        expect(renderers.renderProjectSelect).toHaveBeenCalledOnce();
        expect(renderers.renderGeometry).toHaveBeenCalledOnce();
        expect(manager.persistOrNotify()).toBe(false);
        expect(renderers.showNotice).toHaveBeenCalledWith("storage full", "error");
    });

    it("uses a replacement current project for subsequent input edits", () => {
        const state = makeState();
        const original = state.current;
        const persist = vi.fn(() => true);
        bindInputs(state, getUiElements(), renderers, persist);
        state.current = createProjectFromTemplate(DEFAULT_TEMPLATE_KEY, "Second", "second");
        getNode("#pickup-width").value = "510";
        getNode("#pickup-width").dispatchEvent(new Event("change"));
        expect(state.current.frontLowerControlArmPickup.widthMm).toBe(510);
        expect(original.frontLowerControlArmPickup.widthMm).not.toBe(510);
        expect(persist).toHaveBeenCalledOnce();
    });

    it.each(allProjectFields.filter((field) => field.definition.ui))(
        "matches project validation for UI boundaries on $section.$key",
        (field) => {
            const ui = field.definition.ui!;
            const inputs = ["", "0", "-1"];
            if (field.key !== "strutStaticLengthMm") inputs.push("0.5");
            for (const inputValue of inputs) {
                nodes.clear();
                vi.clearAllMocks();
                const state = makeState();
                const persist = vi.fn(() => true);
                const before = getFieldValue(state.current, field);
                const candidate = structuredClone(state.current);
                (candidate[field.section] as Record<string, number>)[field.key] = Number(inputValue);
                let accepted = true;
                try {
                    validateProject(candidate);
                } catch {
                    accepted = false;
                }
                bindInputs(state, getUiElements(), renderers, persist);
                const input = getNode(`#${ui.id}`);
                input.value = inputValue;
                input.dispatchEvent(new Event("change"));
                expect(getFieldValue(state.current, field)).toBe(accepted ? Number(inputValue) : before);
                expect(persist).toHaveBeenCalledTimes(accepted ? 1 : 0);
                expect(renderers.showNotice).toHaveBeenCalledTimes(accepted ? 0 : 1);
                expect(renderers.renderGeometry).toHaveBeenCalledOnce();
            }
        },
    );

    it("renders current values with registered precision", () => {
        const state = makeState();
        state.current.steeringRack.tieRodLengthMm = 338.25;
        const updateViewer = vi.fn();
        const ui = createUiRenderers(state, getUiElements(), updateViewer);
        ui.renderGeometry();
        for (const field of allProjectFields) {
            const metadata = field.definition.ui;
            if (!metadata) continue;
            const value = getFieldValue(state.current, field);
            expect(getNode(`#${metadata.id}`).value).toBe(
                metadata.precision === undefined ? String(value) : value.toFixed(metadata.precision),
            );
        }
        expect(updateViewer).toHaveBeenCalledWith(state.current);
    });

    it("rejects reversed strut limits and rolls back an unreachable static length", () => {
        const state = makeState();
        const before = structuredClone(state.current);
        const persist = vi.fn(() => true);
        bindInputs(state, getUiElements(), renderers, persist);
        getNode("#strut-min-length").value = String(before.wheelKnuckle.strutMaxLengthMm);
        getNode("#strut-min-length").dispatchEvent(new Event("change"));
        expect(renderers.showNotice).toHaveBeenCalledWith(
            "Strut Min Length must be positive, finite, and less than Strut Max Length.", "error",
        );
        getNode("#strut-static-length").value = "1000";
        getNode("#strut-static-length").dispatchEvent(new Event("change"));
        expect(state.current).toEqual(before);
        expect(persist).not.toHaveBeenCalled();
        expect(renderers.showNotice).toHaveBeenCalledTimes(2);
    });

    it("repositions both struts and persists a valid static length", () => {
        const state = makeState();
        const persist = vi.fn(() => true);
        bindInputs(state, getUiElements(), renderers, persist);
        getNode("#strut-static-length").value = "600";
        getNode("#strut-static-length").dispatchEvent(new Event("change"));
        expect(state.current.wheelKnuckle.strutStaticLengthMm).toBe(600);
        expect(state.current.frontControlArm.leftRotationRad).not.toBe(0);
        expect(state.current.frontControlArm.rightRotationRad).not.toBe(0);
        expect(renderers.showNotice).not.toHaveBeenCalled();
        expect(persist).toHaveBeenCalledOnce();
    });

    it("reports load errors while providing a fallback project", () => {
        vi.spyOn(persistence, "loadProjects").mockImplementation(() => {
            throw new Error("storage corrupt");
        });
        const state = loadProjectState();
        expect(state.initialNotice).toBe("storage corrupt");
        expect(state.projects).toEqual([state.current]);
        expect(state.projectTemplateKeys[state.current.id]).toBe(DEFAULT_TEMPLATE_KEY);
        const save = vi.spyOn(persistence, "saveProjects").mockImplementation(() => {});
        bindProjectManager(state, getUiElements(), renderers);
        getNode("#reset-steering").click();
        expect(save).not.toHaveBeenCalled();
        expect(renderers.showNotice).toHaveBeenCalledWith(
            expect.stringContaining("saved library could not be loaded"), "error",
        );
    });

    it("keeps a new notice visible for its full duration after an earlier notice", () => {
        vi.useFakeTimers();
        vi.stubGlobal("window", globalThis);
        const classes = new Set<string>();
        Object.assign(getNode("#notice"), {
            dataset: {},
            classList: {add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name)},
        });
        try {
            const ui = createUiRenderers(makeState(), getUiElements(), vi.fn());
            ui.showNotice("first");
            vi.advanceTimersByTime(4000);
            ui.showNotice("second");
            vi.advanceTimersByTime(1000);
            expect(classes.has("visible")).toBe(true);
            vi.advanceTimersByTime(3500);
            expect(classes.has("visible")).toBe(false);
        } finally {
            vi.useRealTimers();
        }
    });

    it("formats alignment values and unavailable geometry", () => {
        const ui = createUiRenderers(makeState(), getUiElements(), vi.fn());
        ui.renderAlignmentMeasurements({
            toeMm: [1.24, -2.35], totalToeMm: -1.11,
            camberDeg: [2, -3], casterDeg: [4, 5],
            scrubRadiusMm: [null, 12.34], motionRatio: [0.1234, null],
            wheelRateNPerMm: [7.89, null],
        }, {toeMm: [0.5, 0.6], totalToeMm: 1.1, camberDeg: [1, -2]});
        expect(getNode("#toe-total").textContent).toBe("-1.1 mm total");
        expect(getNode("#scrub-radius-values").textContent).toBe("Left — · Right 12.3 mm");
        expect(getNode("#motion-ratio-values").textContent).toBe("Left 0.123 · Right —");
        expect(getNode("#rear-toe-total").textContent).toBe("1.1 mm total");
        expect(getNode("#rear-toe-sides").textContent).toBe("Left 0.5 mm · Right 0.6 mm");
        expect(getNode("#rear-camber-values").textContent).toBe("Left 1.0° · Right -2.0°");
        ui.renderAlignmentMeasurements(null);
        expect(getNode("#toe-total").textContent).toBe("Unavailable");
        expect(getNode("#toe-sides").textContent).toBe("Geometry constraints cannot be satisfied");
        expect(getNode("#rear-toe-total").textContent).toBe("Unavailable");
    });

    it("selects alignment tabs without changing the parameters tab group", () => {
        const makeItem = (initiallyActive: boolean) => {
            const classes = new Set(initiallyActive ? ["active"] : []);
            const attributes: Record<string, string> = {};
            return {
                classList: {add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name)},
                setAttribute: (name: string, value: string) => { attributes[name] = value; },
                classes, attributes,
            };
        };
        const frontPane = makeItem(true), rearPane = makeItem(false);
        const frontButton = makeItem(true), rearButton = makeItem(false);
        const parameterPane = makeItem(true);
        const group = {
            querySelectorAll: (selector: string) => selector === ".tab-pane"
                ? [frontPane, rearPane] : [frontButton, rearButton],
            querySelector: (selector: string) => ({
                '.tab-pane[data-tab-pane="front"]': frontPane,
                '.tab-pane[data-tab-pane="rear"]': rearPane,
                '.tab-button[data-tab="front"]': frontButton,
                '.tab-button[data-tab="rear"]': rearButton,
            } as Record<string, typeof frontPane>)[selector],
        };
        vi.stubGlobal("document", {
            querySelector: (selector: string) => selector === '[data-tab-group="alignment"]' ? group : getNode(selector),
            querySelectorAll: () => [],
        });
        const ui = createUiRenderers(makeState(), getUiElements(), vi.fn());
        ui.selectAlignmentTab("rear");
        expect(rearPane.classes.has("active")).toBe(true);
        expect(frontPane.classes.has("active")).toBe(false);
        expect(rearButton.attributes["aria-selected"]).toBe("true");
        expect(frontButton.attributes["aria-selected"]).toBe("false");
        expect(parameterPane.classes.has("active")).toBe(true);
        ui.selectAlignmentTab("front");
        expect(frontPane.classes.has("active")).toBe(true);
        expect(rearPane.classes.has("active")).toBe(false);
        expect(frontButton.attributes["aria-selected"]).toBe("true");
        expect(parameterPane.classes.has("active")).toBe(true);
    });
});
