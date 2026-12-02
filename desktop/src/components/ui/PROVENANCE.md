# Desktop UI source inventory

Adapted from [shadcn/ui AI Elements, Radix installation groups](https://ui.shadcn.com/docs/ai-elements.md), 2026-11-27. MIT: see [LICENSE.shadcn](./LICENSE.shadcn). SHA-256 values below cover the unmodified registry response bytes, not the local TSX. Each local file is the named subset of its registry module. We retain the slots, DOM composition and Radix behavior; registry aliases, variant/CVA classes, icon placeholders and demo styles are replaced by relative imports, Lucide and existing Dragons selectors. No remote fonts, image lookup, highlighter or browser upload. `input`, `textarea` and `separator` are transitive entries.

Dialogs own their Radix portal and overlay. Each feature supplies its title, close actions and focus restoration. NativeSelect uses the platform picker. React renders the bounded provider and reasoning choices with NativeSelectOption. The editable model field pairs InputGroupInput with a DropdownMenu of provider suggestions. Command uses cmdk for keyboard selection in the command palette and the slash completion list. Button and Badge expose their registry variants through CSS tokens in [ui-controls.css](../../ui-controls.css).

The Settings Switch uses the Radix Rhea registry component added through the root shadcn configuration. It retains the registry classes, imports the shared `cn` helper and exposes the standard `switch-thumb` slot to the existing Settings stylesheet.

The local Toast module exposes Radix Toast. Empty, Skeleton, Spinner and Alert use the Rhea registry slots with Desktop typography, semantic colors, live-region behavior and motion preferences. Progress also supports an explicit maximum and an indeterminate state.

| Registry source | SHA-256 |
|---|---|
| [avatar](https://ui.shadcn.com/r/styles/radix-rhea/avatar.json) | `5f268f5ef51681ab7d7885ccb90e17eef075c1c87fc70fc77b5afa85c5688833` |
| [breadcrumb](https://ui.shadcn.com/r/styles/radix-rhea/breadcrumb.json) | `d379df33412c7dcb904f8bcb05991d9cf1a081f2a0e9d29b6988fe07a299d2a4` |
| [calendar](https://ui.shadcn.com/r/styles/radix-rhea/calendar.json) | `30589d6ad1904414cfe6de50a7882877f5931bd70abe14343417d2cbc3443a4a` |
| [card](https://ui.shadcn.com/r/styles/radix-rhea/card.json) | `13ceb3226e7736e1d6687d6eaf7d7505b7f859f06578ad4e6c647f4ad64241df` |
| [chart](https://ui.shadcn.com/r/styles/radix-rhea/chart.json) | `9f23823e531aa3860fcbccfa39c7cf5f5d5dd52e2492b93104720570ba01d62b` |
| [checkbox](https://ui.shadcn.com/r/styles/radix-rhea/checkbox.json) | `13d30578db06513a60b7e7f587d8c2b3af6aecccbea6293690333b8fddae4846` |
| [field](https://ui.shadcn.com/r/styles/radix-rhea/field.json) | `27d33b9abe9ed60f8d6231187e3b54326e6b1bc36bd8562ac65d7f0f0540fe6b` |
| [label](https://ui.shadcn.com/r/styles/radix-rhea/label.json) | `edb4e588407492c6829dd68b73a3acef5065d83dfdfea7619f7e8cd66f8f6fd7` |
| [navigation-menu](https://ui.shadcn.com/r/styles/radix-rhea/navigation-menu.json) | `9c0b8a4def6209b2b1e039a33b19856abd7a6c12eb7fb0dbcfde7a5a6211d24f` |
| [popover](https://ui.shadcn.com/r/styles/radix-rhea/popover.json) | `37d13140572eed97d4f4c4b76272bcf0e711d2675a0f47c682b0785756d59dea` |
| [resizable](https://ui.shadcn.com/r/styles/radix-rhea/resizable.json) | `f26fde0aa9c26385753d67edc476f50bb8f1c84d4c195914eeea7cb5fd4f9518` |
| [slider](https://ui.shadcn.com/r/styles/radix-rhea/slider.json) | `cbb5e346347af393b500b01ce936b6457dc59cceeb1cc4d0192f64fbf4ec3adc` |
| [table](https://ui.shadcn.com/r/styles/radix-rhea/table.json) | `6df143cd3a8191e83644b6b26befeae6c13edd42527ae11fef952309173125b8` |
| [toggle](https://ui.shadcn.com/r/styles/radix-rhea/toggle.json) | `fa5dd3419e36030bba7d1d2477af84306c947909563fb5c8f2e8422fcc9a364c` |
| [toggle-group](https://ui.shadcn.com/r/styles/radix-rhea/toggle-group.json) | `2d8f1b5237b50c70361b2588b105d6855925dca029387634ad818f380ff116b3` |
| [empty](https://ui.shadcn.com/r/styles/radix-rhea/empty.json) | `3df4e7dd88ff5445c7321ce7907bf6d3a2b8c934ea4810f8102461b12f7594a5` |
| [skeleton](https://ui.shadcn.com/r/styles/radix-rhea/skeleton.json) | `08a96ef2b068806ce698bdf9a1958032cbfa7453f6a64c2b1e5f4b5ce06b0af2` |
| [spinner](https://ui.shadcn.com/r/styles/radix-rhea/spinner.json) | `079a53b04c054d6e6a53477334d1df3faa690e4e7fe33a999535185924947901` |
| [alert](https://ui.shadcn.com/r/styles/radix-rhea/alert.json) | `eb5b00b526dec3ae18aa7a1ac7ff9d4bdd237622fd839ec5a31e79a87ab8df67` |
| [native-select](https://ui.shadcn.com/r/styles/radix-rhea/native-select.json) | `e4cb6ceffadb0f21efe3349ee2c129f41ee23f2f80837f60143b42663bb4c033` |
| [dialog](https://ui.shadcn.com/r/styles/radix-rhea/dialog.json) | `9eb57b31c97f621fafe0c9fc33beaf30dda8759fae3cf8b815f4b3503919999d` |
| [alert-dialog](https://ui.shadcn.com/r/styles/radix-rhea/alert-dialog.json) | `c78b81159289017d542abf256a1fbdcc8d8f373866949ddce25d778c66c729c7` |
| [tabs](https://ui.shadcn.com/r/styles/radix-rhea/tabs.json) | `5c8413334e1c439f8e29c0e31a1d93dc1a54dfac253f3ba82d8c66b71dd19645` |
| [context-menu](https://ui.shadcn.com/r/styles/radix-rhea/context-menu.json) | `f1333411a57c6bd6a197c5bb8ae722a769b85f6e35fc9ed8472a58c4d3340622` |
| [command](https://ui.shadcn.com/r/styles/radix-rhea/command.json) | `b2d20e7ddd7f3b69f926267b64c03b9acfb3e8bc33cadb7905422d42dd4812b1` |
| [switch](https://ui.shadcn.com/r/styles/radix-rhea/switch.json) | `43f15311972eff461f4bc1e231449b2a2baed6fefd90658b25b55e5faa561434` |
| [message-scroller](https://ui.shadcn.com/r/styles/radix-rhea/message-scroller.json) | `44a3a3b206bcb79defb18136d4cb3458134c5d92f17b0f021c83842b9db443a6` |
| [message](https://ui.shadcn.com/r/styles/radix-rhea/message.json) | `540d819876bc916c3b8501db254f962a0b58c8a22c56afae56c4c170ec8ed722` |
| [bubble](https://ui.shadcn.com/r/styles/radix-rhea/bubble.json) | `697d33a90e275d7cb79f85cbe4de43f0774463bad40c5ad8a43458c74d32cba5` |
| [input-group](https://ui.shadcn.com/r/styles/radix-rhea/input-group.json) | `d29618f84f8d980844a29d615bc04e3c5c35b5335caf5e0083c2168276a97777` |
| [attachment](https://ui.shadcn.com/r/styles/radix-rhea/attachment.json) | `753511788ac560641ae7be8d1f898a8d3fac7227c3d9a62da7d4bffbcef95ba1` |
| [dropdown-menu](https://ui.shadcn.com/r/styles/radix-rhea/dropdown-menu.json) | `e0d02178ebda046b79984edad29928def6196c1922a91e10c0e3df17a5372685` |
| [tooltip](https://ui.shadcn.com/r/styles/radix-rhea/tooltip.json) | `622730809048d341cfc21fde562e31360493d43d44c681659e124e3150ecdc71` |
| [button](https://ui.shadcn.com/r/styles/radix-rhea/button.json) | `84393299c81102ba8a3f09bb97a2d536a6c75830d785d3b5f05403c7691af8a9` |
| [item](https://ui.shadcn.com/r/styles/radix-rhea/item.json) | `793cb6e92000bb868642dfa7d177492e3a911c33038868dd4100d28e5f37215b` |
| [trace](https://ui.shadcn.com/r/styles/radix-rhea/trace.json) | `3e930218095d3357a5e196016fcaaaa772c75228023b15a463bd66ffb9414273` |
| [code-block](https://ui.shadcn.com/r/styles/radix-rhea/code-block.json) | `c76f4c0546712c2c9cbad2941d27f131e4aa371ee42f439936f35b537e40a497` |
| [badge](https://ui.shadcn.com/r/styles/radix-rhea/badge.json) | `83f963b1df9b78e1a182e5ca0e89a4bbeb1f5fe05732e284dcf807fd4b8c30c4` |
| [collapsible](https://ui.shadcn.com/r/styles/radix-rhea/collapsible.json) | `adcc33bdaab1988df3efe05ca4e9cbe0fd1352a5b133ee04a3c9a619d2927b05` |
| [marker](https://ui.shadcn.com/r/styles/radix-rhea/marker.json) | `31b8e1cd87af9c899b8065e2fefc8d7a116bae1b58866a0c8bf23a66f29ddae9` |
| [hover-card](https://ui.shadcn.com/r/styles/radix-rhea/hover-card.json) | `80b8ef44a41534a6d82b2416f48c8fc3977a406cf58c25b73f8946132de7cc4a` |
| [progress](https://ui.shadcn.com/r/styles/radix-rhea/progress.json) | `16f4251817f3a085e6bb90fd67adcc58e33e155b79699eef6b4ff8f99d8b1c7b` |
| [input](https://ui.shadcn.com/r/styles/radix-rhea/input.json) | `c601d62b7d1aefbf7e1bb8b99d1e3e3e05231e1e79c2816f5eee418006af8a3f` |
| [textarea](https://ui.shadcn.com/r/styles/radix-rhea/textarea.json) | `70902cebe6ba64d0b6fe3d029ecf3fe9eaf929b344265bb88ac8a0cc5f58dbcb` |
| [separator](https://ui.shadcn.com/r/styles/radix-rhea/separator.json) | `389b47f64b7d86faa1d55c50de2dd2f3ce0e1373f10186e80d21ca4438595b0f` |
| [use-highlighted-code](https://ui.shadcn.com/r/styles/radix-rhea/use-highlighted-code.json) (inspected, not bundled) | `caeb261d449e83ef6bda6ec1786d7f3af07a3a23a26b4c5f65bd9cf7f6f27b0c` |

The registry CodeBlock is limited to content and lines: use the existing inert local lexical highlighter, not the registry hook or Shiki language/theme loading. The message-scroller registry uses `@shadcn/react/message-scroller` (inspected @shadcn/react 0.3.1, sha512-2gOR0HDMtWeRsCZfNDaU0YDFdgH3zsDQ6lz67Fv/y/qjY9y+R8kJqAn6q56phqv7/zHi0wqURjntrNO9zL7vnQ==). The local viewport/button adapt its end threshold and anchor behavior to the existing `.conversation` section, without the upstream wrapper, spacer or artificial previous-item peek. Imported history and chat remain siblings; there is no second viewport. No added dependency.

Card supports semantic heading and article elements through Radix Slot. Calendar uses the shared Button for month navigation and exposes DayPicker’s day-cell extension for scheduled occurrences. Slider forwards accessible names and value descriptions to its thumbs. Single-choice ToggleGroup uses radio-group semantics. ChartContainer uses the installed Recharts renderer and the bundled theme variables for its series. Resizable uses react-resizable-panels for keyboard and pointer handling.
