import {allProjectFields} from "../domain/fields";
import type {FieldGroup} from "../domain/fields";

function renderFieldGroup(group: FieldGroup): string {
    return allProjectFields
        .flatMap(({definition}) => definition.ui?.group === group ? [definition.ui] : [])
        .sort((left, right) => left.order - right.order)
        .map(({id, label, hint, unit, min, step}) => `
        <label class="dimension-field" for="${id}">
          <span><strong>${label}</strong><small>${hint}</small></span>
          <span class="dimension-input"><input id="${id}" type="number"${min === undefined ? "" : ` min="${min}"`} step="${step}" /> <small>${unit}</small></span>
        </label>`).join("");
}

export function renderFrontSidebar(): string {
    return `          <div class="tab-pane active" id="tab-front" data-tab-pane="front">
      <details class="build-sequence" open>
        <summary class="geometry-heading"><h2>Front chassis</h2></summary>
        ${renderFieldGroup("front-0")}
        <p class="point-spacing">Front subframe width <strong id="front-point-spacing">— mm</strong></p>
      </details>
      <details class="build-sequence" open>
        <summary class="geometry-heading"><h2>Front Control Arm</h2></summary>
        ${renderFieldGroup("front-1")}
      </details>
      <details class="build-sequence" open>
        <summary class="geometry-heading"><h2>Steering Rack</h2></summary>
        ${renderFieldGroup("front-2")}
      </details>
      <details class="build-sequence" open>
        <summary class="geometry-heading"><h2>Hub &amp; Knuckle</h2></summary>
        ${renderFieldGroup("front-3")}
      </details>
      <details class="build-sequence" open>
        <summary class="geometry-heading"><h2>Suspension</h2></summary>
        ${renderFieldGroup("front-5")}
      </details>
          </div>
`;
}


export function renderRearSidebar(): string {
    return `          <div class="tab-pane" id="tab-rear" data-tab-pane="rear">
            <details class="build-sequence" open>
              <summary class="geometry-heading"><h2>Rear Subframe</h2></summary>
              ${renderFieldGroup("rear-0")}
            </details>
            <details class="build-sequence" open>
              <summary class="geometry-heading"><h2>Rear Hub</h2></summary>
              ${renderFieldGroup("rear-1")}
            </details>
            <details class="build-sequence" open>
              <summary class="geometry-heading"><h2>Rear Trailing Arm</h2></summary>
              ${renderFieldGroup("rear-2")}
            </details>
          </div>
`;
}

export function renderBothSidebar(): string {
    return `          <div class="tab-pane" id="tab-both" data-tab-pane="both">
      <details class="build-sequence" open>
        <summary class="geometry-heading"><h2>Wheel &amp; Tire</h2></summary>
        ${renderFieldGroup("front-4")}
      </details>
          </div>
`;
}

export function renderSettingsSidebar(): string {
    return `          <div class="tab-pane" id="tab-settings" data-tab-pane="settings">
      <label class="suspension-setting" for="front-suspension-type">
        <strong>Front Suspension</strong>
        <select id="front-suspension-type">
          <option value="mac-strut" selected>Mac Strut</option>
          <option value="double-wishbone" disabled>Double Wishbone</option>
          <option value="revoknuckle-super-strut" disabled>RevoKnuckle/Super Strut</option>
        </select>
      </label>
      <label class="suspension-setting" for="rear-suspension-type">
        <strong>Rear Suspension</strong>
        <select id="rear-suspension-type">
          <option value="multi-link" selected>Multi-Link</option>
          <option value="torsion-beam" disabled>Torsion beam</option>
          <option value="double-wishbone" disabled>Double Wishbone</option>
          <option value="chapman-strut" disabled>Chapman Strut</option>
        </select>
      </label>
          </div>
`;
}


export function renderSidebar(): string {
    return `    <aside class="sidebar" data-tab-group="parameters">
        <div class="sidebar-pinned">
          <div class="section-heading">
            <h1>Suspension Parameters</h1>
          </div>
        <div class="tabs-header">
          <button class="tab-button active" data-tab="front">Front</button>
          <button class="tab-button" data-tab="rear">Rear</button>
          <button class="tab-button" data-tab="both">Both</button>
          <button class="tab-button" data-tab="settings">Settings</button>
        </div>
        </div>
        <div class="tabs-content">
${renderFrontSidebar()}${renderRearSidebar()}${renderBothSidebar()}${renderSettingsSidebar()}        </div>
    </aside>
`;
}
