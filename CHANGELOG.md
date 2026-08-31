# Changelog

## 1.0.0

Initial release.

- Anchor a Scene Region to a Token with `Shift+R`, release with `Shift+Alt+R`.
- Anchored regions follow their token, preserving the offset they had when anchored.
- Rectangle, circle, ellipse and polygon shapes are all translated, including holes.
- Player-moved tokens are relayed to the active GM, who applies the region update.
- Anchors self-heal: deltas are measured from the last synced position, so moves
  made while no GM was connected are caught up in one step.
- Optional elevation following and scene-load re-sync.
