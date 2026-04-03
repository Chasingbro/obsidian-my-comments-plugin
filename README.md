# My Comments (Obsidian Plugin Scaffold)

This is a scaffold project generated from the technical design document.

## Quick Start

1. `npm install`
2. `npm run build`
3. Copy `main.js` and `manifest.json` to your vault plugin folder:
   - `.obsidian/plugins/my-comments/`
4. Enable the plugin in Obsidian.

## Project Structure

- `src/main.ts`: plugin entry
- `src/settings.ts`: settings model and tab
- `src/services/*`: data/path/parser/repo/renderer services
- `src/ui/*`: panel and modal UI components
- `src/commands/*`: commands such as orphan cleanup
