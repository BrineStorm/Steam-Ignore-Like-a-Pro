# Site changelog

The text of the website's changelog page, built from this file. Each release is one
version heading, newest first, followed by plain bullets. A plain line before the
bullets becomes that release's one-line lede. Bullets are one line each, with no
markdown inside.

## 1.4.4
- 🎄 New Year greetings for everyone! The panel greets you at New Year and turns on the snow.
- The Tags tab shows how many tags you excluded in your Steam store preferences, with their names on hover.
- A tag search of one or two letters, such as 2D or VR, shows only the exact tag.
- Undo un-ignores only the DLCs that were ignored along with their game.
- Fixed the Classic Discovery Queue helper ignoring games you had un-ignored by hand.
- Updated the built-in lists.

## 1.4.3
- The sale reward check is back. During a Steam sale with Discovery Queue rewards, the queue helpers leave Next to the user until one queue is done by hand.

## 1.4.2
- AI filter in Steam search. A new block beside the results has the AI level slider and a Hide AI games box.
- Games that removed their AI disclosure stay ignored by default. The switch shows at High and Max.
- The blue dot for new settings now shows on the pinned launcher too.
- Discovery Queue helpers work during Steam sales again. A queue they go through can count towards the sale rewards.
- Fixed the blur on capsules with a trailer.
- Updated the built-in lists.

## 1.4.1
- Auto-update for built-in lists. A ⟳ button on a list's row runs the list by itself after each extension update that changes it, and a run also un-ignores the games an update dropped from the list.
- Ignoring a game also ignores its DLCs, and un-ignoring the game brings them back. Already Played games keep their DLCs, and a setting turns this off.
- A new Tags tab does for the Steam tags you pick what the AI tab does for AI games. It marks the games with those tags among their top tags, blurs their covers or adds them to the ignore queue as you browse.
- The Max AI filter level does all that High does and also runs every built-in AI list, one at a time. A lower level takes these tasks off the queue.
- An Add to ignore queue button on a DLC's or a bundle's store page queues all the game's DLCs or the whole bundle, with or without the Already Played games. The ignore queue names each such task with its game or bundle.
- Each level of the AI and Tags filters shows its key points when you hover its name for 1.75 seconds.
- A third switch on the AI tab keeps the games whose developer removed the AI disclosure out of the filter and the AI lists.
- The built-in lists sit in folders that open in place, the AI years too.
- A new built-in list, Overpriced games, has the games whose regular price on Steam is €100 or more.
- Demos of AI games count as AI games on every AI filter level and in the AI lists.
- Lesser-known bad games now includes the Early Access games whose developers made no update for over 2 years, by Steam's note on their page.
- An ignore swipe leaves a short glowing trail along its path, and an un-ignore gesture draws a green outline.
- The gear slides in the settings on their own screen, with every section open and a Language page. The gear shows the current language code.
- After an update a blue dot marks the gear, the AI tab and the new settings inside, and goes once you have opened the menu.
- On a tag page's top carousel, an ignored or AI game's trailer is blurred along with its capsule.
- Fixed the AI shot on a tag page's top carousel hitting the trailer. It now hits the game's capsule.

## 1.4.0
- Added an AI tab with a four-level filter that flags AI games across the store, blurs their covers or ignores them automatically with a short animation as you browse.
- Ignore developers and publishers with a button by their name on a game page or a swipe over their link.
- Four new built-in lists, Known bad games, Lesser-known bad games, Invasive EULA terms and EULA can change at any time, and Kernel access in place of kernel-level anti-cheat.
- A built-in list you already ran shows a blue dot once an update changes it.
- Curator lists, built-in lists and bundles skip games in your library.
- A game page shows which curator list, built-in list, bundle or AI filter ignored the game, in the red IGNORED frame from the Classic Discovery Queue.
- The ignore queue opens from the extension's icon, and everything else sits in one row of buttons at the bottom of the panel.
- Fixed the Discovery Queue helper stalling after a change in Steam's page code.
- Dutch interface, 24 languages in all.

## 1.3.5
- Fixed the Pending tooltip and the Remove confirmation blinking on the Ignore Tasks Queue panel while a job runs.
- Games with AI-generated content released this week moved from the Upcoming 2026 list to 2026.

## 1.3.4
- Fixed the IGNORED badge spreading over Steam's search suggestions in the header search box.
- Fixed a scrollbar flashing on the on-page widget while a section opens.
- The built-in lists menu fits long translations, and its icon stays lit while the menu is open.
- Fixed translation inaccuracies in several interface languages.

## 1.3.3
- Built-in ignore lists for games with AI-generated content, Denuvo DRM, kernel-level anti-cheat, In-App Purchases and every VR game.
- Ignore a whole bundle, every game and DLC in it, with one gesture.
- Curator lists, built-in lists, bundles and the Discovery Queue helpers skip games on your wishlist.
- A curator's second review type joins the queue as its own job, and the curator page shows what is queued.
- Recent history shows ignores and un-ignores together, and a click opens the game, curator or bundle.
- Four new interface languages, Simplified Chinese, Latin American Spanish, Indonesian and Vietnamese.

## 1.3.2
- The extension's tagline and description are now in all 19 interface languages.
- The extension's IGNORED badge no longer appears on games Steam already greys out as ignored.
- Added a swipe or click that changes the ignore type on games Steam greys out as ignored, shown in color on Steam's own IGNORED flag.
- Hover Total Ignored to see how many games your whole Steam ignore list contains.
- The right-click swipe now works on macOS and Linux.
- Optimized how the extension works with Steam while you browse the store.

## 1.3.1
- Better alignment with the Steam Subscriber Agreement: queue helpers no longer earn sale rewards for you.
- During a sale, go through one queue yourself before the queue helpers move on their own.
- Fast Forward removed from the Classic Discovery Queue.
- A one-time Subscriber Agreement notice on the first queue helper start.

## 1.3.0
- The Explore Queue is now the Classic Discovery Queue.
- Turning the extension off now clears everything it drew on the page, and puts them all back when you turn it on.
- Your ignore queue survives the switch: jobs keep their progress, and you can still drop them.
- A queue running in the background recovers from a network drop by itself instead of waiting for you.
- Swipes can no longer get lost on the way to Steam.
- Covers of ignored games are blurred by default.
- The undo menu counts for you: a stepper that speeds up as you hold it, and the total you can roll back shown in the field.

## 1.2.2
- Fixed Keep High Score ignoring nothing: Steam repainted the review-score colours and the automator was still matching the old shades.
- Ignoring now survives a Steam recolour — the review filters recognise the previous palettes too.

## 1.2.1
- Un-ignore a single game by gesture: right-click and draw a circle or a zigzag on its cover.
- A toast when Steam refuses to roll an ignore back.
- A hotkey, and a shift-click on its corner tab, to bring the on-page widget back.
- Tooltips on the undo button and the language picker.
- The privacy policy now covers the curator lists cached on your device.
- Fixed Total Ignored leaving out the un-ignore queue.
- Fixed the extension calling you signed out when it simply could not ask Steam.
- Fixed the popup overflowing its 600px window.
- Fixed the Discovery Queue automator acting on games either side of the centred slot.
- Fixed the extension failing to start on Firefox when it missed the page load.
- Fixed a cancelled Manual Ignore job un-badging games it never sent.
- Fixed Firefox swallowing your next right-click menu after a gesture.
- Fixed misplaced widget tooltips, and the Explore Queue losing track of the page you were on.

## 1.2
- A curator ignore queue that keeps working in the background — on Chrome and Edge, with no Steam tab open at all.
- Undo: roll back your recent ignores, in bulk and in the background.
- A switch that moves the interface between the on-page widget and the toolbar popup.
- One shared speed limit on every ignore the extension sends, so it never hammers Steam — and at most two Discovery Queue runs at once.
- On-page alerts when a swiped ignore gets stuck or fails to send.
- All curator and queue strings translated into the other 18 locales.

## 1.1
- An opt-in blur over the covers of ignored games.
- The popup moved onto the Steam page itself as a widget.
- A curator ignore queue, with its progress in the popup.
- Fixed IGNORED badge placement, Explore Queue labels, and the Discovery Queue buttons breaking on a Steam language change.

## 1.0.1
- Internationalization across 19 locales, with a language selector.

## 1.0.0
First public release of Steam Ignore Like a Pro.
- Hold Right-Click and swipe right to ignore any game capsule, on every Steam page and widget.
- Swipe left to mark a game as 'Already Played' without opening its store page.
- Auto-ignore runs for the Discovery Queue, including genre and category queues.
- Review filters that skip games rated 'Mixed' or 'Negative'.
- Configurable gestures and shortcuts, per-module toggles, and ignore history in the popup.
