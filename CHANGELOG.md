# Changelog

iPhone and iPad builds go to TestFlight (beta) and the [App Store](https://apps.apple.com/app/id6826704085). Mac and Android app releases are on [GitHub Releases](https://github.com/bradleycowdrey/cowdrey-md/releases). The web app at [bradcowdrey.com/cowdrey-md](https://bradcowdrey.com/cowdrey-md) updates with every push to `main`.

Versions follow [Semantic Versioning](https://semver.org) from 2.0.0: **major** (3.0.0) for a big change in how the app works or stores documents, **minor** (2.1.0) for new features, **patch** (2.0.1) for fixes and polish. Every platform shares one version number.

## Unreleased

- **™ beside the logo.** The Cowdrey.MD logo in the title bar and in About now carries a trademark sign at its top right, on the web, Mac, Windows and iPad, and in About on iPhone and Android. The iPhone share sheet names the app Cowdrey.MD™. The Mac and iPad App Store screenshots and the Google Play banner show it too.

## 2.2.2

Ready for the App Store, on the Mac and on iPhone and iPad.

- **Move to… never leaves two copies.** If macOS doesn't let the app remove the original (in the sandboxed Mac App Store version, outside folders you've given it), the copy is taken back out and the file stays where it was.
- **Clearer messages when macOS doesn't allow a rename or move:** they say why and point to Save As….
- **App Store:** 2.2.2 replaces 2.1.1 in App Review for iPhone, iPad and Mac.

## 2.2.1

- **A warning before saving over a file.** In the Mac and Windows apps, Save As…, Save a copy…, every export, Save as PDF… and Move to… ask “Replace “Notes.md”?” when a file with that name is already in the folder. Cancel (or Esc) leaves both files as they were. Saving a document to its own file with Save doesn't ask, as in Word.
- **The file type is added if you leave it off.** A name typed without `.md` (or `.pdf`, `.docx`, `.html`) is saved with it, and checked for a file already there.

## 2.2.0

Files work the way they do in Word and Acrobat, on the Mac and in the new Windows app.

- **Cowdrey.MD for Windows.** A Windows installer (`Cowdrey.MD-Setup.exe`, and an `.msi`) for 64-bit Windows 10 and 11, on the same release as the Mac app. Double-click a Markdown file in File Explorer to open it; opening another while the app runs adds it as a tab in the same window. Ctrl shortcuts, Show in File Explorer, Save as PDF straight to a file (through Microsoft Edge WebView2), and the window titled “Report.md - Cowdrey.MD”, with a * while it has unsaved changes.
- **A File menu like Word's.** New, Open, Open recent, then Close; then Save, Save As…, **Save a copy…** and Save all; then **Duplicate**, **Rename…**, **Move to…**, **Revert to saved…** and **Show in Finder**. Items that can't be used yet are greyed out, in the in-app menu and the Mac menu bar.
- **Rename… renames the file.** For a document saved as a file, Rename… (or typing a new name in the title box and pressing Return) renames the file in its folder and keeps it open; Open recent follows it. A name already used in that folder is refused, and Escape in the title box puts the old name back.
- **Save a copy…** writes the current text to another file and keeps you working on the original, as Word's Save a Copy does. **Duplicate** opens an untitled copy in a new tab beside the original; saving it starts in the original's folder.
- **Move to…** moves the file to another folder and keeps it open. **Revert to saved…** asks, then goes back to the file as it is on disk now (the text you had stays in Version history).
- **Save As, Save a copy and every export start in the document's folder**, named after it.
- **The window shows the document.** On the Mac the title bar has the file's name and icon (⌘-click it to see its folders), and the close button shows a dot while there are unsaved changes.
- **Safer saving.** The new text is written beside the file and then swapped in, so a crash or a full disk never leaves half a file. A read-only file isn't changed: Save explains and offers Save As….
- **Files from Windows stay as they were.** A file with Windows line endings (CRLF) or a byte-order mark opens without being marked as changed, and is saved back the same way.
- **Opening a file replaces an untouched start page**, as Word replaces its blank document, so double-clicking a file doesn't leave the welcome page open beside it.
- **Tests:** `tests/files.mjs` checks twenty file-management scenarios against how Word and Acrobat behave, on the Mac and on Windows.

## 2.1.1

Save as PDF, on every platform.

- **Save as PDF… on the Mac.** File → Save as PDF… (⌥⌘P) asks where to save, then writes the PDF straight away: no print dialog. It uses your paper size (Letter or A4) and margins, the text can be selected and searched, and pictures, tables, equations and diagrams come out as they look on the page. The file is named after the document.
- **Save PDF… on iPhone and iPad** saves the PDF to Files (On My iPhone, iCloud Drive or another provider). **Share PDF…** still sends it to Mail, Messages or AirDrop.
- **Save PDF… on Android** saves the PDF through the system's Save to picker (Downloads, Drive or another folder). **Share PDF…** still sends it through the share sheet.
- **In the web app,** Save as PDF… opens the print dialog with the page laid out for it: choose Save as PDF there. **Print…** is now its own command everywhere.

## 2.1.0

A new look in the Cowdrey family style, and Cowdrey.MD on its way to Google Play.

- **A new app icon.** Built like the other Cowdrey apps' icons: the letters MD sit in the opening of the C, on every platform (Mac, iPhone, iPad, Android and the web app's icon).
- **The logo in the app.** The title bar shows the new app icon.
- **Diagrams.** Mermaid labels are measured and drawn in the same font, so they fit their boxes and are never cut off.
- **iPad sidebar.** The sidebar slides over a lightly dimmed page instead of a blurred one, so the page behind stays readable.
- **Word counts agree.** The Documents list and version history count a document's words the way the status bar does (equations, diagrams, code labels and footnotes left out), so a document shows one number everywhere.
- **Small screens.** On iPhone the five page-style cards fit across the Format sheet, on an iPad held upright the status bar's credit line shows in full, with Reduce Transparency on, the page behind the sidebar is dimmed instead of blurred, and on a phone the Edit button steps aside while the document list is open.
- **iPad Export menu.** Markdown, Word and web page copies say Share…, as on the iPhone, since they go through the share sheet.
- **New App Store screenshots** for iPhone, iPad and Mac, on the Cowdrey family template: dark mode, with the Mac pictures on a MacBook, and realistic business documents: a project plan, meeting notes, unit economics with margin, payback and forecast formulas, a pilot report, a client proposal and release notes. Headlines are two lines on iPhone and iPad, and the Mac window is shown at its real size.
- **Android and Google Play.** A Google Play closed test with its store listing and pictures; the copy installed from Google Play leaves updates to Play (no Check for updates, and it never offers the APK from GitHub), while the APK from GitHub updates itself as before.

## 2.0.2

Android and the Mac now work like the iPhone app.

- **Android shares like the iPhone.** Share Markdown, Word and web page now open the Android share sheet (Gmail, Drive, Messages, Nearby Share) instead of a Save dialog, and **Share PDF…** makes a PDF and shares it in one step. Save as a file… still saves to your phone.
- **The Mac has a share menu.** **File → Share…** and **Share Cowdrey.MD** open the Mac share menu (Mail, Messages, AirDrop, Notes).
- **The Mac picks up changes made elsewhere.** A file you have open is refreshed when you come back to Cowdrey.MD, if it was changed in another app or synced from another Mac, as on iPhone and Android. Your unsaved edits are never replaced.
- **Appearance on the Mac.** Match system, Light and Dark are in the View menu.
- **Clearer wording.** The Mac app says documents are saved on this device, the welcome document lists Word and PDF export, and shortcuts show Ctrl on Android, Windows and Linux.
- **Terms of Use and Privacy** now name the Mac app's own storage and TestFlight.

## 2.0.1

Small polish across every platform, from a screen-by-screen review.

- **Top bar and menus.** The Heading 1 style sample is no longer cut off, ticked menu rows are the same height as the rest, Heading 4 has its own icon, and a long title ends in an ellipsis. On the Mac, Word export is named like the other exports.
- **Sidebar and tabs.** In dark mode the selected Outline or Documents tab looks raised, the new-tab button has a hover highlight, and a long folder name no longer makes its row taller.
- **Dialogs.** Links use the app's blue, shortcut rows have unbroken lines, and Delete buttons are readable in dark mode.
- **iPhone, iPad and Android.** Messages no longer cover the Edit button or the formatting bar, the documents list has larger buttons, and page style cards scroll to the edge of the sheet.
- **The page.** Task lists wrap under their text and nest properly, quotes lose a stray gap, and the table of contents is evenly spaced.
- **Printing.** Printing from dark mode uses dark text on white paper, headings stay with their text, rules print and Copy buttons don't.
- **Keyboard.** Focus rings are complete on the menu bar, tabs, zoom slider and version list.

## 2.0.0

Cowdrey.MD 2.0 brings together everything since 1.0: a full writing app on Mac, iPhone, iPad, Android and the web.

- **Write anywhere.** Native apps for Mac, iPhone, iPad and Android, and the web app, with a Pages- and Word-style layout on phones and tablets.
- **Your files, where they live.** Open and save files in place in the Mac, iPhone, iPad and Android apps, make Cowdrey.MD your default Markdown app, and keep a **sync folder** (such as iCloud Drive) so every device shows the same documents.
- **Find and organize.** Search every document, folders, pins, sorting, and **version history** with undoable restore.
- **Share and publish.** PDF on every platform, Word documents, web pages, Markdown, and the system share sheet with print.
- **Write comfortably.** Keep your place between writing and reading, editor and code line numbers, focus and typewriter modes, and a blurred background behind every panel.
- **Clear terms.** Terms of Use and Privacy written for every app, asked again when they change, at most once a month.

The 1.0.x notes below list each step along the way.

## 1.0.36

- **Keep your place between writing and reading.** Tap Done and the page opens at the paragraph you were editing, at the same height on the screen; tap Edit and the editor opens at the paragraph you were reading, with the cursor there. The same goes for switching between Editor only and Preview only on a computer.
- Sharing Cowdrey.MD shows its icon without the empty card 1.0.34 and 1.0.35 showed.

## 1.0.35

- **Code line numbers**, a new option beside **Editor line numbers** (View menu, the View ribbon, and More › Writing on phones). It numbers each line of the code blocks on the page, in print and PDF, in the web page export and in Word documents. Copying a code block leaves the numbers out. Prose is never numbered: its lines move with the page width and text size.

## 1.0.34

- **Sharing Cowdrey.MD shows the Cowdrey.MD icon** at the top of the share sheet (1.0.32 showed a generic link icon).

## 1.0.33

- **The page blurs behind dialogs and panels** (About, Version history, the Format, Insert, Share and More panels, and the sidebar on narrow screens), so what's in front is easy to read. With Reduce Transparency on, the page dims instead.

## 1.0.32

- **About shows the Cowdrey.MD icon**, in light and dark mode (the mark had blended into its square), and the version number on iPhone, iPad and Android too.
- **Sharing Cowdrey.MD shows its name and icon** at the top of the share sheet, and sends the link with a short message. On Android, Share Cowdrey.MD opens the Android share sheet.
- The iPhone app is checked in the iPhone Simulator on every change: the share sheet, PDF, print panel, file picker and About box are photographed and reviewed.

## 1.0.31

- **iPhone and iPad: the share sheet, file pickers and print panel open where they should.** They could open from the middle of the screen, partly off it (as Share Cowdrey.MD with a friend did). They now open in a window of their own that covers the screen.

## 1.0.30

- **PDF everywhere.** Print or save as PDF now works in the Mac, iPhone, iPad and Android apps, not just in a browser. On iPhone and iPad, **Share PDF** makes the PDF and opens the share sheet (Save to Files, Mail, AirDrop). The page prints on its own, at your paper size and margins.
- **Word documents.** Export a `.docx` that opens in Word, Pages and Google Docs, with headings, lists, checklists, quotes, tables, links, code, pictures, and equations and diagrams as pictures.
- **Files stay where they are on iPhone, iPad and Android.** A file you open with Open… stays in iCloud Drive, On My iPhone or wherever it is, and your edits are saved back to it. **Save to Files** does the same for a new document. If the file was also changed in another app, that version is kept in Version history.
- **Sync folder.** Choose a folder, for example in iCloud Drive, and every document is also kept there as a Markdown file. Use the same folder on your Mac, iPhone, iPad or Android phone and they all show the same documents. Subfolders become folders in the Documents list. A document changed in two places keeps both versions.
- **Search every document** from the Documents list. Results show each match in context; open one and Find shows the matches.
- **Folders, pins and sorting.** Make folders, move documents into them, pin documents to the top, and sort by last edited, title or date created.
- **Version history.** Cowdrey.MD keeps earlier versions of each document on your device for 90 days: when you open it, every 10 minutes while you edit, and before anything replaces its text. Restore one from Version history (Undo takes you back).
- The terms describe files and sync folders you choose, and the cloud services that hold them.

## 1.0.29

- **iPhone: the share sheet now rises from the bottom of the screen at full width**, like in other apps, instead of opening as a squeezed panel cut off at the right edge. Drag it up for more options. On iPad it points at the Share button.

## 1.0.28

- **iPhone and iPad: the Share button opens the full share sheet.** Sharing a document (Markdown or web page) or sharing Cowdrey.MD now uses the system share sheet directly, pointing from the Share button. Before, it could open squeezed and cut off at the edge of the screen.

## 1.0.27

- **Updated terms are asked about automatically.** Whenever the Terms of Use and Privacy change, Cowdrey.MD asks you to agree to the new version, no more than once a month. It notices both new terms built into an update and terms changed on bradcowdrey.com/legal, which it checks at most once a day.
- **The terms are fuller:** where documents are kept in each app, email sign-ups on bradcowdrey.com, the terms Apple requires for App Store apps, and the usual sections on licences, pre-release versions, open-source software, export controls and security.

## 1.0.26

- **Android: Open with Cowdrey.MD.** Tap a Markdown file in Files, Google Drive, Gmail or any file manager and choose Cowdrey.MD; pick **Always** to make it the default. The file opens as a document, named from the file (or from its first heading when the app sending it gives no name).

## 1.0.25

- **Cowdrey.MD can be your default app for Markdown files on iPhone and iPad.** In Files, touch and hold a .md file, tap Get Info, then choose Cowdrey.MD under Always Open With. The app now declares the Markdown file type, so iOS lists it under Open With and Always Open With.
- A Markdown file handed over while Cowdrey.MD is in the background opens as soon as you switch to it.

## 1.0.24

- **One tap opens a document** from the document list on iPhone and iPad. Before, the first tap only revealed a hidden delete button (iOS spends a tap on hover-only controls) and a second tap was needed.
- On touch screens the delete button in the document list is always shown, so it can be reached at all.
- On iPad, one tap on the ✕ of a tab with unsaved changes closes it (it used to need two).
- A test now fails if any control is shown or hidden only on hover outside mouse and trackpad devices.

## 1.0.23

- **Undo and Redo grey out** in the ribbon and the Edit menu when there's nothing to undo or redo, instead of doing nothing when pressed (the phone toolbar already did).
- Every arrow and chevron control was checked at desktop, tablet and phone sizes. A new test fails if any of them ignores a press without being greyed out.

## 1.0.22

- **‹ Documents** on iPhone and Android now works both ways: the first press opens your document list, the second goes back to the document.

## 1.0.21

- **The title bar clears the status bar** on Android 15 tablets, foldables and phones held sideways, and on iPad. Before, the clock strip covered the top of the icon, the File/Edit… menus, Share app and Export.
- **Android: Check for updates** (··· → Help) finds a newer version and downloads it; open it and tap Update, and your documents are kept. It also checks once a day.
- **Android: Back closes an open dialog** before panels or editing.

## 1.0.20

- **Cowdrey.MD for Android**, built from the same code as the Mac and iPhone apps, with the same Pages- and Word-style phone layout.
  - **Open…** and **Save** use Android's system file picker (Google Drive, Downloads, any folder).
  - The **Back button** closes the open panel, then the document list, then leaves editing.
  - Adaptive icon that fits round and squircle launchers.

## 1.0.19

- **Line numbers no longer cover the text.** On iPhone, and in any narrow window showing only the editor, the numbers overlapped the start of each line. The text now always starts after the numbers.

## 1.0.18

- **Appearance (Automatic, Light, Dark) is at the top of the ··· menu on iPhone**, so you can switch it from the reading view or while editing. It's still in Format → Page too.

## 1.0.17

iPhone and iPad app refinements:
- **"Open in Cowdrey.MD"** from Files, Mail or any app now opens the file as a document.
- **Feels like a native app:** no text selection or callouts on toolbars, the interface doesn't pinch-zoom or bounce, and buttons are at least 44 pt.
- **Pinch the page** to make its text larger or smaller. **Swipe in from the left edge** for your documents.
- **The formatting bar shows what's applied** (bold, italic, lists, quote…), and Undo and Redo grey out when there's nothing to undo or redo.
- **Dynamic Type:** toolbars, panels and lists follow your iOS text size.
- **VoiceOver:**
  - Panels are true modal sheets: the app behind is inert, focus stays inside, and it returns to the button that opened the panel.
  - The style and title buttons announce their visible text.
- **The welcome document describes the iPhone layout**: Edit and Done, the formatting bar, and saving on this device.

## 1.0.16

- **The iPhone layout works like Pages and Word for iPhone.**
  - **Reading view.** The page fits the screen. Tap **Edit**, or double-tap a paragraph, to write there.
  - **Editing view.** Done, Undo and Redo at the top, and a formatting bar above the keyboard (style, bold, italic, underline, strikethrough, highlight, lists, indents, link, quote, code, insert).
  - **Format panel**, with Style, Text and Page tabs. **Insert panel**, with tables, pictures, links, equations, diagrams and more. **Share** and **More** panels. All slide up from the bottom.
  - The editor reads like a document: serif text, large headings and faded Markdown symbols.
  - **Documents** opens your document list. Tap the title to rename.
- Changing a paragraph style keeps your selection on the same words (before, it selected the whole line).

## 1.0.15

- The iPhone and iPad app says documents are saved **on this device** (not "in this browser").
- App Store screenshots and listing text are in `docs/app-store/`.

## 1.0.14

- **Cowdrey.MD for iPhone and iPad**, built for the App Store from the same code as the Mac app.
  - Export (.md or .html) opens the share sheet: Save to Files, AirDrop, Mail or any app.
  - Web links open in Safari, and the editor fits phone screens, with the menus scrolling sideways.
- On narrow screens the File, Edit, View… menus scroll sideways instead of running into each other.

## 1.0.13

- **Find and Replace open beside the ribbon's Find and Replace buttons**, as in Word, instead of over the top of your text. In a narrower window they open just below that group.
- **Move the find bar anywhere** by dragging its grip handle. It remembers the spot; double-click the grip to put it back beside Find.

## 1.0.12

- **Tabs above the editor and preview.** The tab bar now spans both panes.
- **Open many files at once.** Every file you open, choose or drop gets its own tab (before, only the last one did).
- **Close tabs like any other app.**
  - Closing the last tab leaves "No documents open", with New, Open and your recent documents, instead of opening another document.
  - Right-click a tab for Close, Close others, Close tabs to the right, Close all, Rename, Duplicate, Show in Finder and Copy file path.
  - Drag tabs to reorder them.
- **Keyboard:**
  - ⌘W closes a tab (Close Window moves to ⇧⌘W).
  - ⇧⌘] / ⇧⌘[ or ⌃Tab go to the next or previous tab.
  - ⌘1–⌘9 jump to a tab.
  - ⇧⌘T reopens a closed tab.
  - On the web, the keys are ⌘⌥] / ⌘⌥[ and ⌘⌥⇧T.
- **Unsaved work is never closed silently** (Mac app).
  - A dot on the tab marks unsaved changes to a file.
  - Closing it asks whether to Save, Don't save or Cancel. A new document that was never saved to a file asks whether to save it.
  - Quitting with unsaved files asks first, with Save all.
- **Save all** (⌥⇧⌘S) and **Open recent** in the File menu (Mac app).

## 1.0.11

- **Terms of Use and Privacy:** asked once when the app first opens, and always under **Help → Terms & Privacy** and in About.

## 1.0.10

- **Signed and notarized by Apple.** The Mac app is signed with a Developer ID and checked by Apple, so it opens with a double-click: no "Open Anyway" step.
- **Share app** copies the bradcowdrey.com/cowdrey-md link.

## Web: bradcowdrey.com, October 2026

- **Product page at [bradcowdrey.com/cowdrey-md](https://bradcowdrey.com/cowdrey-md).** It has the editor running live in a Mac window, plus the features, install steps and a Share button.
- **Full-screen editor at [bradcowdrey.com/cowdrey-md/app](https://bradcowdrey.com/cowdrey-md/app).** It always runs the latest version from this repository. Old `bradcowdrey.com/md` links redirect to the product page.
- **The in-app Share button** now copies the bradcowdrey.com link.
- **Download link:** `Cowdrey.MD.dmg` on every release always points at the newest Mac build.
- **GitHub Pages:** `index.html` is now a full standards-mode page, so the Pages copy renders the same as the Mac app.

## 1.0.9

- Phones and tablets get a sidebar button and a tap-outside-to-close overlay. Editor and preview split evenly, and the menus, ribbon and find bar fit at 320px.
- The Mac app's Quit menu item saves your work first. Undo, Redo, Cut, Copy, Paste and Select All use the standard Mac menu items. New document is ⌘N.
- Accessibility improvements:
  - Focus returns where it was after menus and dialogs.
  - Dialogs and status messages are labelled for screen readers.
  - Sidebar tabs work with the arrow keys.
  - Esc, then Tab, leaves the editor.

## 1.0.8

- The sidebar collapses and resizes. Drag its edge, or use **View → Sidebar** and **Compact sidebar**.

## 1.0.7

- The Mac menu bar matches the in-app File, Edit, View, Insert, Format, Tools and Help menus.

## 1.0.6

- Updates install in place: **Install and restart** saves your work, replaces the app and reopens it, with no DMG download needed.
- A **Share app** button at the top right copies the web link, the Mac download link or a ready-to-send message.

## 1.0.5

- New footer: "Made by Bradley Cowdrey. Free. Forever. · bradcowdrey.com ↗".

## 1.0.4

- New icon: a large C with a small MD.

## 1.0.3

- Renamed to Cowdrey.MD.

## 1.0.2

- **Help → Check for updates…**, plus a daily check.

## 1.0.1

- Fonts are bundled, so the app works fully offline.

## 1.0.0

- First release: side-by-side Markdown editor with a Docs-style page, Word-style ribbon, math, diagrams, callouts, tables and a Mac app.
