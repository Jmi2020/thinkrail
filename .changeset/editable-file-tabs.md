---
"@thinkrail/web": minor
"@thinkrail/server": minor
---

File tabs are editable: type in the Source view and save with Mod+S or the Save button. A save is refused
when the file changed on disk since editing started — the agent edited it, say — and a banner offers
Reload or Overwrite. Unsaved tabs show a dot and ask before closing, a save says "Saved", and undo/redo
work, including back to the saved text.
