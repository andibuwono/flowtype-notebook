// Use the live notebook gutter, which varies with the cell type, theme and viewport.
export function inputBounds(cell: HTMLElement): DOMRect | undefined {
  const inputs = cell.querySelectorAll(':scope > .jp-Cell-inputWrapper :is(.jp-InputArea-editor,.jp-MarkdownOutput)');
  for (const input of inputs) {
    const bounds = input.getBoundingClientRect();
    if (bounds.width > 0) return bounds;
  }
  return undefined;
}

export function alignToInput(cell: HTMLElement, child: HTMLElement): void {
  const input = inputBounds(cell);
  if (!input) return;
  const box = cell.getBoundingClientRect();
  const style = getComputedStyle(cell);
  child.style.marginLeft = Math.max(0, input.left - box.left - cell.clientLeft - parseFloat(style.paddingLeft)) + 'px';
  child.style.marginRight = Math.max(0, box.right - input.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight)) + 'px';
}
