import {afterEach, expect, it, vi} from "vitest";

const controls = vi.hoisted(() => ({
    scrub: Object.assign(new EventTarget(), {checked: true}),
    ticks: Object.assign(new EventTarget(), {checked: true}),
    wheel: Object.assign(new EventTarget(), {checked: false}),
    setScrub: vi.fn(),
    setTicks: vi.fn(),
    setWheel: vi.fn(),
    selectAlignmentTab: vi.fn(),
    onSuspensionDrag: undefined as ((axle: "front" | "rear") => void) | undefined,
}));

vi.mock("./ui/page", () => ({renderPage: () => "<header>toolbar</header>"}));
vi.mock("./ui/elements", () => ({
    getUiElements: () => ({
        scrubGeometryToggle: controls.scrub,
        tickMarksToggle: controls.ticks,
        wheelToggle: controls.wheel,
    }),
}));
vi.mock("./ui/inputs", () => ({bindInputs: vi.fn()}));
vi.mock("./ui/projectManager", () => ({
    loadProjectState: () => ({current: {}, initialNotice: ""}),
    bindProjectManager: () => ({persistOrNotify: vi.fn()}),
}));
vi.mock("./ui/renderers", () => ({
    createUiRenderers: () => ({
        renderProjectSelect: vi.fn(),
        renderGeometry: vi.fn(),
        renderAlignmentMeasurements: vi.fn(),
        selectAlignmentTab: controls.selectAlignmentTab,
        showNotice: vi.fn(),
    }),
}));
vi.mock("./viewer/scene", () => ({
    ChassisScene: class {
        constructor(
            _host: unknown, _onChange: unknown, _onError: unknown, _onAlignment: unknown, _project: unknown,
            onSuspensionDrag: (axle: "front" | "rear") => void,
        ) {
            controls.onSuspensionDrag = onSuspensionDrag;
        }
        setScrubRadiusGeometryVisible = controls.setScrub;
        setRearTickMarksVisible = controls.setTicks;
        setWheelVisible = controls.setWheel;
        update() {}
        dispose() {}
    },
}));

afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
});

it("renders the page before binding the theme selector", async () => {
    const app = {innerHTML: ""};
    const select = Object.assign(new EventTarget(), {value: ""});
    const lightTheme = {disabled: true};
    const helpButton = new EventTarget();
    const helpDialog = Object.assign(new EventTarget(), {showModal: vi.fn()});
    const append = vi.fn();
    vi.stubGlobal("document", {
        head: {append},
        querySelector: (selector: string) => {
            if (selector === "#app") return app;
            if (selector === "#theme-select") return app.innerHTML ? select : null;
            if (selector === "#light-theme") return lightTheme;
            if (selector === "#help-button") return helpButton;
            if (selector === "#help-dialog") return helpDialog;
            if (selector === "#viewport") return {};
            return null;
        },
    });
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("localStorage", {getItem: () => null, setItem: vi.fn()});

    await import("./main");
    await vi.waitFor(() => expect(controls.setTicks).toHaveBeenCalledWith(true));
    expect(controls.setWheel).toHaveBeenCalledWith(false);
    controls.onSuspensionDrag!("rear");
    expect(controls.selectAlignmentTab).toHaveBeenCalledWith("rear");
    controls.onSuspensionDrag!("front");
    expect(controls.selectAlignmentTab).toHaveBeenCalledWith("front");
    controls.ticks.checked = false;
    controls.ticks.dispatchEvent(new Event("change"));
    expect(controls.setTicks).toHaveBeenLastCalledWith(false);
    expect(controls.setScrub).toHaveBeenCalledTimes(1);
    controls.ticks.checked = true;
    controls.ticks.dispatchEvent(new Event("change"));
    expect(controls.setTicks).toHaveBeenLastCalledWith(true);
    controls.wheel.checked = false;
    controls.wheel.dispatchEvent(new Event("change"));
    expect(controls.setWheel).toHaveBeenLastCalledWith(false);
    controls.wheel.checked = true;
    controls.wheel.dispatchEvent(new Event("change"));
    expect(controls.setWheel).toHaveBeenLastCalledWith(true);
    expect(app.innerHTML).toBe("<header>toolbar</header>");
    expect(append).toHaveBeenCalledWith(lightTheme);
    expect(select.value).toBe("dark");
    expect(lightTheme.disabled).toBe(true);
    select.value = "light";
    select.dispatchEvent(new Event("change"));
    expect(lightTheme.disabled).toBe(false);
});
