// Older job rows can still carry the editor's original English diagnostic.
export function editErrorCode(message?: string | null) {
  switch (message) {
    case "This edit has no history.":
    case "edit_no_history":
      return "edit_no_history";
    case "No edit to undo.":
    case "edit_no_undo":
      return "edit_no_undo";
    case "No edit to redo.":
    case "edit_no_redo":
      return "edit_no_redo";
    default:
      return null;
  }
}
