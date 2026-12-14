export function renderAlignmentPanel(): string {
  return `      <section class="alignment-panel" aria-labelledby="alignment-heading" data-tab-group="alignment">
        <div class="geometry-heading"><h2 id="alignment-heading">Dynamic Alignment</h2></div>
        <div class="tabs-header" role="tablist" aria-label="Alignment axle">
          <button class="tab-button active" id="alignment-tab-button-front" type="button" role="tab" aria-selected="true" aria-controls="alignment-tab-front" data-tab="front">Front</button>
          <button class="tab-button" id="alignment-tab-button-rear" type="button" role="tab" aria-selected="false" aria-controls="alignment-tab-rear" data-tab="rear">Rear</button>
        </div>
        <div class="alignment-tabs-content">
        <div class="tab-pane active" id="alignment-tab-front" data-tab-pane="front" role="tabpanel" aria-labelledby="alignment-tab-button-front">
        <div class="alignment-grid">
          <article class="alignment-card">
            <h3>Toe</h3>
            <strong id="toe-total">—</strong>
            <small id="toe-sides">Left — mm · Right — mm</small>
          </article>
          <article class="alignment-card">
            <h3>Camber</h3>
            <strong id="camber-values">Left —° · Right —°</strong>
            <small>Wheel inclination from vertical</small>
          </article>
          <article class="alignment-card">
            <h3>Caster</h3>
            <strong id="caster-values">Left —° · Right —°</strong>
            <small>Steering axis angle from vertical</small>
          </article>
          <article class="alignment-card">
            <h3>Scrub Radius</h3>
            <strong id="scrub-radius-values">Left — mm · Right — mm</strong>
            <small>Tire centerline to steering-axis ground intersection</small>
          </article>
          <article class="alignment-card">
            <h3>Motion Ratio</h3>
            <strong id="motion-ratio-values">Left — · Right —</strong>
            <small>Strut travel ÷ vertical wheel travel</small>
          </article>
          <article class="alignment-card">
            <h3>Wheel Rate</h3>
            <strong id="wheel-rate-values">Left — N/mm · Right — N/mm</strong>
            <small>Spring rate × motion ratio²</small>
          </article>
        </div>
        </div>
        <div class="tab-pane" id="alignment-tab-rear" data-tab-pane="rear" role="tabpanel" aria-labelledby="alignment-tab-button-rear">
          <div class="alignment-grid rear-alignment-grid">
            <article class="alignment-card">
              <h3>Toe</h3>
              <strong id="rear-toe-total">—</strong>
              <small id="rear-toe-sides">Left — mm · Right — mm</small>
            </article>
            <article class="alignment-card">
              <h3>Camber</h3>
              <strong id="rear-camber-values">Left —° · Right —°</strong>
              <small>Wheel inclination from vertical</small>
            </article>
          </div>
        </div>
        </div>
      </section>
`;
}
