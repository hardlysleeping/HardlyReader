# Changelog

All notable changes to HardlyReader are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[semantic versioning](https://semver.org/spec/v2.0.0.html).

## [0.6.55] — 2026-12-25

### Added

- **Pane 1 can show categories as a grid of tiles.** A toggle beside the pane-1
  search field switches the feeds pane between the usual category rows and a
  tile grid. The choice is saved with the reading preferences and defaults to
  rows, so nothing changes until it is pressed. It applies everywhere pane 1 is
  drawn, including phone layouts.
- **Tiles expand in place.** Pressing a category tile expands it to the full
  width of the pane and lists that category's feeds in the ordinary way, pushing
  the cards around it up or down. One card is open at a time; pressing the open
  card closes it, and the category's unread count still opens its posts. Tiles
  keep the category glyph or letter fallback, unread count, pinned and hidden
  treatments, context menu, drag ordering and feed drop targets.

### Fixed

- **Grid tile drop targets no longer collide with the tile heading.** Dropping a
  feed onto a collapsed category tile now resolves to the tile rather than the
  heading marker reserved for the row tree.

## [0.6.54] — 2026-12-25

### Added

- **Optional sidebar features in Settings.** Features now sits near the top of
  Settings with switches for Buzz, Videos and Source. All three are off by
  default and add their sidebar row only when switched on and HardlySyncing is
  active; without it the switches stay visible but locked, with a note and a
  link to Device sync when offered. Choices follow the reader's account
  preferences when signed in and synced.

### Changed

- **The phone header's back control is an icon.** The back step is now a
  bordered squircle holding a left chevron, with its destination kept in the
  accessible label and tooltip.
- **The phone header's service wordmark is larger**, raised to 17px on both the
  plain and button variants.

## [0.6.53] — 2026-12-25

### Added

- **Source rows gather a site's feeds below Buzz.** The sidebar groups feeds by site
  into a Source section between Buzz and Videos. Single-tap Source expands its feeds
  and single-tap a feed opens its posts inline; double-tap opens the source in pane two.
  Categories are ranked by feed count, feeds by article count, and the same grouping
  works in one-pane mode on a phone.
- **Buzz now unfolds inline on a one-pane phone**, matching the desktop: tapping a
  topic expands its feeds and a feed expands its posts.
- **Retention controls in Saved text.** Settings now offers Forget old text: keep read
  posts or drop them after reading, and delete old posts never, after 7, 30, 90 or
  365 days. A separate age limit applies to full articles. Keep everything stays the
  default, and retention runs at the next refresh without touching starred or kept posts.
- **Tap the image title in the fullscreen viewer to open its article.**
- **Long-press an image in the fullscreen viewer to Save to Photos** through the same
  photo-save path the zoomed reader uses; the menu opens beneath the finger.
- **Reverse-chronological sort toggle in pane two** beside the star filter, with the
  current order announced in its label.
- **Left swipe re-enters the post just left on a phone**, in both the sliding stack and
  the one-pane walk, falling back to the first post when that post has left the list.

### Changed

- **Grid tiles split their tap targets.** Tapping the picture opens the fullscreen
  viewer; tapping the title or body opens the article.
- **The full-article switch moved to the phone's top bar.** In the article view it takes
  Sync's seat beside Settings and Add feed, with a changing Full article / Feed text
  label and busy state. The arrangement switch is hidden in the single-pane article
  view, and the controls have larger tap targets and clearer pressed feedback.
- **The phone article toolbar respects the home indicator** and keeps its controls on
  one row.

### Fixed

- **The iPhone share sheet opens as a normal page sheet**, not a squished popover;
  popover anchoring is now iPad-only, and a lead image is fetched off the main thread
  before presenting. Sharing from a phone uses the native system sheet.
- **Collapsing a pinned category keeps its scroll position** instead of jumping above
  the list.

## [0.6.52] — 2026-12-24

### Added

- **Posts with a direct video appear in one Videos list beside Buzz.** The list gathers
  video posts across every visible feed in the recent 500-post window, with a poster
  thumbnail or play glyph, feed name and age; pressing a row opens the post. Opening
  Videos closes Buzz and vice versa, and picking a feed returns to that feed's posts.
  Only direct video files are listed — an enclosure or Media RSS clip, or a
  `<video>`/`<source>` in the post — never YouTube/Vimeo embeds.
- **Direct video plays in the article.** A clip declared by the feed or written in the
  post's markup is shown once above the text (or inline where the body already carries
  it) with native controls, no autoplay, and a metadata-only preload so a phone plays
  it in place without pulling the whole file. Local libraries keep the clip and poster
  metadata in new nullable columns; older libraries heal automatically.

## [0.6.51] — 2026-12-21

### Changed

- **Update feeds moved to the top of Settings.** The whole-library refresh is a labelled row above the scrolling sections instead of a full-width row at the bottom of the sidebar.
- **The one-pane post list can be pulled out to any height.** Letting go keeps the sheet where it was released (below a sliver it collapses; a quick flick still opens or closes), and closing resets it to the default height.
- **Optional: keep the post list open after choosing a post.** Settings → Gestures → "Keep post list open" leaves the list down until the tab, scrim, or Escape closes it; the default stays today's behaviour of closing on selection.

### Fixed

- **An unfolded feed no longer scrolls above its own row on a phone**, so pull-to-refresh arms at the feed's place in the tree rather than at the top of a scrolled-away list.
- **The phone article toolbar keeps every control on one row** instead of overflowing sideways.

## [0.6.50] — 2026-12-20

### Fixed

- **Cards settle smoothly after a touch scroll.** The nearest card that fits the pane lands with a quick, elastic spring instead of an abrupt native snap; tall cards remain freely scrollable.
- **Collapsing a feed in one-pane mode returns to the prior place in the feed tree.**

## [0.6.49] — 2026-12-18

### Fixed

- **Category labels with URL punctuation resolve instead of truncating the stream.**
  A label name containing `?`, `#`, `&`, `+`, `%`, spaces or a slash is now sent as one
  encoded path segment, so FreshRSS finds the right stream and query parameters survive.
- **Fallback stream reads account for their whole request chain.**
  On servers without `stream/contents`, the ids-to-POST fallback reports one aggregate
  timing covering the contents POST and write-token request, and passes the caller's
  abort signal through to the token request.

## [0.6.48] — 2026-12-17

### Fixed

- **A phone's sticky rows are opaque, and the counts strip stays off the home indicator.**
  An opened feed or category row, its count cell and the nested post-list header now
  paint a solid surface instead of letting the posts show through underneath them.
  The hidden/pinned counts strip accounts for the safe-area inset, and when the strip
  is absent the update-feeds row clears the inset itself.

## [0.6.47] — 2026-12-07

### Added

- **A feed or a category can be removed, and put back for thirty days.** A long
  press on a phone or a right click on the desk offers *Remove feed…*, which
  hides the row at once and sends nothing: the subscription stays on the server,
  with its posts and its read state, so *Restore* in Settings puts it back exactly
  as it was. *Delete for good*, or the window running out, is what actually
  unsubscribes. Deleting a category asks what should happen to its feeds — take
  them with it, or file them under Uncategorized — before it does anything.
- **A feed can be filed from its menu.** *Move to…* lists Uncategorized and the
  categories the sidebar is showing, with the current one ticked and disabled, and
  sends the same edit a drag does: the new label added, the old one removed.
  *New category…* sits in that list and names the category as it files the feed,
  because a label exists on the server only while a feed carries it.
- **0.6.46 carried the store for removals but not the rest of it.** This release
  finishes that feature: the Settings section, the reader wiring, the menu, and
  the tests behind all three.

## [0.6.46] — 2026-12-06

### Added

- **A server's library can be copied onto this device.** Settings → Copy a server's
  library captures the feeds, the arrangement and the stars from a FreshRSS login and
  writes them locally, so a reader can leave the server behind without losing the shape
  of what it had arranged. The copy is named before anything is written, and a copy
  fills an arrangement that says nothing rather than one that already says something.
- **Search opens what you clicked, and pictures can be kept.** A result now leads to the
  article it named instead of the feed it came from, and a picture in an article can be
  saved.

### Changed

- **A page with no wallpaper is no longer a flat page.** Texture — Off, Ink or Paper —
  fills the slot the picture treatment made with a drawn domain-warped noise field,
  rasterised once at 384px and stretched, and used as a mask so one drawing serves both
  the dark and the light page. A tint change is a property write, not a redraw.
- **The session token lives in the OS store, not in localStorage.** iOS uses the
  Keychain (`ThisDeviceOnly`, so a token never rides a backup to another phone) and
  Android uses a Keystore-encrypted file; every other platform keeps an owner-only file
  in the app's data directory, and the page reads it back through one seam that says
  which answered. A legacy record is migrated on the first launch — nobody is signed
  out.
- **A store that lost its values no longer signs the reader out.** A re-signed iOS app
  reads the Keychain under a new identity and can find it empty; the record keeps a copy
  beside the store, so the login survives.

### Fixed

- **Picking a feed leaves Buzz.** On a phone in two-pane mode, Buzz kept pane 2 and the
  feed just chosen was nowhere; both feed taps close it first.
- **A phone's panes are full-bleed pictures with a bigger article bar**, the pin sits in
  the search row, the reading list follows the sidebar, and the counts row clears the
  home indicator instead of sitting in it.

### Notes

- A removed feed waits thirty days before it is really gone; the record is a receipt
  that Restore can use. Documented in `docs/feed-removal.md`.

## [0.6.45] — 2026-11-19

### Changed

- **Moving to the next feed on a phone no longer waits on the server.** A mouse could
  always hover a feed and have it fetched before the click; a finger has no hover, so every
  tap between comic feeds paid a round trip. On a touch screen the next feed in the tree is
  now fetched while the current one is still on screen, and the tap that follows lands on a
  cached page — measured against a stand-in server: the tap made no request at all, and the
  warm-up for the feed after it left in the same frame. Desktops are untouched (hover already
  did this), merged columns are skipped, and the warm-up shares the hover's two in-flight
  slots so a phone never fetches a library.

## [0.6.44] — 2026-11-18

### Fixed

- **Landscape on a phone accounts for the notch.** Turned sideways, the app takes a
  62pt floor on both side insets (and 21pt under the home indicator) whenever the phone
  is 19:9 or wider — the hardware's own numbers, used whether or not the shell reports
  them, because the webview has been seen reporting zero while still running edge to
  edge. The first pane no longer sits under the housing and the last column no longer
  ends against it.
- **Three panes on a phone are three columns.** Sideways, pressing 3 fell into a stacked
  three — posts above the article, about 190pt each on a 440pt screen. The stack is the
  portrait answer; a landscape phone now always draws the columns.
- **The lock wins over the eye.** Locking a category set while the eye was left on *Only*
  kept that view, so nothing was revealed. Locked now always means "everything tagged
  hidden is hidden, everything else shown", and unlocking restores the view underneath.
- **The phone's band sits under the search field.** It was starting at the pane edge and
  stopping short on the right, because the rail still carried padding from a control
  that had moved. Both band states now wear the search field's own 8px inset.

### Changed

- **One switch per post filter, not two buttons each.** The read filter walks off → unread
  → read → off and the favourite filter off → not favourited → favourites → off; the glyph
  in the button is the state the list is in. Both start off (everything), and each choice is
  remembered between launches.
- **An open category indents its name** a few pixels, so the one whose posts are on screen
  reads apart from the ones that are not.

### Security

- **The sign-in token is no longer kept in the page's storage.** It lives in the platform's
  own store — the iOS Keychain, an Android Keystore-encrypted preference, or a single
  owner-only file on desktop — behind one seam, and an existing sign-in is moved there on
  the first launch of this build. Nothing to do: a reader who was signed in stays signed in.

## [0.6.43] — 2026-11-13

### Added

- **Safari → Share → HardlyReader can add the feed it found.** The share sheet
  lists the RSS, Atom and JSON feeds a page offers — a page that is already a
  feed, the `<link rel="alternate">` declarations resolved against the address
  the browser ended on, and, only when nothing is declared, `/feed`-style
  guesses that are verified before they are offered. Tapping Add opens the app's
  own Add Feed form with the URL in the field; the subscribing happens there,
  where the accounts, the backends and the queue are.
- **A feed can be handed to the app as a link.** `hardlyreader://subscribe?feed=…&page=…&title=…`
  opens that form filled in; every scheme can be opened by any app, so only
  `http(s)` values reach the field and anything else opens a blank form.

### Changed

- **One implementation of "add these feeds".** The sidebar's form, an OPML
  import and a shared link all subscribe through `lib/subscribe-feeds`:
  sequential, a failure does not stop the run, and one fetch at the end for a
  backend that crawls for itself.

### Notes

- The share extension is a second binary inside the app, added to the Xcode
  project at build time — `tauri ios init` regenerates that project on every run,
  so `scripts/ios-add-extension.rb` merges the target into the generated spec and
  CI checks the packaged IPA really contains `PlugIns/HardlyReaderSubscribe.appex`.
- The handoff is a URL rather than a shared file on purpose: the IPA is unsigned
  and re-signed on the device, and App Groups is a capability a re-signing
  profile does not grant, so a shared container would be nil at runtime and a
  "pending subscriptions" file would be written where nothing can read it.

## [0.6.42] — 2026-11-11

### Fixed

- **A slow scroll is one card, not a whole week of them.** The cards column
  asked the wheel's question — "has a new push begun" — with the wheel's own
  160 ms gap. Two-finger scrolling does not send deltas like a wheel: it emits
  them as accumulated travel crosses a threshold, so a slow push sends them
  200–450 ms apart with the fingers never leaving the pad, and the desktop's
  kinetic scrolling keeps sending them at that spacing after a flick. Every one
  of those counted as a fresh gesture and bought a card, so one scroll walked
  several days of comics. The column now re-arms only after 600 ms of quiet —
  a hand that has stopped rather than a push still running. Measured in a real
  browser: deltas spaced 8–550 ms apart cross exactly one card; three pushes a
  second apart cross three. The article pane keeps its own 160 ms gate.
- **A library from a newer build is refused instead of downgraded.** Opening
  the store now reads `PRAGMA user_version`: a fresh library is stamped, an old
  one is healed and then stamped, and a file written by a newer build throws a
  message naming both versions rather than being read with the columns this
  build happens to know and written back with nulls in the rest. Migration
  steps run in version order and the stamp is written only after they all
  succeed, so an interrupted open repeats its work instead of skipping it.

### Changed

- **Everything is up to date.** Dependencies and Rust crates brought to their
  current releases; the icon set regenerated from lucide-static 1.x. TypeScript
  stays on 6 because `svelte-check` cannot drive TypeScript 7 yet.

## [0.6.41] — 2026-11-08

### Fixed

- **A hiccup is no longer a wipe.** A sidebar state read that fails with a
  5xx, a proxy page or a timeout keeps the state this device already knew and
  says what failed; only a 404 — the route genuinely absent — clears it. So a
  server restart or a bad minute can never look like "the extension forgot
  everything".
- **Transient failures are retried, identical writes are not repeated.** A
  dropped connection, a 408/425/429 or a 5xx is tried twice more (300 ms, then
  900 ms) before it is reported. Sign-in posts are never repeated, and a locked
  (423) or convergence (409) answer is final the first time, so a retry can
  never double a write.
- **The counts strip is absent while locked**, instead of drawing a lone
  hairline where the hidden count would be.
- **The passcode dots no longer animate.** Each digit repainted an animated
  background, border and glow; the dots are a colour change now, so typing a
  passcode does no compositing work.

### Changed

- **Due feeds are fetched four at a time, not one after another.** A bounded
  pool (four by default, never more than eight) claims the due list in order, so
  the order feeds start in and the report read back are exactly the sequential
  version's — it just finishes a wake in a quarter of the wall clock. A feed that
  never started because of an abort is reported as aborted, never as fetched.

### Since 0.6.40

- The phone's top is one surface, and back folds the feed: pull only at the
  top, unfold at the top.
- The bar keeps the one hairline under it.
- Cards view: one wheel gesture buys one post however long its deltas run, and
  steps one adjacent comic.
- The pin's hidden view goes quiet and struck through, revealed wears
  HardlyTracking's own eye.
- Settings follow the HardlyReader account, never the feed server; a library on
  this device names itself once in the top bar; signing in is the first screen
  and this device is a choice on it.
- The filter pairs lose the slash, and the hollow star takes the left.

## [0.6.40] — 2026-11-05

### Added

- **Favourites, said in words.** The star's state is a favourite everywhere a
  person reads it: the filter pair, the post list, the article bar, the viewer,
  the theme panel and the account control. Nothing migrated — the server's
  `…/state/com.google/starred`, the stream ids and `isStarred()` keep their
  names, because they are identifiers, not sentences.
- **Messages from the author, in Settings.** A bell with a dot when something
  arrived, and a section that lists them; one request when the sheet opens, no
  timer, no push, and a failure says what failed rather than drawing an empty
  inbox. The two reads are `security definer` functions keyed on `auth.uid()`
  (`supabase/app-messages.sql`), so targeting and read state are the server's
  decision, and a message for one app never appears in the other.

### Changed

- **The filters are two switches, not four words.** Unread and Favourites are
  independent and combine: pressing one of a pair shows that half, pressing it
  again shows everything, and an axis that is showing everything wears a slash.
  The buttons are icons — a circle, a circle with a tick, a star filled and
  hollow — because the row already speaks that language. A fresh install opens
  on unread only; the empty list offers "Show what you have read" in one press.
- **The article bar's read button is the list's own mark.** A hollow ring until
  the post is read, a tick inside it after, instead of the two text characters
  the bar used to use.
- **The scroll past the end of a post gets heavier as it fills.** The pull is
  `1 − (1 − u)²` on the travel: a 100px notch is worth 72px of pull on the first
  one and 8px on the last, the first quarter of the line costs 13% of the travel
  and the last quarter half of it. The total is unchanged — 728px at ×1 — so it
  is the distribution that moved, not the distance.
- **The page slides away to reveal the post it is scrolling towards.** From 80%
  of the pull the open post lifts and the next one's feed and headline show in
  the strip underneath. This existed for a thumb only; a wheel had none of it and
  swapped the post with nothing moving. "Reveal next" is on by default now —
  saved under a new key, so an install that has ever written a preference is not
  stuck on the old silent default.
- **The fit button grows the window by what the card is short of.** Height only:
  a wider pane draws a card's picture *taller*, so the pane keeps its width, the
  window only grows, and never past the screen. It used to resize the whole
  window's width on every press — 299px for a page, 1133px for a banner — which
  is what "overly expands the window" was.
- **A read card dims harder than a read row** (0.32 against 0.48, the centred
  one 0.6), because a card is mostly picture and a picture at 0.48 still looks
  like a picture.

### Fixed

- **A card lands where the pane's middle falls inside it**, not at the nearest
  centre, which with unequal heights could round backwards; and the card is
  re-placed once its picture supplies its real height, standing down the moment
  the reader touches the column.
- **A starred card is identifiable in Cards.** Its mat is the star's gold at 44%
  instead of the accent's 28%, with a 3px band of that gold along the card's
  bottom edge, so a feed of read comics has a way to show which ones are
  favourites.

## [0.6.39] — 2026-11-05

### Added

- **Windows and macOS builds on the release page.** An `.exe` installer (and an
  `.msi`) for 64-bit Windows, and one universal `.dmg` for Apple Silicon and
  Intel Macs. Both are unsigned: Windows shows a SmartScreen prompt until you
  allow it, and macOS needs Right-click → Open the first time. The macOS app is
  ad-hoc signed, which is what lets an arm64 build start at all.

### Changed

- **The feed indent lives in `Settings → Feeds` and nowhere else.** The strip
  under the sidebar's controls could put itself away with its own label and never
  come back; the slider is the sheet's row on every device now, and the
  preference that gated the strip is gone rather than left behind.
- **A regular row is one height, whatever the post has to say.** The title and
  the preview each hold two lines' worth of space whether or not their text fills
  them, and the byline keeps the row's floor, so a column of rows reads as a
  column instead of a ragged edge. The height follows **List size** — 84px at 80%,
  103 at 100%, 142 at 140%. An opened post is exempt: its article is the row.

## [0.6.38] — 2026-11-05

### Added

- **Settings → About has a Project row**, opening
  [github.com/hardlysleeping/HardlyReader](https://github.com/hardlysleeping/HardlyReader). The
  screen that says what this app is should also say where to read about it.

### Fixed

- **Swapping three panes down to two fills the frame again.** Pressing **2** asks the
  window to shrink by the article's width, and the panes were drawn at the width they
  had asked for even after the window said no — a maximised window, a window manager
  that ignores the request, or the moment before the frame moves. A two-pane layout
  then sat against the left edge of a wider window, with an empty band on the right
  and a divider that measured from a width the window never had. The frame now
  redraws the moment the press gives up on that width.

## [0.6.37] — 2026-11-04

### Added

- **The wallpaper can be hidden while the reader is locked.** Appearance →
  Background → *When locked*: **Hide** swaps the picture for the page's own
  colour until the lock opens, because a photograph says more about the person
  holding the phone than the list in front of it does. Off by default, and it
  stays on the device like the picture itself.
- **Bloom.** The picture's bright parts glow a little, from one extra layer
  blended with `screen` — nothing over black, most of its value over white, so
  the highlights lift rather than the frame. A slider beside Blur and Dim, 0–100,
  default 35.
- **The phone's top names the service it syncs with** — FreshRSS, Miniflux, or
  the server's host — instead of the app's own name, and pressing it opens the
  accounts on this device: switch, add another, sign out.

### Changed

- **Buzz's topics are eight that name a story**: Money and Design are gone, Film
  is Film/TV and covers television, and AI is a word inside Tech rather than a
  section beside it. Stock replaces Money, with the market's own words.
- **A category row folds on the first press**, in every layout, with nothing
  selected first; the old select-then-open-then-fold ladder is gone. A double tap
  on the name still opens the category's posts — and everything left of the name
  only ever folds, even when tapped twice, so a thumb reaching for the arrow
  cannot open a category by accident.
- **The feed you opened stays at the top**, with the post list's bar directly
  under it and the posts scrolling beneath: the row pins for exactly as long as
  its own posts are on screen.
- **Folded, the sidebar's control band is one hairline across the whole pane** —
  16px, edge to edge, and closer to the search row — instead of a 20px strip
  stopping 11px short of the glass.
- **A wallpaper at blur 0 is drawn sharply.** `blur(0px)` still made the picture
  its own composited layer, which a phone rasterises coarse and scales; the
  filter is now absent at zero. The stored picture is also kept at 2600px rather
  than 1800 — a tall phone's `cover` was stretching it 2.1×.

## [Unreleased]

### Added

- **OLED Black**, a fourth appearance beside Auto, Dark and Light: page and
  panels at true black, with the borders carrying the structure. The day/night
  button treats it as dark, and the picker row wraps rather than squeezing four
  labels into the panel's width.
- **A picture wallpaper now shows.** The picture was a layer behind the app and
  the page was painting its own colour over it, so none was ever visible; with
  one set, `body` and `#app` step out of the way. On a phone it also survives the
  trip into storage: a photo a webview will not decode as a bitmap falls back to
  the element's decoder, and the stored image is capped to fit iOS's
  whole-origin budget instead of pushing the theme past it and being dropped.
- **The posts column turns its own pages.** Scrolling near the end asks for the
  next page, in every list view, with Load more still there. It needs downward
  input and real movement, and never retries a page that failed.

### Changed

- **The feeds list scrolls the phone's own way.** It was the last surface the
  app moved by hand, one write per finger movement, which is what felt choppy.
  It now pans natively like the post list, and holding a feed to move it still
  takes the finger first, so reordering works on a list the browser scrolls.
- **Pane 1 is cut from the same glass as the sheet that opens over it** — the
  tint, the grain, the sheen and the 26px blur — instead of an opaque slab.
- **The phone's top bar is 40px, not 36px.** The plus, the gear and Sync were
  three pixels from the hairline under them and read as touching it.

## [0.6.26] — 2026-11-02

### Added

- **Buzz.** A bolt at the top of the sidebar finds the stories several of your
  feeds are telling at once: one engine, ranked coverage-first, over the last 48
  hours. Topics are a name plus the words a reader gives them — the articles pane
  becomes the topic's stories, and the topic rows stay collapsed with their feeds'
  icons until asked.
- **A category can wear a picture**, guessed from its name when it has none, and
  a wrong guess gets a way to be corrected: the category menu's *Icon…* opens the
  picker anchored at the press, with the automatic guess as one of the choices.
- **A phone can swipe to the next article.** Past the end of an article the swipe
  fills the same line the wheel fills, with the same resistance and the same
  "scroll effort" setting, and releasing at a full line loads the next article.

### Changed

- **An unfolded feed stays put.** On a phone, opening a feed now scrolls its row
  to the top of the tree and pins it there: the feed's name and the four views
  under it stay against the top while its posts scroll beneath, instead of
  carrying the view options away with them. Measured on the built stylesheet with
  the tree's real classes — at scrollTop 200 the row sits at 0 and the views bar
  at the row's own height.
- **A feed opens at its first post.** Tapping a second feed closed the first,
  which removed its posts from above and left the scroll at the end of the feed
  you had just asked for; the row is now pinned (and the scroll set to it) after
  the new posts arrive.


- **Feed indent moved into the Aa panel.** It was a phone's Settings → Feeds
  row, two doors from the list it moves; it is now the first row of the Aa
  panel, above Text size, on the slider the sidebar already mounts. Same store,
  same write, one slider in three frames rather than a second setting.
- **"Pictures" is "Thumbnails" in that panel**, and so is everything inside it —
  the group, the position, the size and both stepper labels. "Pictures above
  text" now reads as thumbnails too.
- **A grid tile keeps its picture whole.** Star and read were a floating pill in
  the tile's top-right corner, drawn over the one part of a square tile the eye
  goes to first. They are now the last line of the tile, under the words, in
  normal flow; a thumb gets a 34px target.
- **A phone's title bar names where you are in 15px, not 12.5px.** The title is
  the one thing in that bar that changes meaning as you move, and at 12.5 it read
  like a caption on the back arrow.

## [0.6.25] — 2026-10-31

### Fixed

- **The first post in a list no longer starts under the header's rule.** The
  column was flush at the top (only the foot of the list kept any air), so the
  first row's accent hairline and turn were drawn against the line above it and
  read as clipped, with the row's own dark edge sitting where the header ends.
  The list now keeps the same 12px above the first row that it already kept
  below the last. Rows, Tree, Grid and the one-line view are all inset by it;
  Cards is untouched — a card is the pane, and it never touches the top.

## [0.6.24] — 2026-10-31

### Fixed

- **A starred post keeps its gold once it has been read.** Starring an article
  from the FreshRSS web UI and starring it in the app looked like different
  things, because the gold edge on a row was drawn only for an *unread* post: a
  post read in the morning and starred in the afternoon had no gold at all, and
  the only mark left was the star button, dimmed with the rest of the row to 48%
  where its gold reads as mustard. Where the star was made never mattered —
  `isStarred()` has always read the item's own state, so a star set in the server
  UI arrives like any other. The edge now belongs to starred **or** unread rows,
  the wash stays the unread language (so a row can say "new", "starred", or
  both), and a starred read row dims to 0.62 instead of 0.48 so the star's colour
  stays the star's colour. Measured in the built stylesheet through Chromium:
  before, a starred read row reported `edge=0px, opacity=0.48`; after,
  `edge=2px #f2bf3c, opacity=0.62`, while a plain read row still reports
  `edge=0px, opacity=0.48`. New suite `tests/unit/starred-rows.mjs` (11 checks)
  guards it, and the five stylesheet contracts that named the old
  `:not(.read)` selector were rewritten to the new one rather than deleted.

## [0.6.23] — 2026-10-31

### Changed

- **A phone's reading options are a sheet, not a popover in the corner.** The Aa
  panel used to open as a 252px card in the top corner, over the article you were
  reading, with no handle and no gesture back. On a phone it now rises from the
  bottom edge: the grabber owns the drag, letting go past a third of its height
  or flicking it closes, and pulling up gives 28px of elastic and stops because
  there is nothing above it. The arithmetic is `src/lib/sheet.ts`, which reuses
  pull-to-refresh's resist curve so the give at the top is the same gesture
  language. Windows keep the popover exactly as it was. Measured with real touch
  events at 390×844: a 390×426 sheet flush to the bottom, a 60px drag follows
  1:1 and springs back, 220px closes, 80px up stops at −28px, a 90px flick
  closes; desktop at 1440×900 still draws the 252×405 popover at the top right.
- **The phone's top bar clears the status bar by six pixels instead of touching
  it.** The bar rode above the raw inset by a hard 24, so on a 62pt inset its top
  edge landed on the clock's last row and the status bar clipped its hairline.
  The number is now `--status-lift` on the root, declared once, and the header's
  padding, its height and the Aa panel's anchor all read it — 18, not 24, because
  six pixels of air is the margin a phone needs and no more. Measured in portrait
  at a forced 62pt inset: padding-top 44px where it was 38, height 80 where it was
  74; at inset 0 and in landscape nothing moves.

## [0.6.22] — 2026-10-30

### Changed

- **The app stops behaving like a page in a browser.** A long press used to
  offer Copy / Look Up / Share over any label, a tap flashed a grey rectangle,
  and a cover or an article picture could be dragged out of the window — three
  things a native iOS app does not do. The chrome is now unselectable and
  callout-free, with a transparent tap highlight and no image drag. Selection
  comes back exactly where it is the point: the article body (quoting what you
  are reading is the app working), a code block, a text field, and anything
  marked `.selectable`. Zoom needed nothing — `touch-action: pan-x pan-y` already
  refuses pinch, and on WebKit refusing pinch also refuses the double-tap zoom —
  which is why this adds no tap-pair canceller: the reader's own double tap, on
  a picture, is a feature and stays.

## [0.6.21] — 2026-10-30

### Changed

- **The phone's bars read as glass rather than as a tinted strip.** The material
  gained the four things it was missing: the tint is lighter (62% surface, so the
  blur does more of the work), the blur samples harder and lifts slightly
  (`blur(26px) saturate(190%) brightness(1.04)`), the slab catches a sheen along
  its top with a lit hairline inside its edge, and a 3.5% grain tile stops the
  blur from banding over photographs on an OLED panel. The full-bleed bar's lit
  lip faces the content, since its top edge is the screen's. One grouped rule
  paints all three surfaces — bar, ••• pill, settings sheet — so they cannot
  drift apart, and both fallbacks (no `backdrop-filter`, reduced transparency)
  still go solid. This is still an imitation: the real material is a
  `UIVisualEffectView` a webview cannot ask for.

## [0.6.20] — 2026-10-30

### Changed

- **The paid service is called HardlySyncing.** It was written as "HardlyReader
  Sync", which read as a feature of this app; it is one subscription that carries
  a reader's own state between their devices, and it is meant to be the same
  subscription in the other apps. Nothing behind it changed — the same product,
  the same two prices, the same `entitlements` row.
- **A purchase made in a browser comes back to the app that started it.** The app
  names its own origin at Checkout and the service accepts it only when it is one
  it serves; before this, every purchase returned to the service's own page.

## [0.6.19] — 2026-10-30

### Fixed

- **A phone could not open its reading options.** The Aa panel is fixed and was
  mounted inside the bar; that bar is `overflow: hidden` and carries the
  navigation material, and a `backdrop-filter` makes an element the containing
  block for its fixed descendants — so the panel was positioned against the bar
  and clipped to the bar's own height. It was there, 252×405 in the right place,
  and painted nothing: text size, leading, alignment and thumbnails were
  unreachable on iOS. The panel now lives in `body`, as the settings sheet
  already did. Measured at 440×956 with a 62/34 inset: panel at y=78 under a
  74px bar, hit-testable at four depths inside it.
- **The bar's controls sat under a band of nothing.** They cleared a 62px status
  bar by 12px, so half the inset was empty; they clear it by 24 now, and the Aa
  panel opens 4px under the bar instead of 30.
- **A window's Aa panel overlapped its own bar by 2px**, because the phone's
  number was the only number. The panel's place is a variable now: 46px for a
  42px window bar, and a phone's 36px plus the part of the inset it sits under.

## [Unreleased]

## [0.6.18] — 2026-10-29

Four things that were quietly wrong, and the work behind them.

The lock folded the band by writing the reader's own preference, so one lock left
the band shut for every launch after it. The fold is the lock's now — remembered,
not stored — and unlocking gives back the fold you had.

The launch crawl fetched new posts and then repainted from a stream cache a few
seconds old, which is why a fresh load could look like it had grabbed nothing.
It forces the stream it repaints, the way a manual refresh already did.

A pin says where its mark lives. With the categories extension answering it is
the extension's; without it the mark is kept on this device, and the band and the
row menu both say so instead of only naming what is missing. A passcode kept on
this device says that too.

Pictures got a policy rather than a hope: a scheme rule for what may be cached
(deliberately not same-origin, so a self-hosted server still caches), admission
that prunes to the ceiling before a write instead of after, a size rule that
never upscales and never re-encodes a rounding error, and thumbnails warmed
before full pictures in reading order.

## [0.6.17] — 2026-10-29

Landscape stops paying for a status bar it does not have. The bar is 36px at the
top of the screen in both orientations, the panes start at its edge, and the
left/right insets are still paid because the notch is on a side there.

The counts at the bottom of the feeds column wrap instead of clipping. They were
`nowrap` inside a centred flex line, and a centred line that overflows is clipped
at its *start* — so "Hidden 1" lost its margin while "Pinned 2" kept its 10px.
Each line is centred on its own now, and the row reads symmetric at 390px and at
the 150px a two-pane phone gives it.

The idle loading line no longer takes 3px between the bar and the first row.

## [0.6.16] — 2026-10-29

A phone pass: the bar sits 12px higher than the status-bar inset, the counts are
centred and 8px off the glass, and the day/night switch moved beside the search
field, which shrank to 30px and shares its row.

Adding a feed is a sheet over the top of the column now — where the `+` was
pressed — instead of a footer under the keyboard, and it takes three lines so a
list of feeds reads as a list. The `+` itself brings the feeds pane to the front
and puts the caret in the field.

An uncollapsed feed in pane one has a floating chevron that collapses it and
returns the tree to that feed's row.

Reading: a narrow list gives its width to the words (the 64px thumbnail and the
air around the action buttons go first, at any list under 260px), and the post
list declares one scroll axis so a vertical flick cannot drift sideways. The
article keeps the same rule. On a phone the feeds column is capped at 38% of the
width, so the list always has the larger half; the stacked seam between posts and
article goes wherever you leave it, 5% to 95%.

The list header is a strip (61px, from 117) and the idle loading line no longer
paints a 3px band under the bar.

## [0.6.11] — 2026-10-29

### Added

- **Split view: up to four reading panes.** Beside the 1/2/3 column layouts there is
  now a split family, entered from the button beside them. A pane is a whole reader
  of its own — its stream, its post, its scroll — the sidebar's next press goes to
  the pane holding the focus (a hairline, not a wash), read marks and stars are shared
  across all of them, a pane can be split again or closed, and the arrangement you
  leave is the one you get back. A frame too narrow for the panes draws fewer and
  says so rather than scrolling sideways.
- **Subscriptions can be bought from the app.** The billing service is live at
  `https://billing.hardlysleep.ing` — Stripe Checkout for the two plans, the customer
  portal for changing or cancelling, and a signed webhook that records the
  entitlement. Article text, feeds and reading state never leave the device; only the
  entitlement is server-side.

### Fixed

- **Split view's panes were auto-placed into the gutters.** `splitTracks` emits
  `1fr 6px 1fr …` and each pane took the next track, so at four panes the widths were
  386, 6, 386, 6 with the frame's right edge full of tracks no pane occupied, and
  `.split` had no flex growth so it measured 26px while its panes overflowed outside
  it. Both fixed; measured after at four panes on a 1800px window: 386 each.

## [0.6.10] — 2026-10-28

### Added

- **Pictures a library has drawn are kept on the device**, at the size the pane
  draws them. Three settings (Off / Thumbnails / Everything), their own ceiling
  (100 / 200 / 500 MB, 200 by default), LRU by last use. A 73,527 B PNG comes
  back as a 14,624 B 192 px WebP and draws from the device. A server-backed
  library attaches no cache and makes no new request; the sync folder is
  untouched, so pictures never travel.
- **Hidden categories, the eye's three views and the lock work with no extension
  and on any server.** Hiding used to no-op when the adapter was absent, which
  meant a Miniflux — or a FreshRSS without the extension — could not hide a
  category at all. The set now lives on the device per account, survives a
  restart, and renders identically to the extension's answer.
- **A demo build on GitHub Pages.** <https://hardlysleeping.github.io/HardlyReader/>
  — the app with a sample library and a banner. It cannot fetch your feeds
  (Pages serves files, and a browser cannot fetch a publisher's RSS across
  origins), so it ships four sample feeds and says so.

### Changed

- **Settings → Extensions** tells you which of the three extensions your
  instance has, which are working, and links the one that is missing.
- **The README's setup table** no longer claims paid sync is pointless on a
  server profile because "your server merges everything". Sync mirrors a library
  *on this device*, which a server profile does not have, so it is not offered
  there — and a FreshRSS only carries hidden categories, pins, indent,
  preferences and position when the adapter and the category extensions are
  installed, which the table now says.

## [0.6.9] — 2026-10-27

The first release since 0.6.7: this section is 0.6.8's unpublished notes, cut
here because 0.6.8 was built and never shipped.

### Since 0.6.8

- **One person is one account.** Linking a provider keeps the account row and
  replaces only the identity; deleting the account takes the identity and the
  rows that hang off it, and cannot reach the library on the device.
- **Changing sync provider is a migration, not a re-connect.** The nine steps in
  `docs/sync-format.md` run in order, and a failure at any of them leaves the old
  provider in use and the new folder as it was found.
- **The sync folder is a versioned file set**, so two devices cannot overwrite
  each other's records; a sync archive exports and imports the whole set.
- **The reading position belongs to this device**, and the adapter has no route
  that would make a server's opinion of it possible.
- **Settings → Account**: the doors, the devices, and a deletion that has
  somewhere to go.
- **A release is four bundles or it is not a release.** `scripts/release.sh`
  refuses to touch GitHub until the AppImage, the Flatpak, the APK and the IPA
  are all present, are the size they should be and are the kind of file they
  claim to be.
- **In Cards the keys step the column, and it follows, centred** — the wheel's
  own placement, once per step, and never on a click.
- A settings section cannot be missing its open state (it was, for Saved text).

### Proven

- **Local mode runs the owner's acceptance list, as one command.**
  `pnpm test:acceptance` launches a fresh library, adds a feed through the form's
  own method, imports an OPML file with two folders and a feed in each, refreshes
  an hour later and gets a new article, reads it, stars it, marks it read, closes
  the database and opens a new handle on the same file — 51 checks, and the run
  prints which of the nine steps it ran. It uses the app's own SQLite engine on a
  real file (only the plugin IPC link is substituted), serves the feeds over real
  HTTP on localhost, and fails if anything is requested that is not one of the
  three fixtures. `docs/local-acceptance.md` carries the same list as a
  two-minute pass to tap through on a phone, and says plainly what neither pass
  can prove: iOS killing the app, and IndexedDB eviction under storage pressure.
### Local library

- **Changing sync provider is a migration, not a re-connect.** Picking another service in Settings
  no longer just remembers a different folder and lets the next run reconcile against a blank page:
  `switchProvider` runs the nine steps in `docs/sync-format.md` — sync the current provider, read
  canonical state, connect the new one, look for state already there, merge, write, read it back and
  compare it, and only then move authority (`withSwitch`, which replaces the agreement with the
  migrated document so the abandoned provider's state cannot come back on the next run). A failure
  at any step leaves the old provider in use, the new folder as it found it and the library untouched
  from the read onwards, and says which step stopped and which service is still in use. The old
  folder is never written to after step 2 and never deleted — the section says so in its own words,
  both before a switch and after one. `tests/unit/provider-switch.mjs` proves it, including the
  owner's acceptance: one device switches while a second is offline, both end on the new provider
  with the same feeds and marks, and the old file is still there and complete.

- **A library on this device keeps the text of the posts you open.** Before this, a local library
  held what each feed's XML carried — a summary, or the whole piece if the publisher sent one — and
  the article behind a "continue reading" was fetched again every time the post was opened, and
  lost on the way to another device. The body is now kept beside its entry, in the same store:
  `extractions` gains the headline, byline, length, size and last-read stamp it needs to answer for
  a post on its own. Three answers under the Aa panel's **Saved text** — off (the default), on
  open, on open and ahead — with a ceiling of 8, 24 or 64 MB per device, least-recently-used when
  it is full and never at the cost of the post on screen. The panel says who sees the request: a
  body is fetched from the publisher's own page, so this device's address lands in that publisher's
  log, and a library on this device has no server in between. Bodies are deliberately *not* in the
  sync document. [`docs/article-bodies.md`](docs/article-bodies.md) has the whole shape.

### Licence

- **PolyForm Noncommercial 1.0.0, named everywhere it is machine-readable.** The
  repo's `LICENSE` and the README carried it; `package.json` and the Tauri crate
  declared nothing at all, so a package manager or a crates.io listing would have
  read this as unlicensed. Both now point at the file rather than inventing an
  SPDX id — PolyForm Noncommercial has none, which is also why GitHub reports
  "Other". The adapter's README says the same next to its FreshRSS note.

## [0.6.7] — 2026-10-26

### Packaging

- **0.6.7 ships on all four platforms.** The AppImage and the Flatpak are both
  built from a binary compiled in Ubuntu 22.04, because an Arch build needs a
  newer glibc than either package can guarantee; the Flatpak carries no libraries
  of its own and takes GTK and WebKitGTK from `org.gnome.Platform//46`. The APK is
  signed with the key 0.6.0–0.6.6 used, versionCode 6007, so it upgrades in place.
  The IPA is unsigned, as every release here is, and installs through AltStore or
  Sideloadly.

### Changed

- **The connect screen is a card, and it leaves upwards.** The first screen was a
  form stretched across the window: three boxes, one of them shorter than the
  others because a "Show" button sat inside it. It is now one panel on the
  window's own background — equal boxes, an eye inside the password field, a
  Connect button that lifts and casts an accent-coloured shadow on hover, and the
  instructions split into what to type and what else works. Connecting adds the
  account first and slides the panel up over the reader that is already there:
  up, a short elastic settle back, then out of the window. Nothing about the
  reader waits for the animation, and `prefers-reduced-motion` gets a fade.

## [0.6.6] — 2026-10-26

### Changed

- **A fit shows the whole card, with its neighbours showing too.** The window
  was sized to the card exactly, which reads as the end of the stream; it is now
  the card's picture *and* its star, mark-read, headline and byline, plus 24px
  above and below so the cards on either side are visible. Those slivers fade
  into the pane over the same 24px, so a fitted card sits just past its own fade
  and nothing is cut off square. A real blur would need a strip pinned outside
  the scroller; the fade does the job with paint alone.

### Fixed

- **The pull works on a card taller than the pane.** One card per row made the
  tall case the normal one, and the wheel belonged entirely to the scroll there:
  no pull, no filling line, no step — the gesture and its effort setting were
  unreachable on exactly the comics that are read in Cards. The card's own end
  now hands the rest of the gesture to the step, as the article pane does at the
  bottom of a document, so the line fills and one card moves.

- **A panel strip asks for the full-size file, not the crop.** A card that
  flips through "Panel 1", "Panel 2" pictures took the publisher's URL exactly as
  the feed named it, while every other picture was sharpened out of its
  `-600x200` crop first. With one card per row the panel is drawn across the
  whole pane, so the crop was upscaled into mush; panels are sharpened the same
  way as thumbnails, with the same remembered crop to fall back to.

### Removed

- **Cards are one per row, and the columns are gone.** The view offered a
  masonry arrangement — a pick in the bar, then 2, 3 or 4 columns — with a store,
  a storage key and a preferences namespace behind it. One card per row is the
  shape: the pick, the column CSS, the model and its key are removed, and a
  stored choice is simply no longer read.

## [0.6.5] — 2026-10-26

### Changed

- **Fit the window to the comic is a button, not a mode.** It used to be a lit
  control that followed the stream, and a lit control had to answer whenever the
  stream moved under it — every answer was a window resize the reader did not
  ask for, and the resize that answered it asked for another. A press now
  measures the card in the middle and fits once. With nothing watching the
  stream or the window, scrolling cannot resize anything.

## [0.6.4] — 2026-10-26

### Fixed

- **Fit stops fighting the window.** The fit's own resize arrives back as a
  window resize, and every arrival asked for another fit: scrolling a stream of
  comics resized the window over and over, and the window jumped between two
  sizes while the reader was only scrolling. A fit is now once per card, the size
  it asked for is recognised and left alone, and three fits in a second stop the
  argument instead of continuing it.
- **Fit does something on a strip.** A press could only widen the window, so a
  comic already narrower than the pane — a daily strip is short and wide — changed
  nothing at all. A press now fits the page in both directions, and the window
  never goes below the 480px height the shell itself allows, because asking for
  less is asking for a clamp and then asking again.
- **Fit measures the picture, not the pane.** A post that carries several pictures
  draws one panel at a time, narrower than the pane so the pages share one zoom.
  Fitting that panel's own pixels without knowing its share of the pane asked for
  a window wider than it needed, and the strip did not change size.

## [0.6.3] — 2026-10-26

The seam follows the pointer, hidden works without the extension, and a phone can
sign in by pairing.

### Added

- **Pairing a phone that cannot answer a captcha.** On a phone, “Pair this device”
  asks the server for a one-time eight-digit code; on a desktop,
  `Settings → Accounts → Pair a device` lists what is waiting, with a countdown,
  and approving it is what signs the phone in. The code is single-use and expires
  in five minutes, the credential it buys is revocable from either end, and the
  payload never carries a session token. With no pairing routes on the server the
  phone offers nothing and the desktop says "not offered here".
- **Hidden categories work with no extension at all.** Without the extension the
  app used to no-op and a server silently lost the feature. Hidden is now
  device-local per account — the same storage shape pins already used — with the
  same three-state eye, the same instant toggle, and the same filtering: the
  extension answers when it is there, and the local set is never written then and
  never merged with it.
- **The band says who is enforcing.** The ENFORCED badge names its authority, and
  the eye reads "on this device" when the local set is what is doing the work.
- **Preferences travel with the account.** Reading, cards, theme and deep search
  are stored per account through the extension's `/v1/preferences`, last writer
  wins by entry stamp, per-namespace merge so an older client cannot prune what it
  does not know. Session tokens, passwords, the server address and the theme's
  background picture never leave the device, and a server that cannot hold any of
  it degrades to local-only in silence.
- **Stream switching is fast.** A generation counter and an AbortController per
  stream, so a slow answer cannot paint over a newer one; a 60-second, 20-stream
  cache that draws a revisit in the frame the switch happens and revalidates
  behind it; prefetch on hover and on category expand, capped at two in flight,
  where a click rides the guess instead of aborting it; per-stream scroll
  restoration; and performance marks so the numbers are measurable.
- **The Cards fit is pinned.** A WordPress square crop is upgraded to the
  full-size picture at the same path (the crop kept as the 404 fallback), a new
  suite holds the shapes that make comics fit against the real stylesheet, and it
  is proved to bite: a `max-height` or a `cover` in that rule fails it with the
  side bars named.

### Fixed

- **The stacked seam follows the pointer.** It measured the 6px track it is drawn
  in rather than the column it splits, so one pixel of travel was a whole share
  and every drag jumped to 25% or 75%. It measures the column now, and the share
  moves by the pointer's own travel over it.
- **Cards snap on touch** — one card at a time, centred, with the snapport made to
  equal the scroll port so a snap lands where the wheel's centring puts a card. A
  card taller than the pane still scrolls within itself.
- **The star in the article's toolbar** is an 18px glyph in a 32px box instead of a
  13px speck beside ● and ⇣.
- **The test harness names its own gap.** Six suites each carry a copy of the
  import-rewrite list that lets the reader store compile under node; a new import
  in that store used to fail ten suites with a message about a generated file.
  `harness-imports.mjs` now reports the specifier and the file missing it.

## [0.6.2] — 2026-10-26

The phone gets its own chrome, its own proportions, and a reveal that does not
make you wait.

### Added

- **A phone bar that knows where you are.** The desktop toolbar is not drawn on a
  phone any more. In its place: the wordmark at the root, `‹ Feeds` above the
  list, `‹ Posts` above the article, Sync at the trailing edge, and one `•••`
  that opens the settings sheet the desktop opens from its menu. Back is the
  same `nav.back()` the edge swipe and the hardware key already used.
- **The status region belongs to the app.** The safe area used to be one
  rectangle of padding around everything, which left the strip above the bar and
  the strip below the list painted by the page rather than by the app. The shell
  is edge to edge now (`100dvh`), the header paints through the status bar and
  insets only its own controls, the list clears the home indicator, and in
  landscape only the outermost columns step around the notch.
- **A phone in landscape is laid out as a phone.** The panes were a fixed
  168px + 240px, a desktop answer in a phone frame: a fifth of the width for
  feeds, and an empty article column taking half of what was left. They are now
  proportional — 28% feeds, 33% posts, the remainder for the article — and with
  nothing selected the article's share goes to the posts pane. Stored widths
  still win; a saved profile of some *other* phone frame is re-asked in the
  current one, so a phone put down in portrait cannot open in landscape with a
  150px drawer.
- **A search field a phone can type into.** On a phone the field is 44px tall
  instead of 28, its type is 15px instead of 12.5, and the three marks inside it
  — clear, people, paragraph — are 36px with 44px hit boxes instead of 18px
  targets under a thumb. The two mode marks sit 4px apart, so their boxes take
  that gap and stop rather than covering each other. Desktop keeps 28 and 18.
- **A thumb's targets.** The controls a phone is pressed on — Sync, `•••`, back,
  a post's star, read mark and open, the category carets — keep their glyphs and
  grow their hit boxes to 44×44, capped to the space each one actually has so a
  box can never take its neighbour's tap.

- **A phone's navigation is a layer, not a wall.** The bar, its `•••` control and
  the settings sheet are drawn as translucent material — a 20px blur at 180%
  saturation under 72% of the surface colour, one hairline, and a shadow that
  falls onto the top of the content — so the chrome reads as floating over the
  reading instead of stopping it at a divider. Nothing else is translucent: feed
  rows, cards, categories and article text keep the surface they had.
  This is an imitation on purpose, and it is an imitation: on iOS the real
  Liquid Glass is a `UIVisualEffectView` composed by the system, and a WKWebView
  cannot be handed one. `backdrop-filter` is the web's approximation of the same
  idea — sample what is behind, blur it, tint it — without the system's
  adaptivity, its lit edge, or its GPU budget. Where the backdrop cannot be
  blurred, or the system is set to reduce transparency, all three surfaces go
  back to a solid `--surface`: 72% of a surface with no blur behind it is a bar
  with the list showing through it.

### Changed

- **Revealing a hidden category no longer waits for the network.** Hiding was
  instant — the app draws the flag itself — but revealing was not: in Strict mode
  the server leaves a hidden category's feeds out of the subscription list, so
  the app held the flag and no rows and waited out a debounce plus four requests.
  The last sidebar the server actually sent is now kept in memory for the
  account, and a reveal adds the rows it is missing for the categories the new
  state draws — immediately, before anything is awaited. Existing rows win,
  nothing is ever removed, and the server's answer still replaces the list a
  moment later, so a feed deleted elsewhere still disappears. A locked state
  draws nothing from it, and neither does a copy older than a week.
- **The bottom of Feeds on a phone is the list, not a form.** Import and Export
  moved into `Settings → Feeds`, and the empty "No file chosen" line no longer
  draws at all. The Feeds pane's fixed chrome loses about 44px at 390×844.

- **Every way back is the same step.** The edge swipe's back direction and Escape
  now take the `mobileNav.back()` the bar's `‹`, the Android back key and the
  browser's history already took, so a gesture and a button cannot land on
  different layers. Each press still unwinds exactly one, and the panes keep the
  slide they had.
- **One strip on a phone.** The sliding stack's own back bar — the second 42px
  strip it drew while a pane was slid over another — is removed. Its state is a
  depth the phone bar can already name, so the step out lives there and the pane
  keeps that height.

## [0.6.1] — 2026-10-26

The phone stops fighting the thumb, and the app opens knowing what it is showing.

### Added

- **Launch is a sync.** Opening the app refreshes it whether or not the auto-sync
  interval is on — that setting is for a window left open, not permission to open
  on last week's posts. Coming back to the window refreshes too, after a wait you
  choose in Settings → Sync: 5 minutes (the default), 10, 30, always, or never.
  `Never` silences only that path; opening the app still syncs.
- **The server add-on says which it is.** One row in Settings → Sync: connected,
  not installed, or unknown. Read from state already in hand, so it costs no
  request and has no button.

### Fixed

- **The app knows what the extension hides before it draws.** It used to paint a
  sidebar with no idea which categories were hidden or whether a lock was down —
  the state only arrived with a sync — so a hidden category could appear and a
  curtain could lift. The last state the server gave the account is now kept per
  account and painted before the first frame, then replaced by the live read in
  the same round as the sidebar. A lock that is drawn stays drawn when a read
  fails: a dropped connection is not an unlock.
- **A finger can scroll the list from anywhere.** The app pans its own lists, and
  it used to refuse any press that started on a control, which made the row's
  star / read / open strip and every feed row a dead zone with no browser pan to
  fall back on. That refusal was written for the mouse; it is now a mouse-only
  rule, and a press that lands on a control scrolls after 10px instead of 5 so a
  shaky tap still lands.
- A pan no longer leaves the control it started on looking pressed — except one
  that is switched on, which keeps its colour.

### Changed

- **A Content-Security-Policy.** The webview shipped without one, so DOMPurify was
  the only thing between a bad feed article and the app's own window. Scripts are
  now `'self'` with no `eval`; objects, frames, workers, `<base>` and form posts
  are blocked outright. The sources that must stay open are named rather than
  wildcarded: images and media from any feed host, your FreshRSS server over http
  or https (a LAN address included), and Tauri's own IPC channel. The `opener`
  permission is narrowed to http and https URLs, which is all the app opens.

## [0.6.0] — 2026-10-25

The device holds more than one account, the phone gets one settings sheet, and
the claim about what a key may contain is now true.

### Added

- **Accounts are a list.** Add a second account without signing out, switch
  between them, and remove one: a switch re-authenticates before it re-points
  the client and re-reads the layout, reading preferences and sidebar chrome for
  the account that came in. Removing an account forgets that sign-in only — its
  settings stay on the device, so signing back in finds them.
- **One settings sheet.** On a phone the hamburger opens six sections —
  Accounts, Appearance, Reading, Layout, Sync, About — each mounting the control
  the desktop already had rather than a copy of it.

### Fixed

- **The integration suite runs in CI.** It used to be wired to paths and
  variable names that nothing read, so the job reported success while the
  FreshRSS checks never executed. It now checks out both extensions, drives a
  real FreshRSS, and fails if anything is missing. 86 checks.

### Changed

- **Per-account device state, honestly described.** The remembered place and the
  IndexedDB cache (sidebar, stream pages, post text) are scoped by the same
  account slug as everything else, so no key this build writes carries a server
  or an address. Cache entries written by 0.5.1, whose keys spelled both out, are
  deleted on first launch rather than migrated. The hash is a name, not a secret:
  anyone holding the device who can guess an address can hash the guess and see
  whether a key is theirs. Retained pre-scoping `localStorage` blobs, kept for
  downgrade, still hold an address until they are overwritten.

## [0.5.1] — 2026-10-25

The phone gets its own way to move, and a device can hold more than one account.

### Added

- **Sliding panes, for a phone held upright.** One pane at a time, sliding out
  of the way: an edge swipe from the posts to the feed list, from the posts to
  the article, and back again. A back button unwinds one layer before anything
  app-level happens. Off by default — "One pane" is what portrait did before.
- **Per-account device state.** The layout, reading preferences, sidebar chrome,
  pins and local indent are now stored under a hash of the account rather than
  once for the whole device, so a second login starts from its own state. The
  hash is the server and the address; neither ever appears in a key.

### Unchanged on purpose

- Landscape and the desktop grid keep exactly the layout they had. A rotation
  never writes the layout mode, and the 1/2/3 buttons, gutters and thresholds
  are untouched.

## [0.5.0] — 2026-10-25

The window decides how many panes it can hold, and the panes give way one at a
time instead of all at once.

### Added

- **A stacked three is priced as a two-pane window.** Three panes drawn as a pair
  spend one content column, so the width they need is the width two panes need —
  the layout's own two-pane minimum — rather than the price of a third column
  that is not being drawn.
- **Panes tuck away in order.** Shrinking a window with three panes chosen goes
  three columns, then the stacked pair, then two panes, then one, each at its own
  width. It used to jump from the stack straight to a single column.

### Fixed

- **A press slides instead of snapping.** Every press that asks the window to
  resize was cutting its own slide short: the frame's arrival switched the
  transitions off in the frame the slide was due to travel. Only visible with
  Keep widths on, because that is the mode where a press resizes the window.
- **Pressing 3 while the pair was forced stacked** asked for the stack's cheap
  width instead of the columns', so the frame never grew and the button looked
  dead.

### Changed

- **Auto is the real dark or the real light theme**, not a third charcoal palette
  in between.
- **Sidebar counts follow Trim**, so the counts and the trim colour agree.
- **Fresh installs open with the thumbnail on the left**, rows in the Pill shape,
  and narrower columns, matching the layout this app is developed against.

## [0.4.0] — 2026-10-25

One column that actually works as one column, rows that carry a picture and an
action end without falling apart, and the sidebar stops rebuilding itself on
every row it draws.

### Added

- **One column.** Feeds, then the posts of the feed you opened unfolded under
  it, then the post itself — a list sheet pulled down over the page, closed by
  its tab, the scrim, Back or Escape. The tab pulls the list down; the list body
  still swipes to turn pages, and never to close.
- **A category row opens the category's posts** under its own name, with the
  feeds that are in it folded beneath, rather than jumping to a feed.
- **Read a post where you found it**: in two panes, an opened post can expand
  inline in the list instead of taking the article pane.
- **Date tabs in List** — months, weeks and days as folder tabs, one step in per
  level.
- **Rows: the action end** holds its three marks together and says what they do;
  the picture can fill the end of a row, corner and all, and the row's foot can
  be tightened to a hairline.
- **Cards: fit the window to the comic** (experimental, off by default), and
  edge zones that turn the page on a post with more than one picture.
- **Android and the network** (0.3.0): the same reader on a phone or tablet, a
  server address you can type, and the window's own title bar under the bar.
- **Settings: ten colours**, in the groups they belong to — background, and an
  optional picture behind it — with a light theme that is a colour scheme rather
  than a filter.

### Changed

- **Cards steps against the pane it is in.** In one column the list has no
  scroll box of its own, so its wheel was measuring and scrolling a block that
  cannot scroll: the wheel did nothing while the drag worked. It now finds the
  box that actually moves.
- **A press outside a panel closes it** — Settings, the reading controls and
  every menu, anywhere in the app, without eating the press underneath.
- **A mode press moves the columns once, from rest**, and the window it asks for
  is the one it draws, even when the press happens mid-resize.
- **A window has a floor**, and the bar has a breakpoint: the account block
  leaves the bar before the rest of it does.

### Fixed

- The sidebar is built once per change, not once per row — an account with a few
  hundred feeds made one paint take minutes and the window look frozen.
- A hidden-category write that lands beside a read no longer flips the eye back.
- Reopening the window lands where you were, down to the line in the post.
- A flung list keeps going, and a hand on it stops it.
- Three panes stay three panes when the window narrows; a resize is not a
  scroll.

## [0.2.0] — 2026-10-24

Cards stops being a second grid and becomes the way this reads comics, the
article pane learns to fit a page without blurring it, and a day of reading in
one window no longer needs the mouse.

### Added

- **Cards is the comics view.** A card's picture fills the pane's width at its
  own aspect ratio and its own height — no crop, no height cap, no letterbox —
  and a strip taller than the pane scrolls through it normally instead of being
  squeezed to fit. Small pictures are drawn up to the width; they are not
  sharpened into mush. The masonry wall is still there as a separate pick.
- **One card per push.** A wheel notch past a card that fits steps to the next
  one and centres it, with its neighbours peeking above and below. The step is
  the same pull the article pane uses — same effort setting, same delay — and it
  never opens a post: a tap in the middle still does that.
- **A finger gets the same promise.** On touch the column snaps card to centre
  and stops a fling at each card, so a flick crosses one card instead of three
  or four; a slow deliberate drag still scrolls the column and lands on a card.
- **Multi-picture posts: swipe or step.** Pages wrap at both ends, a gesture has
  to travel 36px sideways to turn one, and a drag that is mostly vertical is
  left to the scroll. Invisible edge zones turn the page too, 10% of the card's
  width per side by default and adjustable to 45%.
- **Articles fit their pictures.** A picture in the article pane is fitted to
  the frame — width, height and the file's own resolution, whichever is
  smallest — so a page arrives whole and unblurred, and the text stays. A
  multiplier in the article toolbar (50–200%, 5% steps) goes past that fit for
  anyone who would rather have the picture bigger, or under it to give the text
  the room; it is remembered for every post and across restarts, because it is a
  preference about the reader, not about the post.
- **Reading settings**: text, row, thumbnail and article-picture scales,
  measure, leading, alignment, first-line indent, and one step size (5% by
  default) shared by every size control, with typed values for anything past
  the sliders.
- **Settings in three tabs** behind a gear, instead of one long column: colours,
  layout, reading. The header drops what does not fit into a menu rather than
  scrolling sideways.
- **Layout thresholds as settings**, with a switch for what a mode press does to
  the window — *Keep widths* (the window is the sum of the panes) or *Keep
  window* (the panes fit the window).
- **Arrow keys on every seam**, and double-click to reset a pane to its default
  width.
- **Pull down** in the post list to ask a feed for new posts, or in an article
  to leave it.
- **A lock in the article toolbar** that goes home first, sync that reads as
  finished when it is, and a short flood of accent light as feedback on a press.
- **OPML in and out**, adding a feed from a pasted list, feed icons with a drawn
  fallback, and thumbnails on unfolded posts in the one-column walk.

### Changed

- **Unread is said by the row itself.** No dot beside the headline: unread rows
  carry an accent hairline along the bottom that turns up the right edge over a
  filled corner, and read rows step back as a whole. Cards carry the same two
  marks, so a post looks read in every view of it.
- **Category rows are pinned or not.** The star and the wording switch are gone:
  a favourite category here is a pinned one, and the two used to disagree.
- **Mark read** is a named choice — manual by default — with the dwell time as a
  setting, and **scroll effort** is adjustable rather than fixed.
- The paragraph-indent option is gone; first-line indent is a reading setting.

### Fixed

- **A wheel gesture crossed several cards.** The handler stopped the notch that
  tipped the step over and let the rest of the gesture through, so the column
  scrolled underneath the step it had just made and the snap picked whichever
  card it stopped near. Every delta over a card that fits now belongs to the
  step, and one that arrives during the settle window holds it rather than
  counting as a second gesture.
- **Small article pictures were blown up.** The first fit scaled to the frame
  regardless of the file, which is blur by default; the automatic size is now
  capped at the file's own pixels.
- **Pane one kept several widths.** The one-pane width was a stored number of
  its own, so a mode switch moved the feeds pane; it is one width now.
- **A mode press could resize the window without switching.** The measurement
  that followed the press arrived inside the dead zone the layout keeps for
  accidental drags, so the window grew and the mode stayed put.
- Hidden-category writes are queued, so a fast sequence of clicks is neither
  dropped nor repainted from a stale reply; a stream can no longer show one
  stream's posts under another's title; the band keeps equal halves under the
  lock and the feeds pane has a floor it fits into.

### Notes

- Source only: no bundles are attached to this release. The 0.1.1 Linux
  artefacts were built against a newer glibc than the platforms they targeted
  and are not fit to ship.
- The article picture multiplier is a reading preference stored per device.
  Carrying a reader's settings between devices is planned, not built.

## [0.1.1] — 2026-10-23

The layout switch stops lying, pane one keeps its width, and this is the first
release with something to download.

### Fixed

- **Pressing 3 sometimes resized the window without switching.** From one pane,
  the press asked the window for the three-pane width, the measurement that
  followed arrived inside the 120px dead zone the layout keeps for accidental
  drags, and the mode stayed at one — a wide window with a single stretched
  pane. It looked intermittent because it depended on whether the window resize
  or the promise came back first, and pressing 3 twice appeared to fix it. A
  press now claims the measurements that follow it before the resize travels,
  and two fast presses are applied in the order they were made.
- **Pane one's width is one number.** The one-pane width was a separate stored
  value, so pressing 1 always collapsed the window to it and the feeds pane came
  back an odd size. It is now the width of pane one itself: the settings slider
  and a dragged divider write the same value, and 3 → 2 → 1 → 3 leaves every
  pane exactly where it was.
- A window wider than the display it is judged by is no longer squeezed to that
  display when it collapses.

### Added

- **Settings → Layout → "On a switch"**: *Keep widths* (the window is the sum of
  the panes, so 3 → 2 slides the article out and takes its width with it) or
  *Keep window* (the window stays and the posts pane takes the space). Saved with
  the layout.
- **Android**: `docs/android.md`, `scripts/android-build.sh`, the generated
  Android project, and a signed universal release build.
- **Reader view extraction** (`src/lib/extract.ts`) — keep the article, drop the
  page around it — with its own rules and suite.
- **Watching for changes made elsewhere** (`src/lib/watch-changes.ts`), so
  extension state written by the website shows up without a reload.
- **Automatic sync** (`src/lib/auto-sync.ts`): on launch and every few hours
  while the window is open. Off by default.
- **The app's own feed order** (`src/lib/feed-order.ts`), with drag reordering.
- **A passcode keypad** (`src/lib/pinpad.ts`, `PinPad.svelte`) whose rules are
  tested without a DOM.
- **The server this window is on** in the top bar (`src/lib/server-label.ts`),
  reduced to `host:port` so it never pushes the account out.
- **Drag-scroll** and **near-view** helpers: drag the content like a
  touchscreen, and hand the engine only the pictures close to the viewport.
- Twelve new unit suites; the suite now runs 43 files.

### Notes

- Linux packaging: see the release notes. The AppImage still needs
  `libwebkit2gtk-4.1` on the host, because a Tauri app links against the
  platform webview rather than bundling one.

## [0.1.0] — 2026-10-23

First tagged release: a desktop FreshRSS reader that is usable for a day's
reading, with the extensions optional throughout.

### Added

- **Three-pane layout** — feeds, posts, article — with thresholds that decide
  when a second and third pane appear, and a layout switch that either setting
  or resizing the window can satisfy. Pane widths are draggable and remembered.
- **Fold the feeds pane** away without losing the other two; the posts keep the
  width they had. Ignored in one column, where the sidebar is the app.
- **Four post shapes** — Regular (thumbnail and preview), List (density), Cards
  and Grid (pictures first) — one row structure behind all of them, so the star
  and the read toggle work in every shape.
- **One-column mode** with a feed's posts unfolded in place, one feed at a time.
- **Reading controls**: text scale (85–150%), row scale (80–140%), leading,
  alignment, thumbnail side and size, article images on/off, scroll effort,
  text advance as a percentage, and manual or automatic read marking with a
  delay.
- **Keyboard operation** for every common action — next/previous post and feed,
  read, star, open in browser, back — with `?` for the list.
- **Pull down** in a feed to ask it for new posts, and in an article to leave it
  (or go to the previous post when advance-on-scroll is on).
- **Dark, light and automatic themes**, with accent, hidden, pinned, lock,
  unlock and sync tones configurable, plus optional accent-tinted separators.
- **Settings in tabs** — Colours, Layout, Reading — opened from a gear.
- **Search across feeds and categories**, with category frames kept around the
  feeds a search found: a category whose name matches brings all of its feeds,
  and a feed that matches on its own is still shown inside its category, with a
  count of how much of it is visible.
- **Hidden categories** with three eye states (hidden, revealed, only), applied
  optimistically, and a **lock** with passcode that keeps hidden categories out
  of counts, the sidebar and the accessibility tree.
- **Pinned categories** on the server and **pinned feeds** locally.
- **Sidebar indent** adjustable from the sidebar, stored on the server by the
  adapter.
- **OPML import and export**, folders included.
- **Feed icons** from the server with a drawn fallback, and per-post thumbnails
  taken from enclosures, Media RSS, or the first image in the post.
- **Where you were is remembered**: the feed being browsed, the post that was
  open, the feed unfolded in place, and which categories are folded — per
  account, on the device.
- **An app icon** drawn from geometry: one dot and two quarter arcs on a
  near-black tile, in every size and platform format Tauri bundles.

### Changed

- **Relicensed under [PolyForm Noncommercial 1.0.0](LICENSE)** — free for any
  noncommercial use; commercial use and app-store or TestFlight distribution
  need written permission. GPL-3.0 was considered and rejected: it cannot carry
  a no-commercial condition, because §7 forbids further restrictions on anyone
  the code is passed to.

- The sidebar's hidden/pin/lock controls fold into a compact band that can be
  collapsed, so the feed list gets the height.
- The header gives up its subtitle, sign-out and Aa/gear group under 560px, with
  the same actions in the hamburger menu; no horizontal scrolling at any width
  from 322px up.
- Category favourites are called **pinned** everywhere. Article stars are
  unchanged — they were never category pins.
- Paragraph indentation was removed from the reader; alignment is a setting.

### Fixed

- A feed opened in one column stayed closed after coming back out of an article.
- The 1/2/3 layout switch kept a dark background in the light theme, because its
  colour variables existed in neither palette.
- Pull gestures fired while a pane was already scrolling.
- Lock and sync feedback flooded the frame when several states changed at once;
  they now pulse once.
- Reading-list counts could disagree with the visible list while a filter was
  applied.

### Known limitations

- No offline cache of article bodies or images; a server that is unreachable
  cannot be read.
- iOS, Android and the PWA are planned from the same code but are not built.
- The integration suite needs a Hidden Categories checkout and is not part of
  the default test run.
