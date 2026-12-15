# Vault — local data saver

A private, offline app for saving notes, files, links, photos, videos and messages into folders, with search.
Nothing is uploaded anywhere: the vault is a plain folder on disk (default `C:\Users\<you>\Vault`).

## How data is stored
| In the app | On disk |
|---|---|
| Folder | a real folder |
| Note | `Title.md` |
| Link | `Title.url` (Windows internet shortcut, double-click works in Explorer) |
| Message | `Title.message.md` (sender/app/date at the top) |
| Photo / video / file | the file itself, copied in |
| Deleted items | `.vault/trash/` inside the vault (restore by moving back) |

## Using it
- **New** button or **Ctrl N** for a note; drag files from Explorer onto the window to add them.
- **Ctrl V** anywhere: a URL becomes a saved link, other text becomes a message.
- **Ctrl K** to search. Filters: `type:photo`, `type:link`, `type:note`, `type:message`, `type:video`, `type:doc`.
- Right-click any card or folder for rename / move / delete / show in Explorer.
- **Ctrl Alt V** anywhere in Windows opens Vault (also starts it when closed, via the Start-menu shortcut).
  Change or turn it off with the keyboard button at the bottom of the sidebar.
- Files inside notes: the paperclip button, `/file`, or drop files onto an open note. They're copied to
  `.vault/attachments/` and shown as cards; click to open, Ctrl+click to show in Explorer.

## Phone app (Android)

- The phone keeps its own vault inside the app's private storage. Nothing syncs yet (LAN sync is a later step).
  **Uninstalling the phone app deletes the phone's vault.** Updating does not.
- Install/update: on the PC open **Update**, tick *Also make the phone app*, update, then **Show phone file**. Send
  `Vault-<version>.apk` to the phone (cable, Drive, chat), tap it and choose Install ("Install unknown apps" must be
  allowed once). Installing over the old version keeps the phone's data.
- The APK is signed with the key in `%USERPROFILE%\.vault-android\`. **Back that folder up**: Android only accepts
  updates signed with the same key. Without it you'd have to uninstall (and lose the phone vault) to update.
- Build by hand: `npm run release -- --android` (needs JDK 17 and the Android SDK/NDK at `D:\Android\Sdk`).

## Disk space

- Build output (~8 GB cache, installers) lives in `D:\VaultBuild\target` (set in `src-tauri/.cargo/config.toml`), not in OneDrive.
- Each update deletes the previous installer and phone APK, keeping only the newest.
- Deleted items sit in the vault's trash until you use **Trash → Empty trash** (sidebar footer).

## Development
```
npm install
npm run tauri dev      # run with hot reload
npm run tauri build    # produce installer in src-tauri/target/release/bundle/nsis/
cd src-tauri && cargo test --lib
```

## Roadmap
1. ✅ Core: vault, folders, notes, links, messages, file import, previews, basic search
2. Link previews (title/thumbnail), chat-export import (WhatsApp/Telegram/Discord)
3. Indexed full-text search (SQLite FTS5) incl. PDF/Word text
4. Semantic search + OCR + image search (local models)
5. LAN-only sync PC ↔ phone (same Wi-Fi only)
6. Android app (Tauri mobile)
