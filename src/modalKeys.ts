/** Called instead of the workspace key router while a modal owns focus. */
export function isolateModalKey(event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'preventDefault' | 'stopImmediatePropagation'>, editable: boolean, close: () => void) {
  const escape = event.key === 'Escape';
  const workspaceKey = event.key === 'Delete' || event.key === 'Backspace' ||
    ['[', ']'].includes(event.key) || ['BracketLeft', 'BracketRight'].includes(event.code) ||
    ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z');
  if (escape || (!editable && workspaceKey)) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (escape) close();
  }
}
