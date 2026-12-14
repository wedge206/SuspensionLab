export function bindHelp(
    button: Pick<HTMLButtonElement, "addEventListener">,
    dialog: Pick<HTMLDialogElement, "showModal" | "close" | "addEventListener" | "getBoundingClientRect">,
): void {
    button.addEventListener("click", () => dialog.showModal());
    dialog.addEventListener("click", (event) => {
        if (event.button !== 0 || event.target !== event.currentTarget) return;
        const bounds = dialog.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right ||
            event.clientY < bounds.top || event.clientY > bounds.bottom) {
            dialog.close();
        }
    });
}

const leftMouseIcon = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a7 7 0 0 0-7 7v6a7 7 0 0 0 14 0V9a7 7 0 0 0-7-7Z"/><path d="M12 2v8M5 10h14"/><path class="help-icon-highlight" d="M6 9a6 6 0 0 1 5-6v6Z"/></svg>`;

export function renderHelpDialog(): string {
    return `  <dialog id="help-dialog" class="template-dialog help-dialog" aria-labelledby="help-heading">
    <form method="dialog">
      <h2 id="help-heading">Help</h2>
      <ul class="help-controls">
        <li>
          ${leftMouseIcon}
          <svg class="help-action-icon help-orbit-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 6 4 2v5l-4 2-4-2V8l4-2ZM8 8l4 2 4-2M12 10v5"/><path d="M4 13c-1.5 1-2 2-1.5 3 1 2 5.5 2.5 10 1.5s8-3 8-5c0-1-1-1.8-2.5-2.2M18 7.5l.5 2.8 2.7-.5"/><path d="M4 13c-1.5 1-2 2-1.5 3 1 2 5.5 2.5 10 1.5s8-3 8-5c0-1-1-1.8-2.5-2.2M18 7.5l.5 2.8 2.7-.5" transform="rotate(90 12 12)"/></svg>
          <span>Left-drag &mdash; Orbit the view</span>
        </li>
        <li>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a7 7 0 0 0-7 7v6a7 7 0 0 0 14 0V9a7 7 0 0 0-7-7Z"/><path d="M12 2v8M5 10h14"/><path class="help-icon-highlight" d="M13 3a6 6 0 0 1 5 6h-5Z"/></svg>
          <svg class="help-action-icon help-pan-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/></svg>
          <span>Right-drag &mdash; Pan the view</span>
        </li>
        <li>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a7 7 0 0 0-7 7v6a7 7 0 0 0 14 0V9a7 7 0 0 0-7-7Z"/><rect class="help-icon-highlight" x="10.5" y="4" width="3" height="5" rx="1.5"/></svg>
          <svg class="help-action-icon help-zoom-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 5 5M7 10h6M10 7v6"/></svg>
          <span>Scroll Wheel &mdash; Zoom in or out</span>
        </li>
        <li>
          ${leftMouseIcon}
          <span class="help-point help-point-draggable" aria-hidden="true"></span>
          <span>Draggable suspension point</span>
        </li>
        <li>
          <span class="help-icon-spacer" aria-hidden="true"></span>
          <span class="help-point" aria-hidden="true"></span>
          <span>Fixed suspension point</span>
        </li>
      </ul>
      <div class="coordinate-note"><span class="axis-icon">XYZ</span><span><strong>Ground-based dimensions</strong><small>Height is measured from the ground plane</small></span></div>
      <div class="template-dialog-actions">
        <button class="button button-primary" type="submit">Close</button>
      </div>
    </form>
  </dialog>
`;
}
