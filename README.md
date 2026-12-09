# Compare and selectively restore FreeCAD settings

Free in-browser utility: compare an old FreeCAD `user.cfg` with a fresh one and create a separate merged configuration from the parameter groups you select.
Open it: https://bsw1223good.github.io/freecad-cfg-merge/

Useful after an upgrade (for example to FreeCAD 26.3) when you start with a fresh configuration but want some of your old preferences back.

## How to use
1. Close all running FreeCAD instances. Back up both your old configuration folder and the new version's configuration folder.
2. Start the new FreeCAD version once with a fresh configuration and close it, so it writes a fresh `user.cfg`.
3. Open both files in the page. Review the settings that differ or exist only in the old file, by group.
4. Select the groups to restore and download `user-merged.cfg`. Rename it to `user.cfg` only when you install it, with FreeCAD closed.
5. If problems occur, close FreeCAD and restore your untouched fresh configuration backup.

## What it does and does not do
- The merged file starts with the fresh `user.cfg` and copies eligible old parameters from the selected groups, including unchanged parameters in those groups. Old values can override new defaults or restore obsolete settings even when their types match.
- Differences may include old defaults and automatically saved settings, not just your personal changes.
- Web addresses and file paths are flagged where recognized. Detected type conflicts are skipped.
- Supports selected FreeCAD parameter-file structures and the FCInt, FCUInt, FCFloat, FCBool and FCText types; detected unsupported or ambiguous structures (other types, DOCTYPE, processing instructions, invalid values, non-UTF-8 files) are rejected.
- It does not validate whether an old preference is still meaningful or compatible with a newer FreeCAD version.
- Files are processed in your browser and are not uploaded or modified.
- Tested once against FreeCAD 26.3 in an isolated configuration: merged values were loaded, kept after FreeCAD saved on exit, and unselected and new values were preserved.

Not affiliated with the FreeCAD project. Optional usage statistics are off unless you allow them (see the page footer).

## Development
`npm install` then `node test.mjs`. MIT License.
