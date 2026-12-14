import {renderToolbar, renderTemplateDialog} from "./toolbar";
import {renderHelpDialog} from "./helpDialog";
import {renderSidebar} from "./sidebar";
import {renderAlignmentPanel} from "./alignmentPanel";

export {renderToolbar, renderSidebar, renderAlignmentPanel};

export function renderPage(): string {
    return `${renderToolbar()}${renderTemplateDialog()}${renderHelpDialog()}  <main class="workspace">
${renderSidebar()}    <section class="analysis-area">
      <div class="viewport" id="viewport" aria-label="3D suspension model with control arms, tie rods, knuckles, and struts">
        <div class="viewport-toggles">
          <label for="show-scrub-geometry">
            <input id="show-scrub-geometry" type="checkbox" checked />
            <span>Show virtual geometry</span>
          </label>
          <label for="show-tick-marks">
            <input id="show-tick-marks" type="checkbox" checked />
            <span>Show Tick Marks</span>
          </label>
          <label for="show-wheel">
            <input id="show-wheel" type="checkbox" />
            <span>Show Wheel</span>
          </label>
        </div>
        <div class="viewport-hint">Drag to orbit · hover and drag a ball joint vertically to move the arm</div>
      </div>
${renderAlignmentPanel()}    </section>
  </main>
  <div id="notice" class="notice" role="status" aria-live="polite"></div>
`;
}
