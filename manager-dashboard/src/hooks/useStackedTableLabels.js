import { useEffect } from "react";

// Copies each table's column headings onto its body cells as data-label,
// so the mobile CSS in index.css can show "Label  value" pairs per row.
function labelTables(root) {
  root.querySelectorAll("table").forEach((table) => {
    const headers = [...table.querySelectorAll("thead tr:last-child th")].flatMap((th) =>
      Array(Number(th.colSpan) || 1).fill(th.textContent.trim())
    );
    if (headers.length === 0) return;
    table.querySelectorAll("tbody tr").forEach((tr) => {
      let col = 0;
      [...tr.children].forEach((cell) => {
        const span = Number(cell.colSpan) || 1;
        const label = span === 1 ? headers[col] : "";
        if (label) {
          if (cell.getAttribute("data-label") !== label) cell.setAttribute("data-label", label);
        } else if (cell.hasAttribute("data-label")) {
          cell.removeAttribute("data-label");
        }
        col += span;
      });
    });
  });
}

export function useStackedTableLabels(ref) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return undefined;
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => labelTables(root));
    };
    schedule();
    const observer = new MutationObserver(schedule);
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [ref]);
}
