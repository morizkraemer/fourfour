const THRESHOLD_PX = 2;

/**
 * Follow a vertical drag that begins with `event` (pointerdown) on `element`. The pointer is captured, so the drag goes
 * on outside the control and the window. `onStart` comes once the pointer has really moved (a click or a double-click
 * is not a drag), `onMove(dy, event)` gets the pixels since the last call, down is positive, `onEnd` always follows
 * `onStart`. Returns a function that ends the drag.
 */
export function verticalDrag(element, event, { onStart, onMove, onEnd }) {
  let lastY = event.clientY;
  let dragging = false;
  const { pointerId } = event;

  function move(e) {
    if (e.pointerId !== pointerId) return;
    const dy = e.clientY - lastY;
    if (!dragging) {
      if (Math.abs(dy) < THRESHOLD_PX) return;
      dragging = true;
      onStart?.();
    }
    lastY = e.clientY;
    if (dy !== 0) onMove(dy, e);
  }

  function end(e) {
    if (e && e.pointerId !== pointerId) return;
    element.removeEventListener('pointermove', move);
    element.removeEventListener('pointerup', end);
    element.removeEventListener('pointercancel', end);
    element.removeEventListener('lostpointercapture', end);
    if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
    if (dragging) onEnd?.();
    dragging = false;
  }

  element.setPointerCapture(pointerId);
  element.addEventListener('pointermove', move);
  element.addEventListener('pointerup', end);
  element.addEventListener('pointercancel', end);
  element.addEventListener('lostpointercapture', end);
  return () => end();
}
